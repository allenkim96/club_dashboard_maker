import { afterAll, afterEach, beforeAll, expect, test, vi } from 'vitest';
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import sharp from 'sharp';
import { FFMPEG_MISSING, VideoError, stopAllFfmpeg } from '../../src/core/ffmpeg';
import { MAX_SECONDS, openVideo, previewFrame, pruneVideoCache, videoPoster } from '../../src/core/video';
import { frameIndexOf, makeVideo, type FixtureVideo } from '../helpers/video';

const execFileP = promisify(execFile);

// 진짜 runFfmpeg을 그대로 부르되, 몇 번 불렀는지 센다.
const ffmpegRuns = vi.hoisted(() => ({ count: 0 }));
vi.mock('../../src/core/ffmpeg', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../src/core/ffmpeg')>();
  return {
    ...real,
    runFfmpeg: (...args: Parameters<typeof real.runFfmpeg>) => { ffmpegRuns.count++; return real.runFfmpeg(...args); },
  };
});

const still = (n: number): FixtureVideo => ({ name: `still ${n}.mp4`, width: 180, height: 320, frames: n, draw: () => ({}) });
/** 40~55프레임에서만 상자가 오른쪽으로 움직인다. */
const burst: FixtureVideo = {
  name: '스윙 burst.mp4', width: 180, height: 320, frames: 90,
  draw: (i) => ({ box: { x: 10 + 7 * Math.min(Math.max(i - 40, 0), 15), y: 120, w: 40, h: 40 } }),
};
const marked: FixtureVideo = { name: '표식 marked.mp4', width: 180, height: 320, frames: 90, mark: true, draw: () => ({}) };
const rotated: FixtureVideo = { name: '세로 rotated.mp4', width: 320, height: 180, frames: 30, rotate: 90, draw: () => ({}) };

let tmp: string;
let videos: string;
let burstFile: string;
let markedFile: string;
let rotatedFile: string;

const cacheRoot = () => path.join(process.env.CLUB_POST_MAKER_HOME!, 'cache', 'video');
async function cacheEntries(): Promise<string[]> {
  return (await fs.readdir(cacheRoot()).catch(() => [] as string[])).sort();
}
async function sha1(file: string): Promise<string> {
  return crypto.createHash('sha1').update(await fs.readFile(file)).digest('hex');
}
/** 이 테스트가 만든 영상을 입력으로 가진 ffmpeg 프로세스(다른 프로세스는 건드리지 않는다). */
async function ffmpegProcessesUsing(marker: string): Promise<string[]> {
  const { stdout } = await execFileP('powershell.exe', ['-NoProfile', '-Command',
    `Get-CimInstance Win32_Process -Filter "Name='ffmpeg.exe'" | ForEach-Object { $_.CommandLine }`], { encoding: 'utf8' });
  return stdout.split(/\r?\n/).filter((l) => l.includes(marker));
}

