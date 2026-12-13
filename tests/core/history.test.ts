import fs from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { RefusedError } from '../../src/core/errors';
import { toolDir, versionsDir, type Roots } from '../../src/core/paths';
import { HISTORY_LIMIT, StoryStore, StoryVersionError, VERSION_INTERVAL_MS, VERSION_LIMIT } from '../../src/core/store';
import { emptyStory, type PhotosBlock, type Story } from '../../src/core/types';
import { parseWorkFile, writeWorkFile } from '../../src/core/workfiles';
import { makeClub } from '../helpers/fixtures';

let roots: Roots;
let cleanup: () => Promise<void>;
let clock: number;
let store: StoryStore;
const now = () => new Date(clock);
const tick = (ms = 1000) => { clock += ms; };
const storyFile = () => path.join(toolDir(roots.activityDir), 'story.json');
const historyFile = () => path.join(toolDir(roots.activityDir), 'story.history.json');
const add = (s: StoryStore, text: string, at = 0) => s.apply({ type: 'insertText', at, text });
const texts = (s: Story) => s.blocks.map((b) => (b.type === 'text' ? b.paragraphs[0] : b.type));

beforeEach(async () => {
  ({ roots, cleanup } = await makeClub());
  clock = new Date(2026, 11, 12, 14, 0, 0).getTime();
  store = new StoryStore(roots, { now });
});
afterEach(async () => { await cleanup(); });

// ---------- 작업 기록 ----------

test('the limit is 10 on both sides and the eleventh is dropped', async () => {
  expect(HISTORY_LIMIT).toBe(10);
  for (let i = 1; i <= 11; i++) { tick(); await add(store, `t${i}`); }
  const h = await store.history();
  expect(h.undo).toHaveLength(10);
  expect(h.redo).toEqual([]);
  for (let i = 0; i < 10; i++) expect(await store.undo()).not.toBeNull();
  expect(await store.undo()).toBeNull();
  const after = await store.load();
  expect(texts(after)).toEqual(['t1']); // 첫 명령은 되돌릴 수 없다(열한 번째 칸)
  expect((await store.history()).redo).toHaveLength(10);
  expect((await store.history()).undo).toHaveLength(0);
});

test('steps carry the command name and time, most recent first on both sides', async () => {
  tick(); await add(store, 'a');
  const t1 = now().toISOString();
  tick(); await store.apply({ type: 'setTitleText', title: '새 제목' });
  const t2 = now().toISOString();
  tick(); await store.apply({ type: 'removeBlock', blockId: (await store.load()).blocks[0]!.id });
  const t3 = now().toISOString();
  expect(await store.history()).toEqual({
    undo: [{ label: '글 지움', at: t3 }, { label: '활동 제목 고침', at: t2 }, { label: '글 넣음', at: t1 }],
    redo: [],
  });
  await store.undo();
  await store.undo();
  expect(await store.history()).toEqual({
    undo: [{ label: '글 넣음', at: t1 }],
    redo: [{ label: '활동 제목 고침', at: t2 }, { label: '글 지움', at: t3 }],
  });
  await store.redo();
  expect(await store.history()).toEqual({
    undo: [{ label: '활동 제목 고침', at: t2 }, { label: '글 넣음', at: t1 }],
    redo: [{ label: '글 지움', at: t3 }],
  });
});

test('jump n = 1 is the same as undo; n = 10 goes all the way; too large is refused and changes nothing', async () => {
  for (let i = 1; i <= 10; i++) { tick(); await add(store, `t${i}`); }
  const rev = await store.rev();
  const one = await store.jump('undo', 1);
  expect(one.blocks).toHaveLength(9);
  expect(one.rev).toBe(rev + 1);
  const back = await store.jump('redo', 1);
  expect(back.blocks).toHaveLength(10);
  expect(back.rev).toBe(rev + 2);

  const all = await store.jump('undo', 10);
  expect(all.blocks).toEqual([]);
  expect(all.rev).toBe(rev + 3); // 열 단계를 한 번에: rev는 한 번만 오른다
  const h = await store.history();
  expect(h.undo).toEqual([]);
  expect(h.redo).toHaveLength(10);
  expect(h.redo[0]!.label).toBe('글 넣음');

  const before = await fs.readFile(storyFile(), 'utf8');
  const beforeHistory = await fs.readFile(historyFile(), 'utf8');
  await expect(store.jump('undo', 1)).rejects.toThrow(RefusedError);
  await expect(store.jump('redo', 11)).rejects.toThrow(RefusedError);
  await expect(store.jump('redo', 11)).rejects.toMatchObject({ status: 400 });
  expect(await fs.readFile(storyFile(), 'utf8')).toBe(before);
  expect(await fs.readFile(historyFile(), 'utf8')).toBe(beforeHistory);

  const redone = await store.jump('redo', 10);
  expect(texts(redone)).toEqual(['t10', 't9', 't8', 't7', 't6', 't5', 't4', 't3', 't2', 't1']);
  expect(redone.rev).toBe(rev + 4);
});

