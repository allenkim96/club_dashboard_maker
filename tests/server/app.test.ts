import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { readUserConfig, writeUserConfig } from '../../src/core/config';
import { StoryStore } from '../../src/core/store';
import { buildApp } from '../../src/server/app';
import { LISTEN, listenOnFreePort } from '../../src/server/main';
import { makeClub } from '../helpers/fixtures';

type Club = Awaited<ReturnType<typeof makeClub>>;
const clubs: Club[] = [];
const apps: FastifyInstance[] = [];
const temps: string[] = [];

async function club(opts: Parameters<typeof makeClub>[0] = {}): Promise<Club> {
  const c = await makeClub(opts);
  clubs.push(c);
  return c;
}
async function newApp(opts?: Parameters<typeof buildApp>[0]): Promise<FastifyInstance> {
  const a = await buildApp(opts);
  apps.push(a);
  return a;
}
/** 동호회 폴더를 설정에 넣은 앱 */
async function setup(opts: Parameters<typeof makeClub>[0] = {}) {
  const c = await club(opts);
  await writeUserConfig({ clubRoot: c.roots.clubRoot });
  const app = await newApp();
  const activity = path.basename(c.roots.activityDir);
  return { c, app, base: `/api/activities/${encodeURIComponent(activity)}`, activity };
}

beforeEach(async () => {
  await writeUserConfig({ clubRoot: null });
});
afterEach(async () => {
  await Promise.all(apps.splice(0).map((a) => a.close()));
  await Promise.all(clubs.splice(0).map((c) => c.cleanup()));
  await Promise.all(temps.splice(0).map((t) => fs.rm(t, { recursive: true, force: true })));
});

const insertText = (text: string) => ({ type: 'insertText', at: 0, text });

describe('config', () => {
  test('first run: no club root', async () => {
    const app = await newApp();
    const res = await app.inject({ url: '/api/config' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ clubRoot: null, club: null });
  });

  test('rejects non-existent club root with 400', async () => {
    const { c, app } = await setup();
    const missing = path.join(c.roots.clubRoot, '없는 폴더');
    const res = await app.inject({ method: 'PUT', url: '/api/config', payload: { clubRoot: missing } });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: expect.any(String) });
    const rel = await app.inject({ method: 'PUT', url: '/api/config', payload: { clubRoot: '상대/경로' } });
    expect(rel.statusCode).toBe(400);
    expect((await readUserConfig()).clubRoot).toBe(c.roots.clubRoot);
  });

  test('PUT config answers like GET, and club is null when the folder vanished', async () => {
    const c = await club();
    const app = await newApp();
    const put = await app.inject({ method: 'PUT', url: '/api/config', payload: { clubRoot: c.roots.clubRoot } });
    expect(put.statusCode).toBe(200);
    expect(put.json()).toEqual({ clubRoot: c.roots.clubRoot, club: { members: [], logo: null } });
    expect((await app.inject({ url: '/api/config' })).json()).toEqual(put.json());
    await writeUserConfig({ clubRoot: path.join(c.roots.clubRoot, '사라진 폴더') });
    expect((await app.inject({ url: '/api/config' })).json().club).toBeNull();
  });

  test('club routes answer 409 while no club folder is set', async () => {
    const app = await newApp();
    for (const url of ['/api/activities', '/api/activities/x/story', '/api/club/logo']) {
      const res = await app.inject({ url });
      expect(res.statusCode, url).toBe(409);
      expect(res.json()).toEqual({ error: expect.any(String) });
    }
    expect((await app.inject({ method: 'PUT', url: '/api/club', payload: { members: [] } })).statusCode).toBe(409);
  });
});

describe('dirs', () => {
  test('lists folder names only, sorted, without hidden ones', async () => {
    const c = await club();
    const base = c.roots.clubRoot;
    for (const d of ['다', '가', '나', 'abc', '.숨김', '$휴지통']) await fs.mkdir(path.join(base, d));
    await fs.writeFile(path.join(base, '파일.txt'), 'x');
    await fs.rmdir(c.roots.activityDir);
    const app = await newApp();
    const res = await app.inject({ url: `/api/dirs?path=${encodeURIComponent(base)}` });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ path: base, parent: path.dirname(base), dirs: ['가', '나', '다', 'abc'] });
  });

  test('unreadable or relative path is 400; empty path lists drive roots', async () => {
    const c = await club();
    const app = await newApp();
    const bad = await app.inject({ url: `/api/dirs?path=${encodeURIComponent(path.join(c.roots.clubRoot, '없음'))}` });
    expect(bad.statusCode).toBe(400);
    expect(bad.json()).toEqual({ error: expect.any(String) });
    expect((await app.inject({ url: '/api/dirs?path=abc' })).statusCode).toBe(400);
    const roots = (await app.inject({ url: '/api/dirs?path=' })).json();
    expect(roots.parent).toBeNull();
    expect(roots.dirs.length).toBeGreaterThan(0);
    if (process.platform === 'win32') for (const d of roots.dirs) expect(d).toMatch(/^[A-Z]:\\$/);
  });
});

