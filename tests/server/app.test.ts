import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { readUserConfig, writeUserConfig } from '../../src/core/config';
import { folderId, openFolder } from '../../src/core/folders';
import { StoryStore } from '../../src/core/store';
import { GOLF_ROUND } from '../../src/core/templates';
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
/** 활동 폴더를 연 앱(POST /api/folders). base는 그 폴더 id로 만든 길이다. */
async function setup(opts: Parameters<typeof makeClub>[0] = {}) {
  const c = await club(opts);
  const app = await newApp();
  const opened = await app.inject({ method: 'POST', url: '/api/folders', payload: { path: c.roots.activityDir } });
  expect(opened.statusCode).toBe(200);
  const id = opened.json().id as string;
  const activity = path.basename(c.roots.activityDir);
  return { c, app, id, base: `/api/activities/${id}`, activity };
}

beforeEach(async () => {
  await writeUserConfig({ recent: [] });
});
afterEach(async () => {
  await Promise.all(apps.splice(0).map((a) => a.close()));
  await Promise.all(clubs.splice(0).map((c) => c.cleanup()));
  await Promise.all(temps.splice(0).map((t) => fs.rm(t, { recursive: true, force: true })));
});

const insertText = (text: string) => ({ type: 'insertText', at: 0, text });

describe('config', () => {
  test('first run: no folders, no members', async () => {
    const app = await newApp();
    const res = await app.inject({ url: '/api/config' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ club: { members: [] } });
    expect((await app.inject({ url: '/api/folders' })).json()).toEqual([]);
  });

  test('rejects a non-existent folder with 400 and leaves the list alone', async () => {
    const { c, app } = await setup();
    const missing = path.join(c.roots.clubRoot, '없는 폴더');
    const res = await app.inject({ method: 'POST', url: '/api/folders', payload: { path: missing } });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: '폴더를 찾을 수 없습니다' });
    const rel = await app.inject({ method: 'POST', url: '/api/folders', payload: { path: '상대/경로' } });
    expect(rel.statusCode).toBe(400);
    expect((await readUserConfig()).recent.map((r) => r.path)).toEqual([path.resolve(c.roots.activityDir)]);
  });

  test('opening answers like the list, and the entry says exists: false once the folder vanished', async () => {
    const c = await club();
    const app = await newApp();
    const put = await app.inject({ method: 'POST', url: '/api/folders', payload: { path: c.roots.activityDir } });
    expect(put.statusCode).toBe(200);
    expect(put.json()).toMatchObject({ id: folderId(c.roots.activityDir), path: path.resolve(c.roots.activityDir), exists: true });
    expect((await app.inject({ url: '/api/folders' })).json()).toEqual([put.json()]);
    await fs.rm(c.roots.activityDir, { recursive: true });
    expect((await app.inject({ url: '/api/folders' })).json()[0].exists).toBe(false);
  });

  test('folder routes answer 404 for an id that is not in the recent list; members need no folder', async () => {
    const app = await newApp();
    for (const url of ['/api/activities/x/story', '/api/activities/x/assets']) {
      const res = await app.inject({ url });
      expect(res.statusCode, url).toBe(404);
      expect(res.json()).toEqual({ error: '최근 목록에 없는 폴더입니다. 폴더를 다시 열어 주세요' });
    }
    expect((await app.inject({ method: 'PUT', url: '/api/club', payload: { members: [] } })).statusCode).toBe(200);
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
    expect(res.json()).toEqual({ members: ['김철수', '이영희'] });
    expect((await app.inject({ url: '/api/config' })).json().club.members).toEqual(['김철수', '이영희']);
    expect((await app.inject({ method: 'PUT', url: '/api/club', payload: { members: 'x' } })).statusCode).toBe(400);
  });

  test('the club logo routes are gone: GET and POST are 404', async () => {
    const { app } = await setup();
    expect((await app.inject({ url: '/api/club/logo' })).statusCode).toBe(404);
    const png = await sharp({ create: { width: 40, height: 20, channels: 3, background: '#ff8800' } }).png().toBuffer();
    const up = await app.inject({ method: 'POST', url: '/api/club/logo', headers: { 'content-type': 'image/png' }, payload: png });
    expect(up.statusCode).toBe(404);
  });
});

