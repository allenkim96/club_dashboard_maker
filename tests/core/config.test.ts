import fs from 'node:fs/promises';
import path from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { readClub, readUserConfig, writeClub, writeUserConfig } from '../../src/core/config';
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
  expect(await readClub(clubRoot)).toEqual({ members: [] });
  await writeClub(clubRoot, { members: ['Allen', '혜정'] });
  expect(await readClub(clubRoot)).toEqual({ members: ['Allen', '혜정'] });
  const raw = await fs.readFile(path.join(clubToolDir(clubRoot), 'club.json'), 'utf8');
  expect(JSON.parse(raw).members).toEqual(['Allen', '혜정']);
  await fs.writeFile(path.join(clubToolDir(clubRoot), 'club.json'), '{"members": 3}');
  expect(await readClub(clubRoot)).toEqual({ members: [] });
});

test('an old club.json with a logo field reads as members only; writing it back keeps logo.png on disk', async () => {
  const c = await makeClub();
  cleanups.push(c.cleanup);
  const { clubRoot } = c.roots;
  const dir = clubToolDir(clubRoot);
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, 'club.json'), JSON.stringify({ members: ['가'], logo: 'logo.png' }));
  await fs.writeFile(path.join(dir, 'logo.png'), 'png bytes');
  const club = await readClub(clubRoot);
  expect(club).toEqual({ members: ['가'] });
  await writeClub(clubRoot, club);
  expect(JSON.parse(await fs.readFile(path.join(dir, 'club.json'), 'utf8'))).toEqual({ members: ['가'] });
  expect(await fs.readFile(path.join(dir, 'logo.png'), 'utf8')).toBe('png bytes');
});
