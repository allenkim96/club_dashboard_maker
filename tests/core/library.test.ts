import fs from 'node:fs/promises';
import path from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { listActivities, listAssets } from '../../src/core/library';
import { outputDir, resolveAsset, toolDir } from '../../src/core/paths';
import { makeClub } from '../helpers/fixtures';

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});
const d = (y: number, m: number, day: number, h = 12) => new Date(y, m - 1, day, h, 0, 0);

test('listActivities skips tool folders, newest first', async () => {
  const c = await makeClub();
  cleanups.push(c.cleanup);
  const { clubRoot } = c.roots;
  for (const n of ['_등록도구', '20250425 A', '20260524 B']) await fs.mkdir(path.join(clubRoot, n), { recursive: true });
  await fs.writeFile(path.join(clubRoot, 'loose.txt'), 'x');
  await fs.mkdir(toolDir(path.join(clubRoot, '20260524 B')), { recursive: true });
  await fs.writeFile(path.join(toolDir(path.join(clubRoot, '20260524 B')), 'story.json'), '{}');
  const list = await listActivities(clubRoot);
  expect(list.map((a) => a.name)).toEqual(['20260524 B', '20250425 A', '20260524 베르힐 영종 CC'].sort().reverse());
  const b = list.find((a) => a.name === '20260524 B')!;
  expect(b).toEqual({ name: '20260524 B', dir: path.join(clubRoot, '20260524 B'), hasStory: true });
  expect(list.find((a) => a.name === '20250425 A')!.hasStory).toBe(false);
  await expect(listActivities(path.join(clubRoot, 'nope'))).rejects.toThrow();
});

test('listAssets finds photos and videos, sorted by takenAt', async () => {
  const c = await makeClub({
    photos: [
      { name: 'late.JPG', width: 40, height: 30, color: '#111111', takenAt: d(2026, 5, 24, 15) },
      { name: 'early.jpg', width: 40, height: 30, color: '#222222', takenAt: d(2026, 5, 24, 9) },
      { name: 'b.png', width: 20, height: 20, color: '#333333', takenAt: d(2026, 5, 24, 9) },
      { name: 'anim.gif', width: 30, height: 30, color: '#444444', mtime: d(2026, 5, 24, 20) },
    ],
  });
  cleanups.push(c.cleanup);
  const { activityDir, clubRoot } = c.roots;
  await fs.writeFile(path.join(activityDir, '20260524_120000.mp4'), 'fake video');
  await fs.writeFile(path.join(activityDir, 'notes.txt'), 'x');
  const list = await listAssets(activityDir);
  expect(list.map((a) => a.name)).toEqual(['b.png', 'early.jpg', '20260524_120000.mp4', 'late.JPG', 'anim.gif']);
  const video = list.find((a) => a.kind === 'video')!;
  expect(video).toMatchObject({ width: 0, height: 0, topLuma: null, bytes: 10, takenAt: d(2026, 5, 24, 12).getTime() });
  const photo = list.find((a) => a.name === 'early.jpg')!;
  expect(photo).toMatchObject({ kind: 'photo', width: 40, height: 30, ref: { root: 'activity', path: 'early.jpg' } });
  expect(photo.topLuma).not.toBeNull();
  expect(resolveAsset(photo.ref, { activityDir, clubRoot })).toBe(path.join(activityDir, 'early.jpg'));
});

