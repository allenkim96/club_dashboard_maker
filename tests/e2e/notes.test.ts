/**
 * 글 상자 흐름 검사: 실제 화면(빌드한 웹)과 실제 서버, 실제 브라우저(Chrome 또는 Edge).
 * jsdom은 띠의 자리 옮김(transition)이나 실제 끌기를 보지 못한다(5b21155의 회귀가 그렇게 빠져나갔다).
 * 첨부한 모양(위 사진은 폭 전체, 아래 사진은 왼쪽 2/3)의 오른쪽 아래 빈 곳에 두 줄 글 상자를 넣고, 끌어 옮기고, 저장 창을 연다.
 */
import fs from 'node:fs/promises';
import type net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FastifyInstance } from 'fastify';
import { chromium, type Browser, type Page } from 'playwright-core';
import { build } from 'vite';
import { expect, test } from 'vitest';
import type { AssetInfo } from '../../src/core/library';
import type { PhotosBlock, Story } from '../../src/core/types';
import { buildApp } from '../../src/server/app';
import { makeClub, type FixturePhoto } from '../helpers/fixtures';

const REPO = fileURLToPath(new URL('../..', import.meta.url));
const at = (minute: number) => new Date(2026, 4, 24, 8, minute, 0);
const PHOTOS: FixturePhoto[] = [
  { name: '가로.jpg', width: 1600, height: 1200, color: '#2471A3', takenAt: at(0) },
  { name: '세로.jpg', width: 900, height: 1200, color: '#C0392B', takenAt: at(1) },
];
const TOP = { x: 0, y: 0, w: 1200, h: 900 };
const BOTTOM = { x: 0, y: 900, w: 800, h: 1067 };

async function launchBrowser(): Promise<Browser> {
  for (const channel of ['chrome', 'msedge'] as const) {
    try {
      return await chromium.launch({ channel, headless: true });
    } catch {
      // 다음 채널
    }
  }
  throw new Error('글 상자 흐름 검사에는 Chrome 또는 Edge가 필요합니다');
}

/** 움직임이 멎고 종이의 사진이 다 그려질 때까지 */
function settledOn(page: Page): Promise<void> {
  return expect.poll(() => page.evaluate(() =>
    document.getAnimations().every((a) => a.playState !== 'running' || a.effect?.getTiming().iterations === Infinity)
    && [...document.querySelectorAll<HTMLImageElement>('.paper img')].every((i) => i.complete && i.naturalWidth > 0)), { timeout: 10_000 }).toBe(true);
}

