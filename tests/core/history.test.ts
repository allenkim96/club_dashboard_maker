import fs from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { RefusedError } from '../../src/core/errors';
import { toolDir, versionsDir, type Roots } from '../../src/core/paths';
import { HISTORY_LIMIT, StoryStore, VERSION_INTERVAL_MS, VERSION_LIMIT } from '../../src/core/store';
import { emptyStory, type Story } from '../../src/core/types';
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
  let list = await store.versions();
  expect(list).toHaveLength(1);
  expect(list[0]).toMatchObject({ reason: 'auto', at: now().toISOString(), blocks: 0, photos: 0 });

  tick(5 * 60 * 1000);
  await add(store, 'b');
  expect(await store.versions()).toHaveLength(1); // 10분이 안 지났다

  tick(5 * 60 * 1000 + 1);
  await add(store, 'c');
  list = await store.versions();
  expect(list).toHaveLength(2);
  expect(list[0]).toMatchObject({ reason: 'auto', at: now().toISOString(), blocks: 2 }); // 새것부터, c를 넣기 전
  expect(texts(await store.version(list[0]!.id))).toEqual(['b', 'a']);
  expect(list[0]!.id > list[1]!.id).toBe(true);
  for (const v of list) expect(v.id).toMatch(/^[0-9A-Za-z-]+$/);
});

test('a failed command keeps no version', async () => {
  await expect(store.apply({ type: 'removeBlock', blockId: 'nope' })).rejects.toThrow();
  expect(await store.versions()).toEqual([]);
});

test('the same content (rev and exports aside) is not kept twice', async () => {
  await add(store, 'a');
  await store.undo();
  tick(11 * 60 * 1000);
  await add(store, 'b'); // 지금 문서(빈 문서, rev만 다름)는 마지막 버전과 같다
  expect(await store.versions()).toHaveLength(1);
  await store.recordExport('x.png');
  await store.saveVersion('export');
  expect((await store.versions()).map((v) => v.reason)).toEqual(['export', 'auto']);
  tick();
  await store.recordExport('y.png');
  await store.saveVersion('export'); // exports만 다르다
  expect(await store.versions()).toHaveLength(2);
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
