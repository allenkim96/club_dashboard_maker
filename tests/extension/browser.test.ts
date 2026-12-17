/**
 * 확장을 실제 브라우저(Chrome, Edge)에 불러와 끝까지 해 본다(계획 Task 8 Step 4).
 * 브랜드 Chrome(137+)은 명령줄 --load-extension을 막는다. 그래서 둘 다 CDP의 Extensions.loadUnpacked로 불러오고
 * (--enable-unsafe-extension-debugging, Playwright가 쓰는 파이프 연결), 단추 누르기는 Extensions.triggerAction으로 한다.
 * 그 브라우저가 없거나 이 방법을 막으면 그 브라우저의 시험은 까닭을 적고 건너뛴다.
 *
 * 확장이 사용자의 실제 도구(4300 등)에 닿지 않도록 언제나 설정의 도구 주소(toolAddress)를 이 시험의 서버로 둔다.
 */
import fs from 'node:fs/promises';
import http from 'node:http';
import type net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { chromium, type BrowserContext, type CDPSession, type Page, type Worker } from 'playwright-core';
import sharp from 'sharp';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { memeLibraryDir } from '../../src/core/paths';
import { buildApp } from '../../src/server/app';
import { EXTENSION_ID, EXTENSION_ORIGIN } from '../../src/server/extension';

const EXT_DIR = path.resolve('extension');
const NO_EDITOR = '열린 활동이 없어 최근 짤에만 넣었습니다';
const SCALE = 1.25; // 화면 배율 125%(--force-device-scale-factor)

/** 서버가 받은 요청 하나: 확장이 실제로 붙여 보내는 머리글을 본다(R5). */
type Seen = { method: string; url: string; origin?: string; site?: string; mode?: string; dest?: string; status?: number };

/**
 * 끌어 볼 페이지: 흰 바탕에 빨강(100,80)-(300,180)과 그 오른쪽의 파랑. 제목이 짤 이름이 된다.
 * 검색 사이트처럼 엄한 CSP를 건다(이 페이지의 스타일만 nonce로 허용): 확장의 막과 알림이 그래도 그려지는지 본다.
 */
const PAGE_CSP = "default-src 'none'; style-src 'nonce-t8'";
const PAGE = `<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>무한도전 좌절 - 시험 페이지</title>
<style nonce="t8">html,body{margin:0;background:#fff;overflow:hidden}
#red{position:absolute;left:100px;top:80px;width:200px;height:100px;background:#d00000}
#blue{position:absolute;left:300px;top:80px;width:200px;height:100px;background:#0000d0}</style></head>
<body><div id="red"></div><div id="blue"></div><i id="csp" style="display:block;width:7px"></i></body></html>`;

type Rig = { ctx: BrowserContext; sw: Worker; cdp: CDPSession; dir: string };

async function launch(channel: 'chrome' | 'msedge'): Promise<Rig | string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'club-ext-'));
  let ctx: BrowserContext | undefined;
  try {
    ctx = await chromium.launchPersistentContext(dir, {
      channel,
      headless: true,
      viewport: null,
      ignoreDefaultArgs: ['--disable-extensions'],
      args: ['--enable-unsafe-extension-debugging', `--force-device-scale-factor=${SCALE}`, '--window-size=900,700'],
    });
    const cdp = await ctx.browser()!.newBrowserCDPSession();
    const seenWorker = ctx.waitForEvent('serviceworker', { timeout: 5000 }).catch(() => null);
    const { id } = await cdp.send('Extensions.loadUnpacked', { path: EXT_DIR });
    if (id !== EXTENSION_ID) throw new Error(`확장 ID가 다릅니다: ${id}`);
    const sw = ctx.serviceWorkers().find((w) => w.url().startsWith(`chrome-extension://${id}/`)) ?? await seenWorker;
    if (!sw) throw new Error('서비스 워커가 5초 안에 보이지 않았습니다');
    return { ctx, sw, cdp, dir };
  } catch (e) {
    await ctx?.close().catch(() => undefined);
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    return `${channel}: ${e instanceof Error ? e.message.split('\n')[0] : String(e)}`;
  }
}