test('jumping several steps keeps every step in the right order', async () => {
  for (let i = 1; i <= 5; i++) { tick(); await add(store, `t${i}`, 99); }
  const mid = await store.jump('undo', 3);
  expect(texts(mid)).toEqual(['t1', 't2']);
  const h = await store.history();
  expect(h.undo).toHaveLength(2);
  expect(h.redo).toHaveLength(3);
  expect(texts((await store.redo())!)).toEqual(['t1', 't2', 't3']);
  expect(texts((await store.jump('redo', 2)))).toEqual(['t1', 't2', 't3', 't4', 't5']);
  expect(texts((await store.undo())!)).toEqual(['t1', 't2', 't3', 't4']);
});

test('an old history file (snapshots without name or time) is read, not thrown away', async () => {
  const snap = (n: number): Story => ({ ...emptyStory('t'), rev: n, blocks: Array.from({ length: n }, (_, i) => ({ id: `b${i}`, type: 'text' as const, paragraphs: [`${i}`] })) });
  await fs.mkdir(toolDir(roots.activityDir), { recursive: true });
  await fs.writeFile(storyFile(), JSON.stringify(snap(13), null, 2));
  // 예전 도구는 50칸까지 남겼다
  const old = { rev: 13, exports: [], undo: Array.from({ length: 12 }, (_, i) => snap(i + 1)), redo: [snap(14)] };
  await fs.writeFile(historyFile(), JSON.stringify(old, null, 2));
  const mtime = new Date(2026, 10, 1, 8, 30);
  await fs.utimes(historyFile(), mtime, mtime);

  const h = await store.history();
  expect(h.undo).toHaveLength(10);
  expect(h.redo).toHaveLength(1);
  expect([...h.undo, ...h.redo].every((s) => s.label === '고침' && s.at === mtime.toISOString())).toBe(true);
  const undone = (await store.undo())!;
  expect(undone.blocks).toHaveLength(12);
  expect(undone.rev).toBe(14);
  expect((await store.redo())!.blocks).toHaveLength(13);
  expect((await store.redo())!.blocks).toHaveLength(14);
});

test('the history file is not larger per step than the old format', async () => {
  for (let i = 0; i < 8; i++) {
    tick();
    await store.apply({
      type: 'insertPhotos', at: 0,
      photos: [1, 2, 3].map((k) => ({ src: { root: 'activity' as const, path: `사진/IMG_${i}_${k}.jpg` }, takenAt: k, aspect: 1.5 })),
    });
  }
  const raw = await fs.readFile(historyFile(), 'utf8');
  const parsed = JSON.parse(raw) as { undo: { story: Story }[]; redo: unknown[]; rev: number; exports: string[] };
  const oldFormat = JSON.stringify({ rev: parsed.rev, exports: parsed.exports, undo: parsed.undo.map((s) => s.story), redo: [] }, null, 2) + '\n';
  expect(Buffer.byteLength(raw)).toBeLessThanOrEqual(Buffer.byteLength(oldFormat));
});

// ---------- 버전 ----------

const versionFiles = async () => (await fs.readdir(versionsDir(roots.activityDir)).catch(() => [] as string[])).sort();

