import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { readClub, readUserConfig, writeClub, writeUserConfig } from '../../src/core/config';
import { openFolder, removeFolder } from '../../src/core/folders';
import { clubToolDir, toolDir, userDir } from '../../src/core/paths';
import { makeClub } from '../helpers/fixtures';

const cleanups: Array<() => Promise<void>> = [];
beforeEach(async () => {
  await fs.rm(path.join(userDir(), 'config.json'), { force: true });
  await fs.rm(path.join(userDir(), 'club.json'), { force: true });
});
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});

test('user config defaults, round-trips, and malformed reads as default', async () => {
  expect(await readUserConfig()).toEqual({ recent: [] });
  await writeUserConfig({ recent: [{ path: 'D:\\내 드라이브\\사진', openedAt: 7 }] });
  expect(await readUserConfig()).toEqual({ recent: [{ path: 'D:\\내 드라이브\\사진', openedAt: 7 }] });
  await fs.writeFile(path.join(userDir(), 'config.json'), '{"recent": [3, {"path": 4}, {"path": "D:\\\\ok", "openedAt": 2}]}');
  expect(await readUserConfig()).toEqual({ recent: [{ path: 'D:\\ok', openedAt: 2 }] });
  await fs.writeFile(path.join(userDir(), 'config.json'), '{not json');
  expect(await readUserConfig()).toEqual({ recent: [] });
});

test('members live in the tool settings folder', async () => {
  expect(await readClub()).toEqual({ members: [] });
  await writeClub({ members: ['Allen', '혜정'] });
  expect(await readClub()).toEqual({ members: ['Allen', '혜정'] });
  expect(JSON.parse(await fs.readFile(path.join(userDir(), 'club.json'), 'utf8'))).toEqual({ members: ['Allen', '혜정'] });
  await fs.writeFile(path.join(userDir(), 'club.json'), '{"members": 3}');
  expect(await readClub()).toEqual({ members: [] });
});

test('a club.json with a logo field reads as members only; writing it back keeps logo.png on disk', async () => {
  await fs.mkdir(userDir(), { recursive: true });
  await fs.writeFile(path.join(userDir(), 'club.json'), JSON.stringify({ members: ['가'], logo: 'logo.png' }));
  await fs.writeFile(path.join(userDir(), 'logo.png'), 'png bytes');
  const club = await readClub();
  expect(club).toEqual({ members: ['가'] });
  await writeClub(club);
  expect(JSON.parse(await fs.readFile(path.join(userDir(), 'club.json'), 'utf8'))).toEqual({ members: ['가'] });
  expect(await fs.readFile(path.join(userDir(), 'logo.png'), 'utf8')).toBe('png bytes');
});

/** 폴더 안의 모든 파일(경로, 내용, 고친 시각)과 폴더 이름을 적는다. 옛 폴더에 아무것도 쓰이지 않았는지 비교한다. */
async function tree(dir: string): Promise<string[]> {
  const out: string[] = [];
  const visit = async (d: string) => {
    for (const e of await fs.readdir(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) {
        out.push(`D ${path.relative(dir, p)}`);
        await visit(p);
      } else {
        const st = await fs.stat(p);
        out.push(`F ${path.relative(dir, p)} ${st.size} ${st.mtimeMs} ${(await fs.readFile(p)).toString('base64')}`);
      }
    }
  };
  await visit(dir);
  return out.sort();
}

async function oldClub() {
  const c = await makeClub();
  cleanups.push(c.cleanup);
  const { clubRoot } = c.roots;
  const story = async (dir: string) => {
    await fs.mkdir(toolDir(dir), { recursive: true });
    await fs.writeFile(path.join(toolDir(dir), 'story.json'), '{}');
  };
  const a = path.join(clubRoot, '20260524 만들던 활동');
  const b = path.join(clubRoot, '20260412 시작 안 한 활동');
  const hidden = path.join(clubRoot, '_숨김');
  await fs.mkdir(a);
  await fs.mkdir(b);
  await fs.mkdir(hidden);
  await story(a);
  await story(hidden);
  await story(c.roots.activityDir);
  await fs.mkdir(clubToolDir(clubRoot), { recursive: true });
  await fs.writeFile(path.join(clubToolDir(clubRoot), 'club.json'), JSON.stringify({ members: ['철수', '영희'], logo: 'logo.png' }));
  await fs.writeFile(path.join(clubToolDir(clubRoot), 'logo.png'), 'x');
  return { c, clubRoot, a, b, hidden, withStory: c.roots.activityDir };
}
const writeOld = (clubRoot: string) => fs.writeFile(path.join(userDir(), 'config.json'), JSON.stringify({ clubRoot }));