test('a two-line note in the empty corner of a hand-placed bundle: add, drag, save preview', async () => {
  const webRoot = await fs.mkdtemp(path.join(os.tmpdir(), '화면 빌드 '));
  const club = await makeClub({ photos: PHOTOS });
  let app: FastifyInstance | undefined;
  let browser: Browser | undefined;
  try {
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
    const activityApi = `/api/activities/${folder.id}`;
    const readStory = () => api<Story>('GET', `${activityApi}/story`);
    const undoLabels = async () => (await api<{ undo: { label: string }[] }>('GET', `${activityApi}/history`)).undo.map((u) => u.label);
    const bundle = async () => (await readStory()).blocks[0] as PhotosBlock;

    // 첨부한 모양: 3:4 사진을 먼저 아래 왼쪽에(비율과 함께), 그다음 4:3 사진을 위 폭 전체에 놓는다(이 차례면 겹쳐 거절되지 않는다)
    const assets = await api<AssetInfo[]>('GET', `${activityApi}/assets`);
    const photos = assets.filter((a) => a.kind === 'photo').map((a) => ({ src: a.ref, takenAt: a.takenAt, aspect: a.width / a.height }));
    await api('POST', `${activityApi}/commands`, { type: 'insertPhotos', at: 0, photos });
    const made = await bundle();
    expect(made.items).toHaveLength(2);
    const idOf = (name: string) => made.items.find((it) => it.src.path === name)!.id;
    const [wide, tall] = [idOf('가로.jpg'), idOf('세로.jpg')];
    await api('POST', `${activityApi}/commands`, { type: 'setItemBox', blockId: made.id, itemId: tall, box: BOTTOM, aspects: { [wide]: 4 / 3, [tall]: 0.75 } });
    await api('POST', `${activityApi}/commands`, { type: 'setItemBox', blockId: made.id, itemId: wide, box: TOP });
    const boxes = async () => Object.fromEntries((await bundle()).items.map((it) => [it.id, it.box]));
    expect(await boxes()).toEqual({ [wide]: TOP, [tall]: BOTTOM });
    const setUp = (await undoLabels()).length;

    browser = await launchBrowser();
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`${base}/#/${folder.id}`);
    const photosSel = `.paper section[data-block-id="${made.id}"] .photos`;
    await page.locator(photosSel).waitFor();
    await settledOn(page);

    /**
     * 작업 면(main.stage)만 굴려 묶음 안의 이야기 점 (x, y)를 작업 면 가운데로 가져오고, 그 화면 자리를 돌려준다.
     * Playwright의 click·hover는 넘친 것을 감추는 종이 틀(.paper-clip)까지 굴려 종이를 어긋나게 하므로 쓰지 않는다.
     */
    const storyPoint = async (x: number, y: number) => {
      await page.evaluate(({ sel, y: py }) => {
        const stage = document.querySelector('main.stage') as HTMLElement;
        const el = document.querySelector(sel) as HTMLElement;
        const r = el.getBoundingClientRect();
        const k = r.width / el.offsetWidth;
        const s = stage.getBoundingClientRect();
        stage.scrollTop += r.top + py * k - (s.top + s.height / 2);
      }, { sel: photosSel, y });
      await settledOn(page);
      return page.evaluate(({ sel, x: px, y: py }) => {
        const el = document.querySelector(sel) as HTMLElement;
        const r = el.getBoundingClientRect();
        const k = r.width / el.offsetWidth;
        return { x: r.left + px * k, y: r.top + py * k, k };
      }, { sel: photosSel, x, y });
    };
    /** 띠의 자리(.toolbar-anchor)에 걸리는 left·top 움직임을 모은다: 새로 나타난 띠는 제자리에서 나타나야 한다(5b21155) */
    const watchBar = () => page.evaluate(() => {
      const w = window as unknown as { barMoves: string[] };
      w.barMoves = [];
      document.addEventListener('transitionrun', (e) => {
        if (e.target instanceof Element && e.target.matches('.toolbar-anchor')) w.barMoves.push(e.propertyName);
      }, true);
    });
    const barMoves = () => page.evaluate(() => {
      const running = document.getAnimations().flatMap((a) =>
        a instanceof CSSTransition && a.effect instanceof KeyframeEffect && a.effect.target?.matches('.toolbar-anchor') ? [a.transitionProperty] : []);
      return [...new Set([...(window as unknown as { barMoves: string[] }).barMoves, ...running])].sort();
    });

    // 1. 오른쪽 아래 빈 곳을 눌러 묶음을 고르고, "사진 묶음 도구"의 "글 상자"
    const empty = await storyPoint(1000, 1450);
    await watchBar();
    await page.mouse.click(empty.x, empty.y);
    const bundleBar = page.getByRole('toolbar', { name: '사진 묶음 도구' });
    await bundleBar.waitFor();
    expect(await barMoves()).toEqual([]);
    const addButton = (await bundleBar.getByRole('button', { name: '글 상자', exact: true }).boundingBox())!;
    await page.mouse.click(addButton.x + addButton.width / 2, addButton.y + addButton.height / 2);
    const entry = page.getByRole('textbox', { name: '넣을 글' });
    await entry.waitFor();
    expect(await entry.evaluate((el) => el === document.activeElement)).toBe(true);

    // 2. 두 줄을 쓰고(Enter는 줄바꿈) Ctrl+Enter → addNote 하나, 빈 곳 안쪽 24px 자리, 넣은 글 상자가 골라진다
    await page.keyboard.type('점심은 짜장면');
    await page.keyboard.press('Enter');
    await page.keyboard.type('탕수육도 맛있었다');
    await page.keyboard.press('Control+Enter');
    await expect.poll(undoLabels, { timeout: 10_000 }).toHaveLength(setUp + 1);
    expect((await undoLabels())[0]).toBe('글 상자 넣음');
    const [added] = (await bundle()).notes!;
    expect(added).toMatchObject({ text: '점심은 짜장면\n탕수육도 맛있었다', size: 30, color: '#111111', align: 'left' });
    expect(added!.box).toMatchObject({ x: 824, y: 924, w: 352 });
    const noteSel = `.paper .note[data-note-id="${added!.id}"]`;
    // 입력 칸이 닫히면 묶음 띠가 다시 나타나고, 답이 와서 글 상자가 골라지면 띠가 그 위로 미끄러진다(보이는 채로 고른 것이 바뀜). 멎기를 기다린다
    await page.getByRole('toolbar', { name: '글 상자 도구' }).waitFor();
    await settledOn(page);
    expect(await page.locator(noteSel).innerText()).toBe('점심은 짜장면\n탕수육도 맛있었다');

    // 3. 글 상자를 이야기 px로 (−120, −40)만큼 끈다 → updateNote 하나, 사진은 그대로(글 상자는 사진 위를 지나간다)
    const from = await storyPoint(added!.box.x + added!.box.w / 2, added!.box.y + 200);
    expect(await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest('.note')?.getAttribute('data-note-id'), from)).toBe(added!.id);
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x - 120 * from.k, from.y - 40 * from.k, { steps: 12 });
    await page.mouse.up();
    await expect.poll(undoLabels, { timeout: 10_000 }).toHaveLength(setUp + 2);
    expect((await undoLabels())[0]).toBe('글 상자 고침');
    const [moved] = (await bundle()).notes!;
    expect(Math.abs(moved!.box.x - (added!.box.x - 120)), JSON.stringify(moved!.box)).toBeLessThanOrEqual(2);
    expect(Math.abs(moved!.box.y - (added!.box.y - 40)), JSON.stringify(moved!.box)).toBeLessThanOrEqual(2);
    expect([moved!.box.w, moved!.box.h, moved!.text]).toEqual([added!.box.w, added!.box.h, added!.text]);
    expect(await boxes()).toEqual({ [wide]: TOP, [tall]: BOTTOM });

    // 4. 저장 창: 미리 보기의 크기 줄이 화면의 이야기 높이와 같다
    await page.keyboard.press('Escape');
    await settledOn(page);
    const height = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.paper .story section[data-block-id]')].reduce((n, s) => n + s.offsetHeight, 0));
    const save = (await page.getByRole('button', { name: '긴 이미지로 저장' }).boundingBox())!;
    await page.mouse.click(save.x + save.width / 2, save.y + save.height / 2);
    const dialog = page.getByRole('dialog', { name: '긴 이미지로 저장' });
    await dialog.waitFor();
    await dialog.getByText(`1200 × ${height.toLocaleString('en-US')}`).waitFor({ timeout: 60_000 });
    expect(errors).toEqual([]);
  } finally {
    await browser?.close();
    await app?.close();
    await club.cleanup().catch(() => undefined);
    await fs.rm(webRoot, { recursive: true, force: true }).catch(() => undefined);
  }
}, 180_000);