test('includes 등록 folder images but not _도구 or exported files', async () => {
  const c = await makeClub({ photos: [{ name: 'top.jpg', width: 40, height: 30, color: '#111111', takenAt: d(2026, 5, 1) }] });
  cleanups.push(c.cleanup);
  const { activityDir, clubRoot } = c.roots;
  const { default: sharp } = await import('sharp');
  const make = (file: string, color: string) =>
    sharp({ create: { width: 30, height: 30, channels: 3, background: color } }).jpeg().toFile(file);
  const out = outputDir(activityDir);
  await fs.mkdir(toolDir(activityDir), { recursive: true });
  await make(path.join(out, '카톡 사진.jpg'), '#aa0000');
  await make(path.join(out, 'post.jpg'), '#00aa00');
  await make(path.join(toolDir(activityDir), 'cache.jpg'), '#0000aa');
  await fs.mkdir(path.join(activityDir, '하위 폴더', '더 아래', '셋째'), { recursive: true });
  await make(path.join(activityDir, '하위 폴더', 'sub1.jpg'), '#aaaa00');
  await make(path.join(activityDir, '하위 폴더', '더 아래', 'sub2.jpg'), '#00aaaa');
  await make(path.join(activityDir, '하위 폴더', '더 아래', '셋째', 'sub3.jpg'), '#aa00aa');
  await fs.mkdir(path.join(activityDir, '하위 폴더', '_도구'), { recursive: true });
  await make(path.join(activityDir, '하위 폴더', '_도구', 'hidden.jpg'), '#555555');
  await fs.writeFile(path.join(toolDir(activityDir), 'story.json'), JSON.stringify({ exports: ['post.jpg'] }));

  const before = await fs.readFile(path.join(toolDir(activityDir), 'story.json'), 'utf8');
  const list = await listAssets(activityDir);
  const refs = list.map((a) => a.ref.path).sort();
  expect(refs).toEqual(['top.jpg', '등록/카톡 사진.jpg', '하위 폴더/sub1.jpg', '하위 폴더/더 아래/sub2.jpg'].sort());
  expect(list.every((a) => a.ref.root === 'activity')).toBe(true);
  for (const a of list) await fs.access(resolveAsset(a.ref, { activityDir, clubRoot }));
  expect(await fs.readFile(path.join(toolDir(activityDir), 'story.json'), 'utf8')).toBe(before);
});

test('dedupes identical files', async () => {
  const c = await makeClub({
    photos: [{ name: '20260508_194652.jpg', width: 40, height: 30, color: '#123456' }],
  });
  cleanups.push(c.cleanup);
  const { activityDir } = c.roots;
  const bytes = await fs.readFile(path.join(activityDir, '20260508_194652.jpg'));
  await fs.writeFile(path.join(activityDir, 'KakaoTalk_20260629_164744669_11.jpg'), bytes);
  await fs.mkdir(path.join(activityDir, '등록'), { recursive: true });
  await fs.writeFile(path.join(activityDir, '등록', 'A copy.jpg'), bytes);
  const list = await listAssets(activityDir);
  expect(list.map((a) => a.ref.path)).toEqual(['20260508_194652.jpg']);

  // 폴더 최상위 우선, 그다음 이름순: 하위 폴더의 복사본(A copy)보다 최상위 파일이 남고, 최상위끼리는 이름이 앞선 것이 남는다
  await fs.rm(path.join(activityDir, '20260508_194652.jpg'));
  await fs.writeFile(path.join(activityDir, 'Z last.jpg'), bytes);
  const again = await listAssets(activityDir);
  expect(again.map((a) => a.ref.path)).toEqual(['KakaoTalk_20260629_164744669_11.jpg']);
});

test('unreadable image is skipped, not thrown', async () => {
  const c = await makeClub({ photos: [{ name: 'ok.jpg', width: 40, height: 30, color: '#123456' }] });
  cleanups.push(c.cleanup);
  await fs.writeFile(path.join(c.roots.activityDir, 'broken.jpg'), '');
  await fs.writeFile(path.join(c.roots.activityDir, 'garbage.png'), 'not an image at all');
  const list = await listAssets(c.roots.activityDir);
  expect(list.map((a) => a.name)).toEqual(['ok.jpg']);
});

test('listAssets reads many photos and uses the cache on the second call', async () => {
  const photos = Array.from({ length: 24 }, (_, i) => ({
    name: `p${String(i).padStart(2, '0')}.jpg`, width: 300 + i, height: 200, color: '#808080',
  }));
  const c = await makeClub({ photos });
  cleanups.push(c.cleanup);
  const first = await listAssets(c.roots.activityDir);
  expect(first).toHaveLength(24);
  const second = await listAssets(c.roots.activityDir);
  expect(second).toEqual(first);
});