test('migration: members move over, activity folders with a story go to the recent list, the old folder is not written', async () => {
  const o = await oldClub();
  await fs.mkdir(userDir(), { recursive: true });
  await writeOld(o.clubRoot);
  const before = await tree(o.clubRoot);
  const cfg = await readUserConfig();
  expect(cfg.recent.map((r) => r.path).sort()).toEqual([o.withStory, o.a].map((p) => path.resolve(p)).sort());
  expect(await readClub()).toEqual({ members: ['철수', '영희'] });
  const raw = JSON.parse(await fs.readFile(path.join(userDir(), 'config.json'), 'utf8'));
  expect(raw).not.toHaveProperty('clubRoot');
  expect(Object.keys(raw)).toEqual(['recent']);
  expect(await tree(o.clubRoot)).toEqual(before);
  // 한 번만: 목록에서 뺀 것은 다음에 읽어도 되살아나지 않는다.
  await writeUserConfig({ recent: [] });
  expect(await readUserConfig()).toEqual({ recent: [] });
});

test('migration: the old club folder itself is listed when photos sit directly in it (and only then)', async () => {
  const o = await oldClub();
  await fs.writeFile(path.join(o.clubRoot, 'IMG_0001.JPG'), 'x');
  await fs.mkdir(userDir(), { recursive: true });
  await writeOld(o.clubRoot);
  const paths = (await readUserConfig()).recent.map((r) => r.path);
  expect(paths).toContain(path.resolve(o.clubRoot));
  expect(paths).toContain(path.resolve(o.a));
  expect(paths).not.toContain(path.resolve(o.b));
  expect(paths).not.toContain(path.resolve(o.hidden));
});

test('migration keeps members already in the settings folder and does not fail on an old folder that is gone', async () => {
  const o = await oldClub();
  await writeClub({ members: ['새 회원'] });
  await writeOld(o.clubRoot);
  await readUserConfig();
  expect(await readClub()).toEqual({ members: ['새 회원'] });
});

test('migration writes nothing when the old folder cannot be read: clubRoot stays and the next read tries again', async () => {
  const gone = path.join(os.tmpdir(), '없는 동호회 폴더 xyz');
  await fs.mkdir(userDir(), { recursive: true });
  await writeOld(gone);
  const raw = await fs.readFile(path.join(userDir(), 'config.json'), 'utf8');
  expect(await readUserConfig()).toEqual({ recent: [] });
  expect(await fs.readFile(path.join(userDir(), 'config.json'), 'utf8')).toBe(raw);
  expect(await fs.access(path.join(userDir(), 'club.json')).then(() => true, () => false)).toBe(false);
  // 폴더가 돌아오면 그때 옮겨진다(회원 이름도 잃지 않는다).
  const o = await oldClub();
  await writeOld(o.clubRoot);
  expect((await readUserConfig()).recent.length).toBeGreaterThan(0);
  expect(await readClub()).toEqual({ members: ['철수', '영희'] });
});

test('opening a folder while the old folder is unreadable keeps clubRoot; the migration still runs later and merges', async () => {
  const o = await oldClub();
  const hidden = `${o.clubRoot}-offline`;
  await fs.rename(o.clubRoot, hidden); // 드라이브가 빠진 것처럼
  await fs.mkdir(userDir(), { recursive: true });
  await writeOld(o.clubRoot);
  const fresh = path.join(os.tmpdir(), `방금 연 폴더 ${Date.now()}`);
  await fs.mkdir(fresh);
  cleanups.push(() => fs.rm(fresh, { recursive: true, force: true }));
  const opened = await openFolder(fresh, 5);
  const during = JSON.parse(await fs.readFile(path.join(userDir(), 'config.json'), 'utf8'));
  expect(during.clubRoot).toBe(o.clubRoot);
  expect(during.recent.map((r: { path: string }) => r.path)).toEqual([opened.path]);
  await removeFolder('000000000000');
  expect(JSON.parse(await fs.readFile(path.join(userDir(), 'config.json'), 'utf8')).clubRoot).toBe(o.clubRoot);
  await fs.rename(hidden, o.clubRoot);
  const recent = (await readUserConfig()).recent.map((r) => r.path);
  expect(recent).toContain(opened.path);
  expect(recent).toContain(path.resolve(o.a));
  expect(new Set(recent).size).toBe(recent.length);
  expect(await readClub()).toEqual({ members: ['철수', '영희'] });
  expect(JSON.parse(await fs.readFile(path.join(userDir(), 'config.json'), 'utf8'))).not.toHaveProperty('clubRoot');
});

test('a first request that migrates cannot overwrite an entry opened at the same time', async () => {
  const o = await oldClub();
  await fs.mkdir(userDir(), { recursive: true });
  await writeOld(o.clubRoot);
  const fresh = path.join(o.clubRoot, '방금 연 폴더');
  await fs.mkdir(fresh);
  const [, opened] = await Promise.all([readUserConfig(), openFolder(fresh, 5)]);
  const paths = (await readUserConfig()).recent.map((r) => r.path);
  expect(paths).toContain(opened.path);
  expect(paths).toContain(path.resolve(o.a));
});
