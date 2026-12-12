import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { writeUserConfig } from '../../src/core/config';
import { buildApp } from '../../src/server/app';
import { emptyStory } from '../../src/core/types';
import { makeClub } from '../helpers/fixtures';

type Club = Awaited<ReturnType<typeof makeClub>>;
const clubs: Club[] = [];
const apps: FastifyInstance[] = [];
let clock: number;
const now = () => new Date(clock);
const tick = (ms = 1000) => { clock += ms; };

/** POST /api/folders로 폴더를 열고 id를 돌려받는다. */
async function openId(app: FastifyInstance, dir: string): Promise<string> {
  const res = await app.inject({ method: 'POST', url: '/api/folders', payload: { path: dir } });
  expect(res.statusCode).toBe(200);
  return res.json().id as string;
}

async function setup(opts: Parameters<typeof makeClub>[0] = {}) {
  const c = await makeClub(opts);
  clubs.push(c);
  const app = await buildApp({ now });
  apps.push(app);
  const activity = path.basename(c.roots.activityDir);
  const base = `/api/activities/${await openId(app, c.roots.activityDir)}`;
  const get = (url: string) => app.inject({ url: `${base}${url}` });
  const post = (url: string, payload?: unknown) => app.inject({ method: 'POST', url: `${base}${url}`, ...(payload === undefined ? {} : { payload: payload as object }) });
  const text = (t: string) => post('/commands', { type: 'insertText', at: 0, text: t });
  const rev = async () => (await get('/story')).json().rev as number;
  return { c, app, base, activity, get, post, text, rev };
}

beforeEach(async () => {
  clock = new Date(2026, 11, 12, 14, 0, 0).getTime();
  await writeUserConfig({ recent: [] });
});
afterEach(async () => {
  await Promise.all(apps.splice(0).map((a) => a.close()));
  await Promise.all(clubs.splice(0).map((c) => c.cleanup()));
});

/** 활동 폴더의 모든 파일(상대 경로 → 내용 해시). */
async function snapshot(dir: string): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const walk = async (d: string) => {
    for (const e of await fs.readdir(d, { withFileTypes: true })) {
      const abs = path.join(d, e.name);
      if (e.isDirectory()) await walk(abs);
      else out.set(path.relative(dir, abs), createHash('sha1').update(await fs.readFile(abs)).digest('hex'));
    }
  };
  await walk(dir);
  return out;
}

describe('history', () => {
  test('GET history lists steps by name, most recent first; jump goes several steps with one rev change', async () => {
    const { get, post, text, rev } = await setup();
    expect((await get('/history')).json()).toEqual({ undo: [], redo: [] });
    for (const t of ['a', 'b', 'c']) { tick(); await text(t); }
    await post('/commands', { type: 'setTitleText', title: '제목' });
    const h = (await get('/history')).json();
    expect(h.undo.map((s: { label: string }) => s.label)).toEqual(['활동 제목 고침', '글 넣음', '글 넣음', '글 넣음']);
    expect(h.undo[0].at).toBe(now().toISOString());
    expect(h.redo).toEqual([]);

    const r0 = await rev();
    const jumped = await post('/history/jump', { undo: 3 });
    expect(jumped.statusCode).toBe(200);
    expect(jumped.json().blocks).toHaveLength(1);
    expect(jumped.json().rev).toBe(r0 + 1);
    expect(await rev()).toBe(r0 + 1);
    const after = (await get('/history')).json();
    expect(after.undo).toHaveLength(1);
    expect(after.redo.map((s: { label: string }) => s.label)).toEqual(['글 넣음', '글 넣음', '활동 제목 고침']);

    const back = await post('/history/jump', { redo: 3 });
    expect(back.json().title).toBe('제목');
    expect(back.json().rev).toBe(r0 + 2);
    // 지금의 undo/redo는 그대로다
    expect((await post('/undo')).json().title).not.toBe('제목');
    expect((await post('/redo')).json().title).toBe('제목');
  });

  test('jump refusals', async () => {
    const { post, text, rev } = await setup();
    await text('a');
    const r0 = await rev();
    const tooFar = await post('/history/jump', { undo: 2 });
    expect(tooFar.statusCode).toBe(400);
    expect(tooFar.json()).toEqual({ error: '되돌릴 단계가 그만큼 없습니다' });
    const noRedo = await post('/history/jump', { redo: 1 });
    expect(noRedo.statusCode).toBe(400);
    expect(noRedo.json()).toEqual({ error: '다시 할 단계가 그만큼 없습니다' });
    for (const body of [{}, { undo: 0 }, { undo: 11 }, { undo: 1.5 }, { undo: '1' }, { undo: 1, redo: 1 }, { back: 1 }]) {
      const res = await post('/history/jump', body);
      expect(res.statusCode, JSON.stringify(body)).toBe(400);
      expect(res.json()).toEqual({ error: '기록 요청이 올바르지 않습니다' });
    }
    expect(await rev()).toBe(r0);
  });
});

