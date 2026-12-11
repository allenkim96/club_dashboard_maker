import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { VideoError, runFfmpeg } from './ffmpeg';
import { assertWritable, gifsDir, resolveAsset, type Roots } from './paths';
import type { AssetRef } from './types';
import { CUT_RANGE, FRAME_CHAIN, PREVIEW_FPS, TEMP_PREFIX, renameWithRetry, videoNameHash, videoSheet } from './video';

export const GIF_FPS = 15;
export const GIF_MIN_SECONDS = 0.5;
export const GIF_MAX_SECONDS = 10;
export const GIF_PORTRAIT_WIDTH = 360;                      // 보는 방향으로 세로가 더 긴 영상
export const GIF_LANDSCAPE_WIDTH = 640;
export type GifSpeed = 1 | 0.5;
export type GifFile = { src: AssetRef; from: number; to: number; speed: GifSpeed; width: number; height: number; bytes: number };

const GIF_LENGTH = '움짤은 0.5초에서 10초 사이로 고르세요.';
const GIF_SPEED = '움짤 속도는 보통(1배)이나 느리게(0.5배) 중에서 고르세요.';
const GIF_UNSAVED = '움짤을 저장하지 못했습니다. 다시 시도하세요.';

/**
 * 색 줄이기의 점찍기 방식. 8×8 바이어 무늬(크기 3)는 프레임마다 같은 자리에 같은 무늬를 찍으므로, 움직이지 않는 부분이
 * 장마다 똑같이 남아 GIF가 작아지고 잔디·하늘이 지글거리지 않는다. 오차 확산(sierra2_4a, 기본값)은 장마다 점이 달라져
 * 커지고, 점찍기를 끄면 하늘·피부에 띠가 생긴다. 크기 2는 무늬가 눈에 띄고, 4~5는 띠가 보이기 시작한다.
 */
const DITHER = 'bayer:bayer_scale=3';
/**
 * 바이트 어림값의 상수(바이트 / (폭 × 높이 × 장 수)). 화면 전체가 장마다 움직이는 시험 영상들에서 0.24(640×360)~0.42(360×640)로
 * 잰 값의 가운데다. 거의 멈춘 시험 영상은 0.06~0.09로 훨씬 작다. 실제 휴대폰 영상으로 다시 맞춘다.
 */
const BYTES_PER_PIXEL_FRAME = 0.32;

/** 폭은 세로 영상 360, 가로 영상 640(원본이 더 좁으면 원본 폭), 높이는 비율대로 반올림. 크기는 보는 방향 기준. */
export function gifSize(videoWidth: number, videoHeight: number): { width: number; height: number } {
  const limit = videoHeight > videoWidth ? GIF_PORTRAIT_WIDTH : GIF_LANDSCAPE_WIDTH;
  const width = Math.min(limit, videoWidth);
  return { width, height: Math.round((videoHeight * width) / videoWidth) };
}

/** 화면의 "약 3MB"용 어림값: 장 수 × 폭 × 높이 × 상수. */
export function estimateGifBytes(width: number, height: number, frames: number): number {
  return Math.round(frames * width * height * BYTES_PER_PIXEL_FRAME);
}

/** 쓸 수 있는 움짤(두 장 이상인 GIF)이면 한 장의 크기와 바이트 수, 없거나 비었거나 깨졌거나 한 장짜리면 null. */
async function readGif(file: string): Promise<{ width: number; height: number; bytes: number } | null> {
  try {
    // 파일을 직접 열지 않고 버퍼로 읽는다: 열린 채로 남아 다음 이름 바꾸기를 막지 않게 한다.
    const data = await fs.readFile(file);
    if (data.length === 0) return null;
    const meta = await sharp(data, { animated: true }).metadata();
    const height = meta.pageHeight ?? meta.height;
    if (meta.format !== 'gif' || (meta.pages ?? 1) < 2 || !(meta.width > 0) || !(height > 0)) return null;
    return { width: meta.width, height, bytes: data.length };
  } catch {
    return null;
  }
}

/**
 * 영상을 한 번 풀어 구간 [from, to]를 GIF로 target에 놓는다. 앞부분은 미리보기·컷과 같은 FRAME_CHAIN이다.
 * trim은 프레임을 떨어뜨리지 않고 to 다음에서 흐름을 끝내기만 한다(select의 n은 그대로): 영상 뒷부분을 풀지 않는다.
 * 색상표는 구간 전체에서 한 번 뽑는다. 같은 폴더의 임시 파일에 다 쓴 뒤에야 이름을 바꾸고, 임시 파일은 늘 지운다.
 */
