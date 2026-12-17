import { createHash, randomBytes } from 'node:crypto';
import { constants as fsConstants } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { serial } from './config';
import { cleanStem, createNewFile } from './dropin';
import { RefusedError } from './errors';
import { contentHash } from './images';
import { assertWritable, memeLibraryDir, memesDir, userDir } from './paths';
import { renameWithRetry } from './rename';

export const MEME_MAX_BYTES = 20 * 1024 * 1024;
export const MEME_NOT_IMAGE = '그림으로 읽을 수 없습니다';
export const MEME_TOO_BIG = '그림이 너무 큽니다(20 MB까지)';
export const MEME_GONE = '최근 짤 목록에 없는 짤입니다';
export const MEME_NAME_BAD = '이름을 1~120자로 적어 주세요';
const NAME_MAX = 120;
/** 비켜 둔 목록 이름(목록 (n).json.bad)을 찾아보는 가장 큰 n. */
const MAX_BAD_LISTS = 1000;

export type LibraryMeme = { id: string; name: string; width: number; height: number; bytes: number; addedAt: number; usedAt: number };
type Item = LibraryMeme & { hash: string };

/**
 * 짤 이름을 폴더에 놓을 이름 부분으로 다듬는다(앞뒤 공백은 뗀다). 비면 '짤'.
 * 앞의 점과 공백도 뗀다: 점으로 시작하는 파일은 숨은 파일이라 자료 목록(listMemes)이 보이지 않는다.
 * 뗀 뒤에 다듬어야 예약 이름(.con → con_)도 걸러진다. 다듬은 이름은 점이나 공백으로 시작하지 않는다.
 */
export function memeStem(raw: string): string {
  return cleanStem(raw.trim().replace(/^[.\s]+/, ''), '짤');
}

const listFile = () => path.join(memeLibraryDir(), '목록.json');
const pngFile = (id: string) => path.join(memeLibraryDir(), `${id}.png`);
const isMissing = (e: unknown) => (e as NodeJS.ErrnoException | null)?.code === 'ENOENT';

/** 보관함 그림 파일을 읽는 일(fn)에서, 그 파일이 손으로 지워져 없으면 404 MEME_GONE으로 바꾼다. 다른 오류는 그대로. */
export async function libraryFileGone<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (isMissing(e)) throw new RefusedError(404, MEME_GONE);
    throw e;
  }
}
const libRoots = () => ({ clubRoot: userDir(), activityDir: userDir() });
const publicOf = ({ hash: _hash, ...meme }: Item): LibraryMeme => meme;

// 보관함 목록을 고치는 일은 하나씩(서로 덮어쓰지 않게). config.ts의 serial과 같은 순서 줄을 쓴다.
const locked = serial;

/**
 * 읽지 못하는(깨졌거나 판을 모르는) 목록을 `목록.json.bad`로 비켜 둔다: 다음 저장이 덮어써 지우지 않게.
 * 그 이름이 이미 있으면 `목록 (2).json.bad`, `(3)`… 로 비어 있는 이름을 쓴다(있는 .bad는 덮어쓰지 않는다).
 */
async function moveAsideBadList(): Promise<void> {
  const dir = memeLibraryDir();
  for (let n = 1; n <= MAX_BAD_LISTS; n++) {
    const bad = path.join(dir, n === 1 ? '목록.json.bad' : `목록 (${n}).json.bad`);
    assertWritable(bad, libRoots());
    try {
      await fs.copyFile(listFile(), bad, fsConstants.COPYFILE_EXCL);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'EEXIST') continue;
      throw e;
    }
    assertWritable(listFile(), libRoots());
    await fs.rm(listFile(), { force: true });
    return;
  }
  throw new Error('비켜 둔 짤 목록(목록.json.bad)이 너무 많습니다');
}

/** 보관함 목록. 없으면 빈 목록. 깨졌거나 판을 모르면 비켜 둔 뒤(moveAsideBadList) 빈 목록으로 본다. 늘 locked 안에서 부른다. */
async function readItems(): Promise<Item[]> {
  let raw: string;
  try {
    raw = await fs.readFile(listFile(), 'utf8');
  } catch {
    return [];
  }
  try {
    const v = JSON.parse(raw) as { version?: unknown; items?: unknown };
    if (v.version === 1 && Array.isArray(v.items)) return v.items as Item[];
  } catch {
    // 아래에서 비켜 둔다
  }
  await moveAsideBadList();
  return [];
}

/** 임시 파일에 쓴 뒤 이름을 바꿔 넣는다(쓰다 끊겨도 옛 파일이 남는다). */
async function writeAtomic(target: string, data: Buffer | string): Promise<void> {
  assertWritable(target, libRoots());
  const tmp = `${target}.${randomBytes(4).toString('hex')}.tmp`;
  assertWritable(tmp, libRoots());
  await fs.mkdir(path.dirname(target), { recursive: true });
  try {
    await fs.writeFile(tmp, data);
    await renameWithRetry(tmp, target);
  } catch (e) {
    await fs.rm(tmp, { force: true });
    throw e;
  }
}

const writeItems = (items: Item[]) => writeAtomic(listFile(), JSON.stringify({ version: 1, items }, null, 2));

/** 크기를 먼저 보고(그림을 읽기 전에), PNG가 아니거나 읽을 수 없으면 415. */
async function inspect(png: Buffer): Promise<{ width: number; height: number }> {
  if (png.length > MEME_MAX_BYTES) throw new RefusedError(413, MEME_TOO_BIG);
  try {
    const m = await sharp(png).metadata();
    if (m.format === 'png' && m.width && m.height) return { width: m.width, height: m.height };
  } catch {
    // 아래에서 거절한다
  }
  throw new RefusedError(415, MEME_NOT_IMAGE);
}

