import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { assetKey } from '../render/StoryView';
import { indexAssets } from './assetIndex';
import { storyFault } from './commands';
import { RefusedError } from './errors';
import { readGifFile } from './export';
import { listAssets } from './library';
import { assertWritable, resolveAsset, toolDir, workFilesDir, type Roots } from './paths';
import { renameWithRetry } from './rename';
import { isNewerDocument, StoryVersionError, type StoryStore } from './store';
import { StorySchema, type AssetRef, type Story } from './types';
import { storyCounts } from './versions';

/**
 * 작업 파일: 지금 문서를 `<활동 폴더>\등록\작업 파일\<이름>.cpm.json` 하나로 내보내고 다시 불러온다.
 * 사진·영상은 넣지 않는다(문서는 지금처럼 활동 폴더 기준의 상대 경로로 가리킨다).
 */
export const WORK_EXT = '.cpm.json';
export const WORK_KIND = 'club-post-maker/work';
const WORK_VERSION = 1;
/** 화면이 보낸 글자(content)와 폴더에서 읽는 파일의 최대 길이(글자 수). 사진 수백 장의 문서도 1MB가 안 된다. */
export const WORK_CONTENT_LIMIT = 5 * 1024 * 1024;
/** 이름(확장자 빼고)의 최대 글자 수. 폴더 경로가 길어도 파일 이름이 Windows의 한도(255) 안에 든다. */
const NAME_MAX = 100;
/** 문서 폭으로 받아 줄 범위(px). 이 도구의 문서는 1200이다. 터무니없는 값은 깨진 파일로 본다. */
const WIDTH_MIN = 100;
const WIDTH_MAX = 10_000;

export type WorkFile = { name: string; savedAt: string; activity: string; blocks: number; photos: number };
export type ParsedWorkFile = { activity: string; savedAt: string; story: Story };
export type WorkFileCheck = {
  activity: string; savedAt: string; blocks: number; photos: number; sameActivity: boolean; missing: number;
};

const NOT_WORK_FILE = '작업 파일이 아닙니다';
const BROKEN = '파일이 깨져서 읽을 수 없습니다';
const NOT_FOUND = '작업 파일을 찾을 수 없습니다';
const EMPTY_NAME = '작업 파일 이름을 적어 주세요';
const SAME_NAME = '같은 이름의 작업 파일이 있습니다';
const FOREIGN_FILE = '같은 이름의 다른 파일이 있어 덮어쓰지 않았습니다. 다른 이름을 적어 주세요';
const TOO_BIG = '파일이 너무 큽니다';

const RESERVED = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(?=\s*(\.|$))/i;

/** 앞뒤 공백과 끝의 점·공백을 뗀다(Windows는 이름 끝의 점과 공백을 지운다). */
const trimName = (s: string) => s.trim().replace(/[. ]+$/, '').trim();

/**
 * 화면이 보낸 이름을 작업 폴더 바로 아래의 파일 이름(확장자 빼고)으로 만든다.
 * - Windows에서 못 쓰는 글자(\ / : * ? " < > |)와 제어 문자는 '_'로 바꾼다. 그래서 경로 구분자가 남지 않고 '..'도 폴더를 넘지 못한다.
 * - 이미 붙인 '.cpm.json'은 뗀다. 앞뒤 공백과 끝의 점·공백은 뗀다.
 * - CON, NUL, COM1 같은 예약 이름(뒤에 확장자가 붙어도 예약이다)은 뒤에 '_'를 붙인다.
 * - 100글자(문자 단위, 한 글자를 반으로 자르지 않는다)까지만 쓴다.
 * 남는 것이 없으면(빈 이름, '.', '..') 400.
 */
export function workFileName(raw: string): string {
  let name = raw.replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g, '_');
  name = trimName(name);
  while (name.toLowerCase().endsWith(WORK_EXT)) name = trimName(name.slice(0, -WORK_EXT.length));
  const chars = [...name];
  if (chars.length > NAME_MAX) name = trimName(chars.slice(0, NAME_MAX).join(''));
  if (name === '' || /^\.+$/.test(name)) throw new RefusedError(400, EMPTY_NAME);
  return name.replace(RESERVED, '$1_');
}

