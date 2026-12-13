import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { VideoError, runFfmpeg } from './ffmpeg';
import { motionScores, pickCandidates } from './motion';
import { assertWritable, cutsDir, resolveAsset, userDir, type Roots } from './paths';
import { renameWithRetry } from './rename';
import type { AssetRef } from './types';

export const PREVIEW_FPS = 30;
export const PREVIEW_HEIGHT = 480;
export const MAX_SECONDS = 120;

export type VideoSheet = {
  key: string;                 // 캐시 폴더 이름: sha1(절대 경로, 크기, 고친 시각)
  frameCount: number; fps: 30; duration: number;      // duration = frameCount / 30
  width: number; height: number;                      // 보는 사람 기준(회전 반영)의 원본 크기
  previewWidth: number; previewHeight: number;
  motion: number[];            // 프레임마다 0~1(가장 큰 값이 1, 모두 0이면 모두 0)
  candidates: number[];        // pickCandidates의 결과
};

const TOO_LONG = '2분보다 긴 영상은 펼칠 수 없습니다. 필요한 부분만 잘라 낸 영상을 쓰세요.';
const NOT_VIDEO = '영상을 읽을 수 없습니다. 파일이 깨졌거나 영상이 아닙니다.';
export const OUT_OF_RANGE = '영상 길이를 벗어난 프레임은 볼 수 없습니다.';
const CUT_COUNT = '컷은 한 번에 1~6개까지 뽑을 수 있습니다.';
/** 영상에 없는 프레임을 고른 컷 요청에 쓰는 문장(움짤 구간은 gif.ts의 문장). */
const CUT_RANGE = '영상 길이를 벗어난 컷입니다.';
const CUT_DUPLICATE = '같은 프레임을 두 번 고를 수 없습니다. 다른 프레임을 고르세요.';
const CUT_UNSAVED = '컷을 저장하지 못했습니다. 다시 시도하세요.';

const ANALYSIS_WIDTH = 64;
const POSTER_SIZE = 320;
const PROBE_TIMEOUT_MS = 60_000;
const MOTION_GRID = { cols: 6, rows: 8 }; // motionScores가 받는 가장 작은 프레임
const DAY_MS = 24 * 3600 * 1000;
const MAX_CUTS = 6;
const CUT_QUALITY = 2; // mjpeg -q:v: 2가 가장 좋은 쪽(기본 qmin)이다. 원본과 눈으로 구별되지 않는다.

/**
 * 미리보기 프레임 번호의 정의. 입력은 자르지 않고(-ss 없음), 자동 회전을 켠 채 첫 영상 스트림을 풀어
 * 이 필터를 맨 앞에 둔다. n번째로 나온 프레임이 프레임 n(0부터)이다. 원본 크기 컷도 같은 앞부분에 select를 붙여 고른다.
 */
export const FRAME_CHAIN = `fps=${PREVIEW_FPS}`;

const cacheRoot = () => path.join(userDir(), 'cache', 'video');
const cacheRoots = () => ({ clubRoot: userDir(), activityDir: userDir() });
const sheetFile = (key: string) => path.join(cacheRoot(), key, 'sheet.json');
const frameFile = (key: string, index: number) => path.join(cacheRoot(), key, `f-${String(index + 1).padStart(5, '0')}.jpg`);
const posterFile = (key: string) => path.join(cacheRoot(), `poster-${key}.jpg`);
export const TEMP_PREFIX = '.tmp-';
/** 이보다 오래된 .tmp- 항목은 갑자기 끝난 지난 실행이 남긴 것이다(한 작업은 길어야 몇 분). */
const STALE_TEMP_MS = 3600 * 1000;

async function videoKey(absPath: string): Promise<string> {
  const st = await fs.stat(absPath);
  return crypto.createHash('sha1').update(JSON.stringify([path.resolve(absPath), st.size, st.mtimeMs])).digest('hex');
}

type Probe = { duration: number; width: number; height: number };

