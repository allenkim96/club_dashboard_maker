import { createPublicKey } from 'node:crypto';
import fs from 'node:fs/promises';
import type net from 'node:net';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { writeUserConfig } from '../../src/core/config';
import { memeLibraryDir, memesDir } from '../../src/core/paths';
import { buildApp } from '../../src/server/app';
import { EXTENSION_ID, EXTENSION_ORIGIN, extensionIdFromKey } from '../../src/server/extension';
import { makeClub, openFolderId } from '../helpers/fixtures';

type Club = Awaited<ReturnType<typeof makeClub>>;
type Meme = { ticket: string; asset: { kind: string; ref: { root: string; path: string } } };
const clubs: Club[] = [];
const apps: FastifyInstance[] = [];
const streams: { close(): void }[] = [];

const NO_EDITOR = '열린 활동이 없어 최근 짤에만 넣었습니다';
const NO_ANSWER = '도구가 답하지 않았습니다. 최근 짤에는 넣었습니다';
const ACTIVITY = '20260524 베르힐 영종 CC'; // tests/helpers/fixtures.ts의 makeClub이 만드는 활동 폴더 이름
const PLACED = `도구에 넣었습니다: ${ACTIVITY}`;

async function newApp(opts?: Parameters<typeof buildApp>[0]): Promise<FastifyInstance> {
  const a = await buildApp(opts);
  apps.push(a);
  return a;
}
async function activity() {
  const c = await makeClub();
  clubs.push(c);
  const id = await openFolderId(c.roots.activityDir);
  return { c, id, base: `/api/activities/${id}` };
}
async function setup(opts?: Parameters<typeof buildApp>[0]) {
  const app = await newApp(opts);
  return { app, ...(await activity()) };
}
const png = (color: string) =>
  sharp({ create: { width: 40, height: 30, channels: 3, background: color } }).png().toBuffer();

/** 확장이 보내는 것처럼: 고정한 확장 출처, PNG 본문, 이름 머리글. */
const incoming = async (app: FastifyInstance, body?: Buffer, headers: Record<string, string> = {}, url = '/api/memes/incoming') =>
  app.inject({
    method: 'POST', url, payload: body ?? await png('#ff8800'),
    headers: { origin: EXTENSION_ORIGIN, 'content-type': 'image/png', 'x-meme-name': encodeURIComponent('무한도전 좌절'), ...headers },
  });
const ack = (app: FastifyInstance, base: string, payload: object) =>
  app.inject({ method: 'POST', url: `${base}/memes/ack`, payload });
const active = (app: FastifyInstance, base: string, editor: string) =>
  app.inject({ method: 'POST', url: `${base}/active`, payload: { editor } });

const until = async (cond: () => boolean | Promise<boolean>, ms = 3000) => {
  const end = Date.now() + ms;
  while (!(await cond())) {
    if (Date.now() > end) throw new Error('기다린 일이 일어나지 않았습니다');
    await new Promise((r) => setTimeout(r, 10));
  }
};

async function listen(app: FastifyInstance): Promise<string> {
  await app.listen({ host: '127.0.0.1', port: 0 });
  return `http://127.0.0.1:${(app.server.address() as net.AddressInfo).port}`;
}

/** 변경 알림(SSE)을 하나 열어 받은 글을 계속 모은다. 첫 {rev} 알림이 오면 돌려준다(그때는 편집 화면으로 올라가 있다). */
async function openEvents(origin: string, base: string, editor?: string) {
  const ctl = new AbortController();
  let text = '';
  const url = `${origin}${base}/events${editor === undefined ? '' : `?editor=${editor}`}`;
  void fetch(url, { signal: ctl.signal }).then(async (res) => {
    const reader = res.body!.getReader();
    const dec = new TextDecoder();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      text += dec.decode(value, { stream: true });
    }
  }).catch(() => undefined);
  const messages = () => text.split('\n\n').slice(0, -1).filter((b) => b.startsWith('data: ')).map((b) => JSON.parse(b.slice(6)));
  const s = {
    get text() { return text; },
    memes: (): Meme[] => messages().filter((m) => m.meme).map((m) => m.meme as Meme),
    close: () => ctl.abort(),
  };
  streams.push(s);
  await until(() => text.includes('data: {"rev":0}\n\n'));
  return s;
}
const watchers = async (app: FastifyInstance, base: string) => (await app.inject({ url: `${base}/watchers` })).json().count as number;