describe('versions', () => {
  test('list, preview, restore (one rev change, undoable), 404s', async () => {
    const { get, post, text, rev } = await setup();
    await text('a'); // 빈 문서는 남기지 않는다
    await text('b');
    tick(11 * 60 * 1000);
    await text('c');
    const list = (await get('/versions')).json();
    expect(list).toHaveLength(2);
    expect(list[0]).toEqual({ id: expect.any(String), at: now().toISOString(), reason: 'auto', blocks: 2, photos: 0 });
    expect(list[1]).toMatchObject({ reason: 'auto', blocks: 1 });
    const preview = await get(`/versions/${list[0].id}`);
    expect(preview.statusCode).toBe(200);
    expect(preview.json().blocks).toHaveLength(2);
    expect((await get('/story')).json().blocks).toHaveLength(3); // 미리 보기는 고치지 않는다

    const r0 = await rev();
    tick();
    const restored = await post(`/versions/${list[0].id}/restore`);
    expect(restored.statusCode).toBe(200);
    expect(restored.json().blocks).toHaveLength(2);
    expect(restored.json().rev).toBe(r0 + 1);
    expect((await get('/versions')).json()[0]).toMatchObject({ reason: 'restore', blocks: 3 });
    expect((await get('/history')).json().undo[0].label).toBe('12월 12일 14:11 버전으로 되돌림');
    expect((await post('/undo')).json().blocks).toHaveLength(3);

    const storyBefore = (await get('/story')).json();
    for (const id of ['nope', '20261212T000000000Z', '%2e%2e', '..%2F..%2Fstory', 'story', '%2e%2e%2Fstory']) {
      const res = await get(`/versions/${id}`);
      expect(res.statusCode, id).toBe(404);
      const r = await post(`/versions/${id}/restore`);
      expect(r.statusCode, id).toBe(404);
    }
    // 길이 맞는 주소로 온 없는 id는 버전의 문장으로 답한다(나머지는 라우터가 404로 답한다).
    for (const id of ['nope', '20261212T000000000Z', 'story']) {
      expect((await get(`/versions/${id}`)).json(), id).toEqual({ error: '버전을 찾을 수 없습니다' });
      expect((await post(`/versions/${id}/restore`)).json(), id).toEqual({ error: '버전을 찾을 수 없습니다' });
    }
    expect((await get('/story')).json()).toEqual(storyBefore);
  });

  test('a successful export keeps an export version', async () => {
    const { get, post } = await setup({ photos: [{ name: '빨강.jpg', width: 400, height: 300, color: '#ff0000' }] });
    await post('/commands', { type: 'insertPhotos', at: 0, photos: [{ src: { root: 'activity', path: '빨강.jpg' }, takenAt: 1, aspect: 4 / 3 }] });
    const { token } = (await post('/export/prepare')).json();
    tick();
    const commit = await post('/export/commit', { token, format: 'png', maxHeight: null });
    expect(commit.statusCode).toBe(200);
    expect((await get('/versions')).json()[0]).toMatchObject({ reason: 'export', blocks: 1, photos: 1 });
  }, 60_000);
});

