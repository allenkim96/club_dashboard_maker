import fs from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import sharp from 'sharp';
import exifr from 'exifr';
import { isNewerDocument, StoryStore, StoryVersionError, HISTORY_LIMIT } from '../../src/core/store';
import { toolDir, type Roots } from '../../src/core/paths';
import { makeClub } from '../helpers/fixtures';

let roots: Roots;
let cleanup: () => Promise<void>;
let store: StoryStore;
const storyFile = () => path.join(toolDir(roots.activityDir), 'story.json');
const add = (s: StoryStore, text: string, at = 0) => s.apply({ type: 'insertText', at, text });

beforeEach(async () => {
  ({ roots, cleanup } = await makeClub());
  store = new StoryStore(roots);
});
afterEach(async () => { await cleanup(); });

test('load on fresh activity returns empty story named after folder', async () => {
  expect((await store.load()).title).toBe('20260524 베르힐 영종 CC');
  await expect(fs.access(storyFile())).rejects.toThrow();
  expect(await store.rev()).toBe(0);
});

test('apply persists readable JSON and bumps rev', async () => {
  const s = await store.apply({ type: 'insertText', at: 0, text: '안녕' });
  expect(s.rev).toBe(1);
  const raw = await fs.readFile(storyFile(), 'utf8');
  expect(raw).toContain('\n  "blocks"');
  expect(JSON.parse(raw)).toEqual(s);
  expect(await store.rev()).toBe(1);
});

test('undo then redo round-trips', async () => {
  await add(store, 'a');
  const two = await add(store, 'b', 1);
  expect(two.blocks).toHaveLength(2);
  const undone = (await store.undo())!;
  expect(undone.blocks).toHaveLength(1);
  expect(undone.rev).toBe(3);
  const redone = (await store.redo())!;
  expect(redone.blocks).toHaveLength(2);
  expect(redone.blocks).toEqual(two.blocks);
  expect(redone.rev).toBe(4);
  expect(await store.redo()).toBeNull();
});

test('undo with nothing returns null', async () => {
  expect(await store.undo()).toBeNull();
  expect(await store.redo()).toBeNull();
});

test('apply after undo clears redo', async () => {
  await add(store, 'a');
  await add(store, 'b', 1);
  await store.undo();
  await add(store, 'c', 1);
  expect(await store.redo()).toBeNull();
});

test('history is capped at HISTORY_LIMIT', async () => {
  for (let i = 0; i < HISTORY_LIMIT + 5; i++) await add(store, `t${i}`);
  for (let i = 0; i < HISTORY_LIMIT; i++) expect(await store.undo()).not.toBeNull();
  expect(await store.undo()).toBeNull();
}, 30_000); // 100번 넘게 파일을 다시 쓴다: 느린 디스크에서도 끝나도록

test('a second store on the same folder sees the change and can undo it', async () => {
  await add(store, 'a');
  const other = new StoryStore(roots);
  expect((await other.load()).blocks).toHaveLength(1);
  expect((await other.undo())!.blocks).toHaveLength(0);
  expect((await store.load()).blocks).toHaveLength(0);
  expect((await store.redo())!.blocks).toHaveLength(1);
});

test('recovers from corrupt file using last history entry', async () => {
  await add(store, 'a');
  await add(store, 'b', 1);
  await fs.writeFile(storyFile(), '{ "version": 1, "blo');
  const s = await store.load();
  expect(s.blocks).toHaveLength(1);
  expect(s.rev).toBe(3); // history.rev (2) + 1
  const copies = await corruptCopies();
  expect(copies).toHaveLength(1);
  expect(copies[0]).toMatch(/^story\.corrupt-\d{8}-\d{6}\.json$/);
  expect(await fs.readFile(path.join(toolDir(roots.activityDir), copies[0]!), 'utf8')).toBe('{ "version": 1, "blo');
  expect(JSON.parse(await fs.readFile(storyFile(), 'utf8'))).toEqual(s);
});

const corruptCopies = async () => (await fs.readdir(toolDir(roots.activityDir))).filter((n) => n.startsWith('story.corrupt')).sort();

