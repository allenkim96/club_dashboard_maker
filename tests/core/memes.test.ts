import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { afterEach, expect, test } from 'vitest';
import { RefusedError } from '../../src/core/errors';
import { describeMeme, listAssets } from '../../src/core/library';
import {
  libraryMemePath, listLibrary, MEME_GONE, MEME_MAX_BYTES, MEME_NAME_BAD, MEME_NOT_IMAGE, MEME_TOO_BIG, memeStem,
  placeFromLibrary, removeLibraryMeme, renameLibraryMeme, saveMeme,
} from '../../src/core/memes';
import { memeLibraryDir, memesDir } from '../../src/core/paths';
import { makeClub } from '../helpers/fixtures';

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
  await fs.rm(memeLibraryDir(), { recursive: true, force: true });
});
async function activity() {
  const c = await makeClub();
  cleanups.push(c.cleanup);
  return c.roots.activityDir;
}
const png = (r: number, w = 8, h = 6) =>
  sharp({ create: { width: w, height: h, channels: 3, background: { r, g: 10, b: 20 } } }).png().toBuffer();
const files = async (dir: string) => (await fs.readdir(memesDir(dir))).sort();
const refusal = async (p: Promise<unknown>) => {
  const e = await p.then(() => null, (x: unknown) => x);
  expect(e).toBeInstanceOf(RefusedError);
  return e as RefusedError;
};

test('saves into the activity and the library, bytes untouched', async () => {
  const dir = await activity();
  const buf = await png(1);
  const { meme, rel } = await saveMeme(buf, '무한도전 좌절', dir);
  expect(rel).toBe('등록/_도구/짤/무한도전 좌절.png');
  expect(await fs.readFile(path.join(dir, ...rel!.split('/')))).toEqual(buf);
  expect(await listLibrary()).toEqual([meme]);
  expect(meme).toMatchObject({ name: '무한도전 좌절', width: 8, height: 6, bytes: buf.length });
  expect(await fs.readFile(await libraryMemePath(meme.id))).toEqual(buf);
});

test('the same picture again keeps the file, the line and its name; only usedAt rises', async () => {
  const dir = await activity();
  const buf = await png(2);
  const a = await saveMeme(buf, '무한도전 좌절', dir, () => 100);
  const b = await saveMeme(buf, '다른 이름', dir, () => 200);
  expect(b.rel).toBe(a.rel);
  expect(await files(dir)).toHaveLength(1);
  const lib = await listLibrary();
  expect(lib).toHaveLength(1);
  expect(lib[0]).toMatchObject({ name: '무한도전 좌절', addedAt: 100, usedAt: 200 });
});

test('a different picture with the same name gets (2)', async () => {
  const dir = await activity();
  await saveMeme(await png(3), '무한도전 좌절', dir);
  const b = await saveMeme(await png(4), '무한도전 좌절', dir);
  expect(b.rel).toBe('등록/_도구/짤/무한도전 좌절 (2).png');
});

test('names are cleaned', async () => {
  const dir = await activity();
  expect(memeStem('a/b:c?')).toBe('a_b_c_');
  expect(memeStem('  좌절  ')).toBe('좌절');
  // 점으로 시작하는 이름은 숨은 파일이 되어 자료 목록에 보이지 않는다: 앞의 점과 공백을 뗀다.
  expect(memeStem('.a')).toBe('a');
  expect(memeStem('...')).toBe('짤');
  expect(memeStem('.NET 짤')).toBe('NET 짤');
  expect(memeStem(' . .con')).toBe('con_');
  const out: string[] = [];
  let r = 10;
  for (const n of ['con', 'a/b:c?', '', '가'.repeat(200), '.NET 짤']) out.push((await saveMeme(await png(r++), n, dir)).rel!);
  expect(out).toEqual([
    '등록/_도구/짤/con_.png', '등록/_도구/짤/a_b_c_.png', '등록/_도구/짤/짤.png', `등록/_도구/짤/${'가'.repeat(120)}.png`,
    '등록/_도구/짤/NET 짤.png',
  ]);
  expect(await describeMeme(dir, '등록/_도구/짤/NET 짤.png')).toMatchObject({ kind: 'meme', name: 'NET 짤.png' });
});