test('auto: the first command keeps the document as it was, then every 10 minutes', async () => {
  expect(VERSION_INTERVAL_MS).toBe(10 * 60 * 1000);
  expect(await store.versions()).toEqual([]);
  await add(store, 'a');
  expect(await store.versions()).toEqual([]); // 빈 문서는 버전으로 남기지 않는다
  await store.apply({ type: 'addLogo' });
  let list = await store.versions();
  expect(list).toHaveLength(1);
  expect(list[0]).toMatchObject({ reason: 'auto', at: now().toISOString(), blocks: 1, photos: 0 });

  tick(5 * 60 * 1000);
  await add(store, 'b');
  expect(await store.versions()).toHaveLength(1); // 10분이 안 지났다

  tick(5 * 60 * 1000 + 1);
  await add(store, 'c');
  list = await store.versions();
  expect(list).toHaveLength(2);
  expect(list[0]).toMatchObject({ reason: 'auto', at: now().toISOString(), blocks: 2 }); // 새것부터, c를 넣기 전
  expect(texts(await store.version(list[0]!.id))).toEqual(['b', 'a', 'logo']);
  expect(list[0]!.id > list[1]!.id).toBe(true);
  for (const v of list) expect(v.id).toMatch(/^[0-9A-Za-z-]+$/);
});

test('a failed command keeps no version', async () => {
  await expect(store.apply({ type: 'removeBlock', blockId: 'nope' })).rejects.toThrow();
  expect(await store.versions()).toEqual([]);
});

test('the same content (rev and exports aside) is not kept twice', async () => {
  await add(store, 'a');
  await add(store, 'b'); // 'a'만 있는 문서를 남긴다
  await store.undo();
  tick(11 * 60 * 1000);
  await add(store, 'c'); // 지금 문서('a', rev만 다름)는 마지막 버전과 같다
  expect(await store.versions()).toHaveLength(1);
  await store.recordExport('x.png');
  await store.saveVersion('export');
  expect((await store.versions()).map((v) => v.reason)).toEqual(['export', 'auto']);
  tick();
  await store.recordExport('y.png');
  await store.saveVersion('export'); // exports만 다르다
  expect(await store.versions()).toHaveLength(2);
});

test('exporting content equal to the last version marks that version as export instead of copying it', async () => {
  await add(store, 'a');
  await add(store, 'b');
  await store.undo();
  tick(11 * 60 * 1000);
  await add(store, 'c');
  await store.undo();
  const [before] = await store.versions();
  expect(before).toMatchObject({ reason: 'auto', blocks: 1 });
  tick();
  await store.saveVersion('export');
  const after = await store.versions();
  expect(after).toEqual([{ ...before!, reason: 'export' }]);
  expect(texts(await store.version(before!.id))).toEqual(['a']);
});

test('a document with no blocks (the closing logo aside) is never kept, for any reason', async () => {
  await store.apply({ type: 'addLogo' });
  await store.saveVersion('export');
  tick(11 * 60 * 1000);
  await add(store, 'a'); // 그 전 문서는 로고뿐이다
  expect(await store.versions()).toEqual([]);
  await store.undo();
  const loaded = await store.importStory({ ...emptyStory('x'), blocks: [{ id: 't', type: 'text', paragraphs: ['불러옴'] }] });
  expect(texts(loaded)).toEqual(['불러옴']);
  expect(await store.versions()).toEqual([]); // 불러오기 전 문서는 로고뿐이었다
  tick(11 * 60 * 1000);
  await add(store, 'b');
  const [v] = await store.versions();
  await store.undo();
  await store.undo(); // 로고뿐인 문서
  await store.restoreVersion(v!.id);
  expect((await store.versions()).map((x) => x.reason)).toEqual(['auto']);
});

test('a clock that went back still writes the newest version, never prunes it, and counts as time to save', async () => {
  for (let i = 0; i < 100; i++) {
    tick(11 * 60 * 1000);
    await add(store, `t${i}`);
  }
  expect(await versionFiles()).toHaveLength(99); // 첫 명령 전은 빈 문서였다
  await store.saveVersion('export');
  const newest = (await versionFiles()).at(-1)!;
  await add(store, 'more'); // 10분 안: 남기지 않는다
  clock -= 24 * 60 * 60 * 1000; // 시계가 하루 뒤로 갔다
  await add(store, 'behind'); // 마지막 버전과의 차이가 음수: 남긴다
  let files = await versionFiles();
  expect(files).toHaveLength(100);
  expect(files.at(-1)! > newest).toBe(true);
  const [v] = await store.versions();
  expect(v).toMatchObject({ reason: 'auto', blocks: 101 });

  const target = (await store.versions()).at(-1)!;
  await store.restoreVersion(target.id);
  files = await versionFiles();
  expect(files).toHaveLength(100);
  const list = await store.versions();
  expect(list[0]).toMatchObject({ reason: 'restore', blocks: 102 });
  expect(list.map((x) => x.id)).toEqual([...list.map((x) => x.id)].sort().reverse());
}, 60_000);

