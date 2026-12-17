/**
 * 붙여넣기로 짤 넣기(짤 설계 6장, 8장): 실제 화면(빌드한 웹)과 실제 서버, 실제 브라우저(Chrome 또는 Edge).
 * 빈 이야기에 캡처 그림을 잇달아 붙여 넣는다: 한 장은 폭의 절반, 이어서 같은 높이로 한 줄(3장까지), 4장째는 새 묶음.
 * 마지막 그림은 JPEG로 붙여 넣는다: 화면이 PNG로 바꿔 보낸다. 글 문단을 쓰는 중의 붙여넣기는 가로채지 않는다.
 */
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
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
