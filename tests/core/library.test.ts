import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';
import { describeListed, listActivities, listAssets, listedVideoPath } from '../../src/core/library';
import { cutsDir, gifsDir, outputDir, resolveAsset, toolDir } from '../../src/core/paths';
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

test('describeListed answers one file like the list would, aliases included', async () => {
  const c = await makeClub({ photos: [{ name: '바로.jpg', width: 40, height: 30, color: '#111111', takenAt: d(2026, 5, 24, 9) }] });
  cleanups.push(c.cleanup);
  const dir = c.roots.activityDir;
  await fs.mkdir(path.join(dir, '다른 날'));
  await fs.copyFile(path.join(dir, '바로.jpg'), path.join(dir, '다른 날', '같은 내용.jpg'));
  await fs.mkdir(toolDir(dir), { recursive: true });
  await fs.copyFile(path.join(dir, '바로.jpg'), path.join(toolDir(dir), '도구 것.jpg'));
  const list = await listAssets(dir);
  expect(list.map((a) => a.ref.path)).toEqual(['바로.jpg']);
  expect(list[0]!.aliases.map((r) => r.path)).toEqual(['다른 날/같은 내용.jpg']);
  expect(await describeListed(dir, '바로.jpg')).toEqual(list[0]);
  expect(await describeListed(dir, '다른 날/같은 내용.jpg')).toEqual(list[0]);
  expect(await describeListed(dir, '없는.jpg')).toBeNull();
  expect(await describeListed(dir, '등록/_도구/도구 것.jpg')).toBeNull();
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
  expect(list[0]!.aliases.map((r) => r.path).sort()).toEqual(['KakaoTalk_20260629_164744669_11.jpg', '등록/A copy.jpg'].sort());
  expect(list[0]!.aliases.every((r) => r.root === 'activity')).toBe(true);

  // 폴더 최상위 우선, 그다음 짧은 이름: 하위 폴더의 복사본(A copy)보다 최상위 파일이 남고, 최상위끼리는 이름이 짧은 것이 남는다
  await fs.rm(path.join(activityDir, '20260508_194652.jpg'));
  await fs.writeFile(path.join(activityDir, 'Z last.jpg'), bytes);
  const again = await listAssets(activityDir);
  expect(again.map((a) => a.ref.path)).toEqual(['Z last.jpg']);
  expect(again[0]!.aliases.map((r) => r.path).sort()).toEqual(['KakaoTalk_20260629_164744669_11.jpg', '등록/A copy.jpg'].sort());
});

test('a re-downloaded copy keeps the original name and lists the copy as an alias', async () => {
  const c = await makeClub({ photos: [{ name: 'foo.jpg', width: 40, height: 30, color: '#654321' }] });
  cleanups.push(c.cleanup);
  const { activityDir } = c.roots;
  await fs.copyFile(path.join(activityDir, 'foo.jpg'), path.join(activityDir, 'foo (1).jpg'));
  await fs.copyFile(path.join(activityDir, 'foo.jpg'), path.join(activityDir, 'foo (2).jpg'));
  const list = await listAssets(activityDir);
  expect(list).toHaveLength(1);
  expect(list[0]!.ref.path).toBe('foo.jpg');
  expect(list[0]!.aliases).toEqual([{ root: 'activity', path: 'foo (1).jpg' }, { root: 'activity', path: 'foo (2).jpg' }]);
  // 같은 이름 길이면 이름순
  const d2 = await makeClub({ photos: [{ name: 'b.jpg', width: 40, height: 30, color: '#123123' }] });
  cleanups.push(d2.cleanup);
  await fs.copyFile(path.join(d2.roots.activityDir, 'b.jpg'), path.join(d2.roots.activityDir, 'a.jpg'));
  expect((await listAssets(d2.roots.activityDir)).map((a) => [a.ref.path, a.aliases.map((r) => r.path)])).toEqual([['a.jpg', ['b.jpg']]]);
});

test('files with no copy have empty aliases', async () => {
  const c = await makeClub({ photos: [{ name: 'only.jpg', width: 40, height: 30, color: '#111111' }] });
  cleanups.push(c.cleanup);
  expect((await listAssets(c.roots.activityDir))[0]!.aliases).toEqual([]);
});