test('a version that cannot be deleted while pruning is skipped and logged; the command still works', async () => {
  const logged: unknown[] = [];
  const s = new StoryStore(roots, { now, log: (e) => logged.push(e) });
  for (let i = 0; i < 101; i++) {
    tick(11 * 60 * 1000);
    await add(s, `t${i}`);
  }
  expect(await versionFiles()).toHaveLength(100);
  const rm = vi.spyOn(fs, 'rm').mockImplementation(async (p) => {
    if (String(p).includes('버전')) throw Object.assign(new Error('EBUSY: resource busy'), { code: 'EBUSY' });
  });
  try {
    tick(11 * 60 * 1000);
    const next = await add(s, 'busy');
    expect(next.blocks).toHaveLength(102);
    const [v] = await s.versions();
    await expect(s.restoreVersion(v!.id)).resolves.toMatchObject({ blocks: expect.any(Array) });
  } finally {
    rm.mockRestore();
  }
  expect(logged.length).toBeGreaterThan(0);
  expect(await versionFiles()).toHaveLength(102);
}, 60_000);

const busyHistory = () => {
  const real = fs.readFile.bind(fs);
  return vi.spyOn(fs, 'readFile').mockImplementation((async (p: unknown, ...rest: unknown[]) => {
    if (String(p).endsWith('story.history.json')) throw Object.assign(new Error('EBUSY: resource busy or locked'), { code: 'EBUSY' });
    return (real as (...a: unknown[]) => Promise<unknown>)(p, ...rest);
  }) as typeof fs.readFile);
};

test('after the clock goes back, one version is kept and then the 10-minute rule resumes', async () => {
  for (let i = 0; i < 3; i++) {
    tick(11 * 60 * 1000);
    await add(store, `t${i}`);
  }
  expect(await store.versions()).toHaveLength(2);
  clock -= 24 * 60 * 60 * 1000;
  for (let i = 0; i < 5; i++) {
    tick(60 * 1000);
    await add(store, `behind${i}`);
  }
  expect(await store.versions()).toHaveLength(3); // 뒤로 간 뒤 하나만
  tick(10 * 60 * 1000);
  await add(store, 'later');
  expect(await store.versions()).toHaveLength(4); // 그 뒤로는 10분마다
});

test('a refused restore or import leaves no safety version behind', async () => {
  await add(store, 'a');
  tick(11 * 60 * 1000);
  await add(store, 'b');
  const before = await versionFiles();
  const [v] = await store.versions();
  const spy = busyHistory();
  try {
    await expect(store.restoreVersion(v!.id)).rejects.toMatchObject({ status: 503 });
    await expect(store.importStory({ ...emptyStory('x'), blocks: [{ id: 't', type: 'text', paragraphs: ['불러옴'] }] })).rejects.toMatchObject({ status: 503 });
  } finally {
    spy.mockRestore();
  }
  expect(await versionFiles()).toEqual(before);
  expect(texts(await store.load())).toEqual(['b', 'a']);
});

test('a history path that is not a file is refused with a sentence that says what to remove, and is left alone', async () => {
  await fs.mkdir(historyFile(), { recursive: true });
  const before = await fs.readdir(toolDir(roots.activityDir));
  const sentence = '작업 기록 파일(등록\\_도구\\story.history.json) 자리에 폴더가 있어 기록을 쓸 수 없습니다. 그 폴더를 옮기거나 지운 뒤 다시 시도하세요.';
  for (const run of [() => add(store, 'x'), () => store.undo(), () => store.history()]) {
    await expect(run()).rejects.toMatchObject({ status: 409, message: sentence });
  }
  expect((await fs.stat(historyFile())).isDirectory()).toBe(true);
  expect(await fs.readdir(toolDir(roots.activityDir))).toEqual(before);
});

