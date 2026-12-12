import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { writeUserConfig } from '../../src/core/config';
import { RECENT_MAX, findFolder, folderId, listFolders, openFolder, removeFolder } from '../../src/core/folders';
import { toolDir, userDir } from '../../src/core/paths';

const temps: string[] = [];
async function tmp(name = '폴더'): Promise<string> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), '최근 목록 '));
  temps.push(root);
  const dir = path.join(root, name);
  await fs.mkdir(dir, { recursive: true });
  return dir;
}
beforeEach(async () => {
  await writeUserConfig({ recent: [] });
});
afterEach(async () => {
  await Promise.all(temps.splice(0).map((t) => fs.rm(t, { recursive: true, force: true })));
});

test('folder id is the first 12 hex chars of sha1 of the resolved path (lowercased on Windows)', async () => {
  const dir = await tmp('Mixed Case 폴더');
  const r = path.resolve(dir);
  const expected = createHash('sha1').update(process.platform === 'win32' ? r.toLowerCase() : r).digest('hex').slice(0, 12);
  expect(folderId(dir)).toBe(expected);
  expect(folderId(dir)).toMatch(/^[0-9a-f]{12}$/);
  expect(folderId(`${dir}${path.sep}`)).toBe(folderId(dir));
  expect(folderId(path.join(dir, '..', path.basename(dir)))).toBe(folderId(dir));
  if (process.platform === 'win32') expect(folderId(dir.toUpperCase())).toBe(folderId(dir.toLowerCase()));
});

test('opening puts the folder on top and describes it', async () => {
  const a = await tmp('가');
  const b = await tmp('나');
  const fa = await openFolder(a, 1000);
  expect(fa).toEqual({ id: folderId(a), name: '가', path: path.resolve(a), openedAt: 1000, exists: true, hasStory: false });
  await openFolder(b, 2000);
  expect((await listFolders()).map((f) => f.name)).toEqual(['나', '가']);
  await openFolder(a, 3000);
  const list = await listFolders();
  expect(list.map((f) => [f.name, f.openedAt])).toEqual([['가', 3000], ['나', 2000]]);
});

test('the same folder opened with another letter case or a trailing separator stays one entry', async () => {
  const a = await tmp('Same');
  await openFolder(a, 1);
  await openFolder(`${a}${path.sep}`, 2);
  if (process.platform === 'win32') await openFolder(a.toUpperCase(), 3);
  const list = await listFolders();
  expect(list).toHaveLength(1);
  expect(list[0]!.id).toBe(folderId(a));
});

test('opening a 21st folder drops the oldest', async () => {
  const root = await tmp('여럿');
  const dirs: string[] = [];
  for (let i = 0; i < RECENT_MAX + 1; i++) {
    const d = path.join(root, `폴더 ${i}`);
    await fs.mkdir(d);
    dirs.push(d);
    await openFolder(d, 1000 + i);
  }
  expect(RECENT_MAX).toBe(20);
  const list = await listFolders();
  expect(list).toHaveLength(20);
  expect(list[0]!.name).toBe('폴더 20');
  expect(list.map((f) => f.name)).not.toContain('폴더 0');
  expect(list.at(-1)!.name).toBe('폴더 1');
});

test('removing only edits the list: the folder and its files stay; unknown ids are fine', async () => {
  const a = await tmp('남는 폴더');
  await fs.writeFile(path.join(a, '사진.jpg'), 'bytes');
  const f = await openFolder(a, 5);
  await removeFolder(f.id);
  await removeFolder(f.id);
  await removeFolder('000000000000');
  expect(await listFolders()).toEqual([]);
  expect(await fs.readFile(path.join(a, '사진.jpg'), 'utf8')).toBe('bytes');
  expect(await findFolder(f.id)).toBeNull();
});

test('a folder that vanished is listed with exists: false; a story marks hasStory', async () => {
  const a = await tmp('사라질 폴더');
  const b = await tmp('만드는 중');
  await fs.mkdir(toolDir(b), { recursive: true });
  await fs.writeFile(path.join(toolDir(b), 'story.json'), '{}');
  await openFolder(a, 1);
  await openFolder(b, 2);
  await fs.rm(a, { recursive: true });
  const list = await listFolders();
  expect(list.map((f) => [f.name, f.exists, f.hasStory])).toEqual([['만드는 중', true, true], ['사라질 폴더', false, false]]);
  expect((await findFolder(folderId(a)))?.exists).toBe(false);
});

test('the list lives in the tool settings folder', async () => {
  const a = await tmp('저장 위치');
  await openFolder(a, 1);
  const raw = JSON.parse(await fs.readFile(path.join(userDir(), 'config.json'), 'utf8'));
  expect(raw.recent).toEqual([{ path: path.resolve(a), openedAt: 1 }]);
});
