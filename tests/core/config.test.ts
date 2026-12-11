import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { afterEach, expect, test } from 'vitest';
import { readClub, readUserConfig, saveLogo, writeClub, writeUserConfig } from '../../src/core/config';
import { clubToolDir, userDir } from '../../src/core/paths';
import { makeClub } from '../helpers/fixtures';

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});

test('user config defaults, round-trips, and malformed reads as default', async () => {
  await fs.rm(path.join(userDir(), 'config.json'), { force: true });
  expect(await readUserConfig()).toEqual({ clubRoot: null });
  await writeUserConfig({ clubRoot: 'D:\\내 드라이브\\동호회' });
  expect(await readUserConfig()).toEqual({ clubRoot: 'D:\\내 드라이브\\동호회' });
  await fs.writeFile(path.join(userDir(), 'config.json'), '{not json');
  expect(await readUserConfig()).toEqual({ clubRoot: null });
});

test('club data round-trips under _등록도구 with Korean names', async () => {
  const c = await makeClub();
  cleanups.push(c.cleanup);
  const { clubRoot } = c.roots;
  expect(await readClub(clubRoot)).toEqual({ members: [], logo: null });
  await writeClub(clubRoot, { members: ['Allen', '혜정'], logo: null });
  expect(await readClub(clubRoot)).toEqual({ members: ['Allen', '혜정'], logo: null });
  const raw = await fs.readFile(path.join(clubToolDir(clubRoot), 'club.json'), 'utf8');
  expect(JSON.parse(raw).members).toEqual(['Allen', '혜정']);
  await fs.writeFile(path.join(clubToolDir(clubRoot), 'club.json'), '{"members": 3}');
  expect(await readClub(clubRoot)).toEqual({ members: [], logo: null });
});

test('saveLogo converts to png and keeps members', async () => {
  const c = await makeClub();
  cleanups.push(c.cleanup);
  const { clubRoot } = c.roots;
  await writeClub(clubRoot, { members: ['혜정'], logo: null });
  const jpg = await sharp({ create: { width: 40, height: 20, channels: 3, background: '#336699' } }).jpeg().toBuffer();
  const data = await saveLogo(clubRoot, jpg);
  expect(data).toEqual({ members: ['혜정'], logo: 'logo.png' });
  expect(await readClub(clubRoot)).toEqual(data);
  const meta = await sharp(path.join(clubToolDir(clubRoot), 'logo.png')).metadata();
  expect(meta.format).toBe('png');
  expect(meta.width).toBe(40);
});

test('saveLogo applies EXIF orientation and shrinks to 1200 px on the long side', async () => {
  const c = await makeClub();
  cleanups.push(c.cleanup);
  const { clubRoot } = c.roots;
  // 가로 3000×1000으로 저장하고 EXIF 방향 6(시계 90도): 보이는 모습은 세로 1000×3000
  const rotated = await sharp({ create: { width: 3000, height: 1000, channels: 3, background: '#336699' } })
    .withMetadata({ orientation: 6 }).jpeg().toBuffer();
  await saveLogo(clubRoot, rotated);
  const meta = await sharp(path.join(clubToolDir(clubRoot), 'logo.png')).metadata();
  expect([meta.format, meta.width, meta.height]).toEqual(['png', 400, 1200]);
  expect(meta.orientation ?? 1).toBe(1);
  // 작은 로고는 키우지 않는다
  await saveLogo(clubRoot, await sharp({ create: { width: 300, height: 100, channels: 4, background: '#ff880080' } }).png().toBuffer());
  const small = await sharp(path.join(clubToolDir(clubRoot), 'logo.png')).metadata();
  expect([small.width, small.height, small.hasAlpha]).toEqual([300, 100, true]);
});