describe('activities', () => {
  test('a folder with spaces and Korean in its name round-trips', async () => {
    const { app, base, activity } = await setup();
    expect(activity).toContain(' ');
    const list = (await app.inject({ url: '/api/folders' })).json();
    expect(list.map((a: { name: string }) => a.name)).toEqual([activity]);
    const story = await app.inject({ url: `${base}/story` });
    expect(story.statusCode).toBe(200);
    expect(story.json()).toMatchObject({ version: 1, rev: 0, title: activity, blocks: [] });
    expect((await app.inject({ url: `${base}/assets` })).json()).toEqual([]);
  });

  test('bad folder ids are 404', async () => {
    const { c, app } = await setup();
    await fs.mkdir(path.join(c.roots.clubRoot, '_숨김'));
    // 폴더 이름이나 경로를 id 자리에 넣어도 열리지 않는다: 목록에 있는 id만 쓴다.
    for (const name of [encodeURIComponent(path.basename(c.roots.activityDir)), '%EC%97%86%EC%9D%8C', '.', '%2E', '..', '%2E%2E', 'x.', '%20', 'a%2F..%2F..', '%5C..', '_%EC%88%A8%EA%B9%80', '..%2F']) {
      const res = await app.inject({ url: `/api/activities/${name}/story` });
      expect(res.statusCode, name).toBe(404);
      expect(res.json()).toEqual({ error: expect.any(String) });
    }
    const dot = await app.inject({ method: 'POST', url: '/api/activities/%2E/commands', payload: insertText('x') });
    expect(dot.statusCode).toBe(404);
    expect(await fs.access(path.join(c.roots.clubRoot, '등록')).then(() => true, () => false)).toBe(false);
    expect(await fs.access(path.join(c.roots.activityDir, '등록')).then(() => true, () => false)).toBe(false);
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

  test('a story from a newer tool answers 409 with one sentence and is left alone', async () => {
    const { c, app, base } = await setup();
    const file = path.join(c.roots.activityDir, '등록', '_도구', 'story.json');
    await fs.mkdir(path.dirname(file), { recursive: true });
    const raw = JSON.stringify({ version: 4, rev: 9, title: 't', width: 1200, blocks: [], exports: [] });
    await fs.writeFile(file, raw);
    const sentence = '이 문서는 더 새로운 도구로 만든 것입니다. 도구를 업데이트한 뒤 다시 여세요.';
    const story = await app.inject({ url: `${base}/story` });
    expect(story.statusCode).toBe(409);
    expect(story.json()).toEqual({ error: sentence });
    const cmd = await app.inject({ method: 'POST', url: `${base}/commands`, payload: insertText('덮어쓰기') });
    expect(cmd.statusCode).toBe(409);
    expect(cmd.json()).toEqual({ error: sentence });
    expect((await app.inject({ method: 'POST', url: `${base}/undo` })).statusCode).toBe(409);
    expect(await fs.readFile(file, 'utf8')).toBe(raw);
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
    const ok = await app.inject({
      method: 'POST', url: `${base}/commands`, headers: { host: '127.0.0.1:4300', origin: 'http://127.0.0.1:4300' }, payload: insertText('좋음'),
    });
    expect(ok.statusCode).toBe(200);
    expect(ok.headers['access-control-allow-origin']).toBeUndefined();
  });

  test('a percent-encoded path does not slip past the guard', async () => {
    const { app, base } = await setup({ photos: [{ name: '빨강.jpg', width: 64, height: 48, color: '#ff0000' }] });
    const encoded = base.replace('/api/', '/%61pi/');
    const evil = { host: 'evil.example:4300' };
    for (const url of ['/%61pi/config', '/%61pi/dirs?path=', `${encoded}/story`, `${encoded}/image?root=activity&path=${encodeURIComponent('빨강.jpg')}&size=320`]) {
      const res = await app.inject({ url, headers: evil });
      expect(res.statusCode, url).toBe(403);
      expect(res.json()).toEqual({ error: expect.any(String) });
    }
    // 같은 길로 이 PC의 Host와 바깥 Origin이 오면 명령도 막고 이야기는 그대로다.
    const post = await app.inject({
      method: 'POST', url: `${encoded}/commands`, headers: { host: '127.0.0.1:4300', origin: 'https://evil.example' }, payload: insertText('해킹'),
    });
    expect(post.statusCode).toBe(403);
    const hostOnly = await app.inject({ method: 'POST', url: `${encoded}/commands`, headers: evil, payload: insertText('해킹') });
    expect(hostOnly.statusCode).toBe(403);
    expect((await app.inject({ url: `${base}/story` })).json()).toMatchObject({ rev: 0, blocks: [] });
  });

  test('the guard also covers paths that match no route and the page files', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), '웹 파일 '));
    temps.push(dir);
    await fs.writeFile(path.join(dir, 'index.html'), '<html>화면</html>');
    const app = await newApp({ webRoot: dir });
    for (const url of ['/', '/index.html', '/api/nothing', '/%2e%2e/x']) {
      expect((await app.inject({ url, headers: { host: 'evil.example' } })).statusCode, url).toBe(403);
    }
    expect((await app.inject({ url: '/', headers: { host: '127.0.0.1:4300' } })).statusCode).toBe(200);
  });

  test('Origin must be this server itself: another local port is refused', async () => {
    const { app, base } = await setup();
    const headers = (origin: string) => ({ host: '127.0.0.1:4300', origin });
    for (const origin of ['http://localhost:3000', 'http://127.0.0.1:4301', 'http://localhost:4300', 'https://127.0.0.1:4300']) {
      const res = await app.inject({ method: 'POST', url: `${base}/commands`, headers: headers(origin), payload: insertText('다른 앱') });
      expect(res.statusCode, origin).toBe(403);
    }
    const undo = await app.inject({ method: 'POST', url: `${base}/undo`, headers: headers('http://localhost:3000') });
    expect(undo.statusCode).toBe(403);
    expect((await app.inject({ url: `${base}/story` })).json().blocks).toEqual([]);
    // localhost로 연 화면은 localhost가 자기 자신이다.
    const self = await app.inject({
      method: 'POST', url: `${base}/commands`, headers: { host: 'localhost:4300', origin: 'http://localhost:4300' }, payload: insertText('자기 화면'),
    });
    expect(self.statusCode).toBe(200);
  });

  test('origins listed in CLUB_POST_MAKER_DEV_ORIGINS are accepted (Vite dev server)', async () => {
    const before = process.env.CLUB_POST_MAKER_DEV_ORIGINS;
    process.env.CLUB_POST_MAKER_DEV_ORIGINS = ' http://127.0.0.1:5173 , http://localhost:5173';
    try {
      const app = await newApp();
      const ask = (origin: string) => app.inject({ url: '/api/config', headers: { host: '127.0.0.1:4300', origin } });
      expect((await ask('http://127.0.0.1:5173')).statusCode).toBe(200);
      expect((await ask('http://localhost:5173')).statusCode).toBe(200);
      expect((await ask('http://localhost:5174')).statusCode).toBe(403);
    } finally {
      if (before === undefined) delete process.env.CLUB_POST_MAKER_DEV_ORIGINS;
      else process.env.CLUB_POST_MAKER_DEV_ORIGINS = before;
    }
    // 목록이 없으면 개발 서버 주소도 남이다.
    const plain = await newApp();
    expect((await plain.inject({ url: '/api/config', headers: { host: '127.0.0.1:4300', origin: 'http://127.0.0.1:5173' } })).statusCode).toBe(403);
  });

  test('Sec-Fetch-Site cross-site and same-site are refused; same-origin and none pass', async () => {
    const { app, base } = await setup({ photos: [{ name: '빨강.jpg', width: 64, height: 48, color: '#ff0000' }] });
    const url = `${base}/image?root=activity&path=${encodeURIComponent('빨강.jpg')}&size=320`;
    const ask = (site: string) => app.inject({ url, headers: { host: '127.0.0.1:4300', 'sec-fetch-site': site } });
    expect((await ask('cross-site')).statusCode).toBe(403);
    expect((await ask('same-site')).statusCode).toBe(403);
    expect((await ask('whatever')).statusCode).toBe(403);
    expect((await ask('same-origin')).statusCode).toBe(200);
    expect((await ask('none')).statusCode).toBe(200);
    const post = await app.inject({
      method: 'POST', url: `${base}/commands`, headers: { host: '127.0.0.1:4300', 'sec-fetch-site': 'cross-site' }, payload: insertText('해킹'),
    });
    expect(post.statusCode).toBe(403);
    expect((await app.inject({ url: `${base}/story` })).json().blocks).toEqual([]);
  });

  test('network (UNC) and drive-less paths are refused for dirs and folders', async () => {
    const c = await club();
    const app = await newApp();
    for (const p of ['\\\\evil-host\\share', '//evil-host/share', '\\\\?\\C:\\Windows', '\\Windows', '/Windows', 'C:Windows']) {
      const dirs = await app.inject({ url: `/api/dirs?path=${encodeURIComponent(p)}` });
      expect(dirs.statusCode, p).toBe(400);
      expect(dirs.json().error, p).toMatch(/드라이브/);
      const put = await app.inject({ method: 'POST', url: '/api/folders', payload: { path: p } });
      expect(put.statusCode, p).toBe(400);
      expect(put.json().error, p).toMatch(/드라이브/);
    }
    expect((await readUserConfig()).recent).toEqual([]);
    // 드라이브 문자로 시작하는 경로는 그대로 된다(한글과 공백 포함).
    expect((await app.inject({ url: `/api/dirs?path=${encodeURIComponent(c.roots.clubRoot)}` })).statusCode).toBe(200);
    expect((await app.inject({ method: 'POST', url: '/api/folders', payload: { path: c.roots.clubRoot } })).statusCode).toBe(200);
  });

  test('one story store per folder, whatever the letter case of the path it was opened with', async () => {
    const { c, app, id } = await setup();
    const lowerPath = path.join(path.dirname(c.roots.activityDir), path.basename(c.roots.activityDir).toLowerCase().replace('cc', 'cC'));
    const lowerId = process.platform === 'win32'
      ? ((await app.inject({ method: 'POST', url: '/api/folders', payload: { path: lowerPath } })).json().id as string)
      : id;
    expect(lowerId).toBe(id);
    const lower = `/api/activities/${lowerId}`;
    const upper = `/api/activities/${id}`;
    // 두 주소로 번갈아 동시에 보낸다: 저장소가 하나면 하나씩 실행되어 모두 남는다.
    const sends = Array.from({ length: 12 }, (_, i) =>
      app.inject({ method: 'POST', url: `${i % 2 ? lower : upper}/commands`, payload: insertText(`글 ${i}`) }));
    const results = await Promise.all(sends);
    expect(results.map((r) => r.statusCode)).toEqual(Array(12).fill(200));
    const story = (await app.inject({ url: `${upper}/story` })).json();
    expect(story.blocks).toHaveLength(12);
    expect(story.rev).toBe(12);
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
    const folder = await openFolder(c.roots.activityDir);
    const w = watchTimers([37, 211]);
    try {
      const app = await newApp({ pollMs: 37, heartbeatMs: 211 });
      const url = `/api/activities/${folder.id}/events`;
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
    const folder = await openFolder(c.roots.activityDir);
    const w = watchTimers([41, 223]);
    try {
      const app = await newApp({ pollMs: 41, heartbeatMs: 223 });
      const url = `/api/activities/${folder.id}/events`;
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
  test('/export/prepare는 blanks를 돌려준다', async () => {
    const { app, base } = await setup({ photos: [{ name: '빨강.jpg', width: 800, height: 600, color: '#ff0000' }] });
    const post = (url: string, payload: unknown) => app.inject({ method: 'POST', url: `${base}${url}`, payload: payload as object });
    await post('/commands', { type: 'insertPhotos', at: 0, photos: [{ src: { root: 'activity', path: '빨강.jpg' }, takenAt: 1, aspect: 4 / 3 }] });
    const none = (await post('/export/prepare', undefined)).json();
    expect(none.blanks).toEqual([]);
    await post('/commands', { type: 'applyTemplate', at: 1, members: [], blocks: [{ type: 'blank', want: 'photos', layout: 'row', hint: '식사' }] });
    const prep = await post('/export/prepare', undefined);
    expect(prep.statusCode).toBe(200);
    expect(prep.json().blanks).toEqual([{ where: '2번째 블록', hint: '식사', name: '식사' }]);
    expect(prep.json().parts).toHaveLength(1);
  }, 60_000);

  test('/export/prepare의 ✍ 안내는 빈 자리 제목을 세지 않는다: 빈 자리는 저장할 때 통째로 빠진다', async () => {
    const { app, base } = await setup();
    const post = (url: string, payload: unknown) => app.inject({ method: 'POST', url: `${base}${url}`, payload: payload as object });
    // 골프 라운드에 회원 하나, 아무것도 채우지 않았다: 회원 연속 컷 자리의 제목 "Theo : ✍ 한 줄 평"은 빈 자리에 있다.
    expect((await post('/commands', { type: 'applyTemplate', at: 0, members: ['Theo'], blocks: GOLF_ROUND.blocks })).statusCode).toBe(200);
    const prep = await post('/export/prepare', undefined);
    expect(prep.statusCode).toBe(200);
    const plan = prep.json() as { blanks: { where: string }[]; placeholders: { where: string; text: string }[] };
    expect(plan.blanks.map((b) => b.where)).toEqual(['2번째 블록', '3번째 블록', '4번째 블록', '5번째 블록', '6번째 블록']);
    expect(plan.placeholders).toEqual([
      { where: '1번째 블록 글', text: '✍ 골프장을 소개해 주세요' },
      { where: '7번째 블록 글', text: '✍ 마무리 인사를 써 주세요' },
    ]);
  }, 60_000);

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
    expect(info.missing).toEqual([]);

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
    expect(commit.json().stale).toEqual([]);
  }, 60_000);

  test('commit names the tool\'s earlier exports left beside the new files, and deletes none', async () => {
    const { c, app, base } = await setup();
    const post = (url: string, payload: unknown) => app.inject({ method: 'POST', url: `${base}${url}`, payload: payload as object });
    const save = async () => {
      const info = (await post('/export/prepare', undefined)).json();
      const res = await post('/export/commit', { token: info.token, format: 'png', maxHeight: null });
      expect(res.statusCode).toBe(200);
      return res.json() as { files: string[]; stale: string[] };
    };
    await post('/commands', { type: 'insertText', at: 0, text: '위 글' });
    await post('/commands', { type: 'setTitleText', title: '베르힐' });
    expect(await save()).toMatchObject({ stale: [] });
    const gifDir = path.join(c.roots.activityDir, '등록', '_도구', '움짤');
    await fs.mkdir(gifDir, { recursive: true });
    const gif = await sharp({ create: { width: 36, height: 64, channels: 3, background: '#22aa44' } }).gif().toBuffer();
    await fs.writeFile(path.join(gifDir, 'g.gif'), gif);
    await post('/commands', {
      type: 'insertGif', at: 1,
      gif: { video: { root: 'activity', path: '영상/스윙.mp4' }, from: 20, to: 49, speed: 1, src: { root: 'activity', path: '등록/_도구/움짤/g.gif' }, width: 360, height: 640, bytes: gif.length },
    });
    await post('/commands', { type: 'insertText', at: 2, text: '아래 글' });
    const second = await save();
    expect(second.files.map((f) => path.basename(f))).toEqual(['베르힐-1.png', '베르힐-2.gif', '베르힐-3.png']);
    expect(second.stale).toEqual(['베르힐.png']);
    expect(await fs.readdir(path.join(c.roots.activityDir, '등록'))).toContain('베르힐.png');
  }, 60_000);

  test('prepare lists placeholders', async () => {
    const { app, base } = await setup({ photos: [{ name: '빨강.jpg', width: 1600, height: 1200, color: '#ff0000' }] });
    const post = (url: string, payload: unknown) => app.inject({ method: 'POST', url: `${base}${url}`, payload: payload as object });
    await post('/commands', {
      type: 'insertPhotos', at: 0,
      photos: [{ src: { root: 'activity', path: '빨강.jpg' }, takenAt: 1, aspect: 4 / 3 }],
    });
    await post('/commands', { type: 'setTitleText', title: '✍ 제목' });
    const info = (await post('/export/prepare', undefined)).json();
    expect(info.placeholders).toEqual([{ where: '이야기 제목', text: '✍ 제목' }]);
  }, 60_000);

  test('prepare names the story photos it could not use', async () => {
    const { app, base } = await setup({ photos: [{ name: '빨강.jpg', width: 400, height: 300, color: '#ff0000' }] });
    const post = (url: string, payload: unknown) => app.inject({ method: 'POST', url: `${base}${url}`, payload: payload as object });
    await post('/commands', {
      type: 'insertPhotos', at: 0,
      photos: [
        { src: { root: 'activity', path: '빨강.jpg' }, takenAt: 1, aspect: 4 / 3 },
        { src: { root: 'activity', path: '하위 폴더/사라진 사진.jpg' }, takenAt: 2, aspect: 4 / 3 },
      ],
    });
    const prep = await post('/export/prepare', undefined);
    expect(prep.statusCode).toBe(200);
    expect(prep.json().missing).toEqual(['사라진 사진.jpg']);
    expect(prep.json().missingGifs).toEqual([]);
    expect(prep.json().parts).toEqual([{ kind: 'image', height: prep.json().height, blockIds: [expect.any(String)] }]);
  }, 60_000);

  test('export with a gif block writes image, gif, image in upload order and records each as made by the tool', async () => {
    const { c, app, base } = await setup();
    const post = (url: string, payload: unknown) => app.inject({ method: 'POST', url: `${base}${url}`, payload: payload as object });
    const gifDir = path.join(c.roots.activityDir, '등록', '_도구', '움짤');
    await fs.mkdir(gifDir, { recursive: true });
    const gif = await sharp({ create: { width: 36, height: 64, channels: 3, background: '#22aa44' } }).gif().toBuffer();
    await fs.writeFile(path.join(gifDir, '스윙-abc123-f00020-00049-x1.gif'), gif);
    const gifInput = (name: string) => ({
      video: { root: 'activity', path: '영상/스윙.mp4' }, from: 20, to: 49, speed: 1,
      src: { root: 'activity', path: `등록/_도구/움짤/${name}` }, width: 360, height: 640, bytes: gif.length,
    });
    await post('/commands', { type: 'insertText', at: 0, text: '위 글' });
    await post('/commands', { type: 'insertGif', at: 1, gif: gifInput('스윙-abc123-f00020-00049-x1.gif') });
    await post('/commands', { type: 'insertText', at: 2, text: '아래 글' });
    await post('/commands', { type: 'insertGif', at: 3, gif: gifInput('지워진 움짤.gif') });
    await post('/commands', { type: 'setTitleText', title: '베르힐' });
    expect((await app.inject({ url: `${base}/story` })).json().blocks.map((b: { type: string }) => b.type)).toEqual(['text', 'gif', 'text', 'gif']);

    const prep = await post('/export/prepare', undefined);
    expect(prep.statusCode).toBe(200);
    const info = prep.json();
    // 빠진 움짤은 사진과 따로 알린다
    expect(info.missing).toEqual([]);
    expect(info.missingGifs).toEqual(['지워진 움짤.gif']);
    expect(info.bytes.png).toBeGreaterThan(0);
    // 저장될 파일 조각(올릴 순서): 이미지는 높이와 블록, 움짤은 파일 그대로의 크기와 바이트 수. 빠진 움짤은 조각이 아니다
    const story = (await app.inject({ url: `${base}/story` })).json() as { blocks: { id: string }[] };
    const [t1, g1, t2] = story.blocks.map((b) => b.id);
    expect(info.parts).toEqual([
      { kind: 'image', height: expect.any(Number), blockIds: [t1] },
      { kind: 'gif', blockId: g1, width: 360, height: 640, bytes: gif.length },
      { kind: 'image', height: expect.any(Number), blockIds: [t2] },
    ]);
    // height는 이미지 조각들의 높이 합(움짤은 넣지 않는다)
    expect(info.height).toBe(info.parts[0].height + info.parts[2].height);
    const commit = await post('/export/commit', { token: info.token, format: 'png', maxHeight: null });
    expect(commit.statusCode).toBe(200);
    const files = commit.json().files as string[];
    expect(files.map((f) => path.basename(f))).toEqual(['베르힐-1.png', '베르힐-2.gif', '베르힐-3.png']);
    expect(files.every((f) => path.dirname(f) === path.join(c.roots.activityDir, '등록'))).toBe(true);
    expect((await fs.readFile(files[1]!)).equals(gif)).toBe(true);
    // 형식 단추의 크기는 그 형식으로 저장되는 이미지 파일만 센다(움짤은 목록에 제 크기로 따로 적힌다)
    const imageBytes = (await Promise.all([files[0]!, files[2]!].map((f) => fs.stat(f)))).reduce((n, st) => n + st.size, 0);
    expect(info.bytes.png).toBe(imageBytes);
    expect((await sharp(files[0]!).metadata()).format).toBe('png');
    expect((await app.inject({ url: `${base}/story` })).json().exports).toEqual(['베르힐-1.png', '베르힐-2.gif', '베르힐-3.png']);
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