describe('club', () => {
  test('members are trimmed, de-duplicated and keep order', async () => {
    const { app } = await setup();
    const res = await app.inject({ method: 'PUT', url: '/api/club', payload: { members: [' 김철수 ', '', '이영희', '김철수', '  '] } });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ members: ['김철수', '이영희'], logo: null });
    expect((await app.inject({ url: '/api/config' })).json().club.members).toEqual(['김철수', '이영희']);
    expect((await app.inject({ method: 'PUT', url: '/api/club', payload: { members: 'x' } })).statusCode).toBe(400);
  });

  test('logo: 404 first, upload as image body, then served as PNG; garbage is 400', async () => {
    const { app } = await setup();
    expect((await app.inject({ url: '/api/club/logo' })).statusCode).toBe(404);
    const png = await sharp({ create: { width: 40, height: 20, channels: 3, background: '#ff8800' } }).png().toBuffer();
    const up = await app.inject({ method: 'POST', url: '/api/club/logo', headers: { 'content-type': 'image/png' }, payload: png });
    expect(up.statusCode).toBe(200);
    expect(up.json().logo).toBe('logo.png');
    const got = await app.inject({ url: '/api/club/logo' });
    expect(got.statusCode).toBe(200);
    expect(got.headers['content-type']).toBe('image/png');
    expect((await sharp(got.rawPayload).metadata()).width).toBe(40);
    const bad = await app.inject({
      method: 'POST', url: '/api/club/logo', headers: { 'content-type': 'application/octet-stream' }, payload: Buffer.from('not an image'),
    });
    expect(bad.statusCode).toBe(400);
    expect(bad.json()).toEqual({ error: expect.any(String) });
  });

  test('logo over 10 MB is refused', async () => {
    const { app } = await setup();
    const res = await app.inject({
      method: 'POST', url: '/api/club/logo', headers: { 'content-type': 'image/png' }, payload: Buffer.alloc(10 * 1024 * 1024 + 1),
    });
    expect(res.statusCode).toBe(413);
    expect(res.json()).toEqual({ error: expect.any(String) });
  });
});

describe('activities', () => {
  test('activity name with spaces and Korean round-trips', async () => {
    const { app, base, activity } = await setup();
    expect(activity).toContain(' ');
    const list = (await app.inject({ url: '/api/activities' })).json();
    expect(list.map((a: { name: string }) => a.name)).toEqual([activity]);
    const story = await app.inject({ url: `${base}/story` });
    expect(story.statusCode).toBe(200);
    expect(story.json()).toMatchObject({ version: 1, rev: 0, title: activity, blocks: [] });
    expect((await app.inject({ url: `${base}/assets` })).json()).toEqual([]);
  });

  test('bad activity names are 404', async () => {
    const { c, app } = await setup();
    await fs.mkdir(path.join(c.roots.clubRoot, '_숨김'));
    for (const name of ['%EC%97%86%EC%9D%8C', '.', '%2E', '..', '%2E%2E', 'x.', '%20', 'a%2F..%2F..', '%5C..', '_%EC%88%A8%EA%B9%80', '..%2F']) {
      const res = await app.inject({ url: `/api/activities/${name}/story` });
      expect(res.statusCode, name).toBe(404);
      expect(res.json()).toEqual({ error: expect.any(String) });
    }
    const dot = await app.inject({ method: 'POST', url: '/api/activities/%2E/commands', payload: insertText('x') });
    expect(dot.statusCode).toBe(404);
    expect(await fs.access(path.join(c.roots.clubRoot, '등록')).then(() => true, () => false)).toBe(false);
  });

  test('command flow: insertText → story has block → undo → empty', async () => {
    const { app, base } = await setup();
    const post = await app.inject({ method: 'POST', url: `${base}/commands`, payload: insertText('안녕하세요') });
    expect(post.statusCode).toBe(200);
    expect(post.json().blocks).toHaveLength(1);
    expect(post.json().blocks[0]).toMatchObject({ type: 'text', paragraphs: ['안녕하세요'] });
    expect((await app.inject({ url: `${base}/story` })).json().blocks).toHaveLength(1);
    const undo = await app.inject({ method: 'POST', url: `${base}/undo` });
    expect(undo.statusCode).toBe(200);
    expect(undo.json().blocks).toEqual([]);
    const redo = await app.inject({ method: 'POST', url: `${base}/redo` });
    expect(redo.json().blocks).toHaveLength(1);
  });

  test('undo and redo answer 204 when there is nothing to do', async () => {
    const { app, base } = await setup();
    expect((await app.inject({ method: 'POST', url: `${base}/undo` })).statusCode).toBe(204);
    expect((await app.inject({ method: 'POST', url: `${base}/redo` })).statusCode).toBe(204);
  });

  test('invalid command body → 400 with Korean message, story unchanged', async () => {
    const { app, base } = await setup();
    const bad = await app.inject({ method: 'POST', url: `${base}/commands`, payload: { type: 'nope' } });
    expect(bad.statusCode).toBe(400);
    expect(bad.json()).toEqual({ error: '명령 형식이 올바르지 않습니다' });
    const domain = await app.inject({ method: 'POST', url: `${base}/commands`, payload: { type: 'removeBlock', blockId: 'zzz' } });
    expect(domain.statusCode).toBe(400);
    expect(domain.json()).toEqual({ error: '블록을 찾을 수 없습니다' });
    const story = (await app.inject({ url: `${base}/story` })).json();
    expect(story.rev).toBe(0);
    expect(story.blocks).toEqual([]);
  });
});

