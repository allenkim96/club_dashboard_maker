import { EventEmitter } from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import Fastify from 'fastify';
import { afterAll, expect, test, vi } from 'vitest';
import { runFfmpeg, stopAllFfmpeg, VideoError } from '../../src/core/ffmpeg';
import { buildApp } from '../../src/server/app';
import { OLD_TOOL } from '../../src/server/discovery';
import { recordServer, start, STOP_SIGNALS, stopOnSignals } from '../../src/server/main';
import { makeVideo } from '../helpers/video';
import { ffmpegProcessesUsing } from '../helpers/processes';

// 이 파일은 ffmpeg을 "영영 닫는다": 같은 모듈을 쓰는 다른 테스트 파일과 섞이지 않게 따로 둔다(vitest는 파일마다 모듈을 새로 읽는다).
let tmp: string | undefined;

/** process 대신 받는 것: 신호를 듣고 exit을 부른다. */
function fakeProcess() {
  const target = Object.assign(new EventEmitter(), { exit: vi.fn<(code: number) => void>() });
  return target;
}

afterAll(async () => {
  await stopAllFfmpeg();
  if (tmp) await fs.rm(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

test('start opens the tool that is already running instead of listening again', async () => {
  const running = await buildApp();
  await running.listen({ host: '127.0.0.1', port: 0 });
  const p = (running.server.address() as { port: number }).port;
  const before = process.env.CLUB_POST_MAKER_NO_OPEN;
  process.env.CLUB_POST_MAKER_NO_OPEN = '1';
  const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
  try {
    await start({ ports: [p] });
    expect(log).toHaveBeenCalledWith(`이미 켜져 있습니다: http://127.0.0.1:${p}`);
  } finally {
    log.mockRestore();
    if (before === undefined) delete process.env.CLUB_POST_MAKER_NO_OPEN; else process.env.CLUB_POST_MAKER_NO_OPEN = before;
    await running.close();
  }
});

test('start refuses, without stopping it, when an older tool is running', async () => {
  const old = Fastify();
  old.get('/api/folders', async () => []);
  await old.listen({ host: '127.0.0.1', port: 0 });
  const p = (old.server.address() as { port: number }).port;
  const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  try {
    await start({ ports: [p] });
    expect(err).toHaveBeenCalledWith(OLD_TOOL);
    expect(process.exitCode).toBe(1);
    expect(old.server.listening).toBe(true);
  } finally {
    err.mockRestore();
    process.exitCode = undefined;
    await old.close();
  }
});

test('a server.json that cannot be written does not stop the start', async () => {
  const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const home = await fs.mkdtemp(path.join(os.tmpdir(), '서버 기록 '));
  try {
    // 쓰는 쪽이 실패해도 start()를 끊지 않고 표준 오류에만 남긴다.
    await expect(recordServer({ port: 1, pid: 2, version: 1 }, async () => { throw new Error('디스크가 가득 찼습니다'); })).resolves.toBeUndefined();
    expect(err).toHaveBeenLastCalledWith(expect.stringContaining('server.json'), '디스크가 가득 찼습니다');

    // 진짜로 쓰지 못하는 곳: 사용자 폴더 자리에 파일이 있다.
    const blocker = path.join(home, '파일');
    await fs.writeFile(blocker, 'x');
    vi.stubEnv('CLUB_POST_MAKER_HOME', blocker);
    err.mockClear();
    await expect(recordServer({ port: 1, pid: 2, version: 1 })).resolves.toBeUndefined();
    expect(err).toHaveBeenCalledTimes(1);

    // 쓸 수 있으면 그대로 적는다.
    vi.stubEnv('CLUB_POST_MAKER_HOME', home);
    await recordServer({ port: 1, pid: 2, version: 1 });
    expect(JSON.parse(await fs.readFile(path.join(home, 'server.json'), 'utf8'))).toEqual({ port: 1, pid: 2, version: 1 });
  } finally {
    vi.unstubAllEnvs();
    err.mockRestore();
    await fs.rm(home, { recursive: true, force: true });
  }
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