test('no activity: library only', async () => {
  const { meme, rel } = await saveMeme(await png(5), 'x', null);
  expect(rel).toBeNull();
  expect(await listLibrary()).toEqual([meme]);
});

test('refuses non-PNG, garbage and too big (before reading the picture)', async () => {
  const dir = await activity();
  const jpeg = await sharp({ create: { width: 4, height: 4, channels: 3, background: '#fff' } }).jpeg().toBuffer();
  for (const bad of [jpeg, Buffer.from('not a picture')]) {
    const e = await refusal(saveMeme(bad, 'x', dir));
    expect([e.status, e.message]).toEqual([415, MEME_NOT_IMAGE]);
  }
  const big = await refusal(saveMeme(Buffer.alloc(MEME_MAX_BYTES + 1), 'x', dir));
  expect([big.status, big.message]).toEqual([413, MEME_TOO_BIG]);
  expect(await listLibrary()).toEqual([]);
  await expect(fs.readdir(memesDir(dir))).rejects.toThrow();
});

test('rename trims; bad names 400; unknown id 404', async () => {
  const { meme } = await saveMeme(await png(6), 'x', null);
  expect((await renameLibraryMeme(meme.id, '  새 이름 ')).name).toBe('새 이름');
  expect((await listLibrary())[0]!.name).toBe('새 이름');
  for (const bad of ['', '   ', '가'.repeat(121)]) {
    const e = await refusal(renameLibraryMeme(meme.id, bad));
    expect([e.status, e.message]).toEqual([400, MEME_NAME_BAD]);
  }
  const gone = await refusal(renameLibraryMeme('0123456789abcdef', 'y'));
  expect([gone.status, gone.message]).toEqual([404, MEME_GONE]);
  expect((await refusal(libraryMemePath('0123456789abcdef'))).status).toBe(404);
});

test('remove drops the library picture and line but keeps the activity file', async () => {
  const dir = await activity();
  const { meme } = await saveMeme(await png(7), 'x', dir);
  const file = await libraryMemePath(meme.id);
  await removeLibraryMeme(meme.id);
  expect(await listLibrary()).toEqual([]);
  await expect(fs.access(file)).rejects.toThrow();
  expect(await files(dir)).toEqual(['x.png']);
  expect((await refusal(removeLibraryMeme(meme.id))).status).toBe(404);
});

test('placeFromLibrary copies into another activity once; a removed-then-saved meme reuses the activity file', async () => {
  const one = await activity();
  const two = await activity();
  const buf = await png(8);
  const { meme } = await saveMeme(buf, '좌절', one, () => 1);
  const a = await placeFromLibrary(meme.id, two, () => 50);
  expect(await fs.readFile(path.join(two, ...a.rel.split('/')))).toEqual(buf);
  expect(a.meme.usedAt).toBe(50);
  const b = await placeFromLibrary(meme.id, two);
  expect(b.rel).toBe(a.rel);
  expect(await files(two)).toHaveLength(1);
  // 보관함에서 뺀 뒤 다시 저장하면 새 이름으로 보관함에 오르고, 활동의 파일은 그대로 쓴다
  await removeLibraryMeme(meme.id);
  const again = await saveMeme(buf, '새 이름', one);
  expect(again.rel).toBe('등록/_도구/짤/좌절.png');
  expect(again.meme.name).toBe('새 이름');
  expect(await files(one)).toHaveLength(1);
  expect((await refusal(placeFromLibrary('0123456789abcdef', two))).status).toBe(404);
});