describe('image', () => {
  const photos = [{ name: '빨강 사진.jpg', width: 2400, height: 1200, color: '#ff0000' }];

  test('serves a JPEG thumbnail with a private cache header', async () => {
    const { app, base } = await setup({ photos });
    const res = await app.inject({ url: `${base}/image?root=activity&path=${encodeURIComponent('빨강 사진.jpg')}&size=320` });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('image/jpeg');
    expect(res.headers['cache-control']).toBe('private, max-age=3600');
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
    expect((await sharp(res.rawPayload).metadata()).width).toBe(320);
  });

  test('image endpoint refuses path traversal with 400', async () => {
    const { app, base } = await setup({ photos });
    for (const p of ['../../x.jpg', '..\\..\\x.jpg', 'C:\\x.jpg', '/etc/x.jpg']) {
      const res = await app.inject({ url: `${base}/image?root=activity&path=${encodeURIComponent(p)}&size=320` });
      expect(res.statusCode, p).toBe(400);
      expect(res.json()).toEqual({ error: expect.any(String) });
    }
  });

  test('bad size, bad root, non-photo file are 400; missing file is 404', async () => {
    const { c, app, base } = await setup({ photos });
    await fs.writeFile(path.join(c.roots.activityDir, '메모.txt'), 'secret');
    const q = (root: string, p: string, size: string) => `${base}/image?root=${root}&path=${encodeURIComponent(p)}&size=${size}`;
    expect((await app.inject({ url: q('activity', '빨강 사진.jpg', '999') })).statusCode).toBe(400);
    expect((await app.inject({ url: q('elsewhere', '빨강 사진.jpg', '320') })).statusCode).toBe(400);
    expect((await app.inject({ url: q('activity', '메모.txt', '320') })).statusCode).toBe(400);
    expect((await app.inject({ url: q('activity', '없음.jpg', '320') })).statusCode).toBe(404);
  });
});

describe('request guard', () => {
  test('foreign Host is 403', async () => {
    const { app } = await setup();
    for (const host of ['evil.example.com', 'evil.example.com:4300', '192.168.0.5:4300']) {
      const res = await app.inject({ url: '/api/config', headers: { host } });
      expect(res.statusCode, host).toBe(403);
      expect(res.json()).toEqual({ error: expect.any(String) });
    }
    expect((await app.inject({ url: '/api/config', headers: { host: '127.0.0.1:4300' } })).statusCode).toBe(200);
    expect((await app.inject({ url: '/api/config', headers: { host: 'localhost:4301' } })).statusCode).toBe(200);
  });

  test('foreign Origin on a POST is 403 and changes nothing', async () => {
    const { app, base } = await setup();
    for (const origin of ['https://evil.example.com', 'null', 'http://localhost.evil.com']) {
      const res = await app.inject({ method: 'POST', url: `${base}/commands`, headers: { origin }, payload: insertText('해킹') });
      expect(res.statusCode, origin).toBe(403);
    }
    expect((await app.inject({ url: `${base}/story` })).json().blocks).toEqual([]);
    const ok = await app.inject({ method: 'POST', url: `${base}/commands`, headers: { origin: 'http://localhost:5173' }, payload: insertText('좋음') });
    expect(ok.statusCode).toBe(200);
    expect(ok.headers['access-control-allow-origin']).toBeUndefined();
  });
});