test('a history file that cannot be read right now is not replaced: the command is refused and the story kept', async () => {
  for (let i = 0; i < 3; i++) await add(store, `t${i}`);
  const story = await fs.readFile(storyFile(), 'utf8');
  const history = await fs.readFile(historyFile(), 'utf8');
  const real = fs.readFile.bind(fs);
  const spy = vi.spyOn(fs, 'readFile').mockImplementation((async (p: unknown, ...rest: unknown[]) => {
    if (String(p).endsWith('story.history.json')) throw Object.assign(new Error('EBUSY: resource busy or locked'), { code: 'EBUSY' });
    return (real as (...a: unknown[]) => Promise<unknown>)(p, ...rest);
  }) as typeof fs.readFile);
  try {
    for (const run of [() => add(store, 'x'), () => store.undo(), () => store.history(), () => store.jump('undo', 1)]) {
      await expect(run()).rejects.toMatchObject({ status: 503, message: '작업 기록을 읽지 못했습니다. 잠시 뒤 다시 시도하세요.' });
    }
  } finally {
    spy.mockRestore();
  }
  expect(await fs.readFile(storyFile(), 'utf8')).toBe(story);
  expect(await fs.readFile(historyFile(), 'utf8')).toBe(history);
  expect((await store.history()).undo).toHaveLength(3);
});

test('export keeps the given document with reason export', async () => {
  await add(store, 'a');
  const exported = await add(store, 'b');
  await add(store, 'c'); // 준비한 뒤 바뀌어도 내보낸 문서를 남긴다
  tick();
  await store.saveVersion('export', exported);
  const [v] = await store.versions();
  expect(v).toMatchObject({ reason: 'export', blocks: 2 });
  expect(texts(await store.version(v!.id))).toEqual(['b', 'a']);
});

test('restore keeps the current document, is one step, and one Ctrl+Z undoes it', async () => {
  await add(store, 'a');
  tick(11 * 60 * 1000);
  await add(store, 'b');
  const [vB] = await store.versions(); // 'a'만 있는 문서
  await store.recordExport('a.png');
  tick();
  const beforeRestore = await add(store, 'c');
  const rev = beforeRestore.rev;
  const vAt = new Date(vB!.at);
  tick();
  const restored = await store.restoreVersion(vB!.id);
  expect(texts(restored)).toEqual(['a']);
  expect(restored.rev).toBe(rev + 1);
  expect(restored.exports).toEqual(['a.png']); // 지금 문서의 것을 이어 간다
  const list = await store.versions();
  expect(list[0]).toMatchObject({ reason: 'restore', blocks: 3 });
  const h = await store.history();
  const hh = String(vAt.getHours()).padStart(2, '0');
  const mm = String(vAt.getMinutes()).padStart(2, '0');
  expect(h.undo[0]).toEqual({ label: `${vAt.getMonth() + 1}월 ${vAt.getDate()}일 ${hh}:${mm} 버전으로 되돌림`, at: now().toISOString() });
  expect(h.redo).toEqual([]);
  const undone = (await store.undo())!;
  expect(undone.blocks).toEqual(beforeRestore.blocks);
  expect(undone.rev).toBe(rev + 2);
});

test('unknown or broken version ids are refused with 404', async () => {
  await add(store, 'a');
  await add(store, 'b');
  const [v] = await store.versions();
  for (const id of ['nope', '..', '../story', '99991231T235959999Z']) {
    await expect(store.version(id)).rejects.toMatchObject({ status: 404, message: '버전을 찾을 수 없습니다' });
    await expect(store.restoreVersion(id)).rejects.toMatchObject({ status: 404 });
  }
  await fs.writeFile(path.join(versionsDir(roots.activityDir), `${v!.id}.json`), '{ broken');
  expect(await store.versions()).toEqual([]);
  await expect(store.version(v!.id)).rejects.toMatchObject({ status: 404 });
  const before = await fs.readFile(storyFile(), 'utf8');
  await expect(store.restoreVersion(v!.id)).rejects.toMatchObject({ status: 404 });
  expect(await fs.readFile(storyFile(), 'utf8')).toBe(before);
});