/** 메모장 등이 앞에 붙이는 BOM을 뗀다. */
const stripBom = (text: string) => (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** 문서가 가리키는 모든 파일: 사진, 연속 컷의 영상과 컷, 움짤의 영상과 GIF. */
function storyRefs(story: Story): AssetRef[] {
  return story.blocks.flatMap((b) => {
    if (b.type === 'photos') return b.items.map((it) => it.src);
    if (b.type === 'sequence') return [b.video, ...b.cuts.map((c) => c.src)];
    if (b.type === 'gif') return [b.video, b.src];
    return [];
  });
}

/**
 * 작업 파일의 글자를 읽는다. 어디서 왔든 믿지 않는다: 크기를 보고, JSON과 모양을 보고, 문서 형식으로 검사하고,
 * 문서가 가리키는 경로가 모두 활동 폴더(또는 동호회 폴더) 안의 상대 경로인지 본다.
 * 더 새 도구의 파일은 StoryVersionError(지금의 문장).
 */
export function parseWorkFile(text: string, roots: Roots): ParsedWorkFile {
  if (text.length > WORK_CONTENT_LIMIT) throw new RefusedError(413, TOO_BIG);
  let json: unknown;
  try {
    json = JSON.parse(stripBom(text));
  } catch {
    throw new RefusedError(400, BROKEN);
  }
  if (!isObject(json) || json.kind !== WORK_KIND) throw new RefusedError(400, NOT_WORK_FILE);
  const { version, savedAt, activity } = json;
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) throw new RefusedError(400, BROKEN);
  if (version > WORK_VERSION || isNewerDocument(json.story)) throw new StoryVersionError();
  if (typeof savedAt !== 'string' || typeof activity !== 'string') throw new RefusedError(400, BROKEN);
  const parsed = StorySchema.safeParse(json.story);
  if (!parsed.success) throw new RefusedError(400, BROKEN);
  const story = parsed.data;
  if (!Number.isInteger(story.width) || story.width < WIDTH_MIN || story.width > WIDTH_MAX) throw new RefusedError(400, BROKEN);
  if (storyFault(story) !== null) throw new RefusedError(400, BROKEN); // 고쳐 맞추지 않는다: 파일도 지금 문서도 그대로 남는다
  for (const ref of storyRefs(story)) {
    if (ref.path === '' || ref.path.includes('\0')) throw new RefusedError(400, BROKEN);
    try {
      resolveAsset(ref, roots);
    } catch {
      throw new RefusedError(400, BROKEN);
    }
  }
  return { activity, savedAt, story };
}

/** 파일을 글자로 읽는다. 너무 크면 413. */
async function readCapped(file: string): Promise<string> {
  const st = await fs.stat(file);
  // UTF-8 한 글자는 4바이트를 넘지 않는다.
  if (st.size > WORK_CONTENT_LIMIT * 4) throw new RefusedError(413, TOO_BIG);
  return fs.readFile(file, 'utf8');
}

/** 작업 폴더의 작업 파일(새것부터). 작업 파일이 아닌 것, 깨진 것, 더 새 도구의 것, 하위 폴더는 뺀다. */
export async function listWorkFiles(roots: Roots): Promise<{ dir: string; files: WorkFile[] }> {
  const dir = workFilesDir(roots.activityDir);
  const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
  const files: WorkFile[] = [];
  for (const e of entries) {
    if (!e.isFile() || !e.name.endsWith(WORK_EXT) || e.name.length === WORK_EXT.length) continue;
    try {
      const parsed = parseWorkFile(await readCapped(path.join(dir, e.name)), roots);
      files.push({ name: e.name.slice(0, -WORK_EXT.length), savedAt: parsed.savedAt, activity: parsed.activity, ...storyCounts(parsed.story) });
    } catch {
      // 목록에서 뺀다
    }
  }
  const order = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
  return { dir, files: files.sort((a, b) => order(b.savedAt, a.savedAt) || order(a.name, b.name)) };
}