describe('events', () => {
  test('events stream emits when another store writes', async () => {
    const { c, app, base } = await setup();
    await app.listen({ host: '127.0.0.1', port: 0 });
    const port = (app.server.address() as net.AddressInfo).port;
    const ctl = new AbortController();
    const res = await fetch(`http://127.0.0.1:${port}${base}/events`, { signal: ctl.signal });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/event-stream');
    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    let seen = '';
    const waitFor = async (needle: string, ms: number) => {
      const deadline = Date.now() + ms;
      while (!seen.includes(needle)) {
        const left = deadline - Date.now();
        if (left <= 0) throw new Error(`이벤트를 받지 못했습니다: ${needle} / ${seen}`);
        const chunk = await Promise.race([reader.read(), new Promise<null>((r) => setTimeout(() => r(null), left))]);
        if (chunk && !chunk.done) seen += decoder.decode(chunk.value);
      }
    };
    await waitFor('data: {"rev":0}', 2000);
    await new StoryStore(c.roots).apply({ type: 'insertText', at: 0, text: '다른 곳에서 씀' });
    await waitFor('data: {"rev":1}', 3000);
    ctl.abort();
  });
});

describe('events cleanup', () => {
  /** setInterval/clearInterval을 감시해 주어진 간격으로 만든 타이머가 모두 지워졌는지 본다. */
  function watchTimers(delays: number[]) {
    const made: NodeJS.Timeout[] = [];
    const cleared = new Set<unknown>();
    const realSet = globalThis.setInterval;
    const realClear = globalThis.clearInterval;
    const set = vi.spyOn(globalThis, 'setInterval').mockImplementation(((fn: () => void, ms?: number, ...a: unknown[]) => {
      const h = (realSet as unknown as (...x: unknown[]) => NodeJS.Timeout)(fn, ms, ...a);
      if (ms !== undefined && delays.includes(ms)) made.push(h);
      return h;
    }) as typeof setInterval);
    const clear = vi.spyOn(globalThis, 'clearInterval').mockImplementation(((h: NodeJS.Timeout) => {
      cleared.add(h);
      return realClear(h);
    }) as typeof clearInterval);
    return { made, allCleared: () => made.length > 0 && made.every((h) => cleared.has(h)), restore: () => { set.mockRestore(); clear.mockRestore(); } };
  }
  const until = async (cond: () => boolean, ms: number) => {
    const end = Date.now() + ms;
    while (!cond() && Date.now() < end) await new Promise((r) => setTimeout(r, 10));
    return cond();
  };
  async function open(app: FastifyInstance, url: string) {
    await app.listen({ host: '127.0.0.1', port: 0 });
    const port = (app.server.address() as net.AddressInfo).port;
    const ctl = new AbortController();
    const res = await fetch(`http://127.0.0.1:${port}${url}`, { signal: ctl.signal });
    return { ctl, reader: res.body!.getReader() };
  }

  test('sends heartbeat comments and stops both timers when the client disconnects', async () => {
    const c = await club();
    await writeUserConfig({ clubRoot: c.roots.clubRoot });
    const w = watchTimers([37, 211]);
    try {
      const app = await newApp({ pollMs: 37, heartbeatMs: 211 });
      const url = `/api/activities/${encodeURIComponent(path.basename(c.roots.activityDir))}/events`;
      const { ctl, reader } = await open(app, url);
      const dec = new TextDecoder();
      let seen = '';
      const end = Date.now() + 3000;
      while (!seen.includes(': ping') && Date.now() < end) seen += dec.decode((await reader.read()).value);
      expect(seen).toContain('data: {"rev":0}');
      expect(seen).toContain(': ping');
      expect(w.made).toHaveLength(2);
      expect(w.allCleared()).toBe(false);
      ctl.abort();
      expect(await until(w.allCleared, 3000)).toBe(true);
    } finally {
      w.restore();
    }
  });

  test('app.close() ends the stream and stops both timers', async () => {
    const c = await club();
    await writeUserConfig({ clubRoot: c.roots.clubRoot });
    const w = watchTimers([41, 223]);
    try {
      const app = await newApp({ pollMs: 41, heartbeatMs: 223 });
      const url = `/api/activities/${encodeURIComponent(path.basename(c.roots.activityDir))}/events`;
      const { reader } = await open(app, url);
      await reader.read();
      expect(w.made).toHaveLength(2);
      await app.close();
      expect(w.allCleared()).toBe(true);
      const tail = await reader.read().catch(() => ({ done: true }));
      expect(tail.done).toBe(true);
    } finally {
      w.restore();
    }
  });
});