beforeEach(async () => {
  await writeUserConfig({ recent: [] });
  await fs.rm(memeLibraryDir(), { recursive: true, force: true });
});
afterEach(async () => {
  for (const s of streams.splice(0)) s.close();
  await Promise.all(apps.splice(0).map((a) => a.close()));
  await Promise.all(clubs.splice(0).map((c) => c.cleanup()));
});

describe('extension id', () => {
  test('the hard-coded id is the one Chrome derives from the manifest key', async () => {
    const manifest = JSON.parse(await fs.readFile(new URL('../../extension/manifest.json', import.meta.url), 'utf8'));
    expect(manifest.manifest_version).toBe(3);
    expect(extensionIdFromKey(manifest.key)).toBe(EXTENSION_ID);
    expect(EXTENSION_ID).toMatch(/^[a-p]{32}$/);
    expect(EXTENSION_ORIGIN).toBe(`chrome-extension://${EXTENSION_ID}`);
    // key는 2048비트 RSA 공개 키(SPKI DER)다. 비밀 키는 저장소에 없다.
    const pub = createPublicKey({ key: Buffer.from(manifest.key, 'base64'), format: 'der', type: 'spki' });
    expect(pub.asymmetricKeyType).toBe('rsa');
    expect(pub.asymmetricKeyDetails?.modulusLength).toBe(2048);
  });

  test('extensionIdFromKey maps the sha256 hex digits 0-f to a-p', () => {
    // sha256('') = e3b0c442 98fc1c14 9afbf4c8 996fb924 ... → e3b0c44298fc1c149afbf4c8996fb924의 각 자리를 a~p로
    expect(extensionIdFromKey('')).toBe('odlameecjipmbmbejkplpemijjgpljce');
  });
});

