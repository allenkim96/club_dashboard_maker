import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type { FastifyInstance } from 'fastify';
import sharp from 'sharp';
import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from 'vitest';
import { writeUserConfig } from '../../src/core/config';
import { FFMPEG_MISSING, stopAllFfmpeg } from '../../src/core/ffmpeg';
import { listAssets } from '../../src/core/library';
import { cutsDir, resolveAsset, type Roots } from '../../src/core/paths';
import type { CutFile, VideoSheet } from '../../src/core/video';
import { buildApp } from '../../src/server/app';
import { makeClub } from '../helpers/fixtures';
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

// 영상 함수를 부르기 직전에 테스트가 끼어들 수 있게 한다(파일 지우기, 예상하지 못한 오류 던지기).
const videoCalls = vi.hoisted(() => ({ before: undefined as ((name: string) => Promise<void> | void) | undefined }));
vi.mock('../../src/core/video', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../src/core/video')>();
  const wrap = <A extends unknown[], R>(name: string, fn: (...a: A) => Promise<R>) => async (...a: A): Promise<R> => {
    await videoCalls.before?.(name);
    return fn(...a);
  };
  return {
    ...real,
    openVideo: wrap('openVideo', real.openVideo),
    previewFrame: wrap('previewFrame', real.previewFrame),
    videoPoster: wrap('videoPoster', real.videoPoster),
    extractCuts: wrap('extractCuts', real.extractCuts),
  };
});

const NOT_FOUND = '영상을 찾을 수 없습니다.';
const IMMUTABLE = 'private, max-age=31536000, immutable';
const CLIPS = '영상 모음';
const marked: FixtureVideo = { name: '스윙 표식.mp4', width: 180, height: 320, frames: 90, mark: true, draw: () => ({}) };
const still = (name: string, frames: number): FixtureVideo => ({ name, width: 180, height: 320, frames, draw: () => ({}) });

let club: Awaited<ReturnType<typeof makeClub>>;
let roots: Roots;
let base: string;
const markedRel = `${CLIPS}/${marked.name}`;
const apps: FastifyInstance[] = [];

async function newApp(): Promise<FastifyInstance> {
  const app = await buildApp();
  apps.push(app);
  return app;
}
const q = (params: Record<string, string>) => new URLSearchParams(params).toString();
const routes = (rel: string) => [
  { method: 'GET' as const, url: `${base}/video/sheet?${q({ path: rel })}` },
  { method: 'GET' as const, url: `${base}/video/poster?${q({ path: rel })}` },
  { method: 'GET' as const, url: `${base}/video/frame?${q({ path: rel, i: '3', k: 'x' })}` },
  { method: 'POST' as const, url: `${base}/video/cuts`, payload: { path: rel, frames: [3, 4] } },
];
/** 이 테스트가 만든 영상을 입력으로 가진 ffmpeg 프로세스(다른 프로세스는 건드리지 않는다). */
async function ffmpegProcessesUsing(marker: string): Promise<string[]> {
  const { stdout } = await execFileP('powershell.exe', ['-NoProfile', '-Command',
    `Get-CimInstance Win32_Process -Filter "Name='ffmpeg.exe'" | ForEach-Object { $_.CommandLine }`], { encoding: 'utf8' });
  return stdout.split(/\r?\n/).filter((l) => l.includes(marker));
}
const clips = () => path.join(roots.activityDir, CLIPS);
/** 오류 답은 브라우저가 보관하거나 304로 되살릴 수 없어야 한다. */
function expectNotCached(res: { headers: Record<string, unknown> }, label: string): void {
  expect(res.headers.etag, label).toBeUndefined();
  expect(res.headers['cache-control'], label).toBeUndefined();
}