test('a library picture deleted by hand: placing it is 404, and saving the same picture again puts it back', async () => {
  const one = await activity();
  const two = await activity();
  const buf = await png(30);
  const { meme } = await saveMeme(buf, '좌절', one, () => 1);
  await fs.rm(await libraryMemePath(meme.id));
  const gone = await refusal(placeFromLibrary(meme.id, two));
  expect([gone.status, gone.message]).toEqual([404, MEME_GONE]);
  await expect(fs.readdir(memesDir(two))).rejects.toThrow();
  const again = await saveMeme(buf, '다른 이름', one, () => 2);
  expect(again.meme).toMatchObject({ id: meme.id, name: '좌절', addedAt: 1, usedAt: 2 });
  expect(await fs.readFile(await libraryMemePath(meme.id))).toEqual(buf);
  expect(await listLibrary()).toHaveLength(1);
  expect((await fs.readdir(memeLibraryDir())).filter((n) => n.endsWith('.tmp'))).toEqual([]);
  const placed = await placeFromLibrary(meme.id, two);
  expect(await fs.readFile(path.join(two, ...placed.rel.split('/')))).toEqual(buf);
});

test('five saves at once keep all five lines and a readable list', async () => {
  const dir = await activity();
  const bufs = await Promise.all([20, 21, 22, 23, 24].map((r) => png(r)));
  await Promise.all(bufs.map((b, i) => saveMeme(b, `m${i}`, dir)));
  expect(await listLibrary()).toHaveLength(5);
  const raw = JSON.parse(await fs.readFile(path.join(memeLibraryDir(), '목록.json'), 'utf8'));
  expect(raw.version).toBe(1);
  expect(raw.items).toHaveLength(5);
  expect((await fs.readdir(memeLibraryDir())).filter((n) => n.endsWith('.tmp'))).toEqual([]);
});

test('a corrupt or unknown-version list is moved aside as .bad, never overwritten', async () => {
  const lib = memeLibraryDir();
  const list = path.join(lib, '목록.json');
  await fs.mkdir(lib, { recursive: true });
  await fs.writeFile(list, '{ not json');
  const { meme } = await saveMeme(await png(40), 'a', null);
  expect(await fs.readFile(path.join(lib, '목록.json.bad'), 'utf8')).toBe('{ not json');
  const raw = JSON.parse(await fs.readFile(list, 'utf8'));
  expect([raw.version, raw.items.length]).toEqual([1, 1]);
  expect(await listLibrary()).toEqual([meme]);
  // 판을 모르는 목록: 있는 .bad는 그대로 두고 다른 이름으로 비켜 둔다. 읽기만 해도 비켜 두고 빈 목록으로 본다.
  const future = JSON.stringify({ version: 2, items: [{ id: 'x' }] });
  await fs.writeFile(list, future);
  expect(await listLibrary()).toEqual([]);
  expect(await fs.readFile(path.join(lib, '목록.json.bad'), 'utf8')).toBe('{ not json');
  expect(await fs.readFile(path.join(lib, '목록 (2).json.bad'), 'utf8')).toBe(future);
  await expect(fs.access(list)).rejects.toThrow();
  expect((await fs.readdir(lib)).filter((n) => n.endsWith('.tmp'))).toEqual([]);
});

test('listAssets and describeMeme show the meme', async () => {
  const dir = await activity();
  await saveMeme(await png(9), '무한도전 좌절', dir);
  const rel = '등록/_도구/짤/무한도전 좌절.png';
  const hit = (await listAssets(dir)).find((a) => a.kind === 'meme');
  expect(hit).toMatchObject({ ref: { root: 'activity', path: rel }, aliases: [], name: '무한도전 좌절.png', width: 8, height: 6, takenAt: null });
  expect(await describeMeme(dir, rel)).toEqual(hit);
  expect(await describeMeme(dir, '등록/_도구/짤/없음.png')).toBeNull();
});
