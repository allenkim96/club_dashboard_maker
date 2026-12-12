import { afterAll, afterEach, beforeAll, expect, test, vi } from 'vitest';
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import sharp from 'sharp';
import { VideoError, stopAllFfmpeg } from '../../src/core/ffmpeg';
import {
  GIF_FPS, GIF_LANDSCAPE_WIDTH, GIF_MAX_SECONDS, GIF_MIN_SECONDS, GIF_PORTRAIT_WIDTH,
  estimateGifBytes, gifSize, makeGif, type GifSpeed,
} from '../../src/core/gif';
import { gifsDir, resolveAsset, type Roots } from '../../src/core/paths';
import type { AssetRef } from '../../src/core/types';
import { openVideo, previewFrame } from '../../src/core/video';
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

const RANGE = '영상 길이를 벗어난 구간입니다.';
const LENGTH = '움짤은 0.5초에서 10초 사이로 고르세요.';
const CLIPS = '영상 모음';

const still = (n: number): FixtureVideo => ({ name: `still ${n}.mp4`, width: 180, height: 320, frames: n, draw: () => ({}) });
/** 프레임 번호 표식이 있고, 상자가 조금씩 움직인다. */
const marked: FixtureVideo = {
  name: '표식 marked.mp4', width: 180, height: 320, frames: 90, mark: true,
  draw: (i) => ({ box: { x: 10 + i, y: 100, w: 40, h: 40 } }),
};
/** 저장 320×180 + 회전 정보: 보는 사람에게는 180×320 세로 영상. */
const rotated: FixtureVideo = { name: '세로 rotated.mp4', width: 320, height: 180, frames: 30, rotate: 90, draw: (i) => ({ box: { x: 10 + i, y: 40, w: 30, h: 30 } }) };
/** 손에 든 휴대폰처럼 화면 전체가 프레임마다 움직인다(크기 어림값을 잴 때 쓴다). */
const handheld = (name: string, width: number, height: number): FixtureVideo => ({
  name, width, height, frames: 20, mark: true,
  draw: (i) => ({ box: { x: width / 4 + 9 * i, y: height / 3, w: width / 4, h: width / 4 }, shift: { dx: 3 * i, dy: 2 * i } }),
});
const tall = handheld('세로 tall 1080.mp4', 1080, 1920);
const wide = handheld('가로 wide 1280.mp4', 1280, 720);

let tmp: string;
let roots: Roots;
const ref = (name: string): AssetRef => ({ root: 'activity', path: `${CLIPS}/${name}` });
const clips = () => path.join(roots.activityDir, CLIPS);
const markedRef = ref(marked.name);