beforeAll(async () => {
  club = await makeClub({ photos: [{ name: '사진 1.jpg', width: 64, height: 48, color: '#ff0000' }] });
  roots = club.roots;
  base = `/api/activities/${encodeURIComponent(path.basename(roots.activityDir))}`;
  const file = await makeVideo(clips(), marked);
  // 내용이 같은 별칭, 목록에 실리지 않는 자리(도구 폴더, 세 단계 아래, 동호회 폴더)의 영상
  await fs.mkdir(path.join(roots.activityDir, '다른 날'), { recursive: true });
  await fs.copyFile(file, path.join(roots.activityDir, '다른 날', '스윙 표식 (1).mp4'));
  for (const dir of [cutsDir(roots.activityDir), path.join(roots.activityDir, '가', '나', '다'), roots.clubRoot]) {
    await fs.mkdir(dir, { recursive: true });
    await fs.copyFile(file, path.join(dir, '숨은 영상.mp4'));
  }
  await writeUserConfig({ clubRoot: roots.clubRoot });
}, 60_000);
afterEach(async () => {
  delete process.env.CLUB_POST_MAKER_FFMPEG;
  ffmpegRuns.started = undefined;
  videoCalls.before = undefined;
  await Promise.all(apps.splice(0).map((a) => a.close()));
});
afterAll(async () => {
  await stopAllFfmpeg();
  await club.cleanup();
});

