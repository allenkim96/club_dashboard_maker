import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { afterEach, expect, test } from 'vitest';
import { imageInfo, thumbnail } from '../../src/core/images';
import { userDir } from '../../src/core/paths';
import { makeClub, type FixturePhoto } from '../helpers/fixtures';

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});
async function one(p: FixturePhoto): Promise<string> {
  const c = await makeClub({ photos: [p] });
  cleanups.push(c.cleanup);
  return path.join(c.roots.activityDir, p.name);
}

test('reports oriented size', async () => {
  const f = await one({ name: 'a.jpg', width: 1600, height: 900, color: '#808080', exifOrientation: 6 });
  const info = await imageInfo(f);
  expect([info.width, info.height]).toEqual([900, 1600]);
});

test('takenAt prefers EXIF, then file name, then mtime', async () => {
  const exif = new Date(2025, 3, 25, 10, 11, 12);
  const f1 = await one({ name: '20260508_194652.jpg', width: 50, height: 50, color: '#808080', takenAt: exif });
  expect((await imageInfo(f1)).takenAt).toBe(exif.getTime());

  const f2 = await one({ name: '20260508_194652.jpg', width: 50, height: 50, color: '#808080' });
  expect((await imageInfo(f2)).takenAt).toBe(new Date(2026, 4, 8, 19, 46, 52).getTime());

  const f3 = await one({ name: 'KakaoTalk_20260629_164744669_11.jpg', width: 50, height: 50, color: '#808080' });
  expect((await imageInfo(f3)).takenAt).toBe(new Date(2026, 5, 29, 16, 47, 44).getTime());

  const mtime = new Date(2024, 0, 2, 3, 4, 5);
  const f4 = await one({ name: 'plain.jpg', width: 50, height: 50, color: '#808080', mtime });
  expect((await imageInfo(f4)).takenAt).toBe(mtime.getTime());

  const f5 = await one({ name: '20261340_256199.jpg', width: 50, height: 50, color: '#808080', mtime });
  expect((await imageInfo(f5)).takenAt).toBe(mtime.getTime());
});

test('topLuma: white-top image > 0.9, black-top < 0.1', async () => {
  const dir = path.dirname(await one({ name: 'x.jpg', width: 10, height: 10, color: '#000000' }));
  await sharp({ create: { width: 100, height: 100, channels: 3, background: '#000000' } })
    .composite([{ input: { create: { width: 100, height: 50, channels: 3, background: '#ffffff' } }, top: 0, left: 0 }])
    .png().toFile(path.join(dir, 'whitetop.png'));
  await sharp({ create: { width: 100, height: 100, channels: 3, background: '#ffffff' } })
    .composite([{ input: { create: { width: 100, height: 50, channels: 3, background: '#000000' } }, top: 0, left: 0 }])
    .png().toFile(path.join(dir, 'blacktop.png'));
  expect((await imageInfo(path.join(dir, 'whitetop.png'))).topLuma).toBeGreaterThan(0.9);
  expect((await imageInfo(path.join(dir, 'blacktop.png'))).topLuma).toBeLessThan(0.1);
});

test('topLuma is measured on the oriented image', async () => {
  // 가로 200x100 왼쪽 절반 흰색/오른쪽 검정 → 방향 6(시계 90도)이면 위쪽이 흰색
  const dir = path.dirname(await one({ name: 'x.jpg', width: 10, height: 10, color: '#000000' }));
  await sharp({ create: { width: 200, height: 100, channels: 3, background: '#000000' } })
    .composite([{ input: { create: { width: 100, height: 100, channels: 3, background: '#ffffff' } }, top: 0, left: 0 }])
    .withMetadata({ orientation: 6 }).jpeg().toFile(path.join(dir, 'rot.jpg'));
  const info = await imageInfo(path.join(dir, 'rot.jpg'));
  expect([info.width, info.height]).toEqual([100, 200]);
  expect(info.topLuma).toBeGreaterThan(0.9);
});

test('gif yields first frame info', async () => {
  const f = await one({ name: 'a.gif', width: 120, height: 80, color: '#ff0000' });
  const info = await imageInfo(f);
  expect([info.width, info.height]).toEqual([120, 80]);
  const t = await thumbnail(f, 320);
  expect((await sharp(t).metadata()).format).toBe('jpeg');
});

test('thumbnail fits 320, is never enlarged, and is cached', async () => {
  const f = await one({ name: 'big.jpg', width: 1600, height: 900, color: '#4080c0', exifOrientation: 6 });
  const a = await thumbnail(f, 320);
  const meta = await sharp(a).metadata();
  expect(meta.format).toBe('jpeg');
  expect([meta.width, meta.height]).toEqual([180, 320]);

  const cacheDir = path.join(userDir(), 'cache');
  const files = (await fs.readdir(cacheDir)).filter((n) => n.endsWith('.jpg'));
  expect(files.length).toBeGreaterThan(0);
  const stat = async () => Promise.all(files.map(async (n) => (await fs.stat(path.join(cacheDir, n))).mtimeMs));
  const before = await stat();
  await new Promise((r) => setTimeout(r, 30));
  const b = await thumbnail(f, 320);
  expect(b.equals(a)).toBe(true);
  expect(await stat()).toEqual(before);
  await fs.access(f); // 원본은 그대로

  const small = await one({ name: 'small.jpg', width: 100, height: 50, color: '#4080c0' });
  const m2 = await sharp(await thumbnail(small, 1600)).metadata();
  expect([m2.width, m2.height]).toEqual([100, 50]);
});

test('info and thumbnail still answer when the cache cannot be written', async () => {
  const f = await one({ name: '막힌 캐시.jpg', width: 640, height: 480, color: '#4080c0' });
  const before = process.env.CLUB_POST_MAKER_HOME;
  const home = await fs.mkdtemp(path.join(os.tmpdir(), '캐시 막힘 '));
  await fs.writeFile(path.join(home, 'cache'), '폴더가 아니라 파일');
  process.env.CLUB_POST_MAKER_HOME = home;
  try {
    expect(await imageInfo(f)).toMatchObject({ width: 640, height: 480 });
    expect((await sharp(await thumbnail(f, 320)).metadata()).width).toBe(320);
    expect(await fs.readdir(home)).toEqual(['cache']); // 임시 파일도 남기지 않는다
  } finally {
    process.env.CLUB_POST_MAKER_HOME = before;
    await fs.rm(home, { recursive: true, force: true });
  }
});