describe('extension origin: the request guard', () => {
  test('the extension may call only hello (GET) and incoming (POST)', async () => {
    const { app, id, base } = await setup();
    const hello = await app.inject({ url: '/api/hello', headers: { origin: EXTENSION_ORIGIN } });
    expect(hello.statusCode).toBe(200);
    expect(hello.json()).toMatchObject({ app: 'club-post-maker' });
    expect((await incoming(app)).statusCode).toBe(200);

    const ext = { origin: EXTENSION_ORIGIN };
    const refused: [string, string, object?][] = [
      ['GET', '/api/folders'],
      ['GET', '/api/memes'],
      ['POST', `${base}/commands`, { type: 'insertText', at: 0, text: '확장' }],
      ['GET', '/api/config'],
      ['GET', `${base}/story`],
      ['GET', `${base}/events?editor=X`],
      ['POST', `${base}/active`, { editor: 'X' }],
      ['POST', `${base}/memes/ack`, { ticket: 'x', ok: true }],
      ['POST', `${base}/memes`],
      ['HEAD', '/api/hello'],
      ['POST', '/api/hello'],
      ['GET', '/api/memes/incoming'],
      ['PATCH', '/api/memes/incoming', { name: '바꿈' }],
      ['DELETE', '/api/memes/incoming'],
      ['GET', '/api/memes/incoming/image'],
      ['GET', '/api/nothing'],
      ['GET', '/'],
      ['OPTIONS', '/api/memes/incoming'],
    ];
    for (const [method, url, payload] of refused) {
      const res = await app.inject({ method: method as 'GET', url, headers: ext, ...(payload ? { payload } : {}) });
      expect(res.statusCode, `${method} ${url}`).toBe(403);
    }
    expect((await app.inject({ url: `/api/activities/${id}/story` })).json().blocks).toEqual([]);
  });

  test('a percent-encoded path is judged by the route it reaches', async () => {
    const { app, base } = await setup();
    const ext = { origin: EXTENSION_ORIGIN };
    for (const url of ['/%61pi/folders', '/api/%6demes', `${base.replace('/api/', '/%61pi/')}/story`, '/%61pi/config']) {
      expect((await app.inject({ url, headers: ext })).statusCode, url).toBe(403);
    }
    const post = await app.inject({
      method: 'POST', url: `${base.replace('/api/', '/%61pi/')}/commands`, headers: ext, payload: { type: 'insertText', at: 0, text: '확장' },
    });
    expect(post.statusCode).toBe(403);
    // 인코딩한 길이 허용한 두 길에 닿으면 그 길과 똑같이 다룬다.
    expect((await app.inject({ url: '/%61pi/hello', headers: ext })).statusCode).toBe(200);
    expect((await incoming(app, undefined, {}, '/%61pi/memes/%69ncoming')).statusCode).toBe(200);
  });

  test('another extension, or the right one on a foreign Host, is refused and nothing is saved', async () => {
    const { app } = await setup();
    const other = 'chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
    expect((await incoming(app, undefined, { origin: other })).statusCode).toBe(403);
    expect((await app.inject({ url: '/api/hello', headers: { origin: other } })).statusCode).toBe(403);
    for (const origin of [`${EXTENSION_ORIGIN}/`, EXTENSION_ORIGIN.toUpperCase(), `${EXTENSION_ORIGIN}:80`, 'https://evil.example']) {
      expect((await incoming(app, undefined, { origin })).statusCode, origin).toBe(403);
    }
    expect((await incoming(app, undefined, { host: 'evil.example:4300' })).statusCode).toBe(403);
    expect((await app.inject({ url: '/api/memes' })).json()).toEqual([]);
  });

  test('Sec-Fetch-Site from the extension: absent, none, cross-site, same-site pass; others are refused', async () => {
    const { app } = await setup();
    const hello = (site?: string) =>
      app.inject({ url: '/api/hello', headers: { origin: EXTENSION_ORIGIN, ...(site === undefined ? {} : { 'sec-fetch-site': site }) } });
    for (const site of [undefined, 'none', 'cross-site', 'same-site']) expect((await hello(site)).statusCode, String(site)).toBe(200);
    for (const site of ['same-origin', 'whatever']) expect((await hello(site)).statusCode, site).toBe(403);
    expect((await incoming(app, undefined, { 'sec-fetch-site': 'cross-site' })).statusCode).toBe(200);
  });

  test('what Chrome 159 and Edge 159 really send from the extension service worker passes (measured 2026-12-18)', async () => {
    // tests/extension/browser.test.ts가 잰 값. 미리 묻기(OPTIONS)는 오지 않는다.
    const fetched = { 'sec-fetch-site': 'none', 'sec-fetch-mode': 'cors', 'sec-fetch-dest': 'empty' };
    const { app } = await setup();
    // GET /api/hello: Origin이 붙지 않는다.
    expect((await app.inject({ url: '/api/hello', headers: fetched })).statusCode).toBe(200);
    // POST /api/memes/incoming: 확장 출처가 붙는다.
    const res = await incoming(app, undefined, fetched);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ placed: false, message: NO_EDITOR });
  });

  test('the rules for other origins stay: no Origin and the tool itself may call hello; cross-site without the extension is refused', async () => {
    const { app } = await setup();
    expect((await app.inject({ url: '/api/hello' })).statusCode).toBe(200);
    expect((await app.inject({ url: '/api/hello', headers: { host: '127.0.0.1:4300', origin: 'http://127.0.0.1:4300' } })).statusCode).toBe(200);
    expect((await app.inject({ url: '/api/hello', headers: { 'sec-fetch-site': 'cross-site' } })).statusCode).toBe(403);
    expect((await app.inject({ url: '/api/hello', headers: { origin: 'https://evil.example' } })).statusCode).toBe(403);
  });
});

