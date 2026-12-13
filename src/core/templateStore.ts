import { randomBytes } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { RefusedError } from './errors';
import { assertWritable, userDir } from './paths';
import { GOLF_ROUND, TemplateBlocksSchema, templateOutline, type Template, type TemplateBlock } from './templates';

/** 사용자 틀 저장소(설계 6.1): `userDir()/templates/<id>.json`. 기본 틀은 코드에 있고 파일이 없다. */
export type TemplateSummary = { id: string; name: string; builtIn: boolean; savedAt?: string; outline: string };

export const NO_TEMPLATE = '틀을 찾을 수 없습니다';
export const NAME_RULE = '틀 이름은 1~40자로 적어 주세요';
export const BUILTIN_NAME = '기본 틀과 같은 이름은 쓸 수 없습니다';
export const SAME_NAME = '같은 이름의 틀이 있습니다';
export const BUILTIN_FIXED = '기본 틀은 바꾸거나 지울 수 없습니다';

const ID_SHAPE = /^[a-z0-9]{12}$/;
const NAME_MAX = 40;
const ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';

const FileSchema = z.object({
  version: z.literal(1),
  name: z.string(),
  savedAt: z.string(),
  blocks: TemplateBlocksSchema,
});

// 저장소 함수는 하나씩(이름 겹침 검사와 쓰기가 서로 끼어들지 않게). config.ts의 serial과 같은 모양, 따로 둔다.
let queue: Promise<unknown> = Promise.resolve();
function serial<T>(work: () => Promise<T>): Promise<T> {
  const run = queue.then(work, work);
  queue = run.catch(() => undefined);
  return run;
}

const folder = () => path.join(userDir(), 'templates');
const fileOf = (id: string) => path.join(folder(), `${id}.json`);
const summaryOf = (t: Template): TemplateSummary => ({
  id: t.id, name: t.name, builtIn: t.builtIn, ...(t.savedAt === undefined ? {} : { savedAt: t.savedAt }), outline: templateOutline(t.blocks),
});

function newId(): string {
  const bytes = randomBytes(12);
  return Array.from(bytes, (b) => ALPHABET[b % ALPHABET.length]).join('');
}

function cleanName(name: string): string {
  const n = name.trim();
  const len = Array.from(n).length;
  if (len < 1 || len > NAME_MAX) throw new RefusedError(400, NAME_RULE);
  if (n === GOLF_ROUND.name) throw new RefusedError(400, BUILTIN_NAME);
  return n;
}

/** 한 파일을 읽는다. 읽지 못하면(깨짐·모양 다름·version 다름·이름 규칙 밖) null. 파일은 건드리지 않는다. */
async function readFile(id: string, log?: (e: unknown) => void): Promise<Template | null> {
  try {
    const parsed = FileSchema.parse(JSON.parse(await fs.readFile(fileOf(id), 'utf8')));
    const name = parsed.name.trim();
    const len = Array.from(name).length;
    if (len < 1 || len > NAME_MAX) throw new Error(`bad name in ${id}.json`);
    return { id, name, builtIn: false, savedAt: parsed.savedAt, blocks: parsed.blocks };
  } catch (e) {
    log?.({ template: id, error: e instanceof Error ? e.message : String(e) });
    return null;
  }
}

async function userTemplates(log?: (e: unknown) => void): Promise<Template[]> {
  let names: string[];
  try { names = await fs.readdir(folder()); } catch { return []; }
  const out: Template[] = [];
  for (const n of names.sort()) {
    const m = /^([a-z0-9]{12})\.json$/.exec(n);
    if (!m) continue;
    const t = await readFile(m[1]!, log);
    if (t) out.push(t);
  }
  return out;
}

async function writeFile(t: Template): Promise<void> {
  const file = fileOf(t.id);
  const roots = { clubRoot: userDir(), activityDir: userDir() };
  assertWritable(file, roots);
  const tmp = path.join(folder(), `${t.id}.${randomBytes(4).toString('hex')}.tmp`);
  assertWritable(tmp, roots);
  await fs.mkdir(folder(), { recursive: true });
  try {
    await fs.writeFile(tmp, JSON.stringify({ version: 1, name: t.name, savedAt: t.savedAt, blocks: t.blocks }, null, 2), 'utf8');
    await fs.rename(tmp, file);
  } catch (e) {
    await fs.rm(tmp, { force: true });
    throw e;
  }
}

const newestFirst = (a: Template, b: Template) => (a.savedAt! < b.savedAt! ? 1 : a.savedAt! > b.savedAt! ? -1 : 0);

/** 기본 틀 먼저, 사용자 틀은 savedAt이 새로운 것부터. 못 읽는 파일은 log로 알리고 건너뛴다(지우지 않는다). */
export function listTemplates(log?: (e: unknown) => void): Promise<TemplateSummary[]> {
  return serial(async () => [GOLF_ROUND, ...(await userTemplates(log)).sort(newestFirst)].map(summaryOf));
}

async function read(id: string): Promise<Template> {
  if (id === GOLF_ROUND.id) return GOLF_ROUND;
  if (!ID_SHAPE.test(id)) throw new RefusedError(404, NO_TEMPLATE);
  const t = await readFile(id);
  if (!t) throw new RefusedError(404, NO_TEMPLATE);
  return t;
}

export function readTemplate(id: string): Promise<Template> {
  return serial(() => read(id));
}

export function saveTemplate(name: string, blocks: TemplateBlock[], opts: { replace: boolean; now?: () => Date }): Promise<TemplateSummary> {
  return serial(async () => {
    const clean = cleanName(name);
    const same = (await userTemplates()).find((t) => t.name === clean);
    if (same && !opts.replace) throw new RefusedError(409, SAME_NAME);
    const t: Template = { id: same?.id ?? newId(), name: clean, builtIn: false, savedAt: (opts.now ?? (() => new Date()))().toISOString(), blocks };
    await writeFile(t);
    return summaryOf(t);
  });
}

export function renameTemplate(id: string, name: string): Promise<TemplateSummary> {
  return serial(async () => {
    if (id === GOLF_ROUND.id) throw new RefusedError(400, BUILTIN_FIXED);
    const t = await read(id);
    const clean = cleanName(name);
    if ((await userTemplates()).some((o) => o.id !== id && o.name === clean)) throw new RefusedError(409, SAME_NAME);
    const renamed = { ...t, name: clean };
    await writeFile(renamed);
    return summaryOf(renamed);
  });
}

export function deleteTemplate(id: string): Promise<void> {
  return serial(async () => {
    if (id === GOLF_ROUND.id) throw new RefusedError(400, BUILTIN_FIXED);
    await read(id);
    assertWritable(fileOf(id), { clubRoot: userDir(), activityDir: userDir() });
    await fs.rm(fileOf(id), { force: true });
  });
}