beforeAll(async () => {
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), '내 드라이브 영상 '));
  videos = path.join(tmp, '300야드 동호회', '영상 모음');
  [burstFile, markedFile, rotatedFile] = await Promise.all([burst, marked, rotated].map((v) => makeVideo(videos, v)));
}, 60_000);
afterEach(() => {
  delete process.env.CLUB_POST_MAKER_FFMPEG;
});
afterAll(async () => {
  await stopAllFfmpeg();
  await fs.rm(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

test('opens an HEVC video in a Korean path', async () => {
  const s = await openVideo(burstFile);
  expect(s.frameCount).toBeGreaterThanOrEqual(89); expect(s.frameCount).toBeLessThanOrEqual(91);
  expect(s.fps).toBe(30); expect(s.duration).toBeCloseTo(s.frameCount / 30, 5);
  expect([s.width, s.height]).toEqual([180, 320]);
  expect(s.previewHeight).toBe(480); expect(s.previewWidth).toBe(270);
  expect(s.motion).toHaveLength(s.frameCount); expect(Math.max(...s.motion)).toBe(1);
  expect(Math.min(...s.motion)).toBeGreaterThanOrEqual(0);
  expect(s.candidates).toHaveLength(5);
  expect(s.candidates.some((f) => f >= 38 && f <= 57)).toBe(true);

  const dir = path.join(cacheRoot(), s.key);
  const jpgs = (await fs.readdir(dir)).filter((n) => /^f-\d{5}\.jpg$/.test(n)).sort();
  expect(jpgs).toHaveLength(s.frameCount);
  expect(jpgs[0]).toBe('f-00001.jpg');
  expect(jpgs.at(-1)).toBe(`f-${String(s.frameCount).padStart(5, '0')}.jpg`);
  const meta = await sharp(path.join(dir, 'f-00001.jpg')).metadata();
  expect([meta.format, meta.width, meta.height]).toEqual(['jpeg', 270, 480]);
});

test('preview frame i is frame i of the video', async () => {
  for (const i of [0, 17, 60, 89]) expect(await frameIndexOf(await previewFrame(markedFile, i))).toBe(i);
  const s = await openVideo(markedFile);
  for (const bad of [-1, s.frameCount, 1.5]) {
    const err = await previewFrame(markedFile, bad).catch((e) => e);
    expect(err).toBeInstanceOf(VideoError);
    expect(err.message).toMatch(/^[가-힣 ]/);
  }
});

test('portrait phone video is upright', async () => {
  const s = await openVideo(rotatedFile);
  expect(s.width).toBeLessThan(s.height); expect(s.previewWidth).toBeLessThan(s.previewHeight);
  expect([s.width, s.height]).toEqual([180, 320]);
  const meta = await sharp(await previewFrame(rotatedFile, 0)).metadata();
  expect([meta.width, meta.height]).toEqual([s.previewWidth, s.previewHeight]);
});

test('second open does not run ffmpeg', async () => {
  const first = await openVideo(burstFile);
  const dir = path.join(cacheRoot(), first.key);
  const frameMtime = (await fs.stat(path.join(dir, 'f-00001.jpg'))).mtimeMs;
  const old = new Date(Date.now() - 10 * 24 * 3600 * 1000);
  await fs.utimes(path.join(dir, 'sheet.json'), old, old);

  // ffmpeg이 없어도 열린다: 캐시만 읽는다.
  process.env.CLUB_POST_MAKER_FFMPEG = path.join(os.tmpdir(), '없는 폴더', 'ffmpeg.exe');
  const runs = ffmpegRuns.count;
  const second = await openVideo(burstFile);
  expect(ffmpegRuns.count).toBe(runs);
  expect(second).toEqual(first);
  expect((await fs.stat(path.join(dir, 'f-00001.jpg'))).mtimeMs).toBe(frameMtime);
  expect(Date.now() - (await fs.stat(path.join(dir, 'sheet.json'))).mtimeMs).toBeLessThan(60_000);
});

test('concurrent opens share one run', async () => {
  const file = await makeVideo(videos, { ...still(45), name: '동시 concurrent.mp4' });
  const before = await cacheEntries();
  const runs = ffmpegRuns.count;
  const [a, b] = await Promise.all([openVideo(file), openVideo(file)]);
  expect(ffmpegRuns.count - runs).toBe(2); // 길이 알아보기 한 번, 풀기 한 번
  expect(b).toEqual(a);
  const added = (await cacheEntries()).filter((n) => !before.includes(n));
  expect(added).toEqual([a.key]);
  expect((await cacheEntries()).filter((n) => n.startsWith('.tmp'))).toEqual([]);
});

test('half-made cache is not used', async () => {
  const file = await makeVideo(videos, { ...still(30), name: '반쯤 half.mp4' });
  const { key } = await openVideo(file);
  const dir = path.join(cacheRoot(), key);
  await fs.rm(dir, { recursive: true });
  await fs.mkdir(dir);
  await fs.writeFile(path.join(dir, 'f-00001.jpg'), 'not a jpeg');
  await fs.writeFile(path.join(dir, 'f-00099.jpg'), 'left over');

  const s = await openVideo(file);
  expect(s.key).toBe(key);
  expect(s.frameCount).toBe(30);
  expect((await sharp(path.join(dir, 'f-00001.jpg')).metadata()).format).toBe('jpeg');
  const names = await fs.readdir(dir);
  expect(names).toContain('sheet.json');
  expect(names).not.toContain('f-00099.jpg');
  expect(names.filter((n) => n.endsWith('.jpg'))).toHaveLength(30);
});

test('still video → evenly spaced candidates', async () => {
  const file = await makeVideo(videos, still(90));
  const s = await openVideo(file);
  const n = s.frameCount;
  expect(s.candidates).toEqual([1, 2, 3, 4, 5].map((k) => Math.round((k * (n - 1)) / 6)));
  expect(s.motion.every((m) => m >= 0 && m <= 1)).toBe(true);
});

test('refuses a video longer than two minutes', async () => {
  const file = await makeVideo(videos, { name: '긴 영상 long.mp4', width: 64, height: 64, frames: MAX_SECONDS + 1, fps: 1, draw: () => ({}) });
  const before = await cacheEntries();
  const err = await openVideo(file).catch((e) => e);
  expect(err).toBeInstanceOf(VideoError);
  expect(err.message).toBe('2분보다 긴 영상은 펼칠 수 없습니다. 필요한 부분만 잘라 낸 영상을 쓰세요.');
  expect(await cacheEntries()).toEqual(before);
}, 30_000);

test('refuses a file that is not a video', async () => {
  const bad = path.join(videos, '글자 text.mp4');
  await fs.writeFile(bad, 'this is not a video');
  const before = await cacheEntries();
  for (const run of [() => openVideo(bad), () => videoPoster(bad)]) {
    const err = await run().catch((e) => e);
    expect(err).toBeInstanceOf(VideoError);
    expect(err.message).toBe('영상을 읽을 수 없습니다. 파일이 깨졌거나 영상이 아닙니다.');
  }
  expect(await cacheEntries()).toEqual(before);
});

test('poster is a small jpeg and is cached', async () => {
  const file = await makeVideo(videos, { ...marked, name: '포스터 poster.mp4' });
  const before = await cacheEntries();
  const runs = ffmpegRuns.count;
  const poster = await videoPoster(file);
  expect(ffmpegRuns.count - runs).toBe(2); // 길이 알아보기와 한 프레임 뽑기뿐, 영상 전체를 풀지 않는다
  const meta = await sharp(poster).metadata();
  expect(meta.format).toBe('jpeg');
  expect(Math.max(meta.width!, meta.height!)).toBe(320);
  expect(await frameIndexOf(poster)).toBe(30); // 1초 지점
  // openVideo를 부르지 않는다: 펼친 캐시 폴더(sheet.json)가 생기지 않는다.
  const added = (await cacheEntries()).filter((n) => !before.includes(n));
  expect(added).toHaveLength(1);
  expect((await fs.stat(path.join(cacheRoot(), added[0]!))).isFile()).toBe(true);

  process.env.CLUB_POST_MAKER_FFMPEG = path.join(os.tmpdir(), '없는 폴더', 'ffmpeg.exe');
  expect((await videoPoster(file)).equals(poster)).toBe(true);
  delete process.env.CLUB_POST_MAKER_FFMPEG;

  const short = await makeVideo(videos, { ...marked, name: '짧은 short.mp4', frames: 12 });
  expect(await frameIndexOf(await videoPoster(short))).toBe(6); // 1초보다 짧으면 가운데
  const upright = await sharp(await videoPoster(rotatedFile)).metadata();
  expect([upright.width, upright.height]).toEqual([180, 320]);
});

test('the original is untouched and nothing is written beside it', async () => {
  const file = await makeVideo(videos, { ...burst, name: '원본 original.mp4' });
  const hash = await sha1(file);
  const stat = await fs.stat(file);
  const listing = (await fs.readdir(videos)).sort();
  await openVideo(file);
  await previewFrame(file, 10);
  await videoPoster(file);
  expect(await sha1(file)).toBe(hash);
  expect((await fs.stat(file)).mtimeMs).toBe(stat.mtimeMs);
  expect((await fs.readdir(videos)).sort()).toEqual(listing);
});

test('prune removes only caches unused for longer than the limit', async () => {
  const oldFile = await makeVideo(videos, { ...still(20), name: '오래된 old.mp4' });
  const newFile = await makeVideo(videos, { ...still(21), name: '새 new.mp4' });
  const oldSheet = await openVideo(oldFile);
  const newSheet = await openVideo(newFile);
  await videoPoster(oldFile);
  const oldPoster = (await cacheEntries()).find((n) => n.includes(oldSheet.key) && n !== oldSheet.key)!;
  expect(oldPoster).toBeDefined();
  const longAgo = new Date(Date.now() - 31 * 24 * 3600 * 1000);
  await fs.utimes(path.join(cacheRoot(), oldSheet.key, 'sheet.json'), longAgo, longAgo);
  await fs.utimes(path.join(cacheRoot(), oldPoster), longAgo, longAgo);

  await pruneVideoCache(40);
  expect(await cacheEntries()).toContain(oldSheet.key);

  await pruneVideoCache();
  const left = await cacheEntries();
  expect(left).not.toContain(oldSheet.key);
  expect(left).not.toContain(oldPoster);
  expect(left).toContain(newSheet.key);
  expect((await openVideo(oldFile)).frameCount).toBe(oldSheet.frameCount); // 지운 뒤에도 다시 연다
});

test('a stopped open leaves no folder behind and the video opens again later', async () => {
  const file = await makeVideo(videos, { ...burst, name: '중단 stopped.mp4', width: 720, height: 1280, frames: 120 });
  const before = await cacheEntries();
  const opening = openVideo(file).catch((e) => e);
  // 임시 폴더에 미리보기가 쓰이기 시작하면 멈춘다.
  for (let started = Date.now(); Date.now() - started < 20_000;) {
    const temps = (await cacheEntries()).filter((n) => n.startsWith('.tmp'));
    const written = await Promise.all(temps.map((t) => fs.readdir(path.join(cacheRoot(), t)).catch(() => [])));
    if (written.some((w) => w.length > 0)) break;
    await new Promise((r) => setTimeout(r, 5));
  }
  await stopAllFfmpeg();
  const err = await opening;
  expect(err).toBeInstanceOf(VideoError);
  expect(err.message).not.toBe(FFMPEG_MISSING);
  expect(await cacheEntries()).toEqual(before);
  expect(await ffmpegProcessesUsing('stopped.mp4')).toEqual([]);

  const s = await openVideo(file);
  expect(s.frameCount).toBe(120);
  expect([s.width, s.height]).toEqual([720, 1280]);
  expect(await cacheEntries()).toEqual([...before, s.key].sort());
}, 60_000);