async function writeGif(roots: Roots, absVideo: string, from: number, to: number, speed: GifSpeed, size: { width: number; height: number }, target: string): Promise<void> {
  const tmp = path.join(path.dirname(target), `${TEMP_PREFIX}${process.pid}-${crypto.randomBytes(4).toString('hex')}.gif`);
  assertWritable(tmp, roots);
  assertWritable(target, roots);
  await fs.mkdir(path.dirname(target), { recursive: true });
  try {
    // 속도 1은 from, from+2, …(초당 30장을 15장으로), 속도 0.5는 모든 프레임(같은 장면이 두 배 시간 동안 보인다).
    const pick = speed === 1 ? `between(n,${from},${to})*not(mod(n-${from},2))` : `between(n,${from},${to})`;
    await runFfmpeg([
      '-i', absVideo,
      '-filter_complex',
      `[0:v:0]${FRAME_CHAIN},trim=end_frame=${to + 1},select='${pick}',`
        // 고른 장에 1/15초 간격의 시각을 새로 매기고, 흐름의 장 수 정보도 15로 맞춘다(마지막 장의 보이는 시간도 1/15초).
        + `setpts=N/(${GIF_FPS}*TB),fps=${GIF_FPS},scale=${size.width}:${size.height}:flags=lanczos,split[a][b];`
        + `[a]palettegen=stats_mode=full[palette];[b][palette]paletteuse=dither=${DITHER}[gif]`,
      '-map', '[gif]', '-c:v', 'gif', '-f', 'gif', '-loop', '0', tmp,
    ]);
    if (!(await readGif(tmp))) throw new VideoError(GIF_UNSAVED, { cause: 'ffmpeg wrote no animated gif' });
    if (await readGif(target)) return; // 그사이 다른 요청이 같은 움짤을 놓았다
    await renameWithRetry(tmp, target); // 비었거나 깨진 파일이 있으면 한 번에 바꿔 놓는다
  } finally {
    await fs.rm(tmp, { force: true, maxRetries: 5, retryDelay: 100 }).catch(() => undefined);
  }
}

/**
 * 영상의 미리보기 프레임 from~to(둘 다 포함, 30fps 기준)를 초당 15장으로 끝없이 되풀이하는 GIF로
 * 활동 폴더의 등록\_도구\움짤에 저장한다. 같은 영상·구간·속도의 움짤이 있으면 다시 만들지 않는다.
 * 잘못된 구간·속도는 아무것도 쓰기 전에 VideoError.
 */
export async function makeGif(roots: Roots, video: AssetRef, from: number, to: number, speed: GifSpeed): Promise<GifFile> {
  if (speed !== 1 && speed !== 0.5) throw new VideoError(GIF_SPEED);
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || from >= to) throw new VideoError(CUT_RANGE);
  const seconds = (to - from + 1) / PREVIEW_FPS;
  if (seconds < GIF_MIN_SECONDS || seconds > GIF_MAX_SECONDS) throw new VideoError(GIF_LENGTH);
  const abs = resolveAsset(video, roots);
  const sheet = await videoSheet(abs);
  if (to >= sheet.frameCount) throw new VideoError(CUT_RANGE);

  const dir = gifsDir(roots.activityDir);
  const relDir = path.relative(path.resolve(roots.activityDir), dir).split(path.sep).join('/');
  const st = await fs.stat(abs);
  const pad = (n: number) => String(n).padStart(5, '0');
  const name = `${path.posix.parse(video.path).name}-${videoNameHash(video, st)}-f${pad(from)}-${pad(to)}-${speed === 1 ? 'x1' : 'x05'}.gif`;
  const target = path.join(dir, name);

  let made = await readGif(target);
  if (!made) {
    await writeGif(roots, abs, from, to, speed, gifSize(sheet.width, sheet.height), target);
    made = await readGif(target);
    if (!made) throw new VideoError(GIF_UNSAVED);
  }
  return { src: { root: 'activity', path: `${relDir}/${name}` }, from, to, speed, ...made };
}

/**
 * rel(활동 폴더 기준, '/'로 나눈 경로)이 움짤 폴더(gifsDir) 바로 아래의 .gif 파일이면 그 절대 경로, 아니면 null.
 * 단계마다 폴더 목록에 글자 그대로 같은 이름의 진짜 폴더와 파일이 있어야 한다: '..', 절대 경로, 다른 폴더,
 * 끝에 점·공백이 붙은 이름, '::$DATA' 같은 이름, 반쯤 만든 임시 파일('.'로 시작)은 아니다.
 */
export async function gifFilePath(activityDir: string, rel: string): Promise<string | null> {
  const root = path.resolve(activityDir);
  const dirParts = path.relative(root, gifsDir(activityDir)).split(path.sep);
  const parts = rel.split('/');
  if (parts.length !== dirParts.length + 1 || dirParts.some((d, i) => parts[i] !== d)) return null;
  const name = parts.at(-1)!;
  if (name.startsWith('.') || /[\\:]/.test(name) || path.extname(name).toLowerCase() !== '.gif') return null;
  let current = root;
  for (const [k, part] of parts.entries()) {
    const last = k === parts.length - 1;
    let entries;
    try {
      entries = await fs.readdir(current, { withFileTypes: true });
    } catch {
      return null;
    }
    const entry = entries.find((e) => e.name === part);
    if (!entry || !(last ? entry.isFile() : entry.isDirectory())) return null;
    current = path.join(current, part);
  }
  return current;
}