test('import keeps the current document, carries exports over, and one Ctrl+Z undoes it', async () => {
  await add(store, 'a');
  await store.recordExport('a.png');
  const current = await store.load();
  const incoming: Story = { ...emptyStory('다른 활동'), rev: 99, exports: ['다른.png'], blocks: [{ id: 'x', type: 'text', paragraphs: ['불러온 글'] }] };
  tick();
  const loaded = await store.importStory(incoming);
  expect(loaded).toEqual({ ...incoming, rev: current.rev + 1, exports: ['a.png'] });
  expect((await store.versions())[0]).toMatchObject({ reason: 'import', blocks: 1 });
  expect((await store.history()).undo[0]).toEqual({ label: '작업 파일 불러옴', at: now().toISOString() });
  const undone = (await store.undo())!;
  expect(undone.blocks).toEqual(current.blocks);
  expect(undone.title).toBe(current.title);
});

test('pruning keeps the newest 100 and deletes only version files', async () => {
  expect(VERSION_LIMIT).toBe(100);
  const dir = versionsDir(roots.activityDir);
  await fs.mkdir(dir, { recursive: true });
  const foreign = ['메모.txt', 'readme.json', '20000101T000000000Z.json.bak'];
  for (const f of foreign) await fs.writeFile(path.join(dir, f), 'not mine');
  for (let i = 0; i < 103; i++) {
    tick(11 * 60 * 1000);
    await add(store, `t${i}`);
  }
  const files = await versionFiles();
  const own = files.filter((f) => !foreign.includes(f));
  expect(own).toHaveLength(100);
  expect(files.filter((f) => foreign.includes(f)).sort()).toEqual([...foreign].sort());
  const list = await store.versions();
  expect(list).toHaveLength(100);
  expect(list[0]!.blocks).toBe(102);
  expect(list.at(-1)!.blocks).toBe(3); // 처음 세 개(0, 1, 2블록)는 지웠다
  expect(files.filter((f) => f.endsWith('.tmp'))).toEqual([]);
}, 60_000);

test('a command while a version is being written loses nothing', async () => {
  await add(store, 'a');
  tick(11 * 60 * 1000);
  await Promise.all([add(store, 'b'), store.saveVersion('export'), add(store, 'c'), store.restoreVersion((await store.versions())[0]!.id)]);
  const s = await store.load();
  expect(s.rev).toBe(4);
  const h = await store.history();
  expect(h.undo.map((x) => x.label)).toEqual([expect.stringMatching(/버전으로 되돌림$/), '글 넣음', '글 넣음', '글 넣음']);
});

// ---------- 문서 버전 2 ----------

const photo = (id: string, extra: object = {}) => ({ id, src: { root: 'activity', path: `${id}.jpg` }, focus: { x: 0.5, y: 0.5 }, labels: [], ...extra });
const v2 = (): Story => ({
  version: 2, rev: 3, title: '둘', width: 1200, exports: [],
  blocks: [{ id: 'p', type: 'photos', layout: 'row', items: [
    photo('a', { box: { x: 0, y: 0, w: 600, h: 400 } }), photo('b', { box: { x: 600, y: 0, w: 600, h: 400 } }),
  ] }],
} as Story);
const writeStoryFile = async (s: unknown) => {
  await fs.mkdir(toolDir(roots.activityDir), { recursive: true });
  await fs.writeFile(storyFile(), JSON.stringify(s, null, 2));
};
const boxes = (s: Story) => (s.blocks[0] as PhotosBlock).items.map((i) => i.box);
const WANT = [{ x: 0, y: 0, w: 600, h: 400 }, { x: 600, y: 0, w: 600, h: 400 }];

test('a version-2 story survives the history file, a version file and a work file', async () => {
  await writeStoryFile(v2());
  await store.apply({ type: 'setTitleText', title: '새 제목' });
  const back = await store.undo();
  expect(back!.version).toBe(2);
  expect(boxes(back!)).toEqual(WANT);
  await store.saveVersion('auto');
  const [v] = await store.versions();
  expect(boxes(await store.version(v!.id))).toEqual(WANT);
  const file = await writeWorkFile(roots, store, '왕복', false, now);
  const raw = JSON.parse(await fs.readFile(file, 'utf8'));
  expect(raw.version).toBe(1);
  expect(raw.story.version).toBe(2);
  expect(parseWorkFile(JSON.stringify(raw), roots).story.version).toBe(2);
});