async function listen(app: FastifyInstance): Promise<string> {
  await app.listen({ host: '127.0.0.1', port: 0 });
  return `http://127.0.0.1:${(app.server.address() as net.AddressInfo).port}`;
}

/** 서비스 워커 안에서 부를 것. 이 함수들은 직렬화되어 들어가므로 바깥 이름을 쓰지 않는다. */
type Chrome = {
  storage: { local: { get(k: string[]): Promise<Record<string, unknown>>; set(v: object): Promise<void>; remove(k: string | string[]): Promise<void> } };
  tabs: { query(q: object): Promise<{ id: number }[]> };
  action: { getBadgeText(d: { tabId: number }): Promise<string>; getTitle(d: { tabId: number }): Promise<string> };
  scripting: { executeScript(d: { target: { tabId: number }; func: () => unknown }): Promise<{ result?: unknown }[]> };
};
type Glob = { chrome: Chrome; clubMeme: { deliver(png: Blob, name: string): Promise<{ placed: boolean; message: string }> } };

describe.each(['chrome', 'msedge'] as const)('the extension in %s', (channel) => {
  let rig: Rig | string;
  let app: FastifyInstance;
  let toolBase = '';
  let pageServer: http.Server;
  let pageUrl = '';
  const seen: Seen[] = [];

  beforeAll(async () => {
    app = await buildApp();
    // 검사(onRequest)가 거절하는 요청도 보도록 Fastify보다 앞에서 듣는다.
    app.server.prependListener('request', (req: http.IncomingMessage, res: http.ServerResponse) => {
      const h = req.headers;
      const s: Seen = {
        method: req.method ?? '', url: req.url ?? '', origin: h.origin, site: h['sec-fetch-site'] as string | undefined,
        mode: h['sec-fetch-mode'] as string | undefined, dest: h['sec-fetch-dest'] as string | undefined,
      };
      seen.push(s);
      res.on('finish', () => { s.status = res.statusCode; });
    });
    toolBase = await listen(app);
    // 검색 페이지 대신 [::1]에서 연다: 확장의 host_permissions(127.0.0.1, localhost) 밖이라, 구글·네이버에서처럼
    // 막 띄우기와 화면 찍기가 단추를 누를 때 받는 activeTab만으로 되는지 본다.
    pageServer = http.createServer((_req, res) =>
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': PAGE_CSP }).end(PAGE));
    await new Promise<void>((r) => pageServer.listen(0, '::1', r));
    pageUrl = `http://[::1]:${(pageServer.address() as net.AddressInfo).port}/`;
    rig = await launch(channel);
    if (typeof rig !== 'string') {
      await rig.sw.evaluate(async (base) => {
        await (globalThis as unknown as Glob).chrome.storage.local.set({ toolAddress: base });
      }, toolBase);
    }
  }, 60_000);

  afterAll(async () => {
    if (rig && typeof rig !== 'string') {
      await rig.ctx.close().catch(() => undefined);
      await fs.rm(rig.dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    }
    await new Promise((r) => pageServer?.close(r));
    await app?.close();
  }, 30_000);

  beforeEach(async () => {
    seen.length = 0;
    await fs.rm(memeLibraryDir(), { recursive: true, force: true });
  });

  /** 그 브라우저를 쓸 수 없으면 까닭을 적고 건너뛴다. */
  const ready = (t: { skip(note?: string): never }): Rig => {
    if (typeof rig === 'string') {
      console.warn(`확장 시험을 건너뜁니다: ${rig}`);
      t.skip(rig);
    }
    return rig as Rig;
  };

  /** 툴바의 확장 단추를 누른 것처럼(activeTab이 그 탭에 주어진다). triggerAction은 페이지가 아니라 탭 대상을 받는다: 주소로 찾는다. */
  async function press(r: Rig, page: Page) {
    const { targetInfos } = await r.cdp.send('Target.getTargets', { filter: [{ type: 'tab' }] });
    const tabs = targetInfos.filter((i) => i.url === page.url());
    if (tabs.length !== 1) throw new Error(`탭을 하나로 찾지 못했습니다: ${page.url()} (${tabs.length})`);
    await r.cdp.send('Extensions.triggerAction', { id: EXTENSION_ID, targetId: tabs[0]!.targetId });
  }

  /** 끌어 볼 페이지를 새 탭에 연다. 주소마다 번호를 붙여 탭을 주소로 가려낸다. */
  let opened = 0;
  /**
   * 지금 떠 있는 알림의 글. 알림은 닫힌 그림자 안이라 페이지에서는 읽을 수 없다: 서비스 워커가 확장의 격리된 세계에
   * 스크립트를 넣어 그쪽의 __clubMemeToast에서 읽는다. 넣을 수 있는 탭(그 확장이 단추로 받은 탭)만 답한다.
   */
  const toastTexts = (r: Rig) => r.sw.evaluate(async () => {
    const { chrome } = globalThis as unknown as Glob;
    const read = () => {
      const s = (globalThis as unknown as { __clubMemeToast?: { host?: Element; text?: Element } }).__clubMemeToast;
      return s?.host?.isConnected ? s.text?.textContent ?? null : null;
    };
    const tabs = await chrome.tabs.query({});
    const texts = await Promise.all(tabs.map((tab) => chrome.scripting.executeScript({ target: { tabId: tab.id }, func: read })
      .then((res) => res[0]?.result ?? null, () => null)));
    return texts.filter((x) => x !== null);
  });

  /** 짤로 받은 PNG 하나의 크기와 그 안의 색들. */
  async function onlyMeme() {
    const files = (await fs.readdir(memeLibraryDir())).filter((f) => f.endsWith('.png'));
    expect(files).toHaveLength(1);
    const { data, info } = await sharp(path.join(memeLibraryDir(), files[0]!)).raw().toBuffer({ resolveWithObject: true });
    const colours = new Set<string>();
    for (let i = 0; i < data.length; i += info.channels) colours.add(`${data[i]},${data[i + 1]},${data[i + 2]}`);
    return { width: info.width, height: info.height, colours: [...colours] };
  }

  async function openPage(r: Rig): Promise<Page> {
    const page = await r.ctx.newPage();
    await page.goto(`${pageUrl}?tab=${++opened}`);
    await page.bringToFront();
    return page;
  }

  test('loads with the pinned id, and its requests carry what the guard expects (R5)', async (t) => {
    const r = ready(t);
    expect(r.sw.url()).toBe(`chrome-extension://${EXTENSION_ID}/background.js`);
    const answer = await r.sw.evaluate(async () => {
      const g = globalThis as unknown as Glob;
      const c = new OffscreenCanvas(40, 30);
      const ctx = c.getContext('2d')!;
      ctx.fillStyle = '#ff8800';
      ctx.fillRect(0, 0, 40, 30);
      return g.clubMeme.deliver(await c.convertToBlob({ type: 'image/png' }), '무한도전 좌절');
    });
    expect(answer).toEqual({ placed: false, message: NO_EDITOR });
    // 2026-12-18 Chrome 159·Edge 159에서 잰 값: 미리 묻기(OPTIONS)는 없다. hello에는 Origin이 없고,
    // 짤 받기에는 확장 출처가 붙는다. Sec-Fetch-Site는 둘 다 none, Sec-Fetch-Mode는 cors.
    expect(seen.map((s) => `${s.method} ${s.url} ${s.status}`)).toEqual(['GET /api/hello 200', 'POST /api/memes/incoming 200']);
    const [hello, incoming] = seen;
    expect([undefined, EXTENSION_ORIGIN]).toContain(hello!.origin);
    expect(incoming!.origin).toBe(EXTENSION_ORIGIN);
    for (const s of seen) expect({ site: s.site, mode: s.mode }, s.url).toEqual({ site: 'none', mode: 'cors' });
    expect((await app.inject({ url: '/api/memes' })).json()).toMatchObject([{ name: '무한도전 좌절', width: 40, height: 30 }]);
  });

  test('press, drag: the dragged part arrives in real pixels at 125%, without the dim veil, and the tab says what happened', async (t) => {
    const r = ready(t);
    const page = await openPage(r);
    expect(await page.evaluate(() => window.devicePixelRatio)).toBe(SCALE);
    // 페이지의 CSP가 걸려 있다: nonce 없는 style 속성은 막힌다.
    expect(await page.evaluate(() => document.getElementById('csp')!.getBoundingClientRect().width)).toBe(0);
    await press(r, page);
    const overlay = page.locator('club-meme-overlay');
    await overlay.waitFor({ state: 'attached' });
    await page.mouse.move(100, 80);
    await page.mouse.down();
    await page.mouse.move(180, 120, { steps: 4 });
    await page.mouse.move(300, 180, { steps: 4 });
    await page.mouse.up();
    await expect.poll(() => overlay.count()).toBe(0);
    await expect.poll(() => toastTexts(r), { timeout: 10_000 }).toEqual([NO_EDITOR]);
    expect(seen.filter((s) => s.url === '/api/memes/incoming').map((s) => s.status)).toEqual([200]);

    // 빨강 200×100 CSS 화소 = 250×125 실제 화소, 막의 어두운 색 없이 빨강만.
    const [meme] = (await app.inject({ url: '/api/memes' })).json() as { name: string; width: number; height: number }[];
    expect(meme).toMatchObject({ name: '무한도전 좌절 - 시험 페이지', width: 250, height: 125 });
    expect(await onlyMeme()).toEqual({ width: 250, height: 125, colours: ['208,0,0'] });

    // 페이지의 스크립트(main world)는 알림 글도 확장의 전역도 보지 못한다.
    expect(await page.evaluate(() => {
      const g = globalThis as unknown as Record<string, unknown>;
      return {
        host: document.querySelector('club-meme-toast') !== null,
        shadow: document.querySelector('club-meme-toast')?.shadowRoot ?? null,
        globals: ['__clubMemeToast', '__clubMemeOverlay', 'clubMeme'].map((k) => typeof g[k]),
        text: document.documentElement.innerText.includes('최근 짤'),
      };
    })).toEqual({ host: true, shadow: null, globals: ['undefined', 'undefined', 'undefined'], text: false });
    await page.close();
  });

  test('pinch-zoomed 2× and panned: the box the user dragged is what arrives', async (t) => {
    const r = ready(t);
    const page = await openPage(r);
    const session = await r.ctx.newCDPSession(page);
    // 두 손가락 확대: 2배로 키우고 (80, 40)만큼 옮긴다. 화면 배율(devicePixelRatio)은 그대로 1.25다.
    await session.send('Emulation.setPageScaleFactor', { pageScaleFactor: 2 });
    await page.mouse.move(300, 200);
    await page.mouse.wheel(80, 40);
    const view = () => page.evaluate(() => [window.visualViewport!.scale, window.visualViewport!.offsetLeft, window.visualViewport!.offsetTop, devicePixelRatio]);
    await expect.poll(view).toEqual([2, 80, 40, SCALE]);
    await press(r, page);
    const overlay = page.locator('club-meme-overlay');
    await overlay.waitFor({ state: 'attached' });
    // 파랑(배치 화면 (300, 80) 200×100)을 끈다. CDP의 마우스 좌표는 보이는 화면의 왼쪽 위에서 잰 페이지 CSS 화소라
    // (300 - 80, 80 - 40) = (220, 40)부터 200×100이고, 페이지는 clientX/Y로 배치 화면의 (300, 80)부터를 받는다(잰 값).
    // 화면에서는 ((300 - 80) × 2, (80 - 40) × 2) = (440, 80)부터 400×200으로 보인다.
    await page.mouse.move(220, 40);
    await page.mouse.down();
    await page.mouse.move(320, 90, { steps: 4 });
    await page.mouse.move(420, 140, { steps: 4 });
    await page.mouse.up();
    await expect.poll(() => overlay.count()).toBe(0);
    await expect.poll(() => toastTexts(r), { timeout: 10_000 }).toEqual([NO_EDITOR]);
    // 400×200 보이는 화면 CSS 화소 × 1.25 = 500×250 실제 화소, 파랑만.
    expect(await onlyMeme()).toEqual({ width: 500, height: 250, colours: ['0,0,208'] });
    await session.send('Emulation.setPageScaleFactor', { pageScaleFactor: 1 });
    await session.detach();
    await page.close();
  });

  test('Esc, a tiny drag, or a second press: nothing is sent and overlays do not stack', async (t) => {
    const r = ready(t);
    const page = await openPage(r);
    const overlay = page.locator('club-meme-overlay');
    await press(r, page);
    await overlay.waitFor({ state: 'attached' });
    await press(r, page);
    await page.waitForTimeout(300);
    await expect.poll(() => overlay.count()).toBe(1);
    await page.keyboard.press('Escape');
    await expect.poll(() => overlay.count()).toBe(0);

    await press(r, page);
    await overlay.waitFor({ state: 'attached' });
    await page.mouse.move(200, 120);
    await page.mouse.down();
    await page.mouse.move(203, 123);
    await page.mouse.up();
    await expect.poll(() => overlay.count()).toBe(0);
    await page.waitForTimeout(500);
    expect(seen).toEqual([]);
    expect(await page.locator('club-meme-toast').count()).toBe(0);
    await page.close();
  });

  test('a tab it cannot enter: "!" on the button with the reason, cleared after the next use there', async (t) => {
    const r = ready(t);
    const page = await r.ctx.newPage();
    await page.goto(channel === 'msedge' ? 'edge://version' : 'chrome://version');
    await page.bringToFront();
    await press(r, page);
    const badges = () => r.sw.evaluate(async () => {
      const { chrome } = globalThis as unknown as Glob;
      const tabs = await chrome.tabs.query({});
      return Promise.all(tabs.map(async (tab) => ({
        text: await chrome.action.getBadgeText({ tabId: tab.id }), title: await chrome.action.getTitle({ tabId: tab.id }),
      })));
    });
    await expect.poll(async () => (await badges()).filter((b) => b.text === '!')).toEqual([
      { text: '!', title: '이 탭에서는 쓸 수 없습니다(브라우저 화면). 이미지 검색 탭에서 눌러 주세요.' },
    ]);
    // 같은 탭에서 검색 결과를 열고 다시 누르면 걷힌다.
    await page.goto(`${pageUrl}?tab=${++opened}`);
    await press(r, page);
    await page.locator('club-meme-overlay').waitFor({ state: 'attached' });
    await expect.poll(async () => (await badges()).filter((b) => b.text === '!')).toEqual([]);
    await page.keyboard.press('Escape');
    await page.close();
  });

  test('the options page saves only an address of this PC', async (t) => {
    const r = ready(t);
    const page = await r.ctx.newPage();
    await page.goto(`chrome-extension://${EXTENSION_ID}/options.html`);
    const field = page.getByLabel('도구 주소');
    const status = page.locator('#status');
    const stored = () => r.sw.evaluate(() => (globalThis as unknown as Glob).chrome.storage.local.get(['toolAddress', 'lastTool']));
    await expect.poll(() => field.inputValue()).toBe(toolBase);

    await field.fill('https://example.com:4300');
    await page.getByRole('button', { name: '저장' }).click();
    await expect.poll(() => status.textContent()).toBe('http://127.0.0.1:포트 또는 http://localhost:포트 모양으로 적어 주세요. 예: http://127.0.0.1:4300');
    expect(await field.getAttribute('aria-invalid')).toBe('true');
    await expect.poll(stored).toEqual({ toolAddress: toolBase });

    await field.fill('http://LOCALHOST:4400/');
    await field.press('Enter');
    await expect.poll(() => status.textContent()).toBe('저장했습니다. 이제 http://localhost:4400에만 보냅니다.');
    await expect.poll(() => field.inputValue()).toBe('http://localhost:4400');
    await expect.poll(stored).toEqual({ toolAddress: 'http://localhost:4400' });

    await field.fill('');
    await field.press('Enter');
    await expect.poll(() => status.textContent()).toBe('저장했습니다. 이 PC에서 켜진 도구를 저절로 찾습니다.');
    await expect.poll(stored).toEqual({});

    // 다른 시험이 사용자의 도구에 닿지 않도록 이 시험의 서버로 되돌린다.
    await field.fill(toolBase);
    await field.press('Enter');
    await expect.poll(stored).toEqual({ toolAddress: toolBase });
    await page.close();
  });
});
