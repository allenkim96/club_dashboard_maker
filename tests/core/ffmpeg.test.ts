import { afterAll, afterEach, expect, test } from 'vitest';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import sharp from 'sharp';
import { FFMPEG_MISSING, VideoError, ffmpegPath, runFfmpeg, stopAllFfmpeg } from '../../src/core/ffmpeg';
import { frameIndexOf, makeVideo, type FixtureVideo } from '../helpers/video';

const execFileP = promisify(execFile);
const still = (n: number): FixtureVideo => ({ name: 'still.mp4', width: 180, height: 320, frames: n, draw: () => ({}) });

let tmp: string | undefined;
async function tempDir(): Promise<string> {
  tmp ??= await fs.mkdtemp(path.join(os.tmpdir(), '내 드라이브 테스트 '));
  return path.join(tmp, '영상 모음');
}
async function firstFrame(file: string, extra: string[] = []): Promise<Buffer> {
  const chunks: Buffer[] = [];
  await runFfmpeg([...extra, '-i', file, '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', 'pipe:1'], { onStdout: (c) => chunks.push(c) });
  return Buffer.concat(chunks);
}
/** 이 테스트가 만든 임시 폴더를 입력으로 가진 ffmpeg 프로세스가 남아 있는지(다른 프로세스는 건드리지 않는다). */
async function ffmpegProcessesUsing(marker: string): Promise<string[]> {
  const { stdout } = await execFileP('powershell.exe', ['-NoProfile', '-Command',
    `Get-CimInstance Win32_Process -Filter "Name='ffmpeg.exe'" | ForEach-Object { $_.CommandLine }`], { encoding: 'utf8' });
  return stdout.split(/\r?\n/).filter((l) => l.includes(marker));
}

