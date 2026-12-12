import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import ffmpegStatic from 'ffmpeg-static';

/** message는 화면에 그대로 보여 주는 한국어 한 문장이다. */
export class VideoError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'VideoError';
  }
}

export const FFMPEG_MISSING = '영상 기능에 필요한 ffmpeg을 찾지 못했습니다. npm install을 다시 실행하세요.';
const TIMED_OUT = '영상 처리가 너무 오래 걸려 멈췄습니다. 더 짧은 영상으로 해 보세요.';
const STOPPED = '영상 처리가 중단되었습니다. 다시 시도하세요.';
const FAILED = '영상을 읽지 못했습니다. 영상 파일이 손상되었거나 지원하지 않는 형식인지 확인하세요.';

/** CLUB_POST_MAKER_FFMPEG가 있으면 그것, 없으면 ffmpeg-static이 알려 주는 경로. 파일이 없으면 VideoError. */
export function ffmpegPath(): string {
  const file = process.env.CLUB_POST_MAKER_FFMPEG || ffmpegStatic;
  if (!file || !fs.existsSync(file)) throw new VideoError(FFMPEG_MISSING);
  return file;
}

export type RunOptions = { timeoutMs?: number; onStdout?(chunk: Buffer): void };

const DEFAULT_TIMEOUT_MS = 5 * 60 * 1000;
const STDERR_LIMIT = 8000;

type Running = { child: ChildProcess; stop(reason: string): void; closed: Promise<void> };
const running = new Set<Running>();
/** 서버가 끝나는 중이면 true: 새 ffmpeg을 띄우지 않는다. stopAllFfmpeg()은 이것을 켜지 않는다(멈춘 뒤 다시 하는 작업이 있다). */
let closedForGood = false;

/** ffmpeg을 셸 없이, stdin을 닫고 실행한다. 0이 아닌 종료, 시간 초과, 중단은 VideoError. */
export function runFfmpeg(args: string[], opts: RunOptions = {}): Promise<void> {
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  return new Promise<void>((resolve, reject) => {
    if (closedForGood) {
      reject(new VideoError(STOPPED));
      return;
    }
    let child: ChildProcess;
    try {
      child = spawn(ffmpegPath(), ['-hide_banner', '-nostdin', '-loglevel', 'error', ...args], {
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      });
    } catch (e) {
      reject(e instanceof VideoError ? e : new VideoError(FAILED, { cause: e }));
      return;
    }
    let stderr = '';
    let reason: string | undefined;
    let callbackError: unknown;
    let settle!: () => void;
    const closed = new Promise<void>((r) => { settle = r; });
    const entry: Running = {
      child,
      closed,
      stop(why) {
        reason ??= why;
        child.kill();
      },
    };
    running.add(entry);
    const timer = setTimeout(() => entry.stop(TIMED_OUT), timeoutMs);
    const finish = () => { clearTimeout(timer); running.delete(entry); settle(); };

    // 콜백이 던지면 스트림 처리기의 잡히지 않는 예외(서버 전체가 죽는다)가 되므로, 잡아서 ffmpeg을 끝내고 실패로 돌려준다.
    child.stdout!.on('data', (chunk: Buffer) => {
      if (callbackError !== undefined) return;
      try {
        opts.onStdout?.(chunk);
      } catch (e) {
        callbackError = e;
        entry.stop(FAILED);
      }
    });
    child.stderr!.on('data', (chunk: Buffer) => {
      if (stderr.length < STDERR_LIMIT) stderr += chunk.toString('utf8');
    });
    child.once('error', (e: NodeJS.ErrnoException) => {
      finish();
      reject(new VideoError(e.code === 'ENOENT' ? FFMPEG_MISSING : FAILED, { cause: e }));
    });
    child.once('close', (code) => {
      finish();
      if (reason) reject(new VideoError(reason, callbackError === undefined ? undefined : { cause: callbackError }));
      else if (code === 0) resolve();
      else reject(new VideoError(FAILED, { cause: stderr.trim() }));
    });
  });
}

/** 서버를 끝낼 때: 이후의 ffmpeg은 띄우지 않고(STOPPED 문장으로 거절), 실행 중인 것을 모두 끝낸다. 되돌리지 않는다. */
export function stopFfmpegForGood(): Promise<void> {
  closedForGood = true;
  return stopAllFfmpeg();
}

/** 실행 중인 ffmpeg을 모두 끝내고, 모두 끝난 뒤에 풀린다. */
export async function stopAllFfmpeg(): Promise<void> {
  const all = [...running];
  for (const r of all) r.stop(STOPPED);
  await Promise.all(all.map((r) => r.closed));
}
