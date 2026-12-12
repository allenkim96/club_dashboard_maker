import { execFile } from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterAll, expect, test, vi } from 'vitest';
import { runFfmpeg, stopAllFfmpeg, VideoError } from '../../src/core/ffmpeg';
import { buildApp } from '../../src/server/app';
import { STOP_SIGNALS, stopOnSignals } from '../../src/server/main';
import { makeVideo } from '../helpers/video';

// 이 파일은 ffmpeg을 "영영 닫는다": 같은 모듈을 쓰는 다른 테스트 파일과 섞이지 않게 따로 둔다(vitest는 파일마다 모듈을 새로 읽는다).
const execFileP = promisify(execFile);
let tmp: string | undefined;

async function ffmpegProcessesUsing(marker: string): Promise<string[]> {
  const { stdout } = await execFileP('powershell.exe', ['-NoProfile', '-Command',
    `Get-CimInstance Win32_Process -Filter "Name='ffmpeg.exe'" | ForEach-Object { $_.CommandLine }`], { encoding: 'utf8' });
  return stdout.split(/\r?\n/).filter((l) => l.includes(marker));
}

/** process 대신 받는 것: 신호를 듣고 exit을 부른다. */
function fakeProcess() {
  const target = Object.assign(new EventEmitter(), { exit: vi.fn<(code: number) => void>() });
  return target;
}

afterAll(async () => {
  await stopAllFfmpeg();
  if (tmp) await fs.rm(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

test('stopOnSignals listens to Ctrl+C, terminate and console close, once per target', async () => {
  expect(STOP_SIGNALS).toEqual(['SIGINT', 'SIGTERM', 'SIGHUP']);
  const target = fakeProcess();
  const app = await buildApp();
  try {
    const first = stopOnSignals(app, target);
    const second = stopOnSignals(app, target); // 두 번 불러도 듣는 것은 하나다
    expect(second).toBe(first);
    for (const s of STOP_SIGNALS) expect(target.listenerCount(s), s).toBe(1);
    expect(target.exit).not.toHaveBeenCalled();
  } finally {
    await app.close();
  }
});

test('a stop signal closes the app, ends running ffmpeg, refuses new ffmpeg and exits once', async () => {
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), '내 드라이브 종료 '));
  const file = await makeVideo(path.join(tmp, '영상 모음'), { name: 'stopsignal.mp4', width: 180, height: 320, frames: 30, draw: () => ({}) });
  const target = fakeProcess();
  const app = await buildApp();
  await app.listen({ host: '127.0.0.1', port: 0 });
  const stop = stopOnSignals(app, target);
  // 스스로는 끝나지 않는 작업
  const running = runFfmpeg(['-stream_loop', '-1', '-re', '-i', file, '-f', 'null', '-']).catch((e: unknown) => e);
  await vi.waitFor(async () => expect(await ffmpegProcessesUsing('stopsignal.mp4')).toHaveLength(1), { timeout: 15_000, interval: 200 });

  target.emit('SIGINT');
  target.emit('SIGHUP'); // 창을 닫으며 한 번 더 와도 한 번만 닫는다
  await stop();

  expect(target.exit).toHaveBeenCalledTimes(1);
  expect(target.exit).toHaveBeenCalledWith(0);
  expect(app.server.listening).toBe(false);
  const err = await running;
  expect(err).toBeInstanceOf(VideoError);
  expect((err as VideoError).message).toBe('영상 처리가 중단되었습니다. 다시 시도하세요.');
  expect(await ffmpegProcessesUsing('stopsignal.mp4')).toEqual([]);
  // 멈춘 뒤에 시작하려는 ffmpeg(예: 길이를 읽고 풀기로 넘어가는 작업)은 실행되지 않고 같은 문장으로 끝난다.
  const late = await runFfmpeg(['-stream_loop', '-1', '-re', '-i', file, '-f', 'null', '-'], { timeoutMs: 3000 }).catch((e: unknown) => e);
  expect(late).toBeInstanceOf(VideoError);
  expect((late as VideoError).message).toBe('영상 처리가 중단되었습니다. 다시 시도하세요.');
  expect(await ffmpegProcessesUsing('stopsignal.mp4')).toEqual([]);
}, 60_000);