describe('video routes', () => {
  test('sheet, frame, poster and cuts work for a video in a Korean path', async () => {
    const app = await newApp();
    const sheetRes = await app.inject({ url: `${base}/video/sheet?${q({ path: markedRel })}` });
    expect(sheetRes.statusCode).toBe(200);
    expect(sheetRes.headers['content-type']).toMatch(/^application\/json/);
    const sheet = sheetRes.json<VideoSheet>();
    expect(sheet.frameCount).toBe(90);
    expect(sheet).toMatchObject({ fps: 30, width: 180, height: 320, previewHeight: 480 });
    expect(sheet.key).toMatch(/^[0-9a-f]{40}$/);

    const frame = await app.inject({ url: `${base}/video/frame?${q({ path: markedRel, i: '45', k: sheet.key })}` });
    expect(frame.statusCode).toBe(200);
    expect(frame.headers['content-type']).toBe('image/jpeg');
    expect(await frameIndexOf(frame.rawPayload)).toBe(45);
    expect((await sharp(frame.rawPayload).metadata()).height).toBe(480);

    const poster = await app.inject({ url: `${base}/video/poster?${q({ path: markedRel })}` });
    expect(poster.statusCode).toBe(200);
    expect(poster.headers['content-type']).toBe('image/jpeg');
    const meta = await sharp(poster.rawPayload).metadata();
    expect([meta.format, Math.max(meta.width, meta.height)]).toEqual(['jpeg', 320]);
    expect(await frameIndexOf(poster.rawPayload)).toBe(30);

    const cutsRes = await app.inject({ method: 'POST', url: `${base}/video/cuts`, payload: { path: markedRel, frames: [60, 10] } });
    expect(cutsRes.statusCode).toBe(200);
    const cuts = cutsRes.json<CutFile[]>();
    expect(cuts.map((c) => c.t)).toEqual([2, 0.333]);
    for (const [k, i] of [60, 10].entries()) {
      const c = cuts[k]!;
      expect(c.src.root).toBe('activity');
      expect(c.src.path).toMatch(/^등록\/_도구\/컷\/스윙 표식-[0-9a-f]{6}-f000\d\d\.jpg$/);
      const abs = resolveAsset(c.src, roots);
      expect(path.dirname(abs)).toBe(cutsDir(roots.activityDir));
      expect([c.width, c.height]).toEqual([180, 320]);
      expect(await frameIndexOf(await fs.readFile(abs))).toBe(i);
    }
    // 저장한 컷은 자료 목록에 컷으로 나온다.
    const listed = (await listAssets(roots.activityDir)).filter((a) => a.kind === 'cut').map((a) => a.ref.path);
    for (const c of cuts) expect(listed).toContain(c.src.path);

    // 내용이 같아 목록에서 별칭이 된 파일도 받는다.
    const alias = await app.inject({ url: `${base}/video/sheet?${q({ path: '다른 날/스윙 표식 (1).mp4' })}` });
    expect(alias.statusCode).toBe(200);
    expect(alias.json<VideoSheet>().frameCount).toBe(90);
  }, 30_000);

  test('a path that is not a listed video is 404', async () => {
    const app = await newApp();
    const markedAbs = path.join(clips(), marked.name);
    const paths = [
      '사진 1.jpg',                                  // 사진
      '../숨은 영상.mp4',                             // 활동 폴더 밖(동호회 폴더)
      markedAbs,                                     // 절대 경로
      markedAbs.split(path.sep).join('/'),
      '\\\\evil-host\\share\\숨은 영상.mp4',          // UNC
      '//evil-host/share/숨은 영상.mp4',
      '등록/_도구/컷/숨은 영상.mp4',                   // 도구 폴더
      '가/나/다/숨은 영상.mp4',                        // 목록이 보지 않는 깊이
      `${CLIPS}/없는 영상.mp4`,
      `${CLIPS}/${marked.name}.`,                    // Windows가 같은 파일로 읽는 다른 이름
      `${CLIPS}\\${marked.name}`,
    ];
    const runs = ffmpegRuns.count;
    for (const rel of paths) {
      for (const r of routes(rel)) {
        const res = await app.inject(r);
        expect(res.statusCode, `${r.url} ${rel}`).toBe(404);
        expect(res.json(), `${r.url} ${rel}`).toEqual({ error: NOT_FOUND });
      }
    }
    expect(ffmpegRuns.count).toBe(runs); // 영상을 열어 보지도 않는다
  }, 30_000);

  test('frame with the current key is immutable; with a stale key it is not', async () => {
    const app = await newApp();
    const sheet = (await app.inject({ url: `${base}/video/sheet?${q({ path: markedRel })}` })).json<VideoSheet>();
    const frame = (params: Record<string, string>) => app.inject({ url: `${base}/video/frame?${q({ path: markedRel, i: '12', ...params })}` });

    const current = await frame({ k: sheet.key });
    expect(current.statusCode).toBe(200);
    expect(current.headers['cache-control']).toBe(IMMUTABLE);
    for (const params of [{ k: 'f'.repeat(40) }, {}] as Record<string, string>[]) {
      const res = await frame(params);
      expect(res.statusCode).toBe(200);
      expect(res.headers['cache-control']).not.toMatch(/immutable|max-age=[1-9]/);
      expect(res.headers['cache-control']).toMatch(/no-cache/);
      expect(res.rawPayload.equals(current.rawPayload)).toBe(true);
    }
  }, 30_000);

  test('poster is revalidated by a version tag and answers 304 while the video is the same', async () => {
    const app = await newApp();
    const url = `${base}/video/poster?${q({ path: markedRel })}`;
    const first = await app.inject({ url });
    expect(first.statusCode).toBe(200);
    const etag = first.headers.etag;
    expect(etag).toMatch(/^"[^"]+"$/);
    expect(first.headers['cache-control']).toMatch(/no-cache/);

    const runs = ffmpegRuns.count;
    const again = await app.inject({ url, headers: { 'if-none-match': String(etag) } });
    expect(again.statusCode).toBe(304);
    expect(again.rawPayload.length).toBe(0);
    expect(ffmpegRuns.count).toBe(runs);
    expect((await app.inject({ url, headers: { 'if-none-match': '"old"' } })).statusCode).toBe(200);
  }, 30_000);

  test('a burst of frame requests for an unopened video decodes it once', async () => {
    const name = '여러 요청 burst.mp4';
    await makeVideo(clips(), { ...marked, name, frames: 60 });
    const rel = `${CLIPS}/${name}`;
    const app = await newApp();
    const runs = ffmpegRuns.count;
    const wanted = [0, 5, 11, 17, 23, 29, 35, 41, 47, 53, 59];
    const [sheet, ...frames] = await Promise.all([
      app.inject({ url: `${base}/video/sheet?${q({ path: rel })}` }),
      ...wanted.map((i) => app.inject({ url: `${base}/video/frame?${q({ path: rel, i: String(i), k: '' })}` })),
    ]);
    expect(ffmpegRuns.count - runs).toBe(2); // 길이 알아보기 한 번, 풀기 한 번
    expect(sheet!.statusCode).toBe(200);
    for (const [k, i] of wanted.entries()) {
      expect(frames[k]!.statusCode).toBe(200);
      expect(await frameIndexOf(frames[k]!.rawPayload)).toBe(i);
    }
  }, 30_000);

  test('sheet without ffmpeg answers with the sentence', async () => {
    const name = 'ffmpeg 없음 missing.mp4';
    await makeVideo(clips(), still(name, 20));
    process.env.CLUB_POST_MAKER_FFMPEG = path.join(os.tmpdir(), '없는 폴더', 'ffmpeg.exe');
    const app = await newApp();
    const res = await app.inject({ url: `${base}/video/sheet?${q({ path: `${CLIPS}/${name}` })}` });
    expect(res.statusCode).toBe(500);
    expect(res.json()).toEqual({ error: FFMPEG_MISSING });
    const poster = await app.inject({ url: `${base}/video/poster?${q({ path: `${CLIPS}/${name}` })}` });
    expect(poster.statusCode).toBe(500);
    expect(poster.json()).toEqual({ error: FFMPEG_MISSING });
    expect(poster.headers.etag).toBeUndefined();
    expectNotCached(poster, 'poster');
    const frame = await app.inject({ url: `${base}/video/frame?${q({ path: `${CLIPS}/${name}`, i: '0', k: 'x' })}` });
    expect(frame.statusCode).toBe(500);
    expectNotCached(frame, 'frame');
    expect((await app.inject({ url: `${base}/story` })).statusCode).toBe(200);
    expect((await app.inject({ url: `${base}/assets` })).statusCode).toBe(200);
  }, 30_000);

  test('bad cut requests are 400 with a Korean sentence and write nothing', async () => {
    const app = await newApp();
    const { frameCount } = (await app.inject({ url: `${base}/video/sheet?${q({ path: markedRel })}` })).json<VideoSheet>();
    const listing = async () => (await fs.readdir(cutsDir(roots.activityDir))).sort();
    const before = await listing();
    const bodies: unknown[] = [
      {},
      { path: markedRel },
      { path: markedRel, frames: 'all' },
      { path: markedRel, frames: [1, 'x'] },
      { path: markedRel, frames: [1.5] },
      { path: markedRel, frames: [[1]] },
      { path: markedRel, frames: Array.from({ length: 1000 }, (_, i) => i) },
      { path: 7, frames: [1] },
      { path: markedRel, frames: [] },
      { path: markedRel, frames: [1, 2, 3, 4, 5, 6, 7] },
      { path: markedRel, frames: [5, 9, 5] },
      { path: markedRel, frames: [-1] },
      { path: markedRel, frames: [3, frameCount] },
    ];
    for (const payload of bodies) {
      const res = await app.inject({ method: 'POST', url: `${base}/video/cuts`, payload: payload as object });
      expect(res.statusCode, JSON.stringify(payload).slice(0, 80)).toBe(400);
      const { error } = res.json();
      expect(error, JSON.stringify(payload).slice(0, 80)).toMatch(/^[가-힣].*\.$/);
      expect(error).not.toMatch(/[A-Za-z]/);
    }
    const notJson = await app.inject({ method: 'POST', url: `${base}/video/cuts`, headers: { 'content-type': 'application/json' }, payload: '{ broken' });
    expect(notJson.statusCode).toBe(400);
    expect(await listing()).toEqual(before);
  }, 30_000);

  test('frame number outside the video or not a number is 400', async () => {
    const app = await newApp();
    const { key } = (await app.inject({ url: `${base}/video/sheet?${q({ path: markedRel })}` })).json<VideoSheet>();
    for (const i of ['-1', '90', '1.5', 'abc', '', '1e3']) {
      const res = await app.inject({ url: `${base}/video/frame?${q({ path: markedRel, i, k: key })}` });
      expect(res.statusCode, i).toBe(400);
      expect(res.json().error, i).toMatch(/^[가-힣]/);
      expectNotCached(res, i); // 지금의 key로 불렀어도 오류는 오래 보관되지 않는다
    }
  }, 30_000);

  test('a video that vanishes mid-request is 404; an unexpected failure is a general 500 and logged', async () => {
    const name = '사라짐 vanish.mp4';
    const file = await makeVideo(clips(), still(name, 10));
    const app = await newApp();
    const logged: unknown[] = [];
    vi.spyOn(app.log, 'child').mockImplementation(() => {
      const quiet = { level: 'error', silent() {}, trace() {}, debug() {}, info() {}, warn() {}, fatal() {}, error: (e: unknown) => { logged.push(e); }, child: () => quiet };
      return quiet as never;
    });
    // 목록 검사를 지난 뒤 파일이 사라진다: fs.stat의 ENOENT가 그대로 나가면 안 된다.
    videoCalls.before = async () => { await fs.rm(file, { force: true }); };
    for (const r of routes(`${CLIPS}/${name}`)) {
      await makeVideo(clips(), still(name, 10));
      const res = await app.inject(r);
      expect(res.statusCode, r.url).toBe(404);
      expect(res.json(), r.url).toEqual({ error: NOT_FOUND });
      expectNotCached(res, r.url);
    }

    await makeVideo(clips(), still(name, 10));
    videoCalls.before = () => {
      throw Object.assign(new Error(`EBUSY: resource busy or locked, rename '${file}'`), { code: 'EBUSY' });
    };
    for (const r of routes(`${CLIPS}/${name}`)) {
      const res = await app.inject(r);
      expect(res.statusCode, r.url).toBe(500);
      const { error } = res.json();
      expect(error).toMatch(/^[가-힣 .]+$/);
      expect(res.body).not.toMatch(/EBUSY|rename|at |\\\\|Error/);
      expectNotCached(res, r.url);
    }
    expect(logged).toHaveLength(4);
    expect(String((logged[0] as Error).message)).toMatch(/EBUSY/);
  }, 30_000);

  test('video routes are behind the request guard', async () => {
    const app = await newApp();
    const refused = [
      { host: 'evil.example.com:4300' },
      { host: '127.0.0.1:4300', origin: 'https://evil.example.com' },
      { host: '127.0.0.1:4300', origin: 'http://localhost:3000' },
      { host: '127.0.0.1:4300', 'sec-fetch-site': 'cross-site' },
      { host: '127.0.0.1:4300', 'sec-fetch-site': 'same-site' },
    ];
    // 처음 보는 영상: 거절되지 않았다면 ffmpeg이 돌고 컷이 생겼을 것이다.
    const name = '검사 guard.mp4';
    await makeVideo(clips(), still(name, 20));
    const rel = `${CLIPS}/${name}`;
    const runs = ffmpegRuns.count;
    const before = (await fs.readdir(cutsDir(roots.activityDir))).sort();
    for (const r of routes(rel)) {
      for (const headers of refused) {
        const res = await app.inject({ ...r, headers });
        expect(res.statusCode, `${r.url} ${JSON.stringify(headers)}`).toBe(403);
        expect(res.json()).toEqual({ error: expect.any(String) });
      }
    }
    expect(ffmpegRuns.count).toBe(runs);
    expect((await fs.readdir(cutsDir(roots.activityDir))).sort()).toEqual(before);
    // 이 PC의 이 화면에서 온 요청은 지난다.
    for (const r of routes(rel)) {
      const ok = await app.inject({ ...r, headers: { host: '127.0.0.1:4300', origin: 'http://127.0.0.1:4300', 'sec-fetch-site': 'same-origin' } });
      expect(ok.statusCode, r.url).toBe(200);
    }
  }, 30_000);

  test('closing the app stops running work', async () => {
    const name = '닫기 closing.mp4';
    await makeVideo(clips(), { ...still(name, 150), width: 720, height: 1280 });
    const app = await buildApp(); // 이 테스트가 직접 닫는다
    const decoding = new Promise<void>((resolve) => {
      ffmpegRuns.started = (args) => { if (args.includes('-filter_complex')) resolve(); };
    });
    const pending = app.inject({ url: `${base}/video/sheet?${q({ path: `${CLIPS}/${name}` })}` });
    await decoding;
    await app.close();
    expect(await ffmpegProcessesUsing('closing.mp4')).toEqual([]);
    // 풀기가 끝나서가 아니라 멈춰서 끝났다.
    const res = await pending;
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: '영상 처리가 중단되었습니다. 다시 시도하세요.' });
    // 반쯤 만든 캐시 폴더도 남지 않는다.
    const cache = path.join(process.env.CLUB_POST_MAKER_HOME!, 'cache', 'video');
    expect((await fs.readdir(cache)).filter((n) => n.startsWith('.tmp'))).toEqual([]);
  }, 60_000);
});