describe('incoming memes', () => {
  test('no editor: saved only to the library', async () => {
    const { app, c } = await setup();
    const res = await incoming(app);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ placed: false, message: NO_EDITOR });
    expect((await app.inject({ url: '/api/memes' })).json()).toHaveLength(1);
    await expect(fs.readdir(memesDir(c.roots.activityDir))).rejects.toThrow();
  });

  test('size and format errors are 413/415 { error }; a malformed name is 400', async () => {
    const { app } = await setup();
    const jpeg = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#000' } }).jpeg().toBuffer();
    const bad = await incoming(app, jpeg);
    expect(bad.statusCode).toBe(415);
    expect(bad.json()).toEqual({ error: '그림으로 읽을 수 없습니다' });
    const big = await incoming(app, undefined, { 'content-length': String(20 * 1024 * 1024 + 1) });
    expect(big.statusCode).toBe(413);
    expect(big.json()).toEqual({ error: '그림이 너무 큽니다(20 MB까지)' });
    expect((await incoming(app, undefined, { 'x-meme-name': '%E0%A4%A' })).statusCode).toBe(400);
    expect((await app.inject({ url: '/api/memes' })).json()).toEqual([]);
  });

  test('a plain events stream (no editor name) is not an editor', async () => {
    const { app, base } = await setup();
    await openEvents(await listen(app), base);
    expect((await incoming(app)).json()).toEqual({ placed: false, message: NO_EDITOR });
  });

  test('the editor gets the meme, answers ok, and the extension hears where it went', async () => {
    const { app, base, c } = await setup();
    const a = await openEvents(await listen(app), base, 'A');
    const pending = incoming(app);
    await until(() => a.memes().length === 1);
    const [m] = a.memes();
    expect(m.ticket).toMatch(/^[0-9a-f-]{36}$/);
    expect(m.asset.kind).toBe('meme');
    expect(m.asset.ref).toEqual({ root: 'activity', path: '등록/_도구/짤/무한도전 좌절.png' });
    await expect(fs.stat(path.join(c.roots.activityDir, m.asset.ref.path))).resolves.toBeTruthy();
    expect((await ack(app, base, { ticket: m.ticket, ok: true })).statusCode).toBe(204);
    const res = await pending;
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ placed: true, message: PLACED });
    // 이미 끝난 표의 답과 모르는 표는 204로 넘긴다.
    expect((await ack(app, base, { ticket: m.ticket, ok: false, message: '늦음' })).statusCode).toBe(204);
    expect((await ack(app, base, { ticket: 'nope', ok: true })).statusCode).toBe(204);
    // {rev} 알림은 그대로 온다.
    expect(a.text.startsWith('data: {"rev":0}\n\n')).toBe(true);
  });

  test('two editors of one activity: only the most recently active one gets it, once', async () => {
    const { app, base } = await setup();
    const origin = await listen(app);
    const a = await openEvents(origin, base, 'A');
    const b = await openEvents(origin, base, 'B');
    expect((await active(app, base, 'B')).statusCode).toBe(204);
    const first = incoming(app);
    await until(() => b.memes().length === 1);
    await ack(app, base, { ticket: b.memes()[0].ticket, ok: true });
    expect((await first).json()).toEqual({ placed: true, message: PLACED });
    expect(a.memes()).toEqual([]);

    // A를 쓰면 다음 짤은 A로 간다.
    await active(app, base, 'A');
    const second = incoming(app, await png('#0088ff'));
    await until(() => a.memes().length === 1);
    await ack(app, base, { ticket: a.memes()[0].ticket, ok: true });
    expect((await second).json()).toEqual({ placed: true, message: PLACED });
    await new Promise((r) => setTimeout(r, 50));
    expect(b.memes()).toHaveLength(1);
    expect(a.memes()).toHaveLength(1);
  });

  test('without any active call the most recently connected editor wins; unknown or foreign-activity active calls are ignored', async () => {
    const { app, base } = await setup();
    const other = await activity();
    const origin = await listen(app);
    const a = await openEvents(origin, base, 'A');
    const b = await openEvents(origin, base, 'B');
    expect((await active(app, other.base, 'A')).statusCode).toBe(204); // A는 이 활동의 편집 화면이 아니다
    expect((await active(app, base, 'nobody')).statusCode).toBe(204);
    expect((await app.inject({ method: 'POST', url: `${base}/active`, payload: { editor: 7 } })).statusCode).toBe(400);
    const res = incoming(app);
    await until(() => b.memes().length === 1);
    await ack(app, base, { ticket: b.memes()[0].ticket, ok: true });
    expect((await res).json()).toEqual({ placed: true, message: PLACED });
    expect(a.memes()).toEqual([]);
  });

  test('an editor that could not place it: its reason goes back, the meme stays in the library', async () => {
    const { app, base } = await setup();
    const a = await openEvents(await listen(app), base, 'A');
    const pending = incoming(app);
    await until(() => a.memes().length === 1);
    await ack(app, base, { ticket: a.memes()[0].ticket, ok: false, message: '묶음이 너무 깁니다' });
    expect((await pending).json()).toEqual({ placed: false, message: '묶음이 너무 깁니다' });
    expect((await app.inject({ url: '/api/memes' })).json()).toHaveLength(1);
  });

  test('an answer from another activity does not settle the ticket', async () => {
    const { app, base } = await setup({ memeAckMs: 400 });
    const other = await activity();
    const a = await openEvents(await listen(app), base, 'A');
    const pending = incoming(app);
    await until(() => a.memes().length === 1);
    expect((await ack(app, other.base, { ticket: a.memes()[0].ticket, ok: true })).statusCode).toBe(204);
    expect((await pending).json()).toEqual({ placed: false, message: NO_ANSWER });
  });

  test('no answer within memeAckMs: told so, and the meme is in the library and the activity', async () => {
    const { app, base, c } = await setup({ memeAckMs: 50 });
    const a = await openEvents(await listen(app), base, 'A');
    const res = await incoming(app);
    expect(res.json()).toEqual({ placed: false, message: NO_ANSWER });
    expect(a.memes()).toHaveLength(1);
    expect((await app.inject({ url: '/api/memes' })).json()).toHaveLength(1);
    expect(await fs.readdir(memesDir(c.roots.activityDir))).toEqual(['무한도전 좌절.png']);
  });

  test('a disconnected editor is not chosen', async () => {
    const { app, base } = await setup();
    const origin = await listen(app);
    const a = await openEvents(origin, base, 'A');
    const b = await openEvents(origin, base, 'B');
    await active(app, base, 'B');
    b.close();
    await until(async () => (await watchers(app, base)) === 1);
    const res = incoming(app);
    await until(() => a.memes().length === 1);
    await ack(app, base, { ticket: a.memes()[0].ticket, ok: true });
    expect((await res).json()).toEqual({ placed: true, message: PLACED });
    expect(b.memes()).toEqual([]);
  });

  test('the target editor going away answers at once, without waiting for memeAckMs', async () => {
    const { app, base } = await setup(); // 기본 8초: 시험 제한(5초) 안에 끝나야 한다
    const a = await openEvents(await listen(app), base, 'A');
    const pending = incoming(app);
    await until(() => a.memes().length === 1);
    a.close();
    expect((await pending).json()).toEqual({ placed: false, message: NO_ANSWER });
  });

  test('the same editor name reconnecting replaces the old connection but is not a use', async () => {
    const { app, base } = await setup();
    const origin = await listen(app);
    const send = async (to: { memes(): Meme[] }, n: number, color: string) => {
      const res = incoming(app, await png(color));
      await until(() => to.memes().length === n);
      await ack(app, base, { ticket: to.memes()[n - 1].ticket, ok: true });
      expect((await res).json()).toEqual({ placed: true, message: PLACED });
    };
    const old = await openEvents(origin, base, 'A');
    const b = await openEvents(origin, base, 'B');
    await active(app, base, 'B');
    const again = await openEvents(origin, base, 'A'); // 같은 탭이 다시 붙음(EventSource의 다시 잇기)
    await send(b, 1, '#111111'); // 다시 붙은 것은 쓴 것이 아니다: 마지막으로 쓴 B로 간다
    await active(app, base, 'A');
    await send(again, 1, '#222222'); // A의 새 연결로 간다
    old.close();
    await until(async () => (await watchers(app, base)) === 2);
    await send(again, 2, '#333333'); // 옛 연결이 끊겨도 새 연결은 남는다
    expect(old.memes()).toEqual([]);
    expect(b.memes()).toHaveLength(1);
  });

  test('a tab that joins without an active call does not take the meme from the tab that was just used', async () => {
    const { app, base } = await setup();
    const origin = await listen(app);
    const a = await openEvents(origin, base, 'A');
    await active(app, base, 'A');
    const b = await openEvents(origin, base, 'B'); // 뒤에서 열리거나 되살아난 탭
    const res = incoming(app);
    await until(() => a.memes().length === 1);
    await ack(app, base, { ticket: a.memes()[0].ticket, ok: true });
    expect((await res).json()).toEqual({ placed: true, message: PLACED });
    expect(b.memes()).toEqual([]);
  });

  test('a real reconnect (the old stream closes first) keeps the tab\'s rank, and is not a use', async () => {
    const { app, base } = await setup();
    const origin = await listen(app);
    const send = async (to: { memes(): Meme[] }, n: number, color: string) => {
      const res = incoming(app, await png(color));
      await until(() => to.memes().length === n);
      await ack(app, base, { ticket: to.memes()[n - 1].ticket, ok: true });
      expect((await res).json()).toEqual({ placed: true, message: PLACED });
    };
    const a = await openEvents(origin, base, 'A');
    const b = await openEvents(origin, base, 'B');
    await active(app, base, 'A');
    await active(app, base, 'B');
    // 마지막으로 쓴 B가 끊겼다가 다시 붙어도 B가 받는다.
    b.close();
    await until(async () => (await watchers(app, base)) === 1);
    const b2 = await openEvents(origin, base, 'B');
    await send(b2, 1, '#444444');
    // A가 끊겼다가 다시 붙는 것은 쓴 것이 아니다: 여전히 B가 받는다.
    a.close();
    await until(async () => (await watchers(app, base)) === 1);
    const a2 = await openEvents(origin, base, 'A');
    await send(b2, 2, '#555555');
    expect(a.memes()).toEqual([]);
    expect(a2.memes()).toEqual([]);
    expect(b.memes()).toEqual([]);
  });

  test('a tab that comes back under another activity does not bring its old rank', async () => {
    const { app, base } = await setup();
    const other = await activity();
    const origin = await listen(app);
    const c = await openEvents(origin, other.base, 'C');
    await active(app, other.base, 'C');
    const a = await openEvents(origin, base, 'A');
    await active(app, base, 'A'); // A가 가장 최근에 쓴 화면
    a.close();
    await until(async () => (await watchers(app, base)) === 0);
    const moved = await openEvents(origin, other.base, 'A'); // 같은 탭이 다른 활동을 열었다(아직 쓰지 않음)
    const res = incoming(app);
    await until(() => c.memes().length === 1);
    await ack(app, other.base, { ticket: c.memes()[0].ticket, ok: true });
    expect((await res).json()).toEqual({ placed: true, message: PLACED });
    expect(moved.memes()).toEqual([]);
  });

  test('closing the server answers a waiting extension', async () => {
    const { app, base } = await setup();
    const a = await openEvents(await listen(app), base, 'A');
    const pending = incoming(app);
    await until(() => a.memes().length === 1);
    await app.close();
    expect((await pending).json()).toEqual({ placed: false, message: NO_ANSWER });
  });
});
