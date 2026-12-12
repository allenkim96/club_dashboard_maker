import { afterAll, afterEach, beforeAll, expect, test, vi } from 'vitest';
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import sharp from 'sharp';
import { FFMPEG_MISSING, VideoError, stopAllFfmpeg } from '../../src/core/ffmpeg';
import { cutsDir, resolveAsset, type Roots } from '../../src/core/paths';
import type { AssetRef } from '../../src/core/types';
import { MAX_SECONDS, extractCuts, openVideo, previewFrame, pruneVideoCache, videoPoster } from '../../src/core/video';
import { frameIndexOf, makeVideo, type FixtureVideo } from '../helpers/video';

const execFileP = promisify(execFile);

// 진짜 runFfmpeg을 그대로 부르되, 몇 번 불렀는지 세고, 시작된 직후에 테스트가 끼어들 수 있게 한다.
const ffmpegRuns = vi.hoisted(() => ({ count: 0, started: undefined as ((args: string[]) => void) | undefined }));
vi.mock('../../src/core/ffmpeg', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../src/core/ffmpeg')>();
  return {
    ...real,
    runFfmpeg: (...args: Parameters<typeof real.runFfmpeg>) => {
      ffmpegRuns.count++;
      const run = real.runFfmpeg(...args);
      ffmpegRuns.started?.(args[0]);
      return run;
    },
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
  ffmpegRuns.started = undefined;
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

// ── 컷 뽑기 ──────────────────────────────────────────────────────────────

let roots: Roots;
let markedRef: AssetRef;
let rotatedRef: AssetRef;
const CLIPS = '영상 모음';

beforeAll(async () => {
  const clubRoot = path.join(tmp, '300야드 동호회');
  roots = { clubRoot, activityDir: path.join(clubRoot, '20260524 베르힐 영종 CC') };
  const clips = path.join(roots.activityDir, CLIPS);
  await Promise.all([marked, rotated].map((v) => makeVideo(clips, v)));
  markedRef = { root: 'activity', path: `${CLIPS}/${marked.name}` };
  rotatedRef = { root: 'activity', path: `${CLIPS}/${rotated.name}` };
}, 60_000);

/** dir 아래 모든 파일의 상대 경로('/' 구분)와 고친 시각. */
async function tree(dir: string): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  const visit = async (d: string) => {
    for (const e of await fs.readdir(d, { withFileTypes: true }).catch(() => [])) {
      const full = path.join(d, e.name);
      if (e.isDirectory()) await visit(full);
      else out.set(path.relative(dir, full).split(path.sep).join('/'), (await fs.stat(full)).mtimeMs);
    }
  };
  await visit(dir);
  return out;
}
const cutsListing = async () => (await fs.readdir(cutsDir(roots.activityDir)).catch(() => [] as string[])).sort();
/** 컷 이름의 해시: 영상의 root, 상대 경로, 바이트 수, 고친 시각. */
async function cutHash(ref: AssetRef): Promise<string> {
  const st = await fs.stat(resolveAsset(ref, roots));
  return crypto.createHash('sha1').update(JSON.stringify([ref.root, ref.path, st.size, st.mtimeMs])).digest('hex').slice(0, 6);
}

test('extracts the frames the preview showed, at original size', async () => {
  const cuts = await extractCuts(roots, markedRef, [10, 45, 80]);
  expect(cuts.map((c) => c.t)).toEqual([0.333, 1.5, 2.667]);
  for (const [k, i] of [10, 45, 80].entries()) {
    const c = cuts[k]!;
    const abs = resolveAsset(c.src, roots);
    const meta = await sharp(abs).metadata();
    expect([meta.format, meta.width, meta.height]).toEqual(['jpeg', 180, 320]);
    expect([c.width, c.height]).toEqual([180, 320]);
    expect(await frameIndexOf(await fs.readFile(abs))).toBe(i);
    // 미리보기에 보인 바로 그 프레임
    expect(await frameIndexOf(await previewFrame(resolveAsset(markedRef, roots), i))).toBe(i);
  }
  // 순서가 섞인 요청: 결과는 요청 순서를 따른다.
  const mixed = await extractCuts(roots, markedRef, [89, 0, 33]);
  expect(mixed.map((c) => c.t)).toEqual([2.967, 0, 1.1]);
  for (const [k, i] of [89, 0, 33].entries()) expect(await frameIndexOf(await fs.readFile(resolveAsset(mixed[k]!.src, roots)))).toBe(i);
});

test('cut file names carry the video name, a path hash and the frame', async () => {
  await makeVideo(path.join(roots.activityDir, CLIPS), { ...still(60), name: '스윙 01.mp4' });
  await makeVideo(path.join(roots.activityDir, '다른 날'), { ...still(60), name: '스윙 01.mp4' });
  const [c] = await extractCuts(roots, { root: 'activity', path: '영상 모음/스윙 01.mp4' }, [45]);
  expect(c!.src.root).toBe('activity');
  expect(c!.src.path).toMatch(/^등록\/_도구\/컷\/스윙 01-[0-9a-f]{6}-f00045\.jpg$/);
  expect(c!.src.path).toBe(`등록/_도구/컷/스윙 01-${await cutHash({ root: 'activity', path: '영상 모음/스윙 01.mp4' })}-f00045.jpg`);
  expect(resolveAsset(c!.src, roots)).toBe(path.join(cutsDir(roots.activityDir), path.basename(c!.src.path)));
  // 이름이 같은 다른 영상의 컷은 다른 파일이다.
  const [other] = await extractCuts(roots, { root: 'activity', path: '다른 날/스윙 01.mp4' }, [45]);
  expect(other!.src.path).not.toBe(c!.src.path);
  expect(other!.src.path).toMatch(/^등록\/_도구\/컷\/스윙 01-[0-9a-f]{6}-f00045\.jpg$/);
});

test('an existing cut is reused, not rewritten', async () => {
  const [first] = await extractCuts(roots, markedRef, [20]);
  const abs = resolveAsset(first!.src, roots);
  const old = new Date(Date.now() - 3 * 24 * 3600 * 1000);
  await fs.utimes(abs, old, old);
  const before = await fs.stat(abs);
  const bytes = await fs.readFile(abs);

  // 모두 있으면 ffmpeg으로 영상을 풀지 않는다(펼친 시트는 캐시에 있다).
  const runs = ffmpegRuns.count;
  const [again] = await extractCuts(roots, markedRef, [20]);
  expect(ffmpegRuns.count).toBe(runs);
  expect(again).toEqual(first);
  expect((await fs.stat(abs)).mtimeMs).toBe(before.mtimeMs);

  // 일부만 있으면 없는 것만 한 번에 뽑고, 있던 것은 건드리지 않는다.
  const extractions: string[][] = [];
  ffmpegRuns.started = (args) => extractions.push(args);
  const mixed = await extractCuts(roots, markedRef, [21, 20, 22]);
  expect(extractions).toHaveLength(1);
  expect(mixed[1]).toEqual(first);
  expect((await fs.stat(abs)).mtimeMs).toBe(before.mtimeMs);
  expect((await fs.readFile(abs)).equals(bytes)).toBe(true);
  for (const [k, i] of [21, 20, 22].entries()) expect(await frameIndexOf(await fs.readFile(resolveAsset(mixed[k]!.src, roots)))).toBe(i);
});

test('cuts are upright', async () => {
  const cuts = await extractCuts(roots, rotatedRef, [0, 15]);
  for (const c of cuts) {
    expect([c.width, c.height]).toEqual([180, 320]);
    const meta = await sharp(resolveAsset(c.src, roots)).metadata();
    expect(meta.width!).toBeLessThan(meta.height!);
    expect([meta.width, meta.height]).toEqual([180, 320]);
  }
});

test('rejects 0, 7, duplicate and out-of-range frames', async () => {
  const { frameCount } = await openVideo(resolveAsset(markedRef, roots));
  const COUNT = '컷은 한 번에 1~6개까지 뽑을 수 있습니다.';
  const RANGE = '영상 길이를 벗어난 컷입니다.';
  const DUP = '같은 프레임을 두 번 고를 수 없습니다. 다른 프레임을 고르세요.';
  const cases: Array<[number[], string]> = [
    [[], COUNT],
    [[1, 2, 3, 4, 5, 6, 7], COUNT],
    [[5, 9, 5], DUP],
    [[3, frameCount], RANGE],
    [[-1], RANGE],
    [[1.5], RANGE],
    [[Number.NaN], RANGE],
  ];
  const listing = await cutsListing();
  for (const [frames, message] of cases) {
    const err = await extractCuts(roots, markedRef, frames).catch((e) => e);
    expect(err, JSON.stringify(frames)).toBeInstanceOf(VideoError);
    expect(err.message).toBe(message);
  }
  expect(await cutsListing()).toEqual(listing); // 하나도 쓰지 않는다
  expect(await extractCuts(roots, markedRef, [0, 1, 2, 3, 4, frameCount - 1])).toHaveLength(6);
});

test('writes only under 등록\\_도구\\컷 and leaves the video untouched', async () => {
  const file = await makeVideo(path.join(roots.activityDir, CLIPS), { ...burst, name: '원본 cut source.mp4' });
  const ref: AssetRef = { root: 'activity', path: `${CLIPS}/원본 cut source.mp4` };
  await openVideo(file);
  const hash = await sha1(file);
  const before = await tree(roots.clubRoot);

  const cuts = await extractCuts(roots, ref, [5, 40, 50, 60, 85]);
  expect(await sha1(file)).toBe(hash);
  const after = await tree(roots.clubRoot);
  const changed = [...after].filter(([p, t]) => before.get(p) !== t).map(([p]) => p).sort();
  const prefix = `${path.basename(roots.activityDir)}/등록/_도구/컷/`;
  expect(changed).toEqual(cuts.map((c) => `${path.basename(roots.activityDir)}/${c.src.path}`).sort());
  expect(changed.every((p) => p.startsWith(prefix))).toBe(true);
  expect([...before.keys()].every((p) => after.has(p))).toBe(true);
  // 임시 파일이 남지 않는다.
  expect((await cutsListing()).every((n) => n.endsWith('.jpg') && !n.startsWith('.'))).toBe(true);
});

test('five cuts come from one ffmpeg run', async () => {
  const file = await makeVideo(path.join(roots.activityDir, CLIPS), { ...marked, name: '다섯 five.mp4' });
  await openVideo(file);
  const runs = ffmpegRuns.count;
  const frames = [70, 10, 30, 50, 89];
  const cuts = await extractCuts(roots, { root: 'activity', path: `${CLIPS}/다섯 five.mp4` }, frames);
  expect(ffmpegRuns.count - runs).toBe(1);
  for (const [k, i] of frames.entries()) expect(await frameIndexOf(await fs.readFile(resolveAsset(cuts[k]!.src, roots)))).toBe(i);
});

test('a stopped extraction leaves no half-written cut behind', async () => {
  const file = await makeVideo(path.join(roots.activityDir, CLIPS), { ...burst, name: '중단 cut stopped.mp4', width: 720, height: 1280, frames: 120 });
  const ref: AssetRef = { root: 'activity', path: `${CLIPS}/중단 cut stopped.mp4` };
  await openVideo(file);
  const listing = await cutsListing();
  ffmpegRuns.started = () => { void stopAllFfmpeg(); };
  const err = await extractCuts(roots, ref, [100, 110, 119]).catch((e) => e);
  ffmpegRuns.started = undefined;
  expect(err).toBeInstanceOf(VideoError);
  expect(await cutsListing()).toEqual(listing);
  expect(await ffmpegProcessesUsing('cut stopped.mp4')).toEqual([]);

  const cuts = await extractCuts(roots, ref, [100, 110, 119]);
  expect(cuts.map((c) => [c.width, c.height])).toEqual([[720, 1280], [720, 1280], [720, 1280]]);
}, 60_000);

test('a video replaced in place gets new cuts from its new frames', async () => {
  const name = '교체 replaced.mp4';
  const ref: AssetRef = { root: 'activity', path: `${CLIPS}/${name}` };
  const clips = path.join(roots.activityDir, CLIPS);
  await makeVideo(clips, { ...still(90), name });
  const old = await extractCuts(roots, ref, [10, 45]);
  const oldFiles = old.map((c) => resolveAsset(c.src, roots));
  const oldState = await Promise.all(oldFiles.map(async (f) => [(await fs.stat(f)).mtimeMs, await sha1(f)]));

  // 같은 경로에 다른 영상(다른 내용, 다른 크기와 시각)을 덮어쓴다.
  await new Promise((r) => setTimeout(r, 20));
  await makeVideo(clips, { ...marked, name });
  const fresh = await extractCuts(roots, ref, [10, 45]);
  for (const [k, i] of [10, 45].entries()) {
    expect(fresh[k]!.src.path).not.toBe(old[k]!.src.path);
    expect(fresh[k]!.src.path).toMatch(/^등록\/_도구\/컷\/교체 replaced-[0-9a-f]{6}-f000(10|45)\.jpg$/);
    expect(await frameIndexOf(await fs.readFile(resolveAsset(fresh[k]!.src, roots)))).toBe(i);
  }
  // 옛 컷은 건드리지 않는다.
  expect(await Promise.all(oldFiles.map(async (f) => [(await fs.stat(f)).mtimeMs, await sha1(f)]))).toEqual(oldState);
});

test('a club-root video and an activity video with the same relative path get different cut names', async () => {
  const rel = `${CLIPS}/같은 이름 same.mp4`;
  const inActivity = await makeVideo(path.join(roots.activityDir, CLIPS), { ...marked, name: '같은 이름 same.mp4' });
  const inClub = path.join(roots.clubRoot, rel);
  await fs.mkdir(path.dirname(inClub), { recursive: true });
  await fs.copyFile(inActivity, inClub);
  const when = new Date(2026, 4, 24, 12, 0, 0);
  await fs.utimes(inActivity, when, when);
  await fs.utimes(inClub, when, when);

  const [a] = await extractCuts(roots, { root: 'activity', path: rel }, [12]);
  const [c] = await extractCuts(roots, { root: 'club', path: rel }, [12]);
  expect(a!.src.path).not.toBe(c!.src.path);
  for (const cut of [a!, c!]) {
    expect(cut.src.root).toBe('activity');
    expect(await frameIndexOf(await fs.readFile(resolveAsset(cut.src, roots)))).toBe(12);
  }
});

test('an empty or broken file under a cut name is replaced by a valid cut', async () => {
  const [empty, garbage] = await extractCuts(roots, markedRef, [7, 8]);
  const files = [empty!, garbage!].map((c) => resolveAsset(c.src, roots));
  await fs.writeFile(files[0]!, '');
  await fs.writeFile(files[1]!, 'not a jpeg at all');

  const again = await extractCuts(roots, markedRef, [7, 8]);
  expect(again.map((c) => c.src.path)).toEqual([empty!.src.path, garbage!.src.path]);
  for (const [k, i] of [7, 8].entries()) {
    const meta = await sharp(files[k]!).metadata();
    expect([meta.format, meta.width, meta.height]).toEqual(['jpeg', 180, 320]);
    expect([again[k]!.width, again[k]!.height]).toEqual([180, 320]);
    expect(await frameIndexOf(await fs.readFile(files[k]!))).toBe(i);
  }
  expect((await cutsListing()).filter((n) => n.startsWith('.'))).toEqual([]);
});

test('a cut run removes temp entries an earlier run left more than an hour ago, and nothing else', async () => {
  const dir = cutsDir(roots.activityDir);
  await fs.mkdir(dir, { recursive: true });
  const hoursAgo = (h: number) => new Date(Date.now() - h * 3600 * 1000);
  const oldFolder = path.join(dir, '.tmp-999-oldfold');
  const oldFile = path.join(dir, '.tmp-999-oldfile.jpg');
  const fresh = path.join(dir, '.tmp-999-fresh');
  const oldOther = path.join(dir, '오래된 컷 메모.jpg');
  await fs.mkdir(oldFolder, { recursive: true });
  await fs.writeFile(path.join(oldFolder, 'c-00.jpg'), 'half');
  await fs.writeFile(oldFile, 'half');
  await fs.mkdir(fresh, { recursive: true });
  await fs.writeFile(oldOther, 'not ours to judge');
  for (const p of [oldFolder, oldFile, oldOther]) await fs.utimes(p, hoursAgo(2), hoursAgo(2));
  await fs.utimes(fresh, hoursAgo(0.5), hoursAgo(0.5));

  const cuts = await extractCuts(roots, markedRef, [61]); // 새로 뽑는 컷(아직 없는 프레임)
  expect(cuts).toHaveLength(1);
  const names = await cutsListing();
  expect(names).not.toContain('.tmp-999-oldfold');
  expect(names).not.toContain('.tmp-999-oldfile.jpg');
  expect(names).toContain('.tmp-999-fresh'); // 한 시간이 지나지 않은 것은 지금 도는 작업일 수 있다
  expect(names).toContain('오래된 컷 메모.jpg'); // .tmp-로 시작하지 않는 것은 건드리지 않는다
  await fs.rm(fresh, { recursive: true, force: true });
  await fs.rm(oldOther, { force: true });
});

test('cuts at the first and the last frame are the frames the preview shows, for 60 and 25 fps sources too', async () => {
  for (const fps of [60, 25]) {
    const v: FixtureVideo = { name: `표식 ${fps}fps.mp4`, width: 180, height: 320, frames: 2 * fps, fps, mark: true, draw: () => ({}) };
    await makeVideo(path.join(roots.activityDir, CLIPS), v);
    const r: AssetRef = { root: 'activity', path: `${CLIPS}/${v.name}` };
    const abs = resolveAsset(r, roots);
    const sheet = await openVideo(abs);
    expect(sheet.frameCount, `${fps} fps`).toBe(60); // 2초는 미리보기 기준(초당 30장) 60프레임
    const last = sheet.frameCount - 1;
    const cuts = await extractCuts(roots, r, [0, last]);
    const shown = [await frameIndexOf(await previewFrame(abs, 0)), await frameIndexOf(await previewFrame(abs, last))];
    const saved = await Promise.all(cuts.map(async (c) => frameIndexOf(await fs.readFile(resolveAsset(c.src, roots)))));
    expect(saved, `${fps} fps`).toEqual(shown);
    expect(shown[0], `${fps} fps`).toBe(0);
    expect(shown[1]! / fps, `${fps} fps: the last cut is at the end of the clip`).toBeGreaterThan(1.9);
    expect(cuts.map((c) => c.t)).toEqual([0, 1.967]);
  }
}, 120_000);

test('a 30 fps source: cuts at frame 0 and at the last frame hold exactly those frames', async () => {
  const s = await openVideo(markedFile);
  const cuts = await extractCuts(roots, markedRef, [0, s.frameCount - 1]);
  expect(await Promise.all(cuts.map(async (c) => frameIndexOf(await fs.readFile(resolveAsset(c.src, roots)))))).toEqual([0, 89]);
});