describe('export', () => {
  test('export prepare/commit writes file into 등록', async () => {
    const { c, app, base } = await setup({ photos: [{ name: '빨강.jpg', width: 1600, height: 1200, color: '#ff0000' }] });
    const post = (url: string, payload: unknown) => app.inject({ method: 'POST', url: `${base}${url}`, payload: payload as object });
    await post('/commands', {
      type: 'insertPhotos', at: 0,
      photos: [{ src: { root: 'activity', path: '빨강.jpg' }, takenAt: 1, aspect: 4 / 3 }],
    });
    await post('/commands', { type: 'setTitleText', title: '베르힐: 영종/CC?' });
    const prep = await post('/export/prepare', undefined);
    expect(prep.statusCode).toBe(200);
    const info = prep.json();
    expect(info.token).toMatch(/^[0-9a-f]{32}$/);
    expect(info.width).toBe(1200);
    expect(info.height).toBeGreaterThan(24);
    expect(info.bytes.png).toBeGreaterThan(0);
    expect(info.bytes.jpg).toBeGreaterThan(0);

    const bad = await post('/export/commit', { token: info.token, format: 'gif', maxHeight: null });
    expect(bad.statusCode).toBe(400);
    const commit = await post('/export/commit', { token: info.token, format: 'png', maxHeight: null });
    expect(commit.statusCode).toBe(200);
    const [file] = commit.json().files as string[];
    expect(commit.json().files).toHaveLength(1);
    expect(path.dirname(file!)).toBe(path.join(c.roots.activityDir, '등록'));
    expect(path.basename(file!)).toBe('베르힐  영종 CC.png');
    const meta = await sharp(file!).metadata();
    expect(meta.width).toBe(1200);
    expect(meta.height).toBe(info.height);
    expect((await app.inject({ url: `${base}/story` })).json().exports).toEqual(['베르힐  영종 CC.png']);
  }, 60_000);

  test('commit with unknown token → 400', async () => {
    const { app, base } = await setup();
    const res = await app.inject({ method: 'POST', url: `${base}/export/commit`, payload: { token: 'nope', format: 'png', maxHeight: null } });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: expect.any(String) });
    const shape = await app.inject({ method: 'POST', url: `${base}/export/commit`, payload: { token: 'nope', format: 'png', maxHeight: 0 } });
    expect(shape.statusCode).toBe(400);
  });

  test('prepare on an empty story is 400 with the export message', async () => {
    const { app, base } = await setup();
    const res = await app.inject({ method: 'POST', url: `${base}/export/prepare` });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: expect.any(String) });
  }, 60_000);
});

describe('web files and listening', () => {
  test('serves index.html for non-api GETs and JSON 404 for unknown api routes', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), '웹 파일 '));
    temps.push(dir);
    await fs.writeFile(path.join(dir, 'index.html'), '<html>화면</html>');
    await fs.writeFile(path.join(dir, 'app.js'), 'console.log(1)');
    const app = await newApp({ webRoot: dir });
    const root = await app.inject({ url: '/' });
    expect(root.statusCode).toBe(200);
    expect(root.body).toContain('화면');
    expect((await app.inject({ url: '/app.js' })).body).toContain('console');
    expect((await app.inject({ url: '/some/route' })).body).toContain('화면');
    const api = await app.inject({ url: '/api/nothing' });
    expect(api.statusCode).toBe(404);
    expect(api.json()).toEqual({ error: expect.any(String) });
  });

  test('listens on loopback only', () => {
    expect(LISTEN.host).toBe('127.0.0.1');
    expect(LISTEN.port).toBe(4300);
    expect(LISTEN.lastPort).toBe(4320);
  });

  test('listenOnFreePort takes the next port when one is busy', async () => {
    const blocker = net.createServer();
    await new Promise<void>((r) => blocker.listen(0, '127.0.0.1', r));
    const busy = (blocker.address() as net.AddressInfo).port;
    try {
      const app = await newApp();
      const got = await listenOnFreePort(app, '127.0.0.1', busy, busy + 20);
      expect(got).toBeGreaterThan(busy);
      expect((app.server.address() as net.AddressInfo).address).toBe('127.0.0.1');
    } finally {
      await new Promise((r) => blocker.close(r));
    }
  });
});