test('content hashes are cached by path, size and time, and read as a stream', async () => {
  const c = await makeClub({ photos: [{ name: 'foo.jpg', width: 400, height: 300, color: '#345678' }] });
  cleanups.push(c.cleanup);
  const { activityDir } = c.roots;
  const copy = path.join(activityDir, 'foo (1).jpg');
  await fs.copyFile(path.join(activityDir, 'foo.jpg'), copy);
  const reads = vi.spyOn(fs, 'readFile');
  const streams = vi.spyOn(fsSync, 'createReadStream');
  try {
    await listAssets(activityDir);
    const streamed = () => streams.mock.calls.map((call) => path.basename(String(call[0])));
    expect(streamed().sort()).toEqual(['foo (1).jpg', 'foo.jpg']);
    // 해시를 위해 파일 전체를 메모리로 읽지 않는다(복사본은 해시만 하고 설명하지 않는다).
    expect(reads.mock.calls.some((call) => String(call[0]) === copy)).toBe(false);
    streams.mockClear();
    reads.mockClear();
    const again = await listAssets(activityDir);
    expect(again.map((a) => a.ref.path)).toEqual(['foo.jpg']);
    expect(streams).not.toHaveBeenCalled();
    const photoFiles = [path.join(activityDir, 'foo.jpg'), copy];
    expect(reads.mock.calls.some((call) => photoFiles.includes(String(call[0])))).toBe(false);
    // 파일이 바뀌면(시간이 달라지면) 다시 계산한다.
    await fs.utimes(copy, new Date(2020, 0, 1), new Date(2020, 0, 1));
    await listAssets(activityDir);
    expect(streamed()).toEqual(['foo (1).jpg']);
  } finally {
    reads.mockRestore();
    streams.mockRestore();
  }
});

test('videos are compared by their first 1 MB and byte size', async () => {
  const c = await makeClub();
  cleanups.push(c.cleanup);
  const { activityDir } = c.roots;
  const head = Buffer.alloc(1024 * 1024, 7);
  await fs.writeFile(path.join(activityDir, 'clip.mp4'), Buffer.concat([head, Buffer.alloc(2 * 1024 * 1024, 1)]));
  await fs.writeFile(path.join(activityDir, 'clip (1).mp4'), Buffer.concat([head, Buffer.alloc(2 * 1024 * 1024, 2)]));
  await fs.writeFile(path.join(activityDir, 'other.mp4'), Buffer.concat([Buffer.alloc(1024 * 1024, 9), Buffer.alloc(2 * 1024 * 1024, 1)]));
  const streams = vi.spyOn(fsSync, 'createReadStream');
  try {
    const list = await listAssets(activityDir);
    expect(list.map((a) => [a.ref.path, a.aliases.map((r) => r.path)]).sort()).toEqual([['clip.mp4', ['clip (1).mp4']], ['other.mp4', []]]);
    for (const call of streams.mock.calls) expect(call[1]).toMatchObject({ start: 0, end: 1024 * 1024 - 1 });
  } finally {
    streams.mockRestore();
  }
});

test('an unreadable subfolder is skipped, not thrown', async () => {
  const c = await makeClub({ photos: [{ name: 'ok.jpg', width: 40, height: 30, color: '#123456' }] });
  cleanups.push(c.cleanup);
  const bad = path.join(c.roots.activityDir, '잠긴 폴더');
  await fs.mkdir(bad);
  const realReaddir = fs.readdir;
  const spy = vi.spyOn(fs, 'readdir').mockImplementation((async (p: unknown, opts: unknown) => {
    if (String(p) === bad) throw Object.assign(new Error('EACCES'), { code: 'EACCES' });
    return (realReaddir as (a: unknown, b: unknown) => Promise<unknown>)(p, opts);
  }) as typeof fs.readdir);
  try {
    expect((await listAssets(c.roots.activityDir)).map((a) => a.name)).toEqual(['ok.jpg']);
  } finally {
    spy.mockRestore();
  }
});