/** 활동 폴더의 짤 폴더에 같은 내용의 파일이 있으면 그 rel을, 없으면 새 파일로 만들어 rel을 돌려준다. */
async function putInActivity(png: Buffer, stem: string, activityDir: string): Promise<string> {
  const dir = memesDir(activityDir);
  assertWritable(dir, { clubRoot: dir, activityDir });
  await fs.mkdir(dir, { recursive: true });
  const rel = (file: string) => `등록/_도구/짤/${file}`;
  const want = createHash('sha1').update(png).digest('hex');
  for (const e of await fs.readdir(dir, { withFileTypes: true })) {
    if (!e.isFile() || path.extname(e.name).toLowerCase() !== '.png') continue;
    const abs = path.join(dir, e.name);
    try {
      if ((await fs.stat(abs)).size === png.length && (await contentHash(abs, 'photo')) === want) return rel(e.name);
    } catch {
      // 못 읽는 파일은 건너뛴다
    }
  }
  const { abs, handle } = await createNewFile(dir, stem, '.png');
  try {
    await handle.writeFile(png);
  } catch (e) {
    await handle.close().catch(() => undefined);
    await fs.rm(abs, { force: true }).catch(() => undefined);
    throw e;
  } finally {
    await handle.close().catch(() => undefined);
  }
  return rel(path.basename(abs));
}

/**
 * 짤(PNG, 받은 그대로)을 활동 폴더의 `등록/_도구/짤/`(activityDir이 null이면 건너뜀)과 이 PC의 보관함에 저장한다.
 * 같은 그림(내용이 같음)이 보관함에 있으면 그 줄의 이름을 그대로 두고 usedAt만 올리며, 활동 폴더에 있으면 그 파일을 다시 쓴다.
 */
export async function saveMeme(
  png: Buffer, rawName: string, activityDir: string | null, now: () => number = Date.now,
): Promise<{ meme: LibraryMeme; rel: string | null }> {
  const { width, height } = await inspect(png);
  const stem = memeStem(rawName);
  const hash = createHash('sha1').update(png).digest('hex');
  const id = hash.slice(0, 16);
  const rel = activityDir === null ? null : await putInActivity(png, stem, activityDir);
  const meme = await locked(async () => {
    const items = await readItems();
    const t = now();
    const found = items.find((i) => i.id === id);
    if (found) {
      // 그 줄의 그림 파일이 손으로 지워졌으면 다시 놓는다(같은 내용이라 같은 id).
      const missing = await fs.stat(pngFile(id)).then(() => false, isMissing);
      if (missing) await writeAtomic(pngFile(id), png);
      found.usedAt = Math.max(found.usedAt, t);
      await writeItems(items);
      return publicOf(found);
    }
    await writeAtomic(pngFile(id), png);
    const item: Item = { id, name: stem, width, height, bytes: png.length, addedAt: t, usedAt: t, hash };
    await writeItems([...items, item]);
    return publicOf(item);
  });
  return { meme, rel };
}

/** usedAt이 큰(최근에 쓴) 것부터. */
export async function listLibrary(): Promise<LibraryMeme[]> {
  return locked(async () => (await readItems()).map(publicOf).sort((a, b) => b.usedAt - a.usedAt));
}

async function find(id: string): Promise<Item> {
  const item = (await readItems()).find((i) => i.id === id);
  if (!item) throw new RefusedError(404, MEME_GONE);
  return item;
}

/** 보관함 그림 파일의 경로. 목록에 없으면 404. */
export async function libraryMemePath(id: string): Promise<string> {
  return locked(async () => {
    await find(id);
    return pngFile(id);
  });
}

export async function renameLibraryMeme(id: string, name: string): Promise<LibraryMeme> {
  const next = name.trim();
  if (next === '' || [...next].length > NAME_MAX) throw new RefusedError(400, MEME_NAME_BAD);
  return locked(async () => {
    const items = await readItems();
    const item = items.find((i) => i.id === id);
    if (!item) throw new RefusedError(404, MEME_GONE);
    item.name = next;
    await writeItems(items);
    return publicOf(item);
  });
}

/** 보관함에서만 뺀다. 활동 폴더의 짤 파일은 그대로 둔다. */
export async function removeLibraryMeme(id: string): Promise<void> {
  await locked(async () => {
    const items = await readItems();
    const item = items.find((i) => i.id === id);
    if (!item) throw new RefusedError(404, MEME_GONE);
    await writeItems(items.filter((i) => i !== item));
    assertWritable(pngFile(id), libRoots());
    await fs.rm(pngFile(id), { force: true });
  });
}

/** 보관함의 짤을 그 활동의 짤 폴더에 놓는다(같은 내용의 파일이 이미 있으면 그 파일을 쓴다). usedAt을 올린다. */
export async function placeFromLibrary(
  id: string, activityDir: string, now: () => number = Date.now,
): Promise<{ meme: LibraryMeme; rel: string }> {
  return locked(async () => {
    const items = await readItems();
    const item = items.find((i) => i.id === id);
    if (!item) throw new RefusedError(404, MEME_GONE);
    const png = await libraryFileGone(() => fs.readFile(pngFile(id)));
    const rel = await putInActivity(png, memeStem(item.name), activityDir);
    item.usedAt = Math.max(item.usedAt, now());
    await writeItems(items);
    return { meme: publicOf(item), rel };
  });
}