afterEach(() => {
  delete process.env.CLUB_POST_MAKER_FFMPEG;
});
afterAll(async () => {
  await stopAllFfmpeg();
  if (tmp) await fs.rm(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

test('runs from a Korean path with spaces', async () => {
  const file = await makeVideo(await tempDir(), still(30));
  expect(file).toContain('내 드라이브 테스트 ');
  expect(file).toContain('영상 모음');
  expect((await sharp(await firstFrame(file)).metadata()).width).toBe(180);
});

test('decodes HEVC', async () => {
  const file = await makeVideo(await tempDir(), { ...still(10), name: 'hevc.mp4', codec: 'hevc' });
  const { stderr } = await execFileP(ffmpegPath(), ['-hide_banner', '-i', file, '-t', '0.01', '-f', 'null', '-']).catch((e) => e as { stderr: string });
  expect(stderr).toMatch(/Video: hevc/);
  const meta = await sharp(await firstFrame(file)).metadata();
  expect([meta.width, meta.height]).toEqual([180, 320]);
});

test('decodes H.264', async () => {
  const file = await makeVideo(await tempDir(), { ...still(10), name: 'h264.mp4', codec: 'h264' });
  expect((await sharp(await firstFrame(file)).metadata()).height).toBe(320);
});

test('a file that is not a video fails with a sentence', async () => {
  const bad = path.join(await tempDir(), '글자.mp4');
  await fs.mkdir(path.dirname(bad), { recursive: true });
  await fs.writeFile(bad, 'this is not a video');
  const err = await runFfmpeg(['-i', bad, '-f', 'null', '-']).catch((e) => e);
  expect(err).toBeInstanceOf(VideoError);
  expect(err.message).toMatch(/^영상을 읽지 못했습니다\./);
});

test('missing binary', () => {
  process.env.CLUB_POST_MAKER_FFMPEG = path.join(os.tmpdir(), '없는 폴더', 'ffmpeg.exe');
  expect(() => ffmpegPath()).toThrow(FFMPEG_MISSING);
  expect(() => ffmpegPath()).toThrow(VideoError);
});

test('runFfmpeg with a missing binary rejects instead of throwing', async () => {
  process.env.CLUB_POST_MAKER_FFMPEG = path.join(os.tmpdir(), '없는 폴더', 'ffmpeg.exe');
  let promise: Promise<void> | undefined;
  expect(() => { promise = runFfmpeg(['-version']); }).not.toThrow();
  await expect(promise).rejects.toThrow(FFMPEG_MISSING);
});

test('CLUB_POST_MAKER_FFMPEG overrides the bundled binary', async () => {
  const bundled = ffmpegPath();
  process.env.CLUB_POST_MAKER_FFMPEG = bundled;
  expect(ffmpegPath()).toBe(bundled);
});

test('timeout stops the process', async () => {
  const file = await makeVideo(await tempDir(), { ...still(30), name: 'timeout.mp4' });
  // 입력을 끝없이 되풀이해 스스로는 끝나지 않는 작업.
  const args = ['-stream_loop', '-1', '-re', '-i', file, '-f', 'null', '-'];
  const started = Date.now();
  const err = await runFfmpeg(args, { timeoutMs: 50 }).catch((e) => e);
  expect(err).toBeInstanceOf(VideoError);
  expect(err.message).toBe('영상 처리가 너무 오래 걸려 멈췄습니다. 더 짧은 영상으로 해 보세요.');
  expect(Date.now() - started).toBeLessThan(5000);
  expect(await ffmpegProcessesUsing('timeout.mp4')).toEqual([]);
}, 30_000);

test('stopAllFfmpeg ends running work', async () => {
  const file = await makeVideo(await tempDir(), { ...still(30), name: 'stopall.mp4' });
  const args = ['-stream_loop', '-1', '-re', '-i', file, '-f', 'null', '-'];
  let settled = 0;
  const a = runFfmpeg(args).catch((e) => e).finally(() => settled++);
  const b = runFfmpeg(args).catch((e) => e).finally(() => settled++);
  await new Promise((r) => setTimeout(r, 1000));
  expect(settled).toBe(0); // -re 로 끝없이 도는 작업이므로 스스로 끝나지 않는다
  expect(await ffmpegProcessesUsing('stopall.mp4')).toHaveLength(2); // 확인 도구가 실행 중인 ffmpeg을 실제로 본다
  await stopAllFfmpeg();
  expect(settled).toBe(2); // 풀리는 시점에 두 작업 모두 끝나 있다
  expect(await ffmpegProcessesUsing('stopall.mp4')).toEqual([]);
  expect(await a).toBeInstanceOf(VideoError);
  expect(await b).toBeInstanceOf(VideoError);
}, 30_000);

test('a throwing onStdout stops ffmpeg and rejects instead of crashing the process', async () => {
  const file = await makeVideo(await tempDir(), { ...still(30), name: 'throwing.mp4' });
  let calls = 0;
  const err = await runFfmpeg(['-stream_loop', '-1', '-re', '-i', file, '-f', 'rawvideo', '-pix_fmt', 'gray', 'pipe:1'], {
    timeoutMs: 10_000,
    onStdout: () => { calls++; throw new Error('parser broke'); },
  }).catch((e: unknown) => e);
  expect(calls).toBeGreaterThanOrEqual(1);
  expect(err).toBeInstanceOf(VideoError);
  expect((err as VideoError).message).toBe('영상을 읽지 못했습니다. 영상 파일이 손상되었거나 지원하지 않는 형식인지 확인하세요.');
  expect(((err as VideoError).cause as Error).message).toBe('parser broke');
  expect(await ffmpegProcessesUsing('throwing.mp4')).toEqual([]);
}, 30_000);

test('rotate: 90 is stored sideways and decodes upright-rotated', async () => {
  const file = await makeVideo(await tempDir(), { name: 'rot.mp4', width: 320, height: 180, frames: 10, rotate: 90, draw: () => ({}) });
  const meta = await sharp(await firstFrame(file)).metadata();
  expect([meta.width, meta.height]).toEqual([180, 320]);
  const raw = await sharp(await firstFrame(file, ['-noautorotate'])).metadata();
  expect([raw.width, raw.height]).toEqual([320, 180]);
  expect(await fs.readdir(path.dirname(file))).not.toContain('rot.mp4.눕힘.mp4');
});

test('shift changes the pixels of the whole frame', async () => {
  const file = await makeVideo(await tempDir(), {
    name: 'shift.mp4', width: 180, height: 320, frames: 4, codec: 'h264',
    draw: (i) => ({ shift: { dx: i === 0 ? 0 : 5, dy: i === 0 ? 0 : 3 } }),
  });
  const grab = async (n: number) => {
    const chunks: Buffer[] = [];
    await runFfmpeg(['-i', file, '-vf', `select=eq(n\\,${n})`, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'gray', 'pipe:1'], { onStdout: (c) => chunks.push(c) });
    return Buffer.concat(chunks);
  };
  const [a, b] = [await grab(0), await grab(1)];
  let changed = 0;
  for (let k = 0; k < a.length; k++) if (Math.abs(a[k] - b[k]) > 20) changed++;
  expect(changed / a.length).toBeGreaterThan(0.2);
});

test('frameIndexOf reads the mark after scaling and JPEG compression', async () => {
  const file = await makeVideo(await tempDir(), { name: 'mark.mp4', width: 180, height: 320, frames: 91, mark: true, draw: () => ({}) });
  for (const [n, size] of [[0, [270, 480]], [1, [240, 427]], [37, [270, 480]], [89, [240, 427]], [90, [180, 320]]] as const) {
    const chunks: Buffer[] = [];
    await runFfmpeg(['-i', file, '-vf', `select=eq(n\\,${n})`, '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', 'pipe:1'], { onStdout: (c) => chunks.push(c) });
    const jpeg = await sharp(Buffer.concat(chunks)).resize(size[0], size[1], { fit: 'fill' }).jpeg({ quality: 70 }).toBuffer();
    expect(await frameIndexOf(jpeg)).toBe(n);
  }
});

test('frameIndexOf reads high frame numbers (all 8 bits) from a small JPEG', async () => {
  const file = await makeVideo(await tempDir(), { name: 'many.mp4', width: 180, height: 320, frames: 256, mark: true, codec: 'h264', draw: () => ({}) });
  for (const n of [2, 85, 170, 255]) {
    const chunks: Buffer[] = [];
    await runFfmpeg(['-i', file, '-vf', `select=eq(n\\,${n})`, '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', 'pipe:1'], { onStdout: (c) => chunks.push(c) });
    const jpeg = await sharp(Buffer.concat(chunks)).resize(240, 427, { fit: 'fill' }).jpeg({ quality: 60 }).toBuffer();
    expect(await frameIndexOf(jpeg)).toBe(n);
  }
});

test('a 90-frame 180x320 clip is made in well under ten seconds', async () => {
  const started = Date.now();
  const file = await makeVideo(await tempDir(), { ...still(90), name: 'fast.mp4' });
  expect((await fs.stat(file)).size).toBeGreaterThan(0);
  expect(Date.now() - started).toBeLessThan(10_000); // 느린 PC에서도 흔들리지 않는 넉넉한 한계
}, 30_000);