describe('work files', () => {
  test('export, list, check and load by name; load is one step with one rev change', async () => {
    const { c, activity, get, post, text, rev } = await setup({ photos: [{ name: '빨강.jpg', width: 40, height: 30, color: '#ff0000' }] });
    const dir = path.join(c.roots.activityDir, '등록', '작업 파일');
    expect((await get('/workfiles')).json()).toEqual({ dir, files: [] });
    await post('/commands', { type: 'insertPhotos', at: 0, photos: [{ src: { root: 'activity', path: '빨강.jpg' }, takenAt: 1, aspect: 4 / 3 }] });
    await text('처음');
    const saved = (await get('/story')).json();
    const exp = await post('/workfiles', { name: `${activity} 작업 2026-12-12 1420` });
    expect(exp.statusCode).toBe(200);
    expect(exp.json()).toEqual({ path: path.join(dir, `${activity} 작업 2026-12-12 1420.cpm.json`) });
    const dup = await post('/workfiles', { name: `${activity} 작업 2026-12-12 1420` });
    expect(dup.statusCode).toBe(409);
    expect(dup.json()).toEqual({ error: '같은 이름의 작업 파일이 있습니다' });
    expect((await post('/workfiles', { name: `${activity} 작업 2026-12-12 1420`, overwrite: true })).statusCode).toBe(200);
    expect((await post('/workfiles', { name: 'a:b' })).json()).toEqual({ path: path.join(dir, 'a_b.cpm.json') });
    const empty = await post('/workfiles', { name: ' . ' });
    expect(empty.statusCode).toBe(400);
    expect(empty.json()).toEqual({ error: '작업 파일 이름을 적어 주세요' });

    const files = (await get('/workfiles')).json().files;
    expect(files.map((f: { name: string }) => f.name).sort()).toEqual(['a_b', `${activity} 작업 2026-12-12 1420`].sort());
    expect(files[0]).toMatchObject({ activity, blocks: 2, photos: 1 });

    await text('나중');
    const name = `${activity} 작업 2026-12-12 1420`;
    const check = await post('/workfiles/check', { name });
    expect(check.statusCode).toBe(200);
    expect(check.json()).toEqual({ activity, savedAt: now().toISOString(), blocks: 2, photos: 1, sameActivity: true, missing: 0 });

    const r0 = await rev();
    tick();
    const loaded = await post('/workfiles/load', { name });
    expect(loaded.statusCode).toBe(200);
    expect(loaded.json().blocks).toEqual(saved.blocks);
    expect(loaded.json().rev).toBe(r0 + 1);
    expect((await get('/versions')).json()[0]).toMatchObject({ reason: 'import', blocks: 3 });
    expect((await get('/history')).json().undo[0]).toEqual({ label: '작업 파일 불러옴', at: now().toISOString() });
    expect((await post('/undo')).json().blocks).toHaveLength(3);

    for (const url of ['/workfiles/check', '/workfiles/load']) {
      const missing = await post(url, { name: '없는 이름' });
      expect(missing.statusCode).toBe(404);
      expect(missing.json()).toEqual({ error: '작업 파일을 찾을 수 없습니다' });
      const traversal = await post(url, { name: `../작업 파일/${name}` });
      expect(traversal.statusCode).toBe(404);
    }
  });

  test('check and load by content, with every refusal sentence', async () => {
    const { get, post, text, rev } = await setup();
    await text('지금 글');
    const story = { ...emptyStory('다른 활동'), blocks: [{ id: 'p', type: 'photos', layout: 'auto', items: [{ id: 'i', src: { root: 'activity', path: '없는.jpg' }, focus: { x: 0.5, y: 0.5 }, labels: [] }] }] };
    const content = JSON.stringify({ kind: 'club-post-maker/work', version: 1, savedAt: '2026-05-10T01:00:00.000Z', activity: '20260510 다른 곳', story }, null, 2);
    const check = await post('/workfiles/check', { content });
    expect(check.json()).toEqual({ activity: '20260510 다른 곳', savedAt: '2026-05-10T01:00:00.000Z', blocks: 1, photos: 1, sameActivity: false, missing: 1 });
    const r0 = await rev();
    const loaded = await post('/workfiles/load', { content });
    expect(loaded.json().blocks).toEqual(story.blocks);
    expect(loaded.json().rev).toBe(r0 + 1);

    const r1 = await rev();
    const refusals: [unknown, number, string][] = [
      [{ content: '{ broken' }, 400, '파일이 깨져서 읽을 수 없습니다'],
      [{ content: '{"hello":1}' }, 400, '작업 파일이 아닙니다'],
      [{ content: JSON.stringify({ kind: 'club-post-maker/work', version: 2, savedAt: '', activity: '', story: {} }) }, 409, '이 문서는 더 새로운 도구로 만든 것입니다. 도구를 업데이트한 뒤 다시 여세요.'],
      [{ content: content.replace('없는.jpg', '../../밖.jpg') }, 400, '파일이 깨져서 읽을 수 없습니다'],
      [{}, 400, '작업 파일 요청이 올바르지 않습니다'],
      [{ name: 'a', content }, 400, '작업 파일 요청이 올바르지 않습니다'],
      [{ name: 5 }, 400, '작업 파일 요청이 올바르지 않습니다'],
      [{ content: 'x'.repeat(5 * 1024 * 1024 + 1) }, 413, '파일이 너무 큽니다'],
    ];
    for (const [body, status, error] of refusals) {
      for (const url of ['/workfiles/check', '/workfiles/load']) {
        const res = await post(url, body);
        expect(res.statusCode, `${url} ${JSON.stringify(body).slice(0, 80)}`).toBe(status);
        expect(res.json()).toEqual({ error });
      }
    }
    for (const body of [{}, { name: 5 }, { name: 'a', overwrite: 'yes' }]) {
      const res = await post('/workfiles', body);
      expect(res.statusCode).toBe(400);
      expect(res.json()).toEqual({ error: '작업 파일 요청이 올바르지 않습니다' });
    }
    expect(await rev()).toBe(r1);
    expect((await get('/story')).json().blocks).toEqual(story.blocks);
  });

  test('a foreign file with the same name is never replaced', async () => {
    const { c, post } = await setup();
    const dir = path.join(c.roots.activityDir, '등록', '작업 파일');
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(path.join(dir, '내 것.cpm.json'), '사용자가 둔 파일');
    const res = await post('/workfiles', { name: '내 것', overwrite: true });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ error: '같은 이름의 다른 파일이 있어 덮어쓰지 않았습니다. 다른 이름을 적어 주세요' });
    expect(await fs.readFile(path.join(dir, '내 것.cpm.json'), 'utf8')).toBe('사용자가 둔 파일');
  });
});

