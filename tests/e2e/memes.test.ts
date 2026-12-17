/**
 * 붙여넣기로 짤 넣기(짤 설계 6장, 8장): 실제 화면(빌드한 웹)과 실제 서버, 실제 브라우저(Chrome 또는 Edge).
 * 빈 이야기에 캡처 그림을 잇달아 붙여 넣는다: 한 장은 폭의 절반, 이어서 같은 높이로 한 줄(3장까지), 4장째는 새 묶음.
 * 마지막 그림은 JPEG로 붙여 넣는다: 화면이 PNG로 바꿔 보낸다. 글 문단을 쓰는 중의 붙여넣기는 가로채지 않는다.
 * 확장이 보낸 짤(짤 설계 9장): Node가 확장처럼 보내고, 가장 최근에 쓴 편집 화면 하나가 넣고 답한다.
 */
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import type net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FastifyInstance } from 'fastify';
import { chromium, type Browser, type Page } from 'playwright-core';
import sharp from 'sharp';
import { build } from 'vite';
import { expect, test } from 'vitest';
import type { PhotosBlock, Story } from '../../src/core/types';
import { buildApp } from '../../src/server/app';
import { EXTENSION_ORIGIN } from '../../src/server/extension';
import { makeClub } from '../helpers/fixtures';

const REPO = fileURLToPath(new URL('../..', import.meta.url));
const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
/** 붙여 넣을 캡처: 서로 다른 크기와 색(마지막은 JPEG) */
const SHOTS = [
  { width: 640, height: 360, color: '#C0392B', type: 'image/png' },
  { width: 400, height: 400, color: '#27AE60', type: 'image/png' },
  { width: 360, height: 640, color: '#2471A3', type: 'image/png' },
  { width: 500, height: 300, color: '#D4AC0D', type: 'image/jpeg' },
] as const;

async function launchBrowser(): Promise<Browser> {
  for (const channel of ['chrome', 'msedge'] as const) {
    try {
      return await chromium.launch({ channel, headless: true });
    } catch {
      // 다음 채널
    }
  }
  throw new Error('짤 붙여넣기 검사에는 Chrome 또는 Edge가 필요합니다');
}

/** 움직임이 멎고 종이의 사진이 다 그려질 때까지 */
function settledOn(page: Page): Promise<void> {
  return expect.poll(() => page.evaluate(() =>
    document.getAnimations().every((a) => a.playState !== 'running' || a.effect?.getTiming().iterations === Infinity)
    && [...document.querySelectorAll<HTMLImageElement>('.paper img')].every((i) => i.complete && i.naturalWidth > 0)), { timeout: 10_000 }).toBe(true);
}

/** 초점이 있는 곳(없으면 body)에 그림 하나를 담은 붙여넣기 사건을 보낸다. 화면이 가로챘는지(defaultPrevented)를 돌려준다. */
function pasteImage(page: Page, bytes: Buffer, type: string): Promise<boolean> {
  return page.evaluate(({ b64, type: t }) => {
    const data = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const dt = new DataTransfer();
    dt.items.add(new File([data], t === 'image/png' ? '캡처.png' : '캡처.jpg', { type: t }));
    const ev = new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true });
    (document.activeElement ?? document.body).dispatchEvent(ev);
    return ev.defaultPrevented;
  }, { b64: bytes.toString('base64'), type });
}

/** 종이에 그려진 묶음의 사진 칸(이야기 px: offset 값은 배율의 영향을 받지 않는다)과 종이 폭 */
function drawn(page: Page, blockId: string): Promise<{ paper: number; boxes: { w: number; h: number }[] }> {
  return page.evaluate((id) => ({
    paper: (document.querySelector('.paper') as HTMLElement).offsetWidth,
    boxes: [...document.querySelectorAll<HTMLElement>(`.paper section[data-block-id="${id}"] figure[data-item-id]`)]
      .map((f) => ({ w: f.offsetWidth, h: f.offsetHeight })),
  }), blockId);
}

