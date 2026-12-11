import fs from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import sharp from 'sharp';
import exifr from 'exifr';
import { StoryStore, HISTORY_LIMIT } from '../../src/core/store';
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
});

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
  expect(await fs.readdir(toolDir(roots.activityDir))).toContain('story.corrupt.json');
  expect(await fs.readFile(path.join(toolDir(roots.activityDir), 'story.corrupt.json'), 'utf8')).toBe('{ "version": 1, "blo');
  expect(JSON.parse(await fs.readFile(storyFile(), 'utf8'))).toEqual(s);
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