test('restoring a version-1 snapshot over a version-2 story writes version 1, and undo brings version 2 back', async () => {
  await add(store, 'a'); // 버전 1 문서
  tick(11 * 60 * 1000);
  await store.saveVersion('auto');
  const [v1] = await store.versions();
  const cur = await store.load();
  await writeStoryFile({ ...v2(), rev: cur.rev, blocks: [...cur.blocks, ...v2().blocks] });
  const restored = await store.restoreVersion(v1!.id);
  expect(restored.version).toBe(1);
  expect(JSON.parse(await fs.readFile(storyFile(), 'utf8')).version).toBe(1);
  const undone = (await store.undo())!;
  expect(undone.version).toBe(2);
  expect(JSON.parse(await fs.readFile(storyFile(), 'utf8')).version).toBe(2);
  const redone = (await store.redo())!;
  expect(redone.version).toBe(1);
});

test('undo writes the version of the snapshot content even when the snapshot says otherwise', async () => {
  await writeStoryFile(v2());
  await store.apply({ type: 'setTitleText', title: 'x' });
  const h = JSON.parse(await fs.readFile(historyFile(), 'utf8'));
  h.undo[0].story.version = 1; // 손으로 고친 기록
  await fs.writeFile(historyFile(), JSON.stringify(h));
  const back = (await store.undo())!;
  expect(back.version).toBe(2);
  expect(JSON.parse(await fs.readFile(storyFile(), 'utf8')).version).toBe(2);
});

test('recovering a broken story from history writes the computed version', async () => {
  await writeStoryFile(v2());
  await store.apply({ type: 'setTitleText', title: 'x' });
  const h = JSON.parse(await fs.readFile(historyFile(), 'utf8'));
  h.undo[0].story.version = 1;
  await fs.writeFile(historyFile(), JSON.stringify(h));
  await fs.writeFile(storyFile(), '{ broken');
  const got = await store.load();
  expect(got.version).toBe(2);
  expect(JSON.parse(await fs.readFile(storyFile(), 'utf8')).version).toBe(2);
});

test('importing a story whose version does not match its content writes the computed version', async () => {
  const doc = { ...emptyStory('t'), version: 1 as const, blocks: [{ id: 'p', type: 'photos', layout: 'row', items: [photo('a', { zoom: 2 })] }] } as Story;
  const got = await store.importStory(doc);
  expect(got.version).toBe(2);
  expect(JSON.parse(await fs.readFile(storyFile(), 'utf8')).version).toBe(2);
});

// ---------- 사진 자리(setItemBox) ----------

const insertThree = () => store.apply({
  type: 'insertPhotos', at: 0,
  photos: ['a', 'b', 'c'].map((k) => ({ src: { root: 'activity' as const, path: `${k}.jpg` }, takenAt: null, aspect: 0.5 })),
});
const bundleOf = (s: Story) => s.blocks[0] as PhotosBlock;
const aspectsOf = (s: Story) => Object.fromEntries(bundleOf(s).items.map((i) => [i.id, 0.5]));