describe('change notices', () => {
  test('a jump of several steps, a restore and a load each send exactly one notice', async () => {
    const c = await makeClub();
    clubs.push(c);
    const app = await buildApp({ now, pollMs: 20 });
    apps.push(app);
    const base = `/api/activities/${await openId(app, c.roots.activityDir)}`;
    const post = (url: string, payload?: object) => app.inject({ method: 'POST', url: `${base}${url}`, payload });
    for (const t of ['a', 'b', 'c', 'd']) await post('/commands', { type: 'insertText', at: 0, text: t });
    await app.listen({ host: '127.0.0.1', port: 0 });
    const port = (app.server.address() as import('node:net').AddressInfo).port;
    const ctl = new AbortController();
    const res = await fetch(`http://127.0.0.1:${port}${base}/events`, { signal: ctl.signal });
    const reader = res.body!.getReader();
    const dec = new TextDecoder();
    let seen = '';
    // 시간이 다 되어도 읽기 하나는 걸려 있다: 그 읽기를 다음에 이어 쓴다(새로 부르면 그 조각을 잃는다).
    let pending: ReturnType<typeof reader.read> | null = null;
    const readFor = async (ms: number) => {
      const end = Date.now() + ms;
      for (;;) {
        const left = end - Date.now();
        if (left <= 0) return;
        pending ??= reader.read();
        const chunk = await Promise.race([pending, new Promise<null>((r) => setTimeout(() => r(null), left))]);
        if (chunk === null) continue;
        pending = null;
        if (!chunk.done) seen += dec.decode(chunk.value);
      }
    };
    const notices = () => [...seen.matchAll(/data: \{"rev":(\d+)\}/g)].map((m) => Number(m[1]));
    await readFor(150);
    expect(notices()).toEqual([4]);
    await post('/history/jump', { undo: 3 });
    await readFor(200);
    expect(notices()).toEqual([4, 5]);
    const [v] = (await app.inject({ url: `${base}/versions` })).json();
    await post(`/versions/${v.id}/restore`);
    await readFor(200);
    expect(notices()).toEqual([4, 5, 6]);
    const content = JSON.stringify({ kind: 'club-post-maker/work', version: 1, savedAt: '', activity: '', story: emptyStory('x') });
    await post('/workfiles/load', { content });
    await readFor(200);
    expect(notices()).toEqual([4, 5, 6, 7]);
    ctl.abort();
  });
});