test('a failed cache write does not drop the photo', async () => {
  const c = await makeClub({ photos: [{ name: 'ok.jpg', width: 40, height: 30, color: '#123456' }] });
  cleanups.push(c.cleanup);
  const before = process.env.CLUB_POST_MAKER_HOME;
  const home = await fs.mkdtemp(path.join(os.tmpdir(), '캐시 막힘 '));
  await fs.writeFile(path.join(home, 'cache'), '폴더가 아니라 파일'); // cache 폴더를 만들 수 없다
  process.env.CLUB_POST_MAKER_HOME = home;
  try {
    const list = await listAssets(c.roots.activityDir);
    expect(list.map((a) => a.name)).toEqual(['ok.jpg']);
    expect(list[0]).toMatchObject({ width: 40, height: 30 });
  } finally {
    process.env.CLUB_POST_MAKER_HOME = before;
    await fs.rm(home, { recursive: true, force: true });
  }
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

test('listAssets reports cuts with kind cut and their size', async () => {
  const c = await makeClub({ photos: [{ name: 'photo.jpg', width: 40, height: 30, color: '#111111', takenAt: d(2026, 5, 24) }] });
  cleanups.push(c.cleanup);
  const { activityDir, clubRoot } = c.roots;
  const { default: sharp } = await import('sharp');
  const cuts = cutsDir(activityDir);
  expect(cuts).toBe(path.join(toolDir(activityDir), '컷'));
  await fs.mkdir(path.join(cuts, '.tmp-123-abcd'), { recursive: true });
  await sharp({ create: { width: 18, height: 32, channels: 3, background: '#ffffff' } }).jpeg().toFile(path.join(cuts, '스윙 01-abcdef-f00045.jpg'));
  await sharp({ create: { width: 32, height: 18, channels: 3, background: '#000000' } }).jpeg().toFile(path.join(cuts, '스윙 01-abcdef-f00010.jpg'));
  await sharp({ create: { width: 10, height: 10, channels: 3, background: '#777777' } }).jpeg().toFile(path.join(cuts, '.tmp-123-abcd', 'half.jpg'));
  await fs.writeFile(path.join(cuts, 'notes.txt'), 'x');
  // 사진과 내용이 같은 컷도 묶지 않는다.
  await fs.copyFile(path.join(activityDir, 'photo.jpg'), path.join(cuts, 'same-000000-f00001.jpg'));
  // 형제 폴더(움짤 등)는 컷이 아니다.
  await fs.mkdir(path.join(toolDir(activityDir), '움짤'), { recursive: true });
  await fs.copyFile(path.join(cuts, '스윙 01-abcdef-f00010.jpg'), path.join(toolDir(activityDir), '움짤', 'not-a-cut.jpg'));

  const list = await listAssets(activityDir);
  expect(list.map((a) => [a.kind, a.ref.path])).toEqual([
    ['photo', 'photo.jpg'],
    ['cut', '등록/_도구/컷/same-000000-f00001.jpg'],
    ['cut', '등록/_도구/컷/스윙 01-abcdef-f00010.jpg'],
    ['cut', '등록/_도구/컷/스윙 01-abcdef-f00045.jpg'],
  ]);
  expect(list[0]!.aliases).toEqual([]);
  const tall = list.find((a) => a.name === '스윙 01-abcdef-f00045.jpg')!;
  expect(tall).toMatchObject({ kind: 'cut', width: 18, height: 32, takenAt: null, aliases: [], ref: { root: 'activity' } });
  expect(tall.bytes).toBe((await fs.stat(path.join(cuts, tall.name))).size);
  expect(tall.topLuma).toBeGreaterThan(0.9);
  const wide = list.find((a) => a.name === '스윙 01-abcdef-f00010.jpg')!;
  expect(wide).toMatchObject({ width: 32, height: 18 });
  expect(wide.topLuma).toBeLessThan(0.1);
  for (const a of list) await fs.access(resolveAsset(a.ref, { activityDir, clubRoot }));
});

test('cuts are not offered as photos', async () => {
  const c = await makeClub({ photos: [{ name: 'photo.jpg', width: 40, height: 30, color: '#111111' }] });
  cleanups.push(c.cleanup);
  const { activityDir } = c.roots;
  await fs.mkdir(cutsDir(activityDir), { recursive: true });
  await fs.copyFile(path.join(activityDir, 'photo.jpg'), path.join(cutsDir(activityDir), 'clip-abcdef-f00001.jpg'));
  const list = await listAssets(activityDir);
  const photos = list.filter((a) => a.kind === 'photo');
  expect(photos.map((a) => a.ref.path)).toEqual(['photo.jpg']);
  expect(photos.every((a) => a.aliases.every((r) => !r.path.startsWith('등록/_도구/')))).toBe(true);
  expect(list.filter((a) => a.kind === 'cut').map((a) => a.ref.path)).toEqual(['등록/_도구/컷/clip-abcdef-f00001.jpg']);
});

test('listAssets reports the gifs in the 움짤 folder as kind gif, exactly the files the export can copy', async () => {
  const c = await makeClub({ photos: [{ name: 'photo.jpg', width: 40, height: 30, color: '#111111', takenAt: d(2026, 5, 24) }] });
  cleanups.push(c.cleanup);
  const { activityDir, clubRoot } = c.roots;
  const { default: sharp } = await import('sharp');
  const dir = gifsDir(activityDir);
  await fs.mkdir(path.join(dir, '.tmp-1-abcd'), { recursive: true });
  const gif = await sharp({ create: { width: 36, height: 64, channels: 3, background: '#22aa44' } }).gif().toBuffer();
  await fs.writeFile(path.join(dir, '스윙 1-abc123-f00020-00049-x1.gif'), gif);
  await fs.writeFile(path.join(dir, '.tmp-1-abcd.gif'), gif); // 반쯤 만든 임시 파일
  await fs.writeFile(path.join(dir, 'not really.gif'), 'not a gif'); // 내보내기도 읽지 않는다
  await fs.writeFile(path.join(dir, 'still.png'), gif);

  const list = await listAssets(activityDir);
  expect(list.map((a) => [a.kind, a.ref.path])).toEqual([
    ['photo', 'photo.jpg'],
    ['gif', '등록/_도구/움짤/스윙 1-abc123-f00020-00049-x1.gif'],
  ]);
  expect(list[1]).toMatchObject({ kind: 'gif', width: 36, height: 64, bytes: gif.length, takenAt: null, topLuma: null, aliases: [] });
  for (const a of list) await fs.access(resolveAsset(a.ref, { activityDir, clubRoot }));
});

test('no cuts folder means no cuts', async () => {
  const c = await makeClub({ photos: [{ name: 'photo.jpg', width: 40, height: 30, color: '#111111' }] });
  cleanups.push(c.cleanup);
  expect((await listAssets(c.roots.activityDir)).map((a) => a.kind)).toEqual(['photo']);
});

test('listedVideoPath accepts exactly the videos listAssets lists, aliases included', async () => {
  const c = await makeClub({ photos: [{ name: '사진 1.jpg', width: 40, height: 30, color: '#111111' }] });
  cleanups.push(c.cleanup);
  const { activityDir, clubRoot } = c.roots;
  const put = async (rel: string, body = `영상 ${rel}`) => {
    await fs.mkdir(path.dirname(path.join(activityDir, rel)), { recursive: true });
    await fs.writeFile(path.join(activityDir, rel), body);
  };
  await put('스윙 영상.mp4', 'same');
  await put('하위 폴더/스윙 영상 (1).mp4', 'same'); // 내용이 같아 별칭이 된다
  await put('하위 폴더/둘째/세로.MOV');
  await put('하위 폴더/둘째/셋째/너무 깊은.mp4');
  await put('등록/_도구/컷/숨은.mp4');
  await put('소리.m4a');
  await fs.writeFile(path.join(clubRoot, '밖.mp4'), 'outside');

  const list = await listAssets(activityDir);
  const listed = list.filter((a) => a.kind === 'video').flatMap((a) => [a.ref, ...a.aliases]).map((r) => r.path).sort();
  expect(listed).toEqual(['스윙 영상.mp4', '하위 폴더/둘째/세로.MOV', '하위 폴더/스윙 영상 (1).mp4']);
  for (const rel of listed) expect(await listedVideoPath(activityDir, rel), rel).toBe(path.join(activityDir, ...rel.split('/')));

  const refused = [
    '사진 1.jpg', '소리.m4a', '하위 폴더/둘째/셋째/너무 깊은.mp4', '등록/_도구/컷/숨은.mp4', '없는.mp4',
    '../밖.mp4', '하위 폴더/../스윙 영상.mp4', './스윙 영상.mp4', '하위 폴더\\스윙 영상 (1).mp4', '하위 폴더//스윙 영상 (1).mp4',
    path.join(activityDir, '스윙 영상.mp4'), '/스윙 영상.mp4', '\\\\evil-host\\share\\x.mp4', '//evil-host/share/x.mp4',
    '스윙 영상.mp4.', '스윙 영상.mp4 ', '스윙 영상.mp4::$DATA', '하위 폴더', '',
  ];
  for (const rel of refused) expect(await listedVideoPath(activityDir, rel), rel).toBeNull();
});