/** 작업 폴더에서 이름(확장자 빼고)이 글자 그대로 같은 파일을 읽는다. 이름을 경로로 잇지 않고 폴더 목록에서 찾는다. 없으면 404. */
export async function readWorkFileByName(roots: Roots, name: string): Promise<string> {
  const dir = workFilesDir(roots.activityDir);
  const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
  const hit = name === '' ? undefined : entries.find((e) => e.isFile() && e.name === `${name}${WORK_EXT}`);
  if (!hit) throw new RefusedError(404, NOT_FOUND);
  try {
    return await readCapped(path.join(dir, hit.name));
  } catch (e) {
    if (e instanceof RefusedError) throw e;
    throw new RefusedError(404, NOT_FOUND); // 그사이 사라졌다
  }
}

/** 이 도구가 쓴 작업 파일인가(내용의 kind로 본다). */
async function isOwnWorkFile(file: string): Promise<boolean> {
  try {
    const json: unknown = JSON.parse(stripBom(await readCapped(file)));
    return isObject(json) && json.kind === WORK_KIND;
  } catch {
    return false;
  }
}

/**
 * 지금 문서를 작업 파일로 쓰고 그 절대 경로를 돌려준다. 같은 이름이 있으면 overwrite가 아닐 때 409.
 * overwrite여도 그 파일이 이 도구의 작업 파일이 아니면(다른 내용, 폴더) 409이고 건드리지 않는다.
 * 임시 파일은 등록\_도구에 쓰고(사용자가 보는 폴더에 남지 않게) 이름 바꾸기로 옮긴다. 저장소의 작업 줄에서 실행한다.
 */
export async function writeWorkFile(roots: Roots, store: StoryStore, rawName: string, overwrite: boolean, now: () => Date): Promise<string> {
  const stem = workFileName(rawName);
  const dir = workFilesDir(roots.activityDir);
  const target = path.join(dir, `${stem}${WORK_EXT}`);
  if (path.dirname(target) !== dir || path.basename(target) !== `${stem}${WORK_EXT}`) throw new RefusedError(400, EMPTY_NAME);
  return store.withCurrent(async (story) => {
    const existing = await fs.lstat(target).catch(() => null);
    if (existing) {
      if (!overwrite) throw new RefusedError(409, SAME_NAME);
      if (!existing.isFile() || !(await isOwnWorkFile(target))) throw new RefusedError(409, FOREIGN_FILE);
    }
    const content = {
      kind: WORK_KIND, version: WORK_VERSION, savedAt: now().toISOString(), activity: path.basename(path.resolve(roots.activityDir)), story,
    };
    const tmp = path.join(toolDir(roots.activityDir), `workfile-${process.pid}-${randomUUID()}.tmp`);
    assertWritable(tmp, roots);
    assertWritable(target, roots);
    await fs.mkdir(path.dirname(tmp), { recursive: true });
    await fs.mkdir(dir, { recursive: true });
    try {
      await fs.writeFile(tmp, JSON.stringify(content, null, 2) + '\n', 'utf8');
      await renameWithRetry(tmp, target);
    } finally {
      await fs.rm(tmp, { force: true });
    }
    return target;
  });
}

/**
 * 불러오기 전에 보여 줄 것. missing은 이 활동 폴더에서 찾지 못한 사진·영상·컷·움짤 파일 수(같은 파일은 한 번):
 * 사진·컷·영상은 자료 목록(내용이 같은 복사본 포함)에 없으면, 움짤은 내보내기처럼 움짤 폴더의 GIF로 읽지 못하면 없는 것이다.
 */
export async function checkWorkFile(roots: Roots, parsed: ParsedWorkFile): Promise<WorkFileCheck> {
  const index = indexAssets(await listAssets(roots.activityDir));
  const seen = new Set<string>();
  let missing = 0;
  const count = async (ref: AssetRef, found: () => Promise<boolean> | boolean) => {
    const key = assetKey(ref);
    if (seen.has(key)) return;
    seen.add(key);
    if (!(await found())) missing++;
  };
  for (const b of parsed.story.blocks) {
    if (b.type === 'gif') {
      await count(b.video, () => index.has(assetKey(b.video)));
      await count(b.src, async () => (await readGifFile(b, roots)) !== null);
    } else {
      for (const ref of storyRefs({ ...parsed.story, blocks: [b] })) await count(ref, () => index.has(assetKey(ref)));
    }
  }
  return {
    activity: parsed.activity,
    savedAt: parsed.savedAt,
    ...storyCounts(parsed.story),
    sameActivity: parsed.activity === path.basename(path.resolve(roots.activityDir)),
    missing,
  };
}