test('undo of the first touch gives back a version-1 story with no box; redo brings the boxes back; the history file keeps them', async () => {
  const inserted = await insertThree();
  const p = bundleOf(inserted);
  tick();
  const touched = await store.apply({ type: 'setItemBox', blockId: p.id, itemId: p.items[1]!.id, box: { x: 400, y: 300, w: 400, h: 800 }, aspects: aspectsOf(inserted) });
  const frozen = [{ x: 0, y: 0, w: 400, h: 800 }, { x: 400, y: 300, w: 400, h: 800 }, { x: 800, y: 0, w: 400, h: 800 }];
  expect(boxes(touched)).toEqual(frozen);
  expect(touched.version).toBe(2);

  const back = (await store.undo())!;
  expect(back.version).toBe(1);
  expect(back.blocks).toEqual(inserted.blocks);
  expect(bundleOf(back).items.some((i) => 'box' in i)).toBe(false);
  expect(JSON.parse(await fs.readFile(storyFile(), 'utf8')).version).toBe(1);
  const afterUndo = JSON.parse(await fs.readFile(historyFile(), 'utf8')) as { redo: { story: Story }[] };
  expect(afterUndo.redo.at(-1)!.story.version).toBe(2);
  expect(boxes(afterUndo.redo.at(-1)!.story)).toEqual(frozen);

  const again = (await store.redo())!;
  expect(again.version).toBe(2);
  expect(boxes(again)).toEqual(frozen);
  const afterRedo = JSON.parse(await fs.readFile(historyFile(), 'utf8')) as { undo: { story: Story }[] };
  expect(afterRedo.undo.at(-1)!.story.version).toBe(1);

  const fresh = new StoryStore(roots, { now }); // 파일만 읽는 새 저장소
  expect(boxes(await fresh.load())).toEqual(frozen);
  expect(boxes((await fresh.undo())!)).toEqual([undefined, undefined, undefined]);
  expect(boxes((await fresh.redo())!)).toEqual(frozen);
});

test('after 11 moves the template state is out of undo; the template button brings it back', async () => {
  const inserted = await insertThree();
  const p = bundleOf(inserted);
  const b = p.items[1]!.id;
  // 화면처럼 늘 aspects를 싣는다. 쓰이는 것은 첫 번뿐이다(그 뒤로는 직접 놓은 묶음이다).
  for (let k = 1; k <= 11; k++) {
    tick();
    await store.apply({ type: 'setItemBox', blockId: p.id, itemId: b, box: { x: 400, y: 10 * k, w: 400, h: 800 }, aspects: aspectsOf(inserted) });
  }
  expect((await store.history()).undo).toHaveLength(10);
  for (let i = 0; i < 10; i++) expect(await store.undo()).not.toBeNull();
  const oldest = await store.load();
  expect(bundleOf(oldest).items.find((i) => i.id === b)!.box!.y).toBe(10);
  expect(bundleOf(oldest).items.every((i) => i.box !== undefined)).toBe(true);
  expect(oldest.version).toBe(2);
  expect(await store.undo()).toBeNull();
  // 템플릿 단추: 템플릿 상태로 돌아가는 길은 이것이다
  const reset = await store.apply({ type: 'setLayout', blockId: p.id, layout: 'row' });
  expect(bundleOf(reset).items.some((i) => i.box !== undefined)).toBe(false);
  expect(reset.version).toBe(1);
});

test('setLayout on a free bundle, then undo: every box and the order of items are exactly as before', async () => {
  const inserted = await insertThree();
  const p = bundleOf(inserted);
  tick();
  // a를 맨 아래로 내려 items 순서([a, b, c])와 보이는 순서([b, c, a])가 달라지게 한다
  const moved = await store.apply({ type: 'setItemBox', blockId: p.id, itemId: p.items[0]!.id, box: { x: 0, y: 900, w: 400, h: 800 }, aspects: aspectsOf(inserted) });
  tick();
  const reset = await store.apply({ type: 'setLayout', blockId: p.id, layout: 'grid' });
  expect(bundleOf(reset).items.map((i) => i.id)).toEqual([p.items[1]!.id, p.items[2]!.id, p.items[0]!.id]);
  expect(bundleOf(reset).items.some((i) => i.box)).toBe(false);
  const back = (await store.undo())!;
  expect(bundleOf(back)).toEqual(bundleOf(moved));
  expect(bundleOf(back).items.map((i) => i.id)).toEqual([p.items[0]!.id, p.items[1]!.id, p.items[2]!.id]);
  expect(bundleOf(back).items.map((i) => i.box)).toEqual(bundleOf(moved).items.map((i) => i.box));
});

test('a story file with version 4 is refused and nothing is written', async () => {
  await writeStoryFile({ ...v2(), version: 4 });
  const before = (await fs.readdir(toolDir(roots.activityDir))).sort();
  await expect(store.load()).rejects.toThrow(StoryVersionError);
  await expect(store.apply({ type: 'setTitleText', title: 'x' })).rejects.toThrow(StoryVersionError);
  expect((await fs.readdir(toolDir(roots.activityDir))).sort()).toEqual(before);
});