/**
 * 확장이 보내는 것처럼 짤 하나를 보낸다: 확장 출처, PNG 본문, 이름 머리글. Node의 fetch는 Origin 머리글을 바꿀 수 있다고
 * 장담하지 않으므로 node:http로 머리글을 그대로 싣는다.
 */
function fromExtension(base: string, png: Buffer, name: string): Promise<{ status: number; body: { placed: boolean; message: string } }> {
  return new Promise((resolve, reject) => {
    const req = http.request(`${base}/api/memes/incoming`, {
      method: 'POST',
      headers: { origin: EXTENSION_ORIGIN, 'content-type': 'image/png', 'x-meme-name': encodeURIComponent(name), 'content-length': png.length },
    }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (c: string) => { text += c; });
      res.on('end', () => {
        try {
          resolve({ status: res.statusCode ?? 0, body: JSON.parse(text) as { placed: boolean; message: string } });
        } catch (e) {
          reject(e as Error);
        }
      });
    });
    req.on('error', reject);
    req.end(png);
  });
}

/** 한 편집 화면이 서버에 한 일: 짤 넣기 명령, 짤 답, 서버가 받은 "방금 썼다"(답 204까지 온 것). */
function watchEditor(page: Page) {
  const seen = { commands: 0, acks: 0, active: 0 };
  page.on('request', (r) => {
    if (r.method() !== 'POST') return;
    if (r.url().endsWith('/commands')) seen.commands += 1;
    if (r.url().endsWith('/memes/ack')) seen.acks += 1;
  });
  page.on('response', (r) => {
    if (r.request().method() === 'POST' && r.url().endsWith('/active') && r.status() === 204) seen.active += 1;
  });
  return seen;
}

/**
 * 그 페이지를 앞으로 가져와 작업 면의 빈 곳을 누른다. 헤드리스 창은 초점이 있다고 장담하지 않으므로 누르기로 알리고,
 * 서버가 "방금 썼다"를 받을 때까지 기다린다(2초에 한 번까지만 알리므로 받을 때까지 다시 누른다).
 */
async function clickEditor(page: Page, seen: { active: number }): Promise<void> {
  await page.bringToFront();
  const before = seen.active;
  const spot = await page.evaluate(() => {
    const stage = document.querySelector('.stage')!;
    const r = stage.getBoundingClientRect();
    const corners = [[r.left + 6, r.top + 6], [r.right - 24, r.top + 6], [r.left + 6, r.bottom - 6]] as const;
    const hit = corners.find(([x, y]) => document.elementFromPoint(x, y) === stage);
    return hit ? { x: hit[0], y: hit[1] } : null;
  });
  expect(spot, '작업 면에 누를 빈 곳이 없습니다').not.toBeNull();
  await expect.poll(async () => {
    if (seen.active === before) await page.mouse.click(spot!.x, spot!.y);
    return seen.active > before;
  }, { timeout: 10_000, interval: 700 }).toBe(true);
}