beforeAll(async () => {
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), '내 드라이브 움짤 '));
  const clubRoot = path.join(tmp, '300야드 동호회');
  roots = { clubRoot, activityDir: path.join(clubRoot, '20260524 베르힐 영종 CC') };
  await Promise.all([marked, rotated, tall, wide].map((v) => makeVideo(clips(), v)));
  await openVideo(resolveAsset(markedRef, roots)); // 펼치기는 여기서 끝내 둔다: 아래 테스트들은 움짤 만들기만 잰다
}, 120_000);
afterEach(() => {
  ffmpegRuns.started = undefined;
});
afterAll(async () => {
  await stopAllFfmpeg();
  await fs.rm(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

type GifInfo = { format?: string; width: number; height: number; pages: number; loop?: number; delay: number[]; frames: number[] };
/** GIF를 sharp로 열어 크기, 장 수, 장면 간격, 되풀이 횟수와 장마다 읽은 프레임 번호를 돌려준다. */
async function inspect(file: string, readMarks = true): Promise<GifInfo> {
  const data = await fs.readFile(file);
  const meta = await sharp(data, { animated: true }).metadata();
  const pages = meta.pages ?? 1;
  const frames: number[] = [];
  if (readMarks) {
    for (let p = 0; p < pages; p++) frames.push(await frameIndexOf(await sharp(data, { page: p }).png().toBuffer()));
  }
  return { format: meta.format, width: meta.width, height: meta.pageHeight ?? meta.height, pages, loop: meta.loop, delay: meta.delay ?? [], frames };
}
const range = (from: number, to: number, step: number) => Array.from({ length: Math.floor((to - from) / step) + 1 }, (_, k) => from + k * step);
const gifListing = async () => (await fs.readdir(gifsDir(roots.activityDir)).catch(() => [] as string[])).sort();
async function sha1(file: string): Promise<string> {
  return crypto.createHash('sha1').update(await fs.readFile(file)).digest('hex');
}
/** 컷 이름과 같은 해시: 영상의 root, 상대 경로, 바이트 수, 고친 시각. */
async function videoHash(r: AssetRef): Promise<string> {
  const st = await fs.stat(resolveAsset(r, roots));
  return crypto.createHash('sha1').update(JSON.stringify([r.root, r.path, st.size, st.mtimeMs])).digest('hex').slice(0, 6);
}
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
/** 이 테스트가 만든 영상을 입력으로 가진 ffmpeg 프로세스(다른 프로세스는 건드리지 않는다). */
async function ffmpegProcessesUsing(marker: string): Promise<string[]> {
  const { stdout } = await execFileP('powershell.exe', ['-NoProfile', '-Command',
    `Get-CimInstance Win32_Process -Filter "Name='ffmpeg.exe'" | ForEach-Object { $_.CommandLine }`], { encoding: 'utf8' });
  return stdout.split(/\r?\n/).filter((l) => l.includes(marker));
}

test('speed 1 keeps every other frame of the range, starting at from', async () => {
  const gif = await makeGif(roots, markedRef, 20, 49, 1);
  expect([gif.from, gif.to, gif.speed]).toEqual([20, 49, 1]);
  const info = await inspect(resolveAsset(gif.src, roots));
  expect(info.format).toBe('gif');
  expect(info.pages).toBe(15);
  expect(info.frames).toEqual(range(20, 48, 2));
});

test('speed 0.5 keeps every frame of the range', async () => {
  const gif = await makeGif(roots, markedRef, 20, 49, 0.5);
  expect(gif.speed).toBe(0.5);
  const info = await inspect(resolveAsset(gif.src, roots));
  expect(info.pages).toBe(30);
  expect(info.frames).toEqual(range(20, 49, 1));
});

test('the gif plays at 15 frames a second and loops forever', async () => {
  expect(GIF_FPS).toBe(15);
  for (const [speed, pages] of [[1, 15], [0.5, 30]] as const) {
    const info = await inspect(resolveAsset((await makeGif(roots, markedRef, 20, 49, speed)).src, roots), false);
    expect(info.loop).toBe(0); // 0 = 끝없이
    expect(info.delay).toHaveLength(pages);
    // GIF의 장면 간격은 1/100초 단위다: 1/15초(66.7ms)는 70ms와 60ms를 섞어 맞춘다. 한 장마다 1/100초 안쪽.
    for (const d of info.delay) expect(Math.abs(d - 1000 / 15)).toBeLessThanOrEqual(10);
    // 전체 길이는 장 수 / 15초에서 1/100초 안쪽(마지막 장도 1/15초 동안 보인다).
    const total = info.delay.reduce((a, b) => a + b, 0);
    expect(Math.abs(total - (pages * 1000) / 15)).toBeLessThanOrEqual(10);
    // 속도 0.5는 같은 구간을 두 배 시간 동안 보여 준다: 1초 구간이 2초, 속도 1은 1초.
    expect(total).toBe(speed === 1 ? 1000 : 2000);
  }
});

test('a portrait phone video gives an upright gif 360 wide', async () => {
  expect(GIF_PORTRAIT_WIDTH).toBe(360);
  expect(gifSize(1080, 1920)).toEqual({ width: 360, height: 640 });
  expect(gifSize(180, 320)).toEqual({ width: 180, height: 320 }); // 원본이 더 좁으면 원본 폭
  expect(gifSize(720, 1281)).toEqual({ width: 360, height: 641 }); // 높이는 비율대로 반올림

  // 저장 320×180 + rotate 90: 보는 사람에게는 180×320이고 360보다 좁으므로 그대로.
  const turned = await makeGif(roots, ref(rotated.name), 0, 29, 1);
  expect([turned.width, turned.height]).toEqual([180, 320]);
  const t = await inspect(resolveAsset(turned.src, roots), false);
  expect([t.width, t.height]).toEqual([180, 320]);

  const big = await makeGif(roots, ref(tall.name), 0, 19, 0.5);
  expect([big.width, big.height]).toEqual([360, 640]);
  const b = await inspect(resolveAsset(big.src, roots));
  expect([b.width, b.height]).toEqual([360, 640]);
  expect(b.frames).toEqual(range(0, 19, 1)); // 줄이고 256색으로 바꿔도 같은 프레임, 바로 선 방향
}, 60_000);

test('a landscape video gives a gif 640 wide', async () => {
  expect(GIF_LANDSCAPE_WIDTH).toBe(640);
  expect(gifSize(1280, 720)).toEqual({ width: 640, height: 360 });
  expect(gifSize(1920, 1080)).toEqual({ width: 640, height: 360 });
  expect(gifSize(480, 270)).toEqual({ width: 480, height: 270 });
  const gif = await makeGif(roots, ref(wide.name), 2, 19, 1);
  expect([gif.width, gif.height]).toEqual([640, 360]);
  const info = await inspect(resolveAsset(gif.src, roots));
  expect([info.width, info.height]).toEqual([640, 360]);
  expect(info.frames).toEqual(range(2, 18, 2));
}, 60_000);

test('the file lands in 등록\\_도구\\움짤 with the range and speed in its name', async () => {
  expect(gifsDir(roots.activityDir)).toBe(path.join(path.resolve(roots.activityDir), '등록', '_도구', '움짤'));
  const hash = await videoHash(markedRef);
  const one = await makeGif(roots, markedRef, 20, 49, 1);
  const slow = await makeGif(roots, markedRef, 20, 49, 0.5);
  expect(one.src).toEqual({ root: 'activity', path: `등록/_도구/움짤/표식 marked-${hash}-f00020-00049-x1.gif` });
  expect(slow.src).toEqual({ root: 'activity', path: `등록/_도구/움짤/표식 marked-${hash}-f00020-00049-x05.gif` });
  for (const g of [one, slow]) {
    const abs = resolveAsset(g.src, roots);
    expect(abs).toBe(path.join(gifsDir(roots.activityDir), path.basename(g.src.path)));
    expect(g.bytes).toBe((await fs.stat(abs)).size);
    expect(g.bytes).toBeGreaterThan(0);
    expect([g.width, g.height]).toEqual([180, 320]);
  }
  // 다섯 자리 프레임 번호
  const late = await makeGif(roots, markedRef, 60, 89, 1);
  expect(path.basename(late.src.path)).toBe(`표식 marked-${hash}-f00060-00089-x1.gif`);
});

test('the same range and speed is reused, not remade', async () => {
  const first = await makeGif(roots, markedRef, 30, 59, 1);
  const abs = resolveAsset(first.src, roots);
  const old = new Date(Date.now() - 3 * 24 * 3600 * 1000);
  await fs.utimes(abs, old, old);
  const before = await fs.stat(abs);
  const bytes = await fs.readFile(abs);

  const runs = ffmpegRuns.count;
  const again = await makeGif(roots, markedRef, 30, 59, 1);
  expect(ffmpegRuns.count).toBe(runs);
  expect(again).toEqual(first);
  expect((await fs.stat(abs)).mtimeMs).toBe(before.mtimeMs);
  expect((await fs.readFile(abs)).equals(bytes)).toBe(true);

  // 속도가 다르면 다른 파일을 한 번의 ffmpeg 실행으로 만든다.
  const slow = await makeGif(roots, markedRef, 30, 59, 0.5);
  expect(ffmpegRuns.count - runs).toBe(1);
  expect(slow.src.path).not.toBe(first.src.path);
  expect((await fs.stat(abs)).mtimeMs).toBe(before.mtimeMs);
});

test('a zero-byte or garbage file under the final name is replaced', async () => {
  const cases: Array<[number, number, GifSpeed, () => Promise<Buffer>]> = [
    [0, 29, 1, async () => Buffer.alloc(0)],
    [0, 29, 0.5, async () => Buffer.from('GIF89a but not really a gif')],
    // 읽히지만 움직이지 않는 GIF(한 장)도 쓸 수 있는 움짤이 아니다.
    [1, 30, 1, () => sharp({ create: { width: 180, height: 320, channels: 3, background: '#000' } }).gif().toBuffer()],
  ];
  for (const [from, to, speed, junk] of cases) {
    const made = await makeGif(roots, markedRef, from, to, speed);
    const abs = resolveAsset(made.src, roots);
    await fs.writeFile(abs, await junk());

    const runs = ffmpegRuns.count;
    const again = await makeGif(roots, markedRef, from, to, speed);
    expect(ffmpegRuns.count - runs).toBe(1);
    expect(again.src).toEqual(made.src);
    const info = await inspect(abs);
    expect(info.format).toBe('gif');
    expect(info.frames).toEqual(range(from, to, speed === 1 ? 2 : 1));
    expect(again.bytes).toBe((await fs.stat(abs)).size);
  }
  expect((await gifListing()).filter((n) => n.startsWith('.'))).toEqual([]);
});

test('refuses a range outside the video, a reversed range and non-integers', async () => {
  const { frameCount } = await openVideo(resolveAsset(markedRef, roots));
  expect(frameCount).toBe(90);
  const listing = await gifListing();
  const runs = ffmpegRuns.count;
  const cases: Array<[number, number]> = [
    [-1, 20], [70, frameCount], [75, frameCount + 10], [49, 20], [30, 30],
    [1.5, 30], [0, 29.5], [Number.NaN, 30], [0, Number.POSITIVE_INFINITY],
  ];
  for (const [from, to] of cases) {
    const err = await makeGif(roots, markedRef, from, to, 1).catch((e) => e);
    expect(err, `${from}..${to}`).toBeInstanceOf(VideoError);
    expect(err.message).toBe(RANGE);
  }
  for (const speed of [2, 0, 0.25, Number.NaN]) {
    const err = await makeGif(roots, markedRef, 20, 49, speed as GifSpeed).catch((e) => e);
    expect(err, String(speed)).toBeInstanceOf(VideoError);
    expect(err.message).toMatch(/^[가-힣]/);
    expect(err.message).toMatch(/속도/);
  }
  expect(ffmpegRuns.count).toBe(runs); // 하나도 만들지 않는다
  expect(await gifListing()).toEqual(listing);
  // 마지막 프레임까지는 된다.
  const last = await makeGif(roots, markedRef, frameCount - 30, frameCount - 1, 0.5);
  expect((await inspect(resolveAsset(last.src, roots))).frames).toEqual(range(60, 89, 1));
});

test('refuses a range shorter than half a second or longer than ten seconds', async () => {
  expect([GIF_MIN_SECONDS, GIF_MAX_SECONDS]).toEqual([0.5, 10]);
  const long = await makeVideo(clips(), still(301));
  const longRef = ref(still(301).name);
  await openVideo(long);
  const listing = await gifListing();
  const runs = ffmpegRuns.count;
  for (const [from, to] of [[0, 13], [40, 53], [0, 300]] as const) { // 14프레임, 14프레임, 301프레임
    const err = await makeGif(roots, longRef, from, to, 1).catch((e) => e);
    expect(err, `${from}..${to}`).toBeInstanceOf(VideoError);
    expect(err.message).toBe(LENGTH);
  }
  expect(ffmpegRuns.count).toBe(runs);
  expect(await gifListing()).toEqual(listing);

  // 경계: 15프레임(0.5초)과 300프레임(10초)은 된다.
  const shortest = await makeGif(roots, longRef, 0, 14, 0.5);
  expect((await inspect(resolveAsset(shortest.src, roots), false)).pages).toBe(15);
  const longest = await makeGif(roots, longRef, 1, 300, 1);
  const info = await inspect(resolveAsset(longest.src, roots), false);
  expect(info.pages).toBe(150);
  expect(info.delay.reduce((a, b) => a + b, 0)).toBe(10_000);
}, 60_000);

test('a replaced video does not reuse the old gif', async () => {
  const name = '교체 replaced.mp4';
  await makeVideo(clips(), { ...still(60), name });
  const old = await makeGif(roots, ref(name), 10, 39, 1);
  const oldFile = resolveAsset(old.src, roots);
  const oldState = [(await fs.stat(oldFile)).mtimeMs, await sha1(oldFile)];

  // 같은 경로에 다른 영상(다른 내용, 다른 크기와 시각)을 덮어쓴다.
  await new Promise((r) => setTimeout(r, 20));
  await makeVideo(clips(), { ...marked, name });
  const fresh = await makeGif(roots, ref(name), 10, 39, 1);
  expect(fresh.src.path).not.toBe(old.src.path);
  expect(fresh.src.path).toBe(`등록/_도구/움짤/교체 replaced-${await videoHash(ref(name))}-f00010-00039-x1.gif`);
  expect((await inspect(resolveAsset(fresh.src, roots))).frames).toEqual(range(10, 38, 2));
  // 옛 움짤은 건드리지 않는다.
  expect([(await fs.stat(oldFile)).mtimeMs, await sha1(oldFile)]).toEqual(oldState);
}, 60_000);

test('writes only under 움짤 and leaves the video untouched', async () => {
  const file = await makeVideo(clips(), { ...marked, name: '원본 gif source.mp4' });
  const r = ref('원본 gif source.mp4');
  await openVideo(file);
  const hash = await sha1(file);
  const before = await tree(roots.clubRoot);

  const made = [await makeGif(roots, r, 5, 40, 1), await makeGif(roots, r, 50, 70, 0.5)];
  expect(await sha1(file)).toBe(hash);
  const after = await tree(roots.clubRoot);
  const changed = [...after].filter(([p, t]) => before.get(p) !== t).map(([p]) => p).sort();
  const prefix = `${path.basename(roots.activityDir)}/등록/_도구/움짤/`;
  expect(changed).toEqual(made.map((g) => `${path.basename(roots.activityDir)}/${g.src.path}`).sort());
  expect(changed.every((p) => p.startsWith(prefix))).toBe(true);
  expect([...before.keys()].every((p) => after.has(p))).toBe(true);
  // 임시 파일이 남지 않는다.
  expect((await gifListing()).every((n) => n.endsWith('.gif') && !n.startsWith('.'))).toBe(true);
});

test('a stopped run leaves no gif and no temp file, and a retry works', async () => {
  // 이름에 다른 테스트 파일이 찾는 표식(예: 'stopped.mp4')이 들어가지 않게 한다: 테스트 파일들은 함께 돈다.
  const name = '중단 gif halted.mp4';
  const file = await makeVideo(clips(), { ...marked, name, width: 360, height: 640, frames: 60 });
  const r = ref(name);
  await openVideo(file); // 펼치기는 미리 끝낸다: 아래에서 멈추는 것은 움짤 만들기다
  const listing = await gifListing();
  ffmpegRuns.started = () => { void stopAllFfmpeg(); };
  const err = await makeGif(roots, r, 0, 59, 0.5).catch((e) => e);
  ffmpegRuns.started = undefined;
  expect(err).toBeInstanceOf(VideoError);
  expect(err.message).toMatch(/^[가-힣]/);
  expect(await gifListing()).toEqual(listing);
  expect(await ffmpegProcessesUsing('gif halted.mp4')).toEqual([]);

  const gif = await makeGif(roots, r, 0, 59, 0.5);
  expect([gif.width, gif.height]).toEqual([360, 640]);
  const info = await inspect(resolveAsset(gif.src, roots));
  expect(info.frames).toEqual(range(0, 59, 1));
  expect((await gifListing()).filter((n) => n.startsWith('.'))).toEqual([]);
}, 60_000);

test('works on a path with Korean and spaces', async () => {
  const sub = '스윙 영상 %d 100% 모음';
  const file = await makeVideo(path.join(roots.activityDir, sub), { ...marked, name: '김 프로 드라이버 스윙 01.mp4' });
  expect(file).toMatch(/[가-힣]/);
  const gif = await makeGif(roots, { root: 'activity', path: `${sub}/김 프로 드라이버 스윙 01.mp4` }, 3, 32, 1);
  expect(path.basename(gif.src.path)).toMatch(/^김 프로 드라이버 스윙 01-[0-9a-f]{6}-f00003-00032-x1\.gif$/);
  expect((await inspect(resolveAsset(gif.src, roots))).frames).toEqual(range(3, 31, 2));

  // 동호회 폴더의 영상도 활동 폴더의 움짤 폴더에 만든다.
  const clubFile = path.join(roots.clubRoot, '공용 영상', '단체 스윙.mp4');
  await fs.mkdir(path.dirname(clubFile), { recursive: true });
  await fs.copyFile(file, clubFile);
  const fromClub = await makeGif(roots, { root: 'club', path: '공용 영상/단체 스윙.mp4' }, 3, 32, 1);
  expect(fromClub.src.root).toBe('activity');
  expect(fromClub.src.path).toMatch(/^등록\/_도구\/움짤\/단체 스윙-[0-9a-f]{6}-f00003-00032-x1\.gif$/);
});

test('estimateGifBytes is within a factor of three of the real size', async () => {
  expect(estimateGifBytes(360, 640, 45)).toBe(Math.round(estimateGifBytes(360, 640, 1) * 45));
  expect(estimateGifBytes(360, 640, 90)).toBeGreaterThan(estimateGifBytes(360, 640, 45));
  for (const [video, from, to, speed] of [[tall, 0, 19, 0.5], [wide, 0, 19, 0.5], [tall, 0, 19, 1]] as const) {
    const gif = await makeGif(roots, ref(video.name), from, to, speed);
    const frames = speed === 1 ? Math.ceil((to - from + 1) / 2) : to - from + 1;
    const guess = estimateGifBytes(gif.width, gif.height, frames);
    expect(guess / gif.bytes, `${video.name} ${speed}: guess ${guess}, real ${gif.bytes}`).toBeGreaterThan(1 / 3);
    expect(guess / gif.bytes, `${video.name} ${speed}: guess ${guess}, real ${gif.bytes}`).toBeLessThan(3);
  }
}, 60_000);

test('a gif run removes temp entries an earlier run left more than an hour ago, and nothing else', async () => {
  const dir = gifsDir(roots.activityDir);
  await fs.mkdir(dir, { recursive: true });
  const hoursAgo = (h: number) => new Date(Date.now() - h * 3600 * 1000);
  const oldGif = path.join(dir, '.tmp-999-oldgif.gif');
  const fresh = path.join(dir, '.tmp-999-fresh.gif');
  const oldOther = path.join(dir, '남겨 둘 움짤.gif');
  for (const p of [oldGif, fresh, oldOther]) await fs.writeFile(p, 'half');
  for (const p of [oldGif, oldOther]) await fs.utimes(p, hoursAgo(2), hoursAgo(2));
  await fs.utimes(fresh, hoursAgo(0.5), hoursAgo(0.5));
  // 다른 폴더의 .tmp-는 이 정리의 대상이 아니다
  const elsewhere = path.join(roots.activityDir, '등록', '_도구', '.tmp-999-elsewhere');
  await fs.writeFile(elsewhere, 'half');
  await fs.utimes(elsewhere, hoursAgo(2), hoursAgo(2));

  await makeGif(roots, markedRef, 3, 40, 0.5); // 아직 없는 구간: 새로 만든다
  const names = await fs.readdir(dir);
  expect(names).not.toContain('.tmp-999-oldgif.gif');
  expect(names).toContain('.tmp-999-fresh.gif');
  expect(names).toContain('남겨 둘 움짤.gif');
  expect(await fs.readdir(path.dirname(elsewhere))).toContain('.tmp-999-elsewhere');
  for (const p of [fresh, oldOther, elsewhere]) await fs.rm(p, { force: true });
});

test('gifs over [0, n] and ending on the last frame start and end on the picked frames', async () => {
  const s = await openVideo(resolveAsset(markedRef, roots));
  const last = s.frameCount - 1; // 89
  const fromStart = await inspect(resolveAsset((await makeGif(roots, markedRef, 0, 30, 1)).src, roots));
  expect(fromStart.frames).toEqual(range(0, 30, 2));
  const toEnd = await inspect(resolveAsset((await makeGif(roots, markedRef, last - 30, last, 1)).src, roots));
  expect(toEnd.frames).toEqual(range(last - 30, last, 2));
  const slowEnd = await inspect(resolveAsset((await makeGif(roots, markedRef, last - 14, last, 0.5)).src, roots));
  expect(slowEnd.frames).toEqual(range(last - 14, last, 1));
}, 60_000);

test('a 60 fps source gives a gif whose frames are the preview frames of the range, first and last included', async () => {
  const v: FixtureVideo = { name: '표식 60fps.mp4', width: 180, height: 320, frames: 120, fps: 60, mark: true, draw: (i) => ({ box: { x: 10 + i, y: 100, w: 40, h: 40 } }) };
  await makeVideo(clips(), v);
  const r = ref(v.name);
  const abs = resolveAsset(r, roots);
  const last = (await openVideo(abs)).frameCount - 1;
  expect(last).toBe(59);
  for (const [from, to] of [[0, 20], [last - 20, last]] as const) {
    const info = await inspect(resolveAsset((await makeGif(roots, r, from, to, 1)).src, roots));
    const preview = await Promise.all(range(from, to, 2).map(async (f) => frameIndexOf(await previewFrame(abs, f))));
    expect(info.frames, `${from}-${to}`).toEqual(preview);
    expect(info.frames[0], `${from}-${to} starts on the picked frame`).toBe(await frameIndexOf(await previewFrame(abs, from)));
    expect(info.frames.at(-1), `${from}-${to} ends on the picked frame`).toBe(await frameIndexOf(await previewFrame(abs, to)));
  }
}, 120_000);