/**
 * ffmpeg이 입력을 연 뒤 적는 설명(Duration, 첫 영상 스트림의 크기, 회전)을 읽는다. 출력이 없으므로 ffmpeg은 늘 실패로 끝나고,
 * runFfmpeg은 그때 stderr를 cause에 담는다. cause가 글자가 아니면(ffmpeg 없음, 중단, 시간 초과) 그 오류를 그대로 던진다.
 */
async function probe(absPath: string): Promise<Probe> {
  const err = await runFfmpeg(['-loglevel', 'info', '-i', absPath], { timeoutMs: PROBE_TIMEOUT_MS }).then(() => null, (e: unknown) => e);
  if (!(err instanceof VideoError)) throw err ?? new VideoError(NOT_VIDEO);
  if (typeof err.cause !== 'string') throw err;
  const text = err.cause;

  const d = /Duration: (\d+):(\d{2}):(\d{2}(?:\.\d+)?)/.exec(text);
  const lines = text.split(/\r?\n/);
  const at = lines.findIndex((l) => /^\s*Stream #\d+:\d+.*: Video: /.test(l));
  const size = at < 0 ? null : /, (\d+)x(\d+)[\s,]/.exec(lines[at]!);
  if (!d || !size) throw new VideoError(NOT_VIDEO);

  let rotation = 0;
  for (const line of lines.slice(at + 1)) {
    if (/^\s*Stream #/.test(line)) break;
    const r = /displaymatrix: rotation of (-?[\d.]+) degrees/.exec(line);
    if (r) rotation = Math.round(Number(r[1]));
  }
  const sideways = Math.abs(rotation) % 180 === 90;
  const [w, h] = [Number(size[1]), Number(size[2])];
  return {
    duration: Number(d[1]) * 3600 + Number(d[2]) * 60 + Number(d[3]),
    width: sideways ? h : w,
    height: sideways ? w : h,
  };
}

/** yuv4mpegpipe(Cmono)로 오는 회색조 프레임을 조각에 상관없이 온전한 프레임으로 다시 모은다. */
class MonoY4mReader {
  width = 0;
  height = 0;
  readonly frames: Uint8Array[] = [];
  private pending: Buffer = Buffer.alloc(0);
  private headerDone = false;

  push(chunk: Buffer): void {
    this.pending = this.pending.length ? Buffer.concat([this.pending, chunk]) : chunk;
    for (;;) {
      const nl = this.pending.indexOf(0x0a);
      if (nl < 0) return;
      const line = this.pending.subarray(0, nl).toString('latin1');
      if (!this.headerDone) {
        const w = / W(\d+)/.exec(line);
        const h = / H(\d+)/.exec(line);
        if (!line.startsWith('YUV4MPEG2 ') || !w || !h || !/ Cmono( |$)/.test(line)) throw new Error(`unexpected y4m header: ${line}`);
        this.width = Number(w[1]);
        this.height = Number(h[1]);
        this.headerDone = true;
        this.pending = this.pending.subarray(nl + 1);
        continue;
      }
      if (!line.startsWith('FRAME')) throw new Error(`unexpected y4m frame header: ${line.slice(0, 40)}`);
      const size = this.width * this.height;
      if (this.pending.length < nl + 1 + size) return;
      this.frames.push(Uint8Array.from(this.pending.subarray(nl + 1, nl + 1 + size)));
      this.pending = this.pending.subarray(nl + 1 + size);
    }
  }

  /** 끝에 남은 반쪽 프레임이 있으면 버리고 알려 준다. */
  get leftover(): number {
    return this.pending.length;
  }
}

const frameName = /^f-(\d{5})\.jpg$/;

/**
 * dir(활동의 등록\_도구\컷이나 움짤) 바로 아래에서, 이름이 .tmp-로 시작하고 한 시간 넘게 고치지 않은 항목을 지운다.
 * 도구가 갑자기 끝나(창 닫기, 전원) 지우지 못한 임시 파일·폴더다. 지우지 못해도 사용자의 작업은 계속한다.
 */
export async function removeStaleTemps(dir: string, roots: Roots): Promise<void> {
  let names: string[];
  try {
    names = await fs.readdir(dir);
  } catch {
    return;
  }
  const cutoff = Date.now() - STALE_TEMP_MS;
  for (const name of names.filter((n) => n.startsWith(TEMP_PREFIX))) {
    const full = path.join(dir, name);
    try {
      assertWritable(full, roots);
      if ((await fs.lstat(full)).mtimeMs >= cutoff) continue;
      await fs.rm(full, { recursive: true, force: true, maxRetries: 2, retryDelay: 100 });
    } catch {
      // 다음 작업 때 다시 해 본다.
    }
  }
}

async function readSheet(key: string): Promise<VideoSheet | null> {
  try {
    const sheet = JSON.parse(await fs.readFile(sheetFile(key), 'utf8')) as VideoSheet;
    if (sheet.key !== key || !Number.isInteger(sheet.frameCount) || !Array.isArray(sheet.motion)) return null;
    return sheet;
  } catch {
    return null;
  }
}

/** 영상을 한 번 풀어 미리보기 JPEG과 분석용 회색조 프레임을 함께 만들고, 다 만든 폴더를 자리에 놓는다. */
async function build(absPath: string, key: string): Promise<VideoSheet> {
  const info = await probe(absPath);
  if (info.duration > MAX_SECONDS) throw new VideoError(TOO_LONG);

  const root = cacheRoot();
  const tmp = path.join(root, `${TEMP_PREFIX}${key}-${process.pid}-${crypto.randomBytes(4).toString('hex')}`);
  assertWritable(tmp, cacheRoots());
  await fs.mkdir(tmp, { recursive: true });
  try {
    const reader = new MonoY4mReader();
    let parseError: unknown;
    const pattern = path.join(tmp.replaceAll('%', '%%'), 'f-%05d.jpg');
    await runFfmpeg([
      '-i', absPath,
      '-filter_complex',
      `[0:v:0]${FRAME_CHAIN},split=2[p][a];`
        + `[p]scale=-2:${PREVIEW_HEIGHT},format=yuvj420p[preview];`
        + `[a]scale=${ANALYSIS_WIDTH}:-2,format=gray[analysis]`,
      '-map', '[preview]', '-fps_mode', 'passthrough', '-c:v', 'mjpeg', '-q:v', '5', '-f', 'image2', '-start_number', '1', pattern,
      '-map', '[analysis]', '-fps_mode', 'passthrough', '-f', 'yuv4mpegpipe', 'pipe:1',
    ], {
      // 이 콜백에서 던지면 스트림 처리기의 잡히지 않는 예외가 된다: 모아 두었다가 끝난 뒤에 던진다.
      onStdout: (chunk) => {
        if (parseError) return;
        try { reader.push(chunk); } catch (e) { parseError = e; }
      },
    });
    if (parseError || reader.leftover > 0) throw new VideoError(NOT_VIDEO, { cause: parseError ?? 'partial analysis frame' });

    // 미리보기 파일 수와 분석 프레임 수가 다르면 적은 쪽에 맞춘다(뒤쪽 여분을 버린다).
    const numbers = (await fs.readdir(tmp)).map((n) => frameName.exec(n)).filter((m) => m !== null).map((m) => Number(m[1])).sort((a, b) => a - b);
    let files = 0;
    while (files < numbers.length && numbers[files] === files + 1) files++;
    const frameCount = Math.min(files, reader.frames.length);
    if (frameCount === 0) throw new VideoError(NOT_VIDEO);
    await Promise.all(numbers.filter((n) => n > frameCount).map((n) => fs.rm(path.join(tmp, `f-${String(n).padStart(5, '0')}.jpg`))));
    const frames = reader.frames.slice(0, frameCount);

    const raw = reader.height >= MOTION_GRID.rows && reader.width >= MOTION_GRID.cols
      ? motionScores(frames, reader.width, reader.height)
      : frames.map(() => 0);
    const max = raw.reduce((m, v) => Math.max(m, v), 0);
    const preview = await sharp(path.join(tmp, 'f-00001.jpg')).metadata();

    const sheet: VideoSheet = {
      key,
      frameCount,
      fps: PREVIEW_FPS,
      duration: frameCount / PREVIEW_FPS,
      width: info.width,
      height: info.height,
      previewWidth: preview.width,
      previewHeight: preview.height,
      motion: raw.map((v) => (max > 0 ? Math.round((v / max) * 1e4) / 1e4 : 0)),
      candidates: pickCandidates(raw, PREVIEW_FPS),
    };
    await fs.writeFile(path.join(tmp, 'sheet.json'), JSON.stringify(sheet));

    const target = path.join(root, key);
    assertWritable(target, cacheRoots());
    await fs.rm(target, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); // sheet.json 없는 반쯤 만든 폴더
    await renameWithRetry(tmp, target);
    return sheet;
  } finally {
    await fs.rm(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => undefined);
  }
}

const opening = new Map<string, Promise<VideoSheet>>();
const opened = new Map<string, VideoSheet>();

/** 영상을 미리보기 프레임, 움직임 값, 후보 프레임으로 펼친다. 캐시에 있으면 ffmpeg을 돌리지 않는다. */
export async function openVideo(absPath: string): Promise<VideoSheet> {
  const key = await videoKey(absPath);
  const running = opening.get(key);
  if (running) return running;

  const work = (async () => {
    const cached = await readSheet(key);
    if (cached) {
      const now = new Date();
      await fs.utimes(sheetFile(key), now, now).catch(() => undefined);
      return cached;
    }
    return build(absPath, key);
  })();
  opening.set(key, work);
  try {
    const sheet = await work;
    opened.set(key, sheet);
    return sheet;
  } finally {
    opening.delete(key);
  }
}

/** 이번 실행에서 이미 펼친 영상이면 그 시트, 아니면 openVideo(캐시가 있으면 ffmpeg을 돌리지 않는다). */
export async function videoSheet(absPath: string): Promise<VideoSheet> {
  return opened.get(await videoKey(absPath)) ?? openVideo(absPath);
}

/** 미리보기 프레임 index(0부터)의 JPEG. */
export async function previewFrame(absPath: string, index: number): Promise<Buffer> {
  const key = await videoKey(absPath);
  const sheet = opened.get(key) ?? await openVideo(absPath);
  if (!Number.isInteger(index) || index < 0 || index >= sheet.frameCount) throw new VideoError(OUT_OF_RANGE);
  try {
    return await fs.readFile(frameFile(key, index));
  } catch {
    // 정리되어 사라진 캐시: 다시 펼친다.
    opened.delete(key);
    await openVideo(absPath);
    return fs.readFile(frameFile(key, index));
  }
}

/** 이야기 문서에 들어가는 컷: src는 활동 폴더의 '등록/_도구/컷/<이름>', t는 초(프레임 번호 / 30, 소수 셋째 자리). */
export type CutFile = { src: AssetRef; t: number; width: number; height: number };

/**
 * <영상 이름(확장자 뺌)>-<해시 앞 6자>-f<다섯 자리 프레임 번호>.jpg. 해시는 root, 상대 경로, 바이트 수, 고친 시각을 담는다:
 * 이름이 같은 다른 영상(다른 폴더, 동호회 폴더)이나 같은 자리에 새로 덮어쓴 영상의 컷과 섞이지 않는다.
 * 절대 경로는 넣지 않는다(다른 PC에서는 같은 드라이브 폴더가 다른 드라이브 문자에 붙는다).
 */
function cutName(video: AssetRef, st: { size: number; mtimeMs: number }, frame: number): string {
  return `${path.posix.parse(video.path).name}-${videoNameHash(video, st)}-f${String(frame).padStart(5, '0')}.jpg`;
}

/** 영상에서 만든 파일(컷, 움짤) 이름에 넣는 6자 해시: root, 상대 경로, 바이트 수, 고친 시각. */
export function videoNameHash(video: AssetRef, st: { size: number; mtimeMs: number }): string {
  return crypto.createHash('sha1').update(JSON.stringify([video.root, video.path, st.size, st.mtimeMs])).digest('hex').slice(0, 6);
}

/** 쓸 수 있는 컷이면 크기, 없거나 비었거나 그림으로 읽히지 않으면(동기화 충돌, 깨진 파일) null. */
async function readCut(file: string): Promise<{ width: number; height: number } | null> {
  try {
    // 파일을 직접 열지 않고 버퍼로 읽는다: 열린 채로 남아 다음 이름 바꾸기를 막지 않게 한다.
    const data = await fs.readFile(file);
    if (data.length === 0) return null;
    const meta = await sharp(data).metadata();
    return meta.format === 'jpeg' && meta.width > 0 && meta.height > 0 ? { width: meta.width, height: meta.height } : null;
  } catch {
    return null;
  }
}

/**
 * 영상을 한 번 풀어 frames(오름차순 미리보기 프레임 번호)를 원본 크기로 뽑아 targets 자리에 놓는다.
 * 미리보기와 같은 입력·같은 앞부분(FRAME_CHAIN)에 select를 붙이므로 미리보기 프레임 n과 같은 프레임이 나온다.
 * 같은 폴더 안의 임시 폴더에 다 쓴 뒤에야 이름을 바꾸므로, 중간에 멈춰도 마지막 이름으로 반쪽 파일이 남지 않는다.
 */
async function writeCuts(roots: Roots, absVideo: string, frames: number[], targets: string[]): Promise<void> {
  const tmp = path.join(cutsDir(roots.activityDir), `${TEMP_PREFIX}${process.pid}-${crypto.randomBytes(4).toString('hex')}`);
  assertWritable(tmp, roots);
  await fs.mkdir(tmp, { recursive: true });
  try {
    const select = frames.map((f) => `eq(n,${f})`).join('+');
    await runFfmpeg([
      '-i', absVideo,
      '-filter_complex', `[0:v:0]${FRAME_CHAIN},select='${select}',format=yuvj420p[cut]`,
      // 마지막으로 고른 프레임이 나오면 멈춘다: 영상 뒷부분은 풀지 않는다.
      '-map', '[cut]', '-fps_mode', 'passthrough', '-frames:v', String(frames.length),
      '-c:v', 'mjpeg', '-q:v', String(CUT_QUALITY), '-f', 'image2', '-start_number', '0',
      path.join(tmp.replaceAll('%', '%%'), 'c-%02d.jpg'),
    ]);
    const made = frames.map((_, k) => path.join(tmp, `c-${String(k).padStart(2, '0')}.jpg`));
    const sizes = await Promise.all(made.map((m) => fs.stat(m).then((s) => s.size, () => 0)));
    if (sizes.some((s) => s === 0)) throw new VideoError(NOT_VIDEO, { cause: `expected ${frames.length} cuts` });
    for (const [k, target] of targets.entries()) {
      assertWritable(target, roots);
      if (await readCut(target)) continue; // 그사이 다른 요청이 같은 컷을 놓았다
      await renameWithRetry(made[k]!, target); // 비었거나 깨진 파일이 있으면 한 번에 바꿔 놓는다
    }
  } finally {
    await fs.rm(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => undefined);
  }
}

/**
 * 미리보기 프레임 번호(0부터) 1~6개를 원본 크기, 바로 선 방향의 JPEG 컷으로 활동 폴더의 등록\_도구\컷에 저장한다.
 * 결과는 frames와 같은 순서다. 이미 있는 컷은 다시 만들지 않는다. 잘못된 번호는 아무것도 쓰기 전에 VideoError.
 */
export async function extractCuts(roots: Roots, video: AssetRef, frames: number[]): Promise<CutFile[]> {
  if (frames.length < 1 || frames.length > MAX_CUTS) throw new VideoError(CUT_COUNT);
  if (!frames.every((f) => Number.isInteger(f) && f >= 0)) throw new VideoError(CUT_RANGE);
  if (new Set(frames).size !== frames.length) throw new VideoError(CUT_DUPLICATE);
  const abs = resolveAsset(video, roots);
  const sheet = await videoSheet(abs);
  if (frames.some((f) => f >= sheet.frameCount)) throw new VideoError(CUT_RANGE);

  const dir = cutsDir(roots.activityDir);
  await removeStaleTemps(dir, roots);
  const relDir = path.relative(path.resolve(roots.activityDir), dir).split(path.sep).join('/');
  const st = await fs.stat(abs);
  const names = frames.map((f) => cutName(video, st, f));
  const targets = names.map((n) => path.join(dir, n));

  const have = await Promise.all(targets.map(readCut));
  const missing = frames.map((f, k) => ({ f, target: targets[k]! })).filter((_, k) => !have[k]).sort((a, b) => a.f - b.f);
  if (missing.length > 0) await writeCuts(roots, abs, missing.map((m) => m.f), missing.map((m) => m.target));

  return Promise.all(frames.map(async (f, k): Promise<CutFile> => {
    const size = have[k] ?? await readCut(targets[k]!);
    if (!size) throw new VideoError(CUT_UNSAVED);
    return {
      src: { root: 'activity', path: `${relDir}/${names[k]}` },
      t: Math.round((f / PREVIEW_FPS) * 1000) / 1000,
      ...size,
    };
  }));
}

/** 자료 목록용 작은 그림(긴 변 320). 1초 지점, 1초보다 짧으면 가운데 프레임. openVideo를 부르지 않는다. */
export async function videoPoster(absPath: string): Promise<Buffer> {
  const file = posterFile(await videoKey(absPath));
  try {
    const hit = await fs.readFile(file);
    if (hit.length > 0) {
      const now = new Date();
      await fs.utimes(file, now, now).catch(() => undefined);
      return hit;
    }
  } catch {
    // 없으면 만든다
  }

  const { duration } = await probe(absPath);
  const at = duration > 1 ? 1 : duration / 2;
  const chunks: Buffer[] = [];
  await runFfmpeg([
    '-ss', at.toFixed(3), '-i', absPath, '-map', '0:v:0', '-frames:v', '1',
    '-vf', `scale=${POSTER_SIZE}:${POSTER_SIZE}:force_original_aspect_ratio=decrease:force_divisible_by=2,format=yuvj420p`,
    '-c:v', 'mjpeg', '-q:v', '4', '-f', 'image2pipe', 'pipe:1',
  ], { timeoutMs: PROBE_TIMEOUT_MS, onStdout: (c) => chunks.push(c) });
  const out = Buffer.concat(chunks);
  if (out.length === 0) throw new VideoError(NOT_VIDEO);

  // 캐시는 있으면 좋은 것이다: 쓰지 못해도 그림은 돌려준다.
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  try {
    assertWritable(file, cacheRoots());
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(tmp, out);
    await fs.rename(tmp, file);
  } catch {
    await fs.rm(tmp, { force: true }).catch(() => undefined);
  }
  return out;
}

/** 마지막으로 쓴 지 maxAgeDays(기본 30일)가 지난 영상 캐시(펼친 폴더, 포스터, 남은 임시 폴더)를 지운다. */
export async function pruneVideoCache(maxAgeDays = 30): Promise<void> {
  const root = cacheRoot();
  const cutoff = Date.now() - maxAgeDays * DAY_MS;
  let entries: import('node:fs').Dirent[];
  try {
    entries = await fs.readdir(root, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const full = path.join(root, entry.name);
    try {
      if (entry.isDirectory()) {
        const key = entry.name.startsWith(TEMP_PREFIX) ? entry.name.slice(TEMP_PREFIX.length, TEMP_PREFIX.length + 40) : entry.name;
        if (opening.has(key)) continue;
        // 다 만든 폴더는 sheet.json이 마지막 사용 시각을 담는다. 없으면(반쯤 만든 폴더, 남은 임시 폴더) 폴더 자체의 시각.
        const st = await fs.stat(path.join(full, 'sheet.json')).catch(() => fs.stat(full));
        if (st.mtimeMs >= cutoff) continue;
        assertWritable(full, cacheRoots());
        opened.delete(entry.name);
        await fs.rm(full, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
      } else if (entry.name.startsWith('poster-')) {
        if ((await fs.stat(full)).mtimeMs >= cutoff) continue;
        assertWritable(full, cacheRoots());
        await fs.rm(full, { force: true });
      }
    } catch {
      // 정리는 다음에 다시 할 수 있다.
    }
  }
}