describe('safety', () => {
  test('a hostile work file whose exports name an original cannot make export overwrite it', async () => {
    const { c, get, post } = await setup({ photos: [{ name: '빨강.jpg', width: 400, height: 300, color: '#ff0000' }] });
    const out = path.join(c.roots.activityDir, '등록');
    await fs.mkdir(out, { recursive: true });
    const original = path.join(out, '사용자 문서.docx');
    await fs.writeFile(original, 'the user\'s own document');
    const before = await fs.readFile(original);
    const story = {
      ...emptyStory('사용자 문서'), exports: ['사용자 문서.docx', '사용자 문서.png', '../메모.txt'],
      blocks: [{ id: 'p', type: 'photos', layout: 'auto', items: [{ id: 'i', src: { root: 'activity', path: '빨강.jpg' }, focus: { x: 0.5, y: 0.5 }, labels: [] }] }],
    };
    const content = JSON.stringify({ kind: 'club-post-maker/work', version: 1, savedAt: '', activity: '', story });
    const loaded = await post('/workfiles/load', { content });
    expect(loaded.statusCode).toBe(200);
    expect(loaded.json().exports).toEqual([]); // 지금 문서의 것을 이어 간다
    const { token } = (await post('/export/prepare')).json();
    const commit = await post('/export/commit', { token, format: 'png', maxHeight: null });
    expect(commit.statusCode).toBe(200);
    expect(commit.json().files).toEqual([path.join(out, '사용자 문서.png')]);
    expect(await fs.readFile(original)).toEqual(before);
    expect((await get('/story')).json().exports).toEqual(['사용자 문서.png']);
  }, 60_000);

  test('a refused export writes no file', async () => {
    const { c, post } = await setup({ photos: [{ name: '빨강.jpg', width: 400, height: 300, color: '#ff0000' }] });
    await post('/commands', { type: 'insertPhotos', at: 0, photos: [{ src: { root: 'activity', path: '빨강.jpg' }, takenAt: 1, aspect: 4 / 3 }] });
    const { token } = (await post('/export/prepare')).json();
    const out = path.join(c.roots.activityDir, '등록');
    const before = (await fs.readdir(out)).sort();
    const historyFile = path.join(out, '_도구', 'story.history.json');
    const real = fs.readFile.bind(fs);
    const spy = vi.spyOn(fs, 'readFile').mockImplementation((async (p: unknown, ...rest: unknown[]) => {
      if (String(p) === historyFile) throw Object.assign(new Error('EBUSY: resource busy or locked'), { code: 'EBUSY' });
      return (real as (...a: unknown[]) => Promise<unknown>)(p, ...rest);
    }) as typeof fs.readFile);
    try {
      const res = await post('/export/commit', { token, format: 'png', maxHeight: null });
      expect(res.statusCode).toBe(503);
      expect(res.json()).toEqual({ error: '작업 기록을 읽지 못했습니다. 잠시 뒤 다시 시도하세요.' });
    } finally {
      spy.mockRestore();
    }
    expect((await fs.readdir(out)).sort()).toEqual(before);
  }, 60_000);

  test('a history file that cannot be read answers a Korean sentence and keeps the story', async () => {
    const { c, get, text } = await setup();
    await text('a');
    const historyFile = path.join(c.roots.activityDir, '등록', '_도구', 'story.history.json');
    const real = fs.readFile.bind(fs);
    const spy = vi.spyOn(fs, 'readFile').mockImplementation((async (p: unknown, ...rest: unknown[]) => {
      if (String(p) === historyFile) throw Object.assign(new Error('EPERM: operation not permitted'), { code: 'EPERM' });
      return (real as (...a: unknown[]) => Promise<unknown>)(p, ...rest);
    }) as typeof fs.readFile);
    try {
      const res = await text('b');
      expect(res.statusCode).toBe(503);
      expect(res.json()).toEqual({ error: '작업 기록을 읽지 못했습니다. 잠시 뒤 다시 시도하세요.' });
      expect((await get('/history')).statusCode).toBe(503);
    } finally {
      spy.mockRestore();
    }
    expect((await get('/story')).json().blocks).toHaveLength(1);
    expect((await get('/history')).json().undo).toHaveLength(1);
  });

  test('nothing is written outside 등록\\_도구 and 등록\\작업 파일', async () => {
    const { c, get, post, text } = await setup({ photos: [{ name: '빨강.jpg', width: 40, height: 30, color: '#ff0000' }] });
    await fs.mkdir(path.join(c.roots.activityDir, '등록'), { recursive: true });
    await fs.writeFile(path.join(c.roots.activityDir, '등록', '사용자 문서.docx'), 'mine');
    await fs.writeFile(path.join(c.roots.activityDir, '메모.txt'), 'mine');
    const before = await snapshot(c.roots.activityDir);
    const clubBefore = (await fs.readdir(c.roots.clubRoot)).sort();

    await text('a');
    tick(11 * 60 * 1000);
    await text('b');
    await post('/history/jump', { undo: 2 });
    await post('/history/jump', { redo: 1 });
    const [v] = (await get('/versions')).json();
    await post(`/versions/${v.id}/restore`);
    await post('/workfiles', { name: '../../../밖으로' });
    await post('/workfiles', { name: 'CON' });
    await post('/workfiles/load', { name: '.._.._.._밖으로' });

    const after = await snapshot(c.roots.activityDir);
    const allowed = (rel: string) => rel.startsWith(path.join('등록', '_도구') + path.sep) || path.dirname(rel) === path.join('등록', '작업 파일');
    for (const [rel, hash] of before) expect(after.get(rel), rel).toBe(hash);
    const added = [...after.keys()].filter((k) => !before.has(k));
    expect(added.filter((k) => !allowed(k))).toEqual([]);
    expect(added.filter((k) => path.dirname(k) === path.join('등록', '작업 파일')).sort()).toEqual([
      path.join('등록', '작업 파일', '.._.._.._밖으로.cpm.json'), path.join('등록', '작업 파일', 'CON_.cpm.json'),
    ]);
    expect(added.filter((k) => k.endsWith('.tmp'))).toEqual([]);
    expect((await fs.readdir(c.roots.clubRoot)).sort()).toEqual(clubBefore);
  });

  test('the new routes are behind the request guard', async () => {
    const { base, app, text, rev } = await setup();
    await text('a');
    const r0 = await rev();
    const refused = [
      { host: 'evil.example.com:4300' },
      { host: '127.0.0.1:4300', origin: 'https://evil.example.com' },
      { host: '127.0.0.1:4300', origin: 'http://localhost:3000' },
      { host: '127.0.0.1:4300', 'sec-fetch-site': 'cross-site' },
      { host: '127.0.0.1:4300', 'sec-fetch-site': 'same-site' },
    ];
    const content = JSON.stringify({ kind: 'club-post-maker/work', version: 1, savedAt: '', activity: '', story: emptyStory('x') });
    const routes = [
      { method: 'GET' as const, url: `${base}/history` },
      { method: 'POST' as const, url: `${base}/history/jump`, payload: { undo: 1 } },
      { method: 'GET' as const, url: `${base}/versions` },
      { method: 'GET' as const, url: `${base}/versions/20261212T050000000Z` },
      { method: 'POST' as const, url: `${base}/versions/20261212T050000000Z/restore` },
      { method: 'GET' as const, url: `${base}/workfiles` },
      { method: 'POST' as const, url: `${base}/workfiles`, payload: { name: '해킹' } },
      { method: 'POST' as const, url: `${base}/workfiles/check`, payload: { content } },
      { method: 'POST' as const, url: `${base}/workfiles/load`, payload: { content } },
    ];
    for (const r of routes) {
      for (const headers of refused) {
        const res = await app.inject({ ...r, headers });
        expect(res.statusCode, `${r.url} ${JSON.stringify(headers)}`).toBe(403);
        expect(res.json()).toEqual({ error: '허용되지 않은 접근입니다' });
      }
    }
    expect(await rev()).toBe(r0);
    const c = clubs.at(-1)!;
    await expect(fs.access(path.join(c.roots.activityDir, '등록', '작업 파일'))).rejects.toThrow();
  });
});