test('pasted captures become memes: half, then one row of up to three, then a new bundle; typing a paragraph keeps its paste', async () => {
  const webRoot = await fs.mkdtemp(path.join(os.tmpdir(), '화면 빌드 '));
  const club = await makeClub();
  let app: FastifyInstance | undefined;
  let browser: Browser | undefined;
  try {
    const shots = await Promise.all(SHOTS.map(async (s) => {
      const img = sharp({ create: { width: s.width, height: s.height, channels: 3, background: s.color } });
      return { ...s, bytes: await (s.type === 'image/png' ? img.png() : img.jpeg()).toBuffer() };
    }));
    await build({ root: REPO, configFile: path.join(REPO, 'vite.config.ts'), logLevel: 'silent', build: { outDir: webRoot, emptyOutDir: true } });
    app = await buildApp({ webRoot, pollMs: 100 });
    await app.listen({ host: '127.0.0.1', port: 0 });
    const base = `http://127.0.0.1:${(app.server.address() as net.AddressInfo).port}`;
    const api = async <T>(method: string, url: string, body?: unknown): Promise<T> => {
      const res = await fetch(`${base}${url}`, {
        method,
        headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      expect(res.ok, `${method} ${url} → ${res.status} ${res.ok ? '' : await res.text()}`).toBe(true);
      return res.json() as Promise<T>;
    };
    const folder = await api<{ id: string }>('POST', '/api/folders', { path: club.roots.activityDir });
    const readStory = () => api<Story>('GET', `/api/activities/${folder.id}/story`);
    const shape = async () => (await readStory()).blocks.map((b) => (b.type === 'photos' ? `${b.layout}:${b.items.length}` : b.type));
    const memeDir = path.join(club.roots.activityDir, '등록', '_도구', '짤');
    const memeFiles = async () => (await fs.readdir(memeDir).catch(() => [] as string[])).filter((n) => n.toLowerCase().endsWith('.png')).sort();

    browser = await launchBrowser();
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const uploads: string[] = [];
    page.on('request', (r) => {
      if (r.method() === 'POST' && r.url().includes('/memes')) uploads.push(r.url());
    });
    await page.goto(`${base}/#/${folder.id}`);
    await page.locator('.paper-box').waitFor({ state: 'attached' }); // 빈 이야기의 종이는 높이가 0이다

    // 1. 첫 짤: 이야기 끝에 새 묶음, 폭의 절반(왼쪽), 그림 비율대로.
    //    듣기는 종이가 그려진 뒤에 붙는다: 가로채지 않은 붙여넣기는 아무 일도 하지 않으므로 가로챌 때까지 다시 보낸다.
    await expect.poll(() => pasteImage(page, shots[0]!.bytes, shots[0]!.type), { timeout: 10_000 }).toBe(true);
    await expect.poll(shape, { timeout: 10_000 }).toEqual(['half:1']);
    await page.getByText('짤을 넣었습니다').waitFor();
    const first = (await readStory()).blocks[0] as PhotosBlock;
    expect(first.items[0]!.src).toMatchObject({ root: 'activity', path: expect.stringMatching(/^등록\/_도구\/짤\/.+\.png$/) });
    await page.locator(`.paper section[data-block-id="${first.id}"] figure`).waitFor();
    await settledOn(page);
    const one = await drawn(page, first.id);
    expect(one.boxes).toHaveLength(1);
    expect(Math.abs(one.boxes[0]!.w - one.paper / 2), JSON.stringify(one)).toBeLessThanOrEqual(2);
    expect(Math.abs(one.boxes[0]!.h - one.boxes[0]!.w * 360 / 640), JSON.stringify(one)).toBeLessThanOrEqual(2);

    // 2. 둘째: 같은 묶음에 더해 한 줄, 두 그림 높이가 같고 폭을 채운다(각 그림은 제 비율)
    await pasteImage(page, shots[1]!.bytes, shots[1]!.type);
    await expect.poll(shape, { timeout: 10_000 }).toEqual(['row:2']);
    await expect.poll(async () => (await drawn(page, first.id)).boxes.length, { timeout: 10_000 }).toBe(2);
    await settledOn(page);
    const two = await drawn(page, first.id);
    expect(two.boxes[0]!.h, JSON.stringify(two)).toBe(two.boxes[1]!.h);
    expect(Math.abs(two.boxes[0]!.w + two.boxes[1]!.w - two.paper), JSON.stringify(two)).toBeLessThanOrEqual(2);
    expect(Math.abs(two.boxes[0]!.w - two.boxes[0]!.h * 640 / 360), JSON.stringify(two)).toBeLessThanOrEqual(2);
    expect(Math.abs(two.boxes[1]!.w - two.boxes[1]!.h), JSON.stringify(two)).toBeLessThanOrEqual(2);

    // 3. 셋째: 같은 줄에 3장
    await pasteImage(page, shots[2]!.bytes, shots[2]!.type);
    await expect.poll(shape, { timeout: 10_000 }).toEqual(['row:3']);
    await expect.poll(async () => (await drawn(page, first.id)).boxes.length, { timeout: 10_000 }).toBe(3);
    await settledOn(page);
    const three = await drawn(page, first.id);
    expect(new Set(three.boxes.map((b) => b.h)).size, JSON.stringify(three)).toBe(1);
    expect(Math.abs(three.boxes.reduce((s, b) => s + b.w, 0) - three.paper), JSON.stringify(three)).toBeLessThanOrEqual(2);

    // 4. 넷째(JPEG): 그 아래 새 묶음(절반). 화면이 PNG로 바꿔 보냈다
    await pasteImage(page, shots[3]!.bytes, shots[3]!.type);
    await expect.poll(shape, { timeout: 10_000 }).toEqual(['row:3', 'half:1']);
    const files = await memeFiles();
    expect(files).toHaveLength(4);
    const bytes = await Promise.all(files.map((n) => fs.readFile(path.join(memeDir, n))));
    expect(bytes.every((b) => b.subarray(0, 8).equals(PNG_SIGNATURE))).toBe(true);
    expect(new Set(bytes.map((b) => crypto.createHash('sha256').update(b).digest('hex'))).size).toBe(4);
    const story = await readStory();
    const used = story.blocks.flatMap((b) => (b.type === 'photos' ? b.items.map((it) => it.src.path) : []));
    expect(used.map((p) => p.split('/').pop()).sort()).toEqual(files);
    expect(uploads).toHaveLength(4);

    // 5. 글 문단을 쓰는 중의 붙여넣기는 그 칸의 것이다: 짤을 올리지도 넣지도 않는다
    const write = (await page.locator('.tool-rail .rail-btn', { hasText: '글' }).boundingBox())!;
    await page.mouse.click(write.x + write.width / 2, write.y + write.height / 2);
    const entry = page.getByRole('textbox', { name: '넣을 글' });
    await entry.waitFor();
    expect(await entry.evaluate((el) => el === document.activeElement)).toBe(true);
    expect(await pasteImage(page, shots[0]!.bytes, shots[0]!.type)).toBe(false);
    await page.waitForTimeout(1000);
    expect(await shape()).toEqual(['row:3', 'half:1']);
    expect(await memeFiles()).toHaveLength(4);
    expect(uploads).toHaveLength(4);
    expect(errors).toEqual([]);
  } finally {
    await browser?.close();
    await app?.close();
    await club.cleanup().catch(() => undefined);
    await fs.rm(webRoot, { recursive: true, force: true }).catch(() => undefined);
  }
}, 180_000);

test('a meme the extension sends goes into the most recently used editor only, once, and is drawn there', async () => {
  const webRoot = await fs.mkdtemp(path.join(os.tmpdir(), '화면 빌드 '));
  const club = await makeClub();
  let app: FastifyInstance | undefined;
  let browser: Browser | undefined;
  try {
    const pngs = await Promise.all(['#8E44AD', '#16A085', '#E67E22'].map((c) =>
      sharp({ create: { width: 480, height: 320, channels: 3, background: c } }).png().toBuffer()));
    await build({ root: REPO, configFile: path.join(REPO, 'vite.config.ts'), logLevel: 'silent', build: { outDir: webRoot, emptyOutDir: true } });
    app = await buildApp({ webRoot, pollMs: 100 });
    await app.listen({ host: '127.0.0.1', port: 0 });
    const base = `http://127.0.0.1:${(app.server.address() as net.AddressInfo).port}`;
    const opened = await fetch(`${base}/api/folders`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: club.roots.activityDir }),
    });
    const folder = (await opened.json()) as { id: string };
    const readStory = async () => (await (await fetch(`${base}/api/activities/${folder.id}/story`)).json()) as Story;
    const memeItems = async () => (await readStory()).blocks.flatMap((b) => (b.type === 'photos' ? b.items : []))
      .filter((it) => it.src.path.startsWith('등록/_도구/짤/'));
    const placedIn = `도구에 넣었습니다: ${path.basename(club.roots.activityDir)}`;

    browser = await launchBrowser();
    const errors: string[] = [];
    /** 편집 화면 하나를 연다: 변경 알림이 열려(서버가 이 화면을 짤 받을 곳으로 올린 뒤) 종이가 그려질 때까지 */
    const openEditor = async () => {
      const page = await browser!.newPage({ viewport: { width: 1440, height: 900 } });
      page.on('pageerror', (e) => errors.push(e.message));
      const seen = watchEditor(page);
      const listening = page.waitForResponse((r) => r.url().includes(`/api/activities/${folder.id}/events?editor=`));
      await page.goto(`${base}/#/${folder.id}`);
      await listening;
      await page.locator('.paper-box').waitFor({ state: 'attached' });
      // 초점이 있는 창은 연결이 열릴 때 "방금 썼다"를 알린다: 그 알림이 서버에 닿은 뒤에 다음으로 간다(뒤의 순서가 섞이지 않게)
      if (await page.evaluate(() => document.hasFocus())) await expect.poll(() => seen.active, { timeout: 10_000 }).toBeGreaterThan(0);
      return { page, seen };
    };
    /** 그 화면의 종이에 그려진 짤 칸 수 */
    const drawnMemes = (page: Page) => page.evaluate(() => document.querySelectorAll('.paper figure[data-item-id] img').length);

    // 1. 열린 편집 화면 하나: 확장의 짤이 지금 자리(이야기 끝)에 절반 묶음으로 들어가고, 넣은 뒤에야 확장에 "넣었습니다"
    const one = await openEditor();
    const first = await fromExtension(base, pngs[0]!, '무한도전 좌절');
    expect(first).toEqual({ status: 200, body: { placed: true, message: placedIn } });
    expect((await readStory()).blocks.map((b) => (b.type === 'photos' ? `${b.layout}:${b.items.length}` : b.type))).toEqual(['half:1']);
    expect(one.seen).toMatchObject({ commands: 1, acks: 1 });
    await one.page.getByText('짤을 넣었습니다').waitFor();
    await expect.poll(() => drawnMemes(one.page), { timeout: 10_000 }).toBe(1);
    await settledOn(one.page);
    const block = (await readStory()).blocks[0] as PhotosBlock;
    const box = await drawn(one.page, block.id);
    expect(Math.abs(box.boxes[0]!.w - box.paper / 2), JSON.stringify(box)).toBeLessThanOrEqual(2);
    expect(Math.abs(box.boxes[0]!.h - box.boxes[0]!.w * 320 / 480), JSON.stringify(box)).toBeLessThanOrEqual(2);

    // 2. 같은 활동을 둘째 페이지로 연다. 첫 페이지를 쓰면 짤은 나중에 열린 둘째가 아니라 첫 페이지로 간다
    const two = await openEditor();
    await clickEditor(one.page, one.seen);
    expect(await fromExtension(base, pngs[1]!, '두 번째')).toEqual({ status: 200, body: { placed: true, message: placedIn } });
    expect(await memeItems()).toHaveLength(2);
    expect(one.seen).toMatchObject({ commands: 2, acks: 2 });
    expect(two.seen).toMatchObject({ commands: 0, acks: 0 });

    // 3. 둘째 페이지를 쓰면 다음 짤은 둘째에만 한 번 들어간다: 이야기의 짤이 하나 늘고, 첫 페이지는 넣지도 답하지도 않는다
    await clickEditor(two.page, two.seen);
    expect(await fromExtension(base, pngs[2]!, '세 번째')).toEqual({ status: 200, body: { placed: true, message: placedIn } });
    expect(await memeItems()).toHaveLength(3);
    expect(two.seen).toMatchObject({ commands: 1, acks: 1 });
    expect(one.seen).toMatchObject({ commands: 2, acks: 2 });
    await two.page.getByText('짤을 넣었습니다').waitFor();
    await expect.poll(() => drawnMemes(two.page), { timeout: 10_000 }).toBe(3);
    // 첫 페이지도 바뀜 알림으로 같은 이야기를 그린다(넣지는 않았다)
    await expect.poll(() => drawnMemes(one.page), { timeout: 10_000 }).toBe(3);
    await one.page.waitForTimeout(500);
    expect(one.seen.acks).toBe(2);
    expect(await memeItems()).toHaveLength(3);
    expect(errors).toEqual([]);
  } finally {
    await browser?.close();
    await app?.close();
    await club.cleanup().catch(() => undefined);
    await fs.rm(webRoot, { recursive: true, force: true }).catch(() => undefined);
  }
}, 180_000);