test('corrupt copies are kept with a time stamp, and the same content is saved once', async () => {
  const day = (d: Date) => `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  const started = day(new Date());
  await fs.mkdir(toolDir(roots.activityDir), { recursive: true });
  await fs.writeFile(storyFile(), 'broken one');
  await store.load();
  await store.load(); // 기록이 없어 그대로 깨진 채다: 다시 읽어도 같은 사본을 또 만들지 않는다
  expect(await corruptCopies()).toHaveLength(1);
  await fs.writeFile(storyFile(), 'broken two');
  await store.load();
  const copies = await corruptCopies();
  expect(copies).toHaveLength(2);
  const contents = await Promise.all(copies.map((n) => fs.readFile(path.join(toolDir(roots.activityDir), n), 'utf8')));
  expect(contents.sort()).toEqual(['broken one', 'broken two']);
  const days = [started, day(new Date())];
  expect(copies.every((n) => days.some((d) => n.startsWith(`story.corrupt-${d}-`)))).toBe(true);
});

const NEWER = '이 문서는 더 새로운 도구로 만든 것입니다. 도구를 업데이트한 뒤 다시 여세요.';

test.each([
  ['a later version', { version: 5, rev: 5, title: 't', width: 1200, blocks: [], exports: [] }],
  ['an unknown block type', { version: 1, rev: 5, title: 't', width: 1200, blocks: [{ id: 'v1', type: 'video', clip: 'a.mp4' }], exports: [] }],
])('a story.json from a newer tool (%s) is refused, not recovered, and nothing is written', async (_name, doc) => {
  await add(store, 'a'); // 기록이 있다: 예전에는 여기서 "복구"해 새 문서를 덮어썼다
  const raw = JSON.stringify(doc, null, 2);
  await fs.writeFile(storyFile(), raw);
  const before = await fs.readdir(toolDir(roots.activityDir));
  const history = await fs.readFile(path.join(toolDir(roots.activityDir), 'story.history.json'), 'utf8');
  await expect(store.load()).rejects.toThrow(StoryVersionError);
  await expect(store.load()).rejects.toThrow(NEWER);
  await expect(store.rev()).rejects.toThrow(StoryVersionError);
  await expect(add(store, 'b')).rejects.toThrow(StoryVersionError);
  await expect(store.undo()).rejects.toThrow(StoryVersionError);
  await expect(store.redo()).rejects.toThrow(StoryVersionError);
  await expect(store.recordExport('x.png')).rejects.toThrow(StoryVersionError);
  expect(await fs.readFile(storyFile(), 'utf8')).toBe(raw);
  expect(await fs.readFile(path.join(toolDir(roots.activityDir), 'story.history.json'), 'utf8')).toBe(history);
  expect(await fs.readdir(toolDir(roots.activityDir))).toEqual(before);
});

test('version 5 문서는 새 문서, version 3과 4는 아니다', () => {
  expect(isNewerDocument({ version: 3, blocks: [] })).toBe(false);
  expect(isNewerDocument({ version: 3, blocks: [{ id: 'x', type: 'blank', want: 'photos', layout: 'circles', hint: '' }] })).toBe(false);
  expect(isNewerDocument({ version: 4, blocks: [] })).toBe(false);
  expect(isNewerDocument({ version: 5, blocks: [] })).toBe(true);
});

test('a version 3 story (a bundle of five, a face-card bundle) loads and is written back as version 3', async () => {
  const item = (id: string) => ({ id, src: { root: 'activity', path: `${id}.jpg` }, focus: { x: 0.5, y: 0.5 }, labels: [] });
  const doc = {
    version: 3, rev: 2, title: 't', width: 1200, exports: [],
    blocks: [
      { id: 'p5', type: 'photos', layout: 'auto', items: ['a', 'b', 'c', 'd', 'e'].map(item) },
      { id: 'pc', type: 'photos', layout: 'circles', items: ['f', 'g', 'h'].map(item) },
    ],
  };
  await fs.mkdir(toolDir(roots.activityDir), { recursive: true });
  await fs.writeFile(storyFile(), JSON.stringify(doc, null, 2));
  expect(await store.load()).toEqual(doc);
  const changed = await store.apply({ type: 'setTitleText', title: '새 제목' });
  expect(changed.version).toBe(3);
  expect(JSON.parse(await fs.readFile(storyFile(), 'utf8')).version).toBe(3);
});

test('a story with a sequence block loads; a block type this tool does not know is still refused', async () => {
  const cutRef = (f: number) => ({ root: 'activity', path: `등록/_도구/컷/스윙 1-abc123-f${String(f).padStart(5, '0')}.jpg` });
  const sequence = {
    id: 's1', type: 'sequence', video: { root: 'activity', path: '영상/스윙 1.mp4' },
    cuts: [10, 20, 30, 40, 50].map((f, i) => ({ id: `c${i}`, src: cutRef(f), t: Math.round((f / 30) * 1000) / 1000 })),
    title: { text: '1조 스윙', color: 'auto', size: 34 },
  };
  const doc = { version: 1, rev: 3, title: 't', width: 1200, blocks: [{ id: 't1', type: 'text', paragraphs: ['안녕'] }, sequence], exports: [] };
  await fs.mkdir(toolDir(roots.activityDir), { recursive: true });
  await fs.writeFile(storyFile(), JSON.stringify(doc, null, 2));
  expect(await store.load()).toEqual(doc);

  // 저장 → 되돌리기 → 다시 하기를 거쳐도 연속 컷 블록은 그대로다. 문서 version은 1이다.
  const changed = await store.apply({ type: 'setTitle', blockId: 's1', title: { text: '바뀐 제목', color: '#FFFFFF', size: 40 } });
  expect(changed.version).toBe(1);
  expect(JSON.parse(await fs.readFile(storyFile(), 'utf8'))).toEqual(changed);
  const undone = (await store.undo())!;
  expect(undone.blocks).toEqual(doc.blocks);
  expect(undone.version).toBe(1);
  expect((await store.redo())!.blocks).toEqual(changed.blocks);
  expect((await new StoryStore(roots).load()).blocks).toEqual(changed.blocks);

  // 이 도구가 모르는 블록 종류(예: 재생되는 영상)는 여전히 열지 않는다.
  const unknown = { ...doc, blocks: [...doc.blocks, { id: 'v1', type: 'video', video: sequence.video }] };
  const raw = JSON.stringify(unknown, null, 2);
  await fs.writeFile(storyFile(), raw);
  await expect(store.load()).rejects.toThrow(StoryVersionError);
  expect(await fs.readFile(storyFile(), 'utf8')).toBe(raw);
});

const gifBlock = (id: string, from: number, to: number, speed: 1 | 0.5) => ({
  id, type: 'gif' as const, video: { root: 'activity' as const, path: '영상/스윙 1.mp4' }, from, to, speed,
  src: { root: 'activity' as const, path: `등록/_도구/움짤/스윙 1-abc123-f${String(from).padStart(5, '0')}-${String(to).padStart(5, '0')}-${speed === 1 ? 'x1' : 'x05'}.gif` },
  width: 360, height: 640, bytes: 2_345_678,
});

test('a story with a gif block survives save, undo, redo and reload', async () => {
  await add(store, '위 글');
  const inserted = await store.apply({ type: 'insertGif', at: 1, gif: (({ id: _id, type: _type, ...rest }) => rest)(gifBlock('x', 20, 49, 1)) });
  const gifId = inserted.blocks[1]!.id;
  expect(inserted.version).toBe(1);
  expect(inserted.blocks[1]).toEqual({ ...gifBlock(gifId, 20, 49, 1) });
  const raw = await fs.readFile(storyFile(), 'utf8');
  expect(raw).toContain('\n      "type": "gif"');
  expect(JSON.parse(raw)).toEqual(inserted);

  const changed = await store.apply({ type: 'setGifRange', blockId: gifId, gif: (({ id: _id, type: _type, ...rest }) => rest)(gifBlock('x', 30, 89, 0.5)) });
  expect(changed.blocks[1]).toEqual(gifBlock(gifId, 30, 89, 0.5));
  expect((await store.undo())!.blocks).toEqual(inserted.blocks);
  expect((await store.redo())!.blocks).toEqual(changed.blocks);
  expect((await new StoryStore(roots).load()).blocks).toEqual(changed.blocks);
  const moved = await store.apply({ type: 'moveBlock', blockId: gifId, to: 0 });
  expect(moved.blocks.map((b) => b.type)).toEqual(['gif', 'text']);
  expect((await new StoryStore(roots).load())).toEqual(moved);
  expect(await corruptCopies()).toEqual([]);
});

test('a document saved before gif blocks loads unchanged', async () => {
  const cutRef = (f: number) => ({ root: 'activity', path: `등록/_도구/컷/스윙 1-abc123-f${String(f).padStart(5, '0')}.jpg` });
  const old = {
    version: 1, rev: 4, title: 't', width: 1200, exports: ['t.png'],
    blocks: [
      { id: 'p1', type: 'photos', layout: 'auto', items: [{ id: 'i1', src: { root: 'activity', path: 'a.jpg' }, focus: { x: 0.5, y: 0.5 }, labels: [] }] },
      { id: 's1', type: 'sequence', video: { root: 'activity', path: '영상/스윙 1.mp4' }, cuts: [10, 20, 30, 40].map((f, i) => ({ id: `c${i}`, src: cutRef(f), t: f / 30 })) },
      { id: 't1', type: 'text', paragraphs: ['안녕'] },
      { id: 'l1', type: 'logo' },
    ],
  };
  const raw = JSON.stringify(old, null, 2);
  await fs.mkdir(toolDir(roots.activityDir), { recursive: true });
  await fs.writeFile(storyFile(), raw);
  expect(await store.load()).toEqual(old);
  expect(await fs.readFile(storyFile(), 'utf8')).toBe(raw);
  expect(await corruptCopies()).toEqual([]);
});

test('a story saved before sequence blocks existed loads unchanged', async () => {
  const old = {
    version: 1, rev: 2, title: 't', width: 1200, exports: ['a.png'],
    blocks: [
      { id: 'p1', type: 'photos', layout: 'auto', items: [{ id: 'i1', src: { root: 'activity', path: 'a.jpg' }, focus: { x: 0.5, y: 0.5 }, labels: [] }], title: { text: '제목', color: 'auto', size: 34 } },
      { id: 't1', type: 'text', paragraphs: ['안녕'] },
      { id: 'l1', type: 'logo' },
    ],
  };
  const raw = JSON.stringify(old, null, 2);
  await fs.mkdir(toolDir(roots.activityDir), { recursive: true });
  await fs.writeFile(storyFile(), raw);
  expect(await store.load()).toEqual(old);
  expect(await fs.readFile(storyFile(), 'utf8')).toBe(raw);
});

test('a story.json that is JSON but broken in a known shape is still recovered', async () => {
  await add(store, 'a');
  await add(store, 'b', 1);
  await fs.writeFile(storyFile(), JSON.stringify({ version: 1, rev: 2, title: 't', width: 1200, blocks: [{ id: 'x', type: 'text' }], exports: [] }));
  const s = await store.load();
  expect(s.blocks).toHaveLength(1);
  expect(await corruptCopies()).toHaveLength(1);
});

test('corrupt file with no history writes nothing and returns empty story', async () => {
  await fs.mkdir(toolDir(roots.activityDir), { recursive: true });
  await fs.writeFile(storyFile(), 'not json');
  const s = await new StoryStore(roots).load();
  expect(s.blocks).toHaveLength(0);
  expect(s.title).toBe('20260524 베르힐 영종 CC');
  expect(await fs.readFile(storyFile(), 'utf8')).toBe('not json');
});

test('recordExport adds the name once without touching rev or history', async () => {
  await add(store, 'a');
  const s = await store.recordExport('긴 이미지.png');
  expect(s.exports).toEqual(['긴 이미지.png']);
  expect(s.rev).toBe(1);
  await store.recordExport('긴 이미지.png');
  expect((await store.load()).exports).toEqual(['긴 이미지.png']);
  const undone = (await store.undo())!;
  expect(undone.blocks).toHaveLength(0);
  expect(undone.exports).toEqual(['긴 이미지.png']);
});

test('concurrent applies on one store do not interleave', async () => {
  await Promise.all([add(store, 'a'), add(store, 'b'), add(store, 'c')]);
  const s = await store.load();
  expect(s.blocks).toHaveLength(3);
  expect(s.rev).toBe(3);
  expect(new Set(s.blocks.map(b => b.id)).size).toBe(3);
});

test('failed command leaves file untouched', async () => {
  await add(store, 'a');
  const before = await fs.readFile(storyFile(), 'utf8');
  await expect(store.apply({ type: 'removeBlock', blockId: 'nope' })).rejects.toThrow('블록을 찾을 수 없습니다');
  expect(await fs.readFile(storyFile(), 'utf8')).toBe(before);
  expect(await store.rev()).toBe(1);
  expect(await store.undo()).not.toBeNull();
  expect((await store.load()).blocks).toHaveLength(0);
});

test('never writes outside tool dir', async () => {
  const before = await fs.readdir(roots.activityDir);
  await add(store, 'a');
  await store.undo();
  await store.recordExport('x.png');
  const after = await fs.readdir(roots.activityDir);
  expect(after.filter(n => !before.includes(n))).toEqual(['등록']);
  expect(await fs.readdir(path.join(roots.activityDir, '등록'))).toEqual(['_도구']);
  expect((await fs.readdir(toolDir(roots.activityDir))).filter(n => n.endsWith('.tmp'))).toEqual([]);
});

test('makeClub fixture photos: format, size, exif orientation, taken time, mtime', async () => {
  const club = await makeClub({
    photos: [
      { name: 'a.jpg', width: 40, height: 20, color: '#ff0000', exifOrientation: 6, takenAt: new Date(2026, 4, 24, 9, 30, 15), mtime: new Date(2020, 0, 2, 3, 4, 5) },
      { name: 'b.png', width: 10, height: 30, color: 'blue' },
      { name: 'c.gif', width: 12, height: 12, color: '#00ff00' },
    ],
  });
  try {
    const dir = club.roots.activityDir;
    expect(path.basename(dir)).toBe('20260524 베르힐 영종 CC');
    expect(path.basename(path.dirname(dir))).toBe('300야드 동호회');
    expect(dir).toContain('내 드라이브 테스트 ');
    const a = await sharp(path.join(dir, 'a.jpg')).metadata();
    expect([a.format, a.width, a.height, a.orientation]).toEqual(['jpeg', 40, 20, 6]);
    const tags = await exifr.parse(path.join(dir, 'a.jpg'));
    expect((tags.DateTimeOriginal as Date).getTime()).toBe(new Date(2026, 4, 24, 9, 30, 15).getTime());
    expect((await fs.stat(path.join(dir, 'a.jpg'))).mtime.getTime()).toBe(new Date(2020, 0, 2, 3, 4, 5).getTime());
    expect((await sharp(path.join(dir, 'b.png')).metadata()).format).toBe('png');
    expect((await sharp(path.join(dir, 'c.gif')).metadata()).format).toBe('gif');
    await expect(fs.access(path.join(dir, '등록'))).rejects.toThrow();
  } finally {
    await club.cleanup();
  }
});

test('recovery rev is higher than any rev written before', async () => {
  for (let i = 0; i < 4; i++) await add(store, `t${i}`);
  await store.undo();
  await store.undo();
  const written = await store.rev();
  expect(written).toBe(6);
  await fs.writeFile(storyFile(), '{ broken');
  const first = await store.load();
  expect(first.rev).toBeGreaterThan(written);
  await fs.writeFile(storyFile(), '{ broken again');
  const second = await store.load();
  expect(second.rev).toBeGreaterThan(first.rev);
});

test('recovery keeps exports recorded after the snapshot', async () => {
  await add(store, 'a');
  await store.recordExport('a.png');
  await add(store, 'b', 1);
  await store.recordExport('b.png');
  await fs.writeFile(storyFile(), '{ broken');
  const s = await store.load();
  expect(s.blocks).toHaveLength(1);
  expect(s.exports).toEqual(['a.png', 'b.png']);
});

test('a version 4 story (a note box) is saved and read back', async () => {
  const note = { id: 'n1', text: '글', box: { x: 0, y: 0, w: 300, h: 48 }, size: 30, color: '#111111', align: 'left' as const };
  const doc = {
    version: 4, rev: 0, title: 't', width: 1200, exports: [],
    blocks: [{ id: 'p', type: 'photos', layout: 'auto', items: [{ id: 'i1', src: { root: 'activity', path: 'i1.jpg' }, focus: { x: 0.5, y: 0.5 }, labels: [] }], notes: [note] }],
  };
  await add(store, 'a'); // 작업 폴더를 만든다
  await fs.writeFile(storyFile(), JSON.stringify(doc, null, 2));
  const loaded = await store.load();
  expect(loaded.version).toBe(4);
  expect((loaded.blocks[0] as { notes: unknown[] }).notes).toEqual([note]);
});
