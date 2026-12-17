/**
 * 전체 흐름 검사: 실제 화면(빌드한 웹)과 실제 서버, 실제 브라우저(Chrome 또는 Edge).
 * 한글과 공백이 든 동호회 폴더에서 이 도구의 두 약속을 확인한다.
 *  1. 저장한 이미지는 화면에 보인 것과 같다(블록 높이, 사진 자리).
 *  2. 원본 사진은 그대로다(이름과 내용). 새로 생긴 것은 모두 `등록` 아래에 있다.
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import type net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FastifyInstance } from 'fastify';
import { chromium, type Browser, type Locator, type Page } from 'playwright-core';
import sharp from 'sharp';
import { build } from 'vite';
import { expect, test } from 'vitest';
import type { AssetInfo } from '../../src/core/library';
import { hits } from '../../src/core/place';
import type { Box, PhotosBlock, Story } from '../../src/core/types';
import { stopAllFfmpeg } from '../../src/core/ffmpeg';
import { buildApp } from '../../src/server/app';
import { makeClub, type FixturePhoto } from '../helpers/fixtures';
import { frameIndexOf, makeVideo } from '../helpers/video';

const REPO = fileURLToPath(new URL('../..', import.meta.url));
const ACTIVITY = '20260524 베르힐 영종 CC';
const at = (minute: number) => new Date(2026, 4, 24, 8, minute, 0);

// 모두 10분 안에 찍었다: 한 구간 → 세 장씩 두 묶음. 가로 4장, 세로 2장(한 장은 눕혀 저장하고 EXIF 방향 6).
const PHOTOS: FixturePhoto[] = [
  { name: 'IMG_0001.jpg', width: 1600, height: 1200, color: '#C0392B', takenAt: at(0) },
  { name: 'IMG_0002.jpg', width: 1600, height: 1200, color: '#2471A3', takenAt: at(1) },
  { name: 'IMG_0003.jpg', width: 1200, height: 1600, color: '#229954', takenAt: at(2) },
  { name: 'IMG_0004.jpg', width: 1600, height: 1200, color: '#D4AC0D', takenAt: at(3), exifOrientation: 6 },
  { name: 'IMG_0005.jpg', width: 1600, height: 1200, color: '#7D3C98', takenAt: at(4) },
  { name: 'IMG_0006.jpg', width: 1600, height: 1200, color: '#E67E22', takenAt: at(5) },
];

async function snapshot(dir: string): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const e of await fs.readdir(dir, { withFileTypes: true })) {
    if (!e.isFile()) continue;
    out.set(e.name, createHash('sha256').update(await fs.readFile(path.join(dir, e.name))).digest('hex'));
  }
  return out;
}

async function launchBrowser(): Promise<Browser> {
  const failures: string[] = [];
  for (const channel of ['chrome', 'msedge'] as const) {
    try {
      return await chromium.launch({ channel, headless: true });
    } catch (e) {
      failures.push(`${channel}: ${e instanceof Error ? e.message.split('\n')[0] : String(e)}`);
    }
  }
  throw new Error(`전체 흐름 검사에는 Chrome 또는 Edge가 필요합니다. 둘 다 열지 못했습니다 (${failures.join(' / ')})`);
}

const hex = (c: string) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));

test('whole flow on a Korean-path club folder', async () => {
  const webRoot = await fs.mkdtemp(path.join(os.tmpdir(), '화면 빌드 '));
  const club = await makeClub({ photos: PHOTOS });
  let app: FastifyInstance | undefined;
  let browser: Browser | undefined;
  try {
    const { activityDir } = club.roots;
    expect(path.basename(activityDir)).toBe(ACTIVITY);
    const before = await snapshot(activityDir);
    const namesBefore = (await fs.readdir(activityDir)).sort();
    expect(before.size).toBe(6);

    // 화면을 한 번 빌드한다(dist/web은 건드리지 않는다).
    await build({
      root: REPO,
      configFile: path.join(REPO, 'vite.config.ts'),
      logLevel: 'silent',
      build: { outDir: webRoot, emptyOutDir: true },
    });

    app = await buildApp({ webRoot, pollMs: 100 });
    await app.listen({ host: '127.0.0.1', port: 0 });
    const base = `http://127.0.0.1:${(app.server.address() as net.AddressInfo).port}`;
    const api = async <T>(method: string, url: string, body?: unknown): Promise<T> => {
      const res = await fetch(`${base}${url}`, {
        method,
        headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      expect(res.ok, `${method} ${url} → ${res.status}`).toBe(true);
      return res.json() as Promise<T>;
    };
    const folder = await api<{ id: string }>('POST', '/api/folders', { path: activityDir });
    const activityApi = `/api/activities/${folder.id}`;

    browser = await launchBrowser();
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(`${base}/#/${folder.id}`);
    await page.getByText('왼쪽에서 사진을 끌어다 놓거나, 여기를 눌러 글을 쓰세요.').waitFor();
    const saveButton = page.getByRole('button', { name: '긴 이미지로 저장' });
    expect(await saveButton.isDisabled()).toBe(true);

    // 사진 6장과 글 하나를 API로 넣는다(바깥에서 바꾼 것도 화면이 따라온다).
    const assets = await api<AssetInfo[]>('GET', `${activityApi}/assets`);
    const photos = assets
      .filter((a) => a.kind === 'photo')
      .map((a) => ({ src: a.ref, takenAt: a.takenAt, aspect: a.width / a.height }));
    expect(photos).toHaveLength(6);
    expect(photos.filter((p) => p.aspect < 1)).toHaveLength(2); // EXIF 방향 6은 세로로 읽힌다
    await api('POST', `${activityApi}/commands`, { type: 'insertPhotos', at: 0, photos });
    const text = '비가 그친 뒤 다 함께 첫 티샷을 쳤습니다.';
    const story = await api<Story>('POST', `${activityApi}/commands`, { type: 'insertText', at: 0, text });
    expect(story.blocks.map((b) => b.type)).toEqual(['text', 'photos', 'photos']);
    expect(story.blocks.flatMap((b) => (b.type === 'photos' ? [b.items.length] : []))).toEqual([3, 3]);

    const paper = page.locator('.paper');
    await expect.poll(() => paper.locator('section[data-block-type="photos"] .photos').count(), { timeout: 10_000 }).toBe(2);
    await page.locator('.paper').getByText(text).waitFor();

    // 화면에 보이는 이야기를 이야기 픽셀 단위로 잰다: 블록 높이, 사진마다 가운데 자리.
    const screen = await page.evaluate(() => {
      const storyEl = document.querySelector('.paper .story') as HTMLElement;
      const box = storyEl.getBoundingClientRect();
      const scale = box.width / storyEl.offsetWidth;
      const sections = [...storyEl.querySelectorAll<HTMLElement>('section[data-block-id]')].map((s) => ({
        type: s.dataset.blockType ?? '',
        height: s.offsetHeight,
      }));
      const figures = [...storyEl.querySelectorAll<HTMLElement>('figure[data-item-id]')].map((f) => {
        const r = f.getBoundingClientRect();
        const src = f.querySelector('img')?.getAttribute('src') ?? '';
        return {
          name: new URL(src, location.href).searchParams.get('path') ?? '',
          x: (r.left - box.left + r.width / 2) / scale,
          y: (r.top - box.top + r.height / 2) / scale,
        };
      });
      return { width: storyEl.offsetWidth, sections, figures };
    });
    expect(screen.width).toBe(1200);
    expect(screen.sections.map((s) => s.type)).toEqual(['text', 'photos', 'photos']);
    expect(screen.figures.map((f) => f.name).sort()).toEqual(PHOTOS.map((p) => p.name));

    // 저장 대화 상자
    await saveButton.click();
    const dialog = page.getByRole('dialog', { name: '긴 이미지로 저장' });
    await dialog.waitFor();
    const screenHeight = screen.sections.reduce((n, s) => n + s.height, 0);
    await dialog.getByText(`1200 × ${screenHeight.toLocaleString('en-US')}`).waitFor({ timeout: 60_000 });
    await dialog.getByRole('button', { name: '저장', exact: true }).click();
    await dialog.getByText('저장했습니다').waitFor({ timeout: 60_000 });
    const saved = await dialog.getByRole('list', { name: '저장한 파일' }).locator('li').allTextContents();
    const expected = path.join(activityDir, '등록', `${ACTIVITY}.png`);
    expect(saved).toEqual([expected]);

    // 약속 1: 저장한 이미지는 화면과 같다.
    const image = sharp(await fs.readFile(expected));
    const meta = await image.metadata();
    expect(meta.width).toBe(1200);
    expect(meta.height).toBe(screenHeight);
    const { data, info } = await image.removeAlpha().raw().toBuffer({ resolveWithObject: true });
    for (const f of screen.figures) {
      const i = (Math.round(f.y) * info.width + Math.round(f.x)) * info.channels;
      const got = [data[i]!, data[i + 1]!, data[i + 2]!];
      const want = hex(PHOTOS.find((p) => p.name === f.name)!.color);
      for (let c = 0; c < 3; c++) expect(Math.abs(got[c]! - want[c]!), `${f.name} 색`).toBeLessThan(24);
    }

    // 약속 3: 이 도구의 화면이 아닌 곳(다른 출처)에서는 사진을 읽지 못한다. 같은 출처의 화면은 읽는다.
    const port = (app.server.address() as net.AddressInfo).port;
    const imagePath = `${activityApi}/image?root=activity&path=${encodeURIComponent(PHOTOS[0]!.name)}&size=320`;
    const loadImage = (src: string) => page.evaluate((u) => new Promise<boolean>((resolve) => {
      const img = new Image();
      img.onload = () => resolve(true);
      img.onerror = () => resolve(false);
      img.src = u;
    }), src);
    expect(await loadImage(`${base}${imagePath}&own=1`)).toBe(true);
    const foreign = `http://localhost:${port}${imagePath}&foreign=1`; // 127.0.0.1에서 연 화면에게 localhost는 다른 출처다
    const outcome = new Promise<string>((resolve) => {
      page.on('response', (r) => r.url() === foreign && resolve(`status ${r.status()}`));
      page.on('requestfailed', (r) => r.url() === foreign && resolve(`failed ${r.failure()?.errorText ?? ''}`));
    });
    expect(await loadImage(foreign)).toBe(false);
    // 서버가 403을 보내면 Chrome은 그림 요청의 JSON 답을 ORB로 막는다(failed). 검사 전에는 'status 200'이었다.
    expect(await outcome).toMatch(/^(status 403|failed )/);

    // 약속 2: 원본은 이름도 내용도 그대로이고, 새로 생긴 것은 등록 폴더뿐이다.
    expect(await snapshot(activityDir)).toEqual(before);
    expect((await fs.readdir(activityDir)).sort()).toEqual([...namesBefore, '등록'].sort());
    expect((await fs.stat(path.join(activityDir, '등록'))).isDirectory()).toBe(true);
  } finally {
    await browser?.close().catch(() => undefined);
    await app?.close().catch(() => undefined);
    await fs.rm(webRoot, { recursive: true, force: true }).catch(() => undefined);
    await club.cleanup().catch(() => undefined);
  }
}, 120_000);

const VIDEO_NAME = '스윙 영상 1.mp4';

test('sequence cuts from a video: strip, story, title, saved image and untouched originals', async () => {
  const webRoot = await fs.mkdtemp(path.join(os.tmpdir(), '화면 빌드 '));
  const club = await makeClub({ photos: PHOTOS.slice(0, 2) });
  let app: FastifyInstance | undefined;
  let browser: Browser | undefined;
  try {
    const { activityDir } = club.roots;
    // 휴대폰 세로 영상(HEVC 180×320, 90프레임), 프레임마다 번호 표식
    await makeVideo(activityDir, { name: VIDEO_NAME, width: 180, height: 320, frames: 90, mark: true, draw: () => ({}) });
    const before = await snapshot(activityDir);
    const namesBefore = (await fs.readdir(activityDir)).sort();
    expect([...before.keys()].sort()).toEqual(['IMG_0001.jpg', 'IMG_0002.jpg', VIDEO_NAME]);

    await build({ root: REPO, configFile: path.join(REPO, 'vite.config.ts'), logLevel: 'silent', build: { outDir: webRoot, emptyOutDir: true } });
    app = await buildApp({ webRoot, pollMs: 100 });
    await app.listen({ host: '127.0.0.1', port: 0 });
    const base = `http://127.0.0.1:${(app.server.address() as net.AddressInfo).port}`;
    const put = await fetch(`${base}/api/folders`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: activityDir }) });
    expect(put.ok).toBe(true);
    const folderHash = `#/${((await put.json()) as { id: string }).id}`;

    browser = await launchBrowser();
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(`${base}/${folderHash}`);
    await page.getByText('왼쪽에서 사진을 끌어다 놓거나, 여기를 눌러 글을 쓰세요.').waitFor();

    // 영상 칸을 누르면 필름 띠가 열리고 표시가 다섯 개다
    await page.getByRole('button', { name: new RegExp(`^${VIDEO_NAME.replace('.', '\\.')}, 영상`) }).click();
    const strip = page.getByRole('dialog', { name: new RegExp(VIDEO_NAME.replace('.', '\\.')) });
    const sliders = strip.getByRole('slider');
    await expect.poll(() => sliders.count(), { timeout: 60_000 }).toBe(5);

    // 세 번째 표시를 키로 두 프레임 옮긴다
    const third = sliders.nth(2);
    const start = Number(await third.getAttribute('aria-valuenow'));
    await third.focus();
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    await expect.poll(async () => Number(await third.getAttribute('aria-valuenow'))).toBe(start + 2);
    const frames: number[] = [];
    for (let k = 0; k < 5; k++) frames.push(Number(await sliders.nth(k).getAttribute('aria-valuenow')));
    expect(frames[2]).toBe(start + 2);

    await strip.getByRole('button', { name: '연속 컷으로 넣기' }).click();
    await strip.waitFor({ state: 'detached', timeout: 60_000 });

    // 이야기에 연속 컷 블록(컷 5개)이 들어오고, 골라진 채로 제목 판이 열린다
    const cutImages = page.locator('.paper section[data-block-type="sequence"] figure[data-cut-id] img');
    await expect.poll(() => cutImages.count(), { timeout: 30_000 }).toBe(5);
    await expect.poll(() => cutImages.evaluateAll((imgs) => imgs.every((i) => (i as HTMLImageElement).complete && (i as HTMLImageElement).naturalWidth > 0)), { timeout: 30_000 }).toBe(true);
    const titleField = page.getByRole('textbox', { name: '묶음 제목' });
    await titleField.waitFor();
    const title = 'Allen : 드라이버 한 방';
    await titleField.fill(title);
    await titleField.press('Enter');
    await page.locator('.paper section[data-block-type="sequence"] .title').getByText(title).waitFor();
    await page.getByText('모두 저장됨').waitFor();

    // 화면의 이야기를 이야기 픽셀로 잰다: 전체 길이와 컷 다섯 칸의 자리
    const screen = await page.evaluate(() => {
      const storyEl = document.querySelector('.paper .story') as HTMLElement;
      const box = storyEl.getBoundingClientRect();
      const scale = box.width / storyEl.offsetWidth;
      const cuts = [...storyEl.querySelectorAll<HTMLElement>('section[data-block-type="sequence"] figure[data-cut-id]')].map((f) => {
        const r = f.getBoundingClientRect();
        return { x: (r.left - box.left) / scale, y: (r.top - box.top) / scale, w: r.width / scale, h: r.height / scale };
      });
      return { height: storyEl.offsetHeight, cuts };
    });
    expect(screen.cuts).toHaveLength(5);

    // PNG로 저장
    await page.getByRole('button', { name: '긴 이미지로 저장' }).click();
    const dialog = page.getByRole('dialog', { name: '긴 이미지로 저장' });
    await dialog.getByText(`1200 × ${screen.height.toLocaleString('en-US')}`).waitFor({ timeout: 60_000 });
    await dialog.getByRole('button', { name: '저장', exact: true }).click();
    await dialog.getByText('저장했습니다').waitFor({ timeout: 60_000 });
    const expected = path.join(activityDir, '등록', `${ACTIVITY}.png`);
    expect(await dialog.getByRole('list', { name: '저장한 파일' }).locator('li').allTextContents()).toEqual([expected]);

    // 저장한 이미지: 높이가 화면과 같고, 다섯 칸에서 읽은 프레임 번호가 화면에서 고른 프레임이다
    const png = await fs.readFile(expected);
    const meta = await sharp(png).metadata();
    expect(meta.width).toBe(1200);
    expect(meta.height).toBe(screen.height);
    const read: number[] = [];
    for (const c of screen.cuts) {
      const left = Math.ceil(c.x);
      const top = Math.ceil(c.y);
      const crop = await sharp(png)
        .extract({ left, top, width: Math.floor(c.x + c.w) - left, height: Math.floor(c.y + c.h) - top })
        .png()
        .toBuffer();
      read.push(await frameIndexOf(crop));
    }
    expect(read).toEqual(frames);

    // 원본(영상 포함)은 이름도 내용도 그대로이고, 새로 생긴 것은 등록 아래뿐이다(뽑은 컷도 거기에)
    expect(await snapshot(activityDir)).toEqual(before);
    expect((await fs.readdir(activityDir)).sort()).toEqual([...namesBefore, '등록'].sort());
    expect((await fs.readdir(path.join(activityDir, '등록', '_도구', '컷'))).filter((n) => n.endsWith('.jpg'))).toHaveLength(5);
  } finally {
    await browser?.close().catch(() => undefined);
    await app?.close().catch(() => undefined); // 서버를 닫으면 도는 ffmpeg도 끝난다
    await stopAllFfmpeg().catch(() => undefined);
    await fs.rm(webRoot, { recursive: true, force: true }).catch(() => undefined);
    await club.cleanup().catch(() => undefined);
  }
}, 180_000);

test('an animated gif between two photo bundles: split paper, three files in order, untouched originals', async () => {
  const webRoot = await fs.mkdtemp(path.join(os.tmpdir(), '화면 빌드 '));
  // 두 사진은 한 시간 떨어져 찍었다: 자료 칸의 시간대가 둘이다(묶음 둘)
  const club = await makeClub({ photos: [PHOTOS[0]!, { ...PHOTOS[1]!, takenAt: at(60) }] });
  let app: FastifyInstance | undefined;
  let browser: Browser | undefined;
  try {
    const { activityDir } = club.roots;
    await makeVideo(activityDir, { name: VIDEO_NAME, width: 180, height: 320, frames: 90, mark: true, draw: () => ({}) });
    const before = await snapshot(activityDir);
    const namesBefore = (await fs.readdir(activityDir)).sort();
    expect([...before.keys()].sort()).toEqual(['IMG_0001.jpg', 'IMG_0002.jpg', VIDEO_NAME]);

    await build({ root: REPO, configFile: path.join(REPO, 'vite.config.ts'), logLevel: 'silent', build: { outDir: webRoot, emptyOutDir: true } });
    app = await buildApp({ webRoot, pollMs: 100 });
    await app.listen({ host: '127.0.0.1', port: 0 });
    const base = `http://127.0.0.1:${(app.server.address() as net.AddressInfo).port}`;
    const put = await fetch(`${base}/api/folders`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: activityDir }) });
    expect(put.ok).toBe(true);
    const folderHash = `#/${((await put.json()) as { id: string }).id}`;

    browser = await launchBrowser();
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(`${base}/${folderHash}`);
    await page.getByText('왼쪽에서 사진을 끌어다 놓거나, 여기를 눌러 글을 쓰세요.').waitFor();
    const sections = page.locator('.paper .story > section[data-block-id]');

    // 첫 사진 묶음
    const bundles = page.getByRole('button', { name: /묶음으로 넣기$/ });
    await bundles.nth(0).click();
    await expect.poll(() => sections.count(), { timeout: 10_000 }).toBe(1);

    // 영상 칸 → 움짤 → 끝 손잡이를 ← 키로 세 프레임 → 움짤로 넣기
    await page.getByRole('button', { name: new RegExp(`^${VIDEO_NAME.replace('.', '\\.')}, 영상`) }).click();
    const strip = page.getByRole('dialog', { name: new RegExp(VIDEO_NAME.replace('.', '\\.')) });
    await strip.getByRole('button', { name: '움짤', exact: true }).click();
    const end = strip.getByRole('slider', { name: /^끝/ });
    await end.waitFor({ timeout: 60_000 });
    const to0 = Number(await end.getAttribute('aria-valuenow'));
    await end.focus();
    for (let k = 0; k < 3; k++) await page.keyboard.press('ArrowLeft');
    await expect.poll(async () => Number(await end.getAttribute('aria-valuenow'))).toBe(to0 - 3);
    const from = Number(await strip.getByRole('slider', { name: /^시작/ }).getAttribute('aria-valuenow'));
    const to = to0 - 3;
    await strip.getByRole('button', { name: '움짤로 넣기' }).click();
    await strip.waitFor({ state: 'detached', timeout: 60_000 });
    const gifImg = page.locator('.paper section[data-block-type="gif"] img');
    await expect.poll(() => gifImg.evaluateAll((imgs) => imgs.length === 1 && (imgs[0] as HTMLImageElement).complete && (imgs[0] as HTMLImageElement).naturalWidth > 0), { timeout: 30_000 }).toBe(true);

    // 두 번째 사진 묶음(맨 끝, 움짤 아래)
    await bundles.nth(1).click();
    await expect.poll(() => sections.count(), { timeout: 10_000 }).toBe(3);
    await expect.poll(() => page.locator('.paper figure[data-item-id] img').evaluateAll((imgs) => imgs.every((i) => (i as HTMLImageElement).complete && (i as HTMLImageElement).naturalWidth > 0)), { timeout: 30_000 }).toBe(true);
    await page.getByText('모두 저장됨').waitFor();

    // 화면: 종이 조각 셋과 딱지
    await expect.poll(() => page.locator('.piece-tag').allTextContents()).toEqual([
      '1 이미지', expect.stringMatching(/^2 움짤 \d+(\.\d)?(MB|KB)$/), '3 이미지',
    ]);
    expect(await page.locator('.paper-gap').count()).toBe(2);
    // 조각마다 이야기 픽셀 높이(블록 높이의 합)와 화면의 종이 높이
    const measure = () => page.evaluate(() => {
      const storyEl = document.querySelector('.paper .story') as HTMLElement;
      const scale = storyEl.getBoundingClientRect().width / storyEl.offsetWidth;
      return [...document.querySelectorAll<HTMLElement>('.paper-sheet')].map((sheet) => ({
        kind: sheet.dataset.kind ?? '',
        blocks: (sheet.dataset.blocks ?? '').split(' ').map((id) => document.querySelector<HTMLElement>(`.paper section[data-block-id="${id}"]`)!.dataset.blockType),
        height: (sheet.dataset.blocks ?? '').split(' ').reduce((n, id) => n + document.querySelector<HTMLElement>(`.paper section[data-block-id="${id}"]`)!.offsetHeight, 0),
        sheet: sheet.getBoundingClientRect().height / scale,
      }));
    });
    // 종이 조각이 자리를 잡을 때까지(갈라지는 움직임이 끝날 때까지) 기다린다
    await expect.poll(async () => (await measure()).every((p) => Math.abs(p.sheet - p.height) < 1.5), { timeout: 10_000 }).toBe(true);
    const pieces = await measure();
    expect(pieces.map((p) => [p.kind, p.blocks])).toEqual([['image', ['photos']], ['gif', ['gif']], ['image', ['photos']]]);

    // 저장
    const saveButton = page.getByRole('button', { name: '파일 3개로 저장' });
    await saveButton.click();
    const dialog = page.getByRole('dialog', { name: '파일 3개로 저장' });
    await dialog.getByRole('list', { name: '저장할 파일' }).waitFor({ timeout: 60_000 });
    await dialog.getByRole('button', { name: '저장', exact: true }).click();
    await dialog.getByText('저장했습니다').waitFor({ timeout: 60_000 });
    await dialog.getByText('이 순서대로 올리세요').waitFor();
    const out = path.join(activityDir, '등록');
    const names = [`${ACTIVITY}-1.png`, `${ACTIVITY}-2.gif`, `${ACTIVITY}-3.png`];
    expect(await dialog.locator('.export-folder').textContent()).toBe(out);
    expect(await dialog.getByRole('list', { name: '저장한 파일' }).locator('.file-path').allTextContents()).toEqual(names);
    expect((await fs.readdir(out)).filter((n) => n !== '_도구').sort()).toEqual([...names].sort());

    // GIF: 첫 장면과 마지막 장면이 화면에서 고른 구간이다(속도 1은 한 장 건너 한 장)
    const gif = await fs.readFile(path.join(out, names[1]!));
    const meta = await sharp(gif, { animated: true }).metadata();
    const pages = meta.pages ?? 1;
    const first = await frameIndexOf(await sharp(gif, { page: 0 }).png().toBuffer());
    const last = await frameIndexOf(await sharp(gif, { page: pages - 1 }).png().toBuffer());
    expect(first).toBe(from);
    expect(last).toBe(from + 2 * Math.floor((to - from) / 2));
    expect(pages).toBe(Math.floor((to - from) / 2) + 1);

    // 두 PNG: 높이가 화면의 각 종이 조각과 같다
    for (const [k, file] of [[0, names[0]!], [2, names[2]!]] as const) {
      const png = await sharp(await fs.readFile(path.join(out, file))).metadata();
      expect(png.format).toBe('png');
      expect(png.width).toBe(1200);
      expect(png.height).toBe(pieces[k]!.height);
    }

    // 원본(영상 포함)은 이름도 내용도 그대로이고, 새로 생긴 것은 등록 아래뿐이다
    expect(await snapshot(activityDir)).toEqual(before);
    expect((await fs.readdir(activityDir)).sort()).toEqual([...namesBefore, '등록'].sort());
    expect((await fs.readdir(path.join(out, '_도구', '움짤'))).filter((n) => n.endsWith('.gif'))).toHaveLength(1);
  } finally {
    await browser?.close().catch(() => undefined);
    await app?.close().catch(() => undefined); // 서버를 닫으면 도는 ffmpeg도 끝난다
    await stopAllFfmpeg().catch(() => undefined);
    await fs.rm(webRoot, { recursive: true, force: true }).catch(() => undefined);
    await club.cleanup().catch(() => undefined);
  }
}, 240_000);

// ---------- 자유 배치: "내가 놓은 대로 저장된다"(자유 배치 설계 11.5) ----------

type RGB = [number, number, number];
/** 네칸.jpg의 네 색(자유 배치 Task 5의 색): 왼쪽 위 빨강, 오른쪽 위 초록, 왼쪽 아래 파랑, 오른쪽 아래 노랑 */
const QUAD = { red: [0xd0, 0x00, 0x00], green: [0x00, 0xa0, 0x00], blue: [0x00, 0x00, 0xd0], yellow: [0xd0, 0xd0, 0x00] } satisfies Record<string, RGB>;
const QUAD_NAME = '네칸.jpg';
/** 단색 세로 사진 셋: 3분 안에 찍었다(자료 칸의 한 시간대 → `묶음으로 넣기` 한 번에 한 묶음, 자동은 한 줄로 풀린다) */
const SOLID: FixturePhoto[] = [
  { name: '빨강.jpg', width: 1200, height: 1600, color: '#C0392B', takenAt: at(0) },
  { name: '초록.jpg', width: 1200, height: 1600, color: '#229954', takenAt: at(1) },
  { name: '파랑.jpg', width: 1200, height: 1600, color: '#2471A3', takenAt: at(2) },
];

/** 1600×1200 네칸.jpg. 단색 사진들보다 한 시간 반 뒤(09:30)에 찍었다: 자료 칸의 다른 시간대라 따로 새 묶음으로 넣는다. */
async function writeQuad(dir: string): Promise<void> {
  const w = 1600;
  const h = 1200;
  const raw = Buffer.alloc(w * h * 3);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) raw.set(y < h / 2 ? (x < w / 2 ? QUAD.red : QUAD.green) : (x < w / 2 ? QUAD.blue : QUAD.yellow), (y * w + x) * 3);
  }
  await sharp(raw, { raw: { width: w, height: h, channels: 3 } })
    .withExif({ IFD2: { DateTimeOriginal: '2026:05:24 09:30:00' } })
    .jpeg({ quality: 95 })
    .toFile(path.join(dir, QUAD_NAME));
}

/** 폴더의 파일마다 크기, 고친 시각, 내용 */
async function listing(dir: string): Promise<Map<string, { size: number; mtimeMs: number; sha: string }>> {
  const out = new Map<string, { size: number; mtimeMs: number; sha: string }>();
  for (const e of await fs.readdir(dir, { withFileTypes: true })) {
    if (!e.isFile()) continue;
    const file = path.join(dir, e.name);
    const st = await fs.stat(file);
    out.set(e.name, { size: st.size, mtimeMs: st.mtimeMs, sha: createHash('sha256').update(await fs.readFile(file)).digest('hex') });
  }
  return out;
}

function expectColour(got: RGB, want: RGB, tolerance: number, what: string): void {
  for (let c = 0; c < 3; c++) expect(Math.abs(got[c]! - want[c]!), `${what}: ${got.join(',')} ≠ ${want.join(',')}`).toBeLessThan(tolerance);
}

/** 움직임(미끄러짐, 날아오는 사진, 돌기, 띠의 자리 옮김)이 모두 끝나고 종이의 그림이 다 읽혔을 때. 끝없이 도는 표시(읽는 중)는 보지 않는다 */
function settledOn(page: Page): Promise<void> {
  return expect.poll(() => page.evaluate(() =>
    document.getAnimations().every((a) => a.playState !== 'running' || a.effect?.getTiming().iterations === Infinity)
    && [...document.querySelectorAll<HTMLImageElement>('.paper img')].every((i) => i.complete && i.naturalWidth > 0)), { timeout: 10_000 }).toBe(true);
}

/**
 * 화면의 (x, y)를 눌러 고르고 도구 띠 name이 나타나기를 기다린다. 돌려주는 것은 그동안 띠의 자리(.toolbar-anchor)에 걸린 움직임의 속성이다:
 * 새로 나타난 띠는 제자리에서 나타나므로(편집 화면 설계 6절) 비어 있어야 한다. 걸린 움직임은 시작할 때의 사건(transitionrun)과 아직 도는
 * 움직임(getAnimations)으로 함께 본다: 브라우저가 늦게 돌려줘도, 빨리 돌려줘도 놓치지 않는다.
 */
async function clickForBar(page: Page, x: number, y: number, name: string): Promise<string[]> {
  await page.evaluate(() => {
    const w = window as unknown as { barMoves: string[]; stopBarWatch(): void };
    w.barMoves = [];
    const watch = (e: TransitionEvent) => {
      if (e.target instanceof Element && e.target.matches('.toolbar-anchor')) w.barMoves.push(e.propertyName);
    };
    document.addEventListener('transitionrun', watch, true);
    w.stopBarWatch = () => document.removeEventListener('transitionrun', watch, true);
  });
  await page.mouse.click(x, y);
  await page.getByRole('toolbar', { name }).waitFor();
  return page.evaluate(() => {
    const w = window as unknown as { barMoves: string[]; stopBarWatch(): void };
    w.stopBarWatch();
    const running = document.getAnimations().flatMap((a) =>
      a instanceof CSSTransition && a.effect instanceof KeyframeEffect && a.effect.target?.matches('.toolbar-anchor') ? [a.transitionProperty] : []);
    return [...new Set([...w.barMoves, ...running])].sort();
  });
}

/** 자르기의 밀대를 마우스로 누른 채 값이 want가 되는 자리를 찾아 놓는다(놓을 때 setZoom 하나). 띠가 자리를 잡은 뒤에 부른다. */
async function slideTo(page: Page, slider: Locator, want: number): Promise<void> {
  const track = (await slider.boundingBox())!;
  const cy = track.y + track.height / 2;
  await page.mouse.move(track.x + 1, cy);
  await page.mouse.down();
  let lo = track.x;
  let hi = track.x + track.width;
  for (let i = 0; i < 40; i++) {
    const x = (lo + hi) / 2;
    await page.mouse.move(x, cy);
    const v = Number(await slider.inputValue());
    if (v === want) break;
    if (v < want) lo = x;
    else hi = x;
  }
  expect(Number(await slider.inputValue())).toBe(want);
  await page.mouse.up();
}

test('what I placed is what is saved', async () => {
  let webRoot: string | undefined;
  let club: Awaited<ReturnType<typeof makeClub>> | undefined;
  let app: FastifyInstance | undefined;
  let browser: Browser | undefined;
  try {
    webRoot = await fs.mkdtemp(path.join(os.tmpdir(), '화면 빌드 '));
    club = await makeClub({ photos: SOLID });
    const { activityDir } = club.roots;
    await writeQuad(activityDir);
    // 1. 원본 폴더의 파일 목록과 크기·고친 시각(내용까지)을 적어 둔다
    const originals = await listing(activityDir);
    expect([...originals.keys()].sort()).toEqual([...SOLID.map((p) => p.name), QUAD_NAME].sort());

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
      expect(res.ok, `${method} ${url} → ${res.status}`).toBe(true);
      return res.json() as Promise<T>;
    };
    const folder = await api<{ id: string }>('POST', '/api/folders', { path: activityDir });
    const activityApi = `/api/activities/${folder.id}`;
    const readStory = () => api<Story>('GET', `${activityApi}/story`);
    const readHistory = () => api<{ undo: { label: string }[]; redo: { label: string }[] }>('GET', `${activityApi}/history`);
    const undoLength = async () => (await readHistory()).undo.length;
    const bundleOf = (s: Story, i: number) => s.blocks.filter((b): b is PhotosBlock => b.type === 'photos')[i]!;
    const itemNamed = (s: Story, name: string) => s.blocks.flatMap((b) => (b.type === 'photos' ? b.items : [])).find((it) => it.src.path === name)!;
    const boxOf = async (name: string): Promise<Box> => itemNamed(await readStory(), name).box!;

    browser = await launchBrowser();
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(`${base}/#/${folder.id}`);
    await page.getByText('왼쪽에서 사진을 끌어다 놓거나, 여기를 눌러 글을 쓰세요.').waitFor();

    /** 화면: 종이의 배율과 자리, 사진마다 종이 위 칸(이야기 px)과 그 묶음(.photos)의 자리, 화면 자리(client px), 블록 높이 */
    const look = () => page.evaluate(() => {
      const storyEl = document.querySelector('.paper .story') as HTMLElement;
      const box = storyEl.getBoundingClientRect();
      const scale = box.width / storyEl.offsetWidth;
      const at = (r: DOMRect) => ({ x: (r.left - box.left) / scale, y: (r.top - box.top) / scale, w: r.width / scale, h: r.height / scale });
      const figures = [...storyEl.querySelectorAll<HTMLElement>('section[data-block-type="photos"] > .photos > figure[data-item-id]')].map((f) => {
        const r = f.getBoundingClientRect();
        const src = f.querySelector('img')?.getAttribute('src') ?? '';
        return {
          blockId: (f.closest('section[data-block-id]') as HTMLElement).dataset.blockId!,
          itemId: f.dataset.itemId!,
          name: new URL(src, location.href).searchParams.get('path') ?? '',
          ...at(r),
          origin: at(f.parentElement!.getBoundingClientRect()),
          client: { left: r.left, top: r.top, width: r.width, height: r.height },
        };
      });
      const sections = [...storyEl.querySelectorAll<HTMLElement>('section[data-block-id]')].map((s) => ({ type: s.dataset.blockType ?? '', height: s.offsetHeight }));
      return { scale, left: box.left, top: box.top, figures, sections };
    });
    type Look = Awaited<ReturnType<typeof look>>;
    const fig = (l: Look, name: string) => l.figures.find((f) => f.name === name)!;
    const centre = (r: { left: number; top: number; width: number; height: number }) => ({ x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) });
    const settled = () => settledOn(page);
    // 보낸 명령이 서버의 작업 기록에 닿을 때까지(손짓마다 기다리는 것은 시간이 아니라 기록의 길이다)
    const commands = (n: number) => expect.poll(undoLength, { timeout: 10_000 }).toBe(n);
    const stage = page.locator('main.stage');
    /** 작업 면만 굴려 그 사진을 작업 면의 가운데로(scrollIntoView는 잘라 그리는 종이 틀까지 굴린다) */
    const bringIn = async (itemId: string) => {
      await page.evaluate((id) => {
        const el = document.querySelector('main.stage') as HTMLElement;
        const f = document.querySelector(`.paper figure[data-item-id="${id}"]`)!;
        const s = el.getBoundingClientRect();
        const r = f.getBoundingClientRect();
        el.scrollTop += r.top + r.height / 2 - (s.top + s.height / 2);
      }, itemId);
      await settled();
    };
    /** 마우스로 끈다(Alt면 누른 채). 문턱(4px)을 넘는 걸음으로 나눠 움직인다. */
    const dragBy = async (from: { x: number; y: number }, dx: number, dy: number, alt = false) => {
      await page.mouse.move(from.x, from.y);
      if (alt) await page.keyboard.down('Alt');
      await page.mouse.down();
      await page.mouse.move(from.x + dx, from.y + dy, { steps: 12 });
      await page.mouse.up();
      if (alt) await page.keyboard.up('Alt');
    };
    const clickAt = (p: { x: number; y: number }) => page.mouse.click(p.x, p.y);
    const photoBar = page.getByRole('toolbar', { name: '사진 도구' });
    const [red, green, blue] = SOLID.map((p) => p.name) as [string, string, string];

    // 1. 세 단색 사진을 한 묶음으로 넣는다(자료 칸의 `묶음으로 넣기`). 자동 템플릿은 한 줄로 풀린다
    await page.getByRole('button', { name: /묶음으로 넣기$/ }).nth(0).click();
    await expect.poll(async () => (await look()).figures.length, { timeout: 10_000 }).toBe(3);
    await settled();
    const startStory = await readStory();
    expect(startStory.blocks.map((b) => b.type)).toEqual(['photos']);
    expect(bundleOf(startStory, 0).layout).toBe('auto');
    expect(bundleOf(startStory, 0).items.map((it) => it.src.path)).toEqual([red, green, blue]);
    const before = await look();
    const row = [red, green, blue].map((n) => fig(before, n));
    expect(row.map((f) => f.y)).toEqual([row[0]!.y, row[0]!.y, row[0]!.y]);
    expect(row.map((f) => f.h)).toEqual([row[0]!.h, row[0]!.h, row[0]!.h]);
    expect(row[0]!.x < row[1]!.x && row[1]!.x < row[2]!.x).toBe(true);
    const n0 = await undoLength(); // 2의 끌기 직전의 작업 기록 길이

    // 2. 가운데 사진을 마우스로 아래로 200 화면 px 끌어 놓는다 → 직접 놓음, 다른 두 사진은 그대로
    const g0 = fig(before, green);
    await dragBy(centre(g0.client), 0, 200);
    await commands(n0 + 1);
    await settled();
    await photoBar.getByRole('button', { name: '직접 놓음' }).waitFor();
    let seen = await look();
    for (const name of [red, blue]) {
      const was = fig(before, name).client;
      const now = fig(seen, name).client;
      for (const k of ['left', 'top', 'width', 'height'] as const) expect(Math.abs(now[k] - was[k]), `${name} ${k}`).toBeLessThanOrEqual(1);
    }
    expect(Math.abs(fig(seen, green).client.top - g0.client.top - 200), '가운데 사진이 내려간 거리').toBeLessThanOrEqual(7); // 맞춤 거리 6px 안

    // 3. 오른쪽 아래 손잡이로 그 사진을 (+60, +60) 키운다.
    //    아래 수는 1440×900 창을 전제로 한다: 폭에 맞춘 배율 0.4라 화면 60px = 이야기 150px.
    //    폭은 그대로다: 오른쪽 이웃(파랑)에서 멈춘다(설계 9.3). 높이만 150 자란다(아래로는 묶음이 자란다).
    expect(seen.scale).toBe(0.4);
    const g1 = await boxOf(green);
    const handle = (await page.getByRole('button', { name: '오른쪽 아래 모서리, 끌어서 크기 바꾸기' }).boundingBox())!;
    await dragBy(centre({ left: handle.x, top: handle.y, width: handle.width, height: handle.height }), 60, 60);
    await commands(n0 + 2);
    expect(await boxOf(green)).toEqual({ ...g1, h: g1.h + 150 });
    await settled();

    //    '네칸.jpg'를 새 묶음으로 넣어 돌리기 한 번
    await page.getByRole('button', { name: /묶음으로 넣기$/ }).nth(1).click();
    await commands(n0 + 3);
    await expect.poll(async () => (await look()).figures.length, { timeout: 10_000 }).toBe(4);
    await settled();
    const quadId = itemNamed(await readStory(), QUAD_NAME).id;
    await bringIn(quadId);
    await clickAt(centre(fig(await look(), QUAD_NAME).client));
    await photoBar.getByRole('button', { name: '돌리기' }).click();
    await commands(n0 + 4);
    expect(itemNamed(await readStory(), QUAD_NAME).turn).toBe(90);
    await page.locator(`.paper figure[data-item-id="${quadId}"] > .turn`).waitFor(); // 화면이 돌린 문서를 받았다
    await settled();

    //    자르기에서 밀대(`확대`)로 2배: 누른 채 2.00이 되는 자리를 찾아 놓는다(놓을 때 setZoom 하나)
    await photoBar.getByRole('button', { name: '자르기', exact: true }).click();
    const slider = page.getByRole('slider', { name: '확대' });
    await slider.waitFor();
    await settled(); // 자르기 띠가 자리를 잡은 뒤에 밀대의 자리를 잰다
    await slideTo(page, slider, 2);
    await commands(n0 + 5);
    expect(itemNamed(await readStory(), QUAD_NAME).zoom).toBe(2);
    await settled();

    //    이어서 그 사진 위에서 휠을 한 칸만 위로 굴린다(확대 +0.1): 작업 면의 scrollTop이 같다(이 한 칸도 0.4초 뒤 setZoom 하나)
    const over = centre(fig(await look(), QUAD_NAME).client);
    await page.mouse.move(over.x, over.y);
    const scrollTop0 = await stage.evaluate((el) => el.scrollTop);
    // 네칸은 둘째 묶음이고 bringIn이 작업 면의 가운데로 굴렸다: 위로 굴러갈 수 있으니, 휠을 막지 않으면 scrollTop이 줄어든다
    expect(scrollTop0, '작업 면이 위로 굴러갈 수 있어야 휠이 막혔는지 잴 수 있다').toBeGreaterThan(0);
    await page.mouse.wheel(0, -100);
    await commands(n0 + 6);
    expect(itemNamed(await readStory(), QUAD_NAME).zoom).toBe(2.1);
    expect(await stage.evaluate((el) => el.scrollTop)).toBe(scrollTop0);
    await page.getByRole('toolbar', { name: '자르기 도구' }).getByRole('button', { name: '완료' }).click();
    await photoBar.waitFor();

    //    배율을 0.25로 바꿔 첫 묶음의 왼쪽 사진을 Alt를 누른 채(맞춤 없이) 화면 50px 내린다 → box.y가 정확히 200 늘었다
    const zoomBar = page.getByRole('group', { name: '보기 배율' });
    const zoomOut = zoomBar.getByRole('button', { name: '축소' });
    while (await zoomOut.isEnabled()) await zoomOut.click();
    await expect.poll(async () => (await look()).scale).toBe(0.25);
    await stage.evaluate((el) => {
      el.scrollTop = 0;
    });
    await settled();
    const r0 = await boxOf(red);
    await dragBy(centre(fig(await look(), red).client), 0, 50, true);
    await commands(n0 + 7);
    expect(await boxOf(red)).toEqual({ ...r0, y: r0.y + 200 });

    // 4. 화면에서 사진마다 가운데 자리(이야기 px)와 블록 높이를 잰다(고른 것을 풀어 장치가 사진을 가리지 않게, 종이는 폭에 맞춘 배율로)
    await page.keyboard.press('Escape');
    await photoBar.waitFor({ state: 'detached' });
    await zoomBar.getByRole('button', { name: '폭에 맞추기' }).click();
    await expect.poll(async () => (await look()).scale).toBeGreaterThan(0.25);
    await page.mouse.move(4, 4); // 포인터를 종이 밖으로: 경계의 넣기 단추가 뜨지 않게
    await settled();
    const shot = await look();
    const height = shot.sections.reduce((n, s) => n + s.height, 0);
    //    돌리고 확대한 '네칸.jpg': 칸의 네 귀퉁이 안쪽 20px의 화면 색
    await bringIn(quadId);
    const onScreen = await look();
    const q = fig(onScreen, QUAD_NAME);
    const corners = [[q.x + 20, q.y + 20], [q.x + q.w - 20, q.y + 20], [q.x + 20, q.y + q.h - 20], [q.x + q.w - 20, q.y + q.h - 20]] as const;
    const clip = { x: Math.floor(q.client.left), y: Math.floor(q.client.top), width: Math.ceil(q.client.width) + 1, height: Math.ceil(q.client.height) + 1 };
    const grab = await sharp(await page.screenshot({ clip })).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const screenColours = corners.map(([x, y]): RGB => {
      const px = Math.floor(onScreen.left + x * onScreen.scale) - clip.x;
      const py = Math.floor(onScreen.top + y * onScreen.scale) - clip.y;
      const i = (py * grab.info.width + px) * grab.info.channels;
      return [grab.data[i]!, grab.data[i + 1]!, grab.data[i + 2]!];
    });
    // 시계 방향으로 한 번 돌리고 가운데를 확대했다: 왼쪽 위부터 파랑, 빨강, 노랑(왼쪽 아래), 초록(오른쪽 아래).
    // 잰 오차(Chrome, 세 번): 채널마다 최대 0. 한도 3은 그보다 조금 위다(JPEG 풀기·색 처리의 작은 차이만 받는다)
    [QUAD.blue, QUAD.red, QUAD.yellow, QUAD.green].forEach((want, k) => expectColour(screenColours[k]!, want, 3, `화면의 네칸 귀퉁이 ${k}`));

    // 5. 저장(PNG). 높이 = 블록 높이의 합
    await page.getByRole('button', { name: '긴 이미지로 저장' }).click();
    const dialog = page.getByRole('dialog', { name: '긴 이미지로 저장' });
    await dialog.getByText(`1200 × ${height.toLocaleString('en-US')}`).waitFor({ timeout: 60_000 });
    await dialog.getByRole('button', { name: '저장', exact: true }).click();
    await dialog.getByText('저장했습니다').waitFor({ timeout: 60_000 });
    const savedPath = path.join(activityDir, '등록', `${ACTIVITY}.png`);
    expect(await dialog.getByRole('list', { name: '저장한 파일' }).locator('li').allTextContents()).toEqual([savedPath]);
    await dialog.getByRole('button', { name: '닫기' }).click();
    await dialog.waitFor({ state: 'detached' });
    const png = await sharp(await fs.readFile(savedPath)).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    expect(png.info.width).toBe(1200);
    expect(png.info.height).toBe(height);
    const pixel = (x: number, y: number): RGB => {
      const i = (Math.round(y) * png.info.width + Math.round(x)) * png.info.channels;
      return [png.data[i]!, png.data[i + 1]!, png.data[i + 2]!];
    };
    //    단색 사진마다 가운데 픽셀이 그 색. 잰 오차(세 번): 채널마다 최대 1(JPEG). 한도 3
    for (const p of SOLID) {
      const f = fig(shot, p.name);
      expectColour(pixel(f.x + f.w / 2, f.y + f.h / 2), hex(p.color) as RGB, 3, `${p.name} 가운데`);
    }
    //    비워 둔 자리(가운데 사진이 있던 곳)의 픽셀이 흰색
    expect(pixel(g0.x + g0.w / 2, (g0.y + fig(shot, green).y) / 2)).toEqual([255, 255, 255]);
    //    돌리고 확대한 '네칸.jpg': 네 귀퉁이 안쪽 20px의 색이 화면과 같다. 잰 오차(세 번): 채널마다 최대 0. 한도 3
    corners.forEach(([x, y], k) => expectColour(pixel(x, y), screenColours[k]!, 3, `저장한 네칸 귀퉁이 ${k}`));

    // 6. 문서: 첫 묶음의 모든 사진에 box가 있고 서로 겹치지 않는다. 버전 2. 화면이 그린 칸이 그 box다
    const placed = await readStory();
    expect(placed.version).toBe(2);
    const first = bundleOf(placed, 0);
    expect(first.items.filter((it) => it.box === undefined)).toEqual([]);
    const boxes = first.items.map((it) => it.box!);
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) expect(hits(boxes[i]!, boxes[j]!), `${i}·${j}`).toBe(false);
    for (const it of first.items) {
      const f = fig(shot, it.src.path);
      const drawn = { x: f.x - f.origin.x, y: f.y - f.origin.y, w: f.w, h: f.h };
      for (const k of ['x', 'y', 'w', 'h'] as const) expect(Math.abs(drawn[k] - it.box![k]), `${it.src.path} ${k}`).toBeLessThan(0.5);
    }

    // 7. 처음 손댄 뒤 보낸 명령 수를 작업 기록으로 센다. 기록이 다 차면 이 셈이 틀린다: n1 < 10
    const steps = await readHistory();
    const n1 = steps.undo.length;
    const n = n1 - n0;
    expect(n1).toBeLessThan(10);
    expect(n).toBeLessThanOrEqual(10);
    // 손짓 하나가 명령 하나다(끌기, 손잡이, 넣기, 돌리기, 밀대, 휠 한 칸, Alt 끌기)
    expect(steps.undo.slice(0, n).map((s) => s.label).reverse()).toEqual([
      '사진 자리·크기 바꿈', '사진 자리·크기 바꿈', '사진 1장 넣음', '사진 돌림', '사진 확대 바꿈', '사진 확대 바꿈', '사진 자리·크기 바꿈',
    ]);
    const undoButton = page.getByRole('button', { name: '되돌리기', exact: true });
    for (let k = 1; k <= n; k++) {
      await undoButton.click();
      await commands(n1 - k);
    }
    const back = await readStory();
    expect(back.blocks.flatMap((b) => (b.type === 'photos' ? b.items : [])).filter((it) => 'box' in it || 'zoom' in it || 'turn' in it)).toEqual([]);
    expect(back.version).toBe(1);
    expect(back.blocks).toEqual(startStory.blocks);

    // 8. 원본 폴더가 1에서 적은 것과 같다(새로 생긴 것은 등록 폴더뿐)
    const after = await listing(activityDir);
    for (const [name, was] of originals) expect(after.get(name), name).toEqual(was);
    expect((await fs.readdir(activityDir)).sort()).toEqual([...originals.keys(), '등록'].sort());

    // 9. 사진을 고르고 Alt+ArrowLeft → page.url()이 그대로다(브라우저의 뒤로가 아니라 순서 바꾸기)
    await stage.evaluate((el) => {
      el.scrollTop = 0;
    });
    // 화면이 마지막 되돌리기까지 받았다: 사진 셋이 다시 한 줄(같은 위 끝)이다
    await expect.poll(async () => {
      const l = await look();
      return l.figures.length === 3 && new Set(l.figures.map((f) => Math.round(f.y))).size === 1;
    }, { timeout: 10_000 }).toBe(true);
    await settled();
    // 뒤로 갈 곳을 하나 둔다. 그리고 keydown의 기본 동작이 막혔는지를 문서의 듣기들 뒤(window)에서 적는다
    await page.evaluate(() => {
      history.pushState(null, '', `${location.pathname}?e2e${location.hash}`);
      const keys: { key: string; alt: boolean; prevented: boolean }[] = [];
      (window as unknown as { e2eKeys: typeof keys }).e2eKeys = keys;
      window.addEventListener('keydown', (e) => keys.push({ key: e.key, alt: e.altKey, prevented: e.defaultPrevented }));
    });
    const url = page.url();
    await clickAt(centre(fig(await look(), green).client));
    await photoBar.waitFor();
    const n2 = await undoLength();
    await page.keyboard.press('Alt+ArrowLeft');
    await commands(n2 + 1); // 순서 바꾸기 하나: 키가 편집 화면으로 갔다
    expect(bundleOf(await readStory(), 0).items[0]!.src.path).toBe(green);
    expect(page.url()).toBe(url);
    expect(await page.evaluate(() => (window as unknown as { e2eKeys: unknown[] }).e2eKeys)).toContainEqual({ key: 'ArrowLeft', alt: true, prevented: true });
    //    Alt를 누른 채 사진을 끌어 놓고 Alt를 뗀 뒤 ArrowRight → 사진이 1px 옮겨진다(키가 편집 화면으로 간다)
    await expect.poll(async () => Math.round(fig(await look(), green).x), { timeout: 10_000 }).toBe(0); // 화면도 맨 앞으로 옮겼다
    await settled();
    const now = await look();
    const picked = fig(now, green);
    await dragBy(centre(picked.client), 0, Math.ceil(picked.h * now.scale) + 2, true); // 다른 사진들 아래로(위 끝은 시작할 때의 묶음 높이에서 멈춘다)
    await commands(n2 + 2);
    const dropped = await boxOf(green);
    expect(dropped.y).toBe(Math.round(picked.h)); // 다른 사진들의 아래 끝(시작할 때의 묶음 높이)
    await page.keyboard.press('ArrowRight');
    await commands(n2 + 3);
    expect(await boxOf(green)).toEqual({ ...dropped, x: dropped.x + 1 });
  } finally {
    await browser?.close().catch(() => undefined);
    await app?.close().catch(() => undefined);
    if (webRoot) await fs.rm(webRoot, { recursive: true, force: true }).catch(() => undefined);
    await club?.cleanup().catch(() => undefined);
  }
}, 180_000);

// ---------- 자유 배치: 줄이고 2배로 키운 사진이 저장에서 흐려지지 않는다(설계 8.6, 자유 배치 Task 6의 조건, 판정 P4) ----------

/** 3600×2400, 폭 1px의 검정·흰색 세로 줄이 번갈아(짝수 열 검정). PNG라 줄이 섞이지 않는다. */
async function writeStripes(file: string): Promise<void> {
  const w = 3600;
  const h = 2400;
  const raw = Buffer.alloc(w * h);
  for (let y = 0; y < h; y++) for (let x = 1; x < w; x += 2) raw[y * w + x] = 255;
  await sharp(raw, { raw: { width: w, height: h, channels: 1 } }).png().toFile(file);
}

test('the saved file stays sharp after shrinking and 2x zoom', async () => {
  let webRoot: string | undefined;
  let club: Awaited<ReturnType<typeof makeClub>> | undefined;
  let app: FastifyInstance | undefined;
  let browser: Browser | undefined;
  try {
    webRoot = await fs.mkdtemp(path.join(os.tmpdir(), '화면 빌드 '));
    club = await makeClub();
    const { activityDir } = club.roots;
    const STRIPES = '줄무늬.png';
    await writeStripes(path.join(activityDir, STRIPES));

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
      expect(res.ok, `${method} ${url} → ${res.status}`).toBe(true);
      return res.json() as Promise<T>;
    };
    const folder = await api<{ id: string }>('POST', '/api/folders', { path: activityDir });
    const activityApi = `/api/activities/${folder.id}`;
    const readStory = () => api<Story>('GET', `${activityApi}/story`);
    const readHistory = () => api<{ undo: { label: string }[] }>('GET', `${activityApi}/history`);
    const commands = (n: number) => expect.poll(async () => (await readHistory()).undo.length, { timeout: 10_000 }).toBe(n);
    const stripes = async () => (await readStory()).blocks.filter((b): b is PhotosBlock => b.type === 'photos')[0]!.items[0]!;

    browser = await launchBrowser();
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(`${base}/#/${folder.id}`);
    await page.getByText('왼쪽에서 사진을 끌어다 놓거나, 여기를 눌러 글을 쓰세요.').waitFor();
    /** 종이의 배율과, 그 사진 칸의 화면 자리(client px)·종이 위 자리(이야기 px) */
    const cell = () => page.evaluate(() => {
      const storyEl = document.querySelector('.paper .story') as HTMLElement;
      const box = storyEl.getBoundingClientRect();
      const scale = box.width / storyEl.offsetWidth;
      const r = storyEl.querySelector('figure[data-item-id]')!.getBoundingClientRect();
      return {
        scale,
        client: { x: r.left + r.width / 2, y: r.top + r.height / 2 },
        story: { x: (r.left - box.left) / scale, y: (r.top - box.top) / scale, w: r.width / scale, h: r.height / scale },
      };
    });

    // 줄무늬 사진 한 장을 묶음으로 넣는다(자동: 한 장 가로 → 1200×800 칸)
    await page.getByRole('button', { name: /묶음으로 넣기$/ }).click();
    await commands(1);
    await settledOn(page);
    const placedAt = await cell();
    // 아래 화면 px는 1440×900 창을 전제로 한다(폭에 맞춘 배율 0.4)
    expect(placedAt.scale).toBe(0.4);
    // 띠는 제자리에서 나타난다: 종이의 왼쪽 위에서 미끄러져 오면 그동안(180ms) 이 사진의 아래 손잡이를 덮어, 바로 누른 손잡이를 띠가 받는다
    expect(await clickForBar(page, placedAt.client.x, placedAt.client.y, '사진 도구')).toEqual([]);
    const photoBar = page.getByRole('toolbar', { name: '사진 도구' });

    // 오른쪽 아래 손잡이로 300×1200 칸까지 줄인다: 폭 −900, 높이 +400(이야기 px). Alt: 맞춤 없이
    const handle = (await page.getByRole('button', { name: '오른쪽 아래 모서리, 끌어서 크기 바꾸기' }).boundingBox())!;
    const from = { x: Math.round(handle.x + handle.width / 2), y: Math.round(handle.y + handle.height / 2) };
    await page.mouse.move(from.x, from.y);
    await page.keyboard.down('Alt');
    await page.mouse.down();
    await page.mouse.move(from.x - 900 * placedAt.scale, from.y + 400 * placedAt.scale, { steps: 20 });
    await page.mouse.up();
    await page.keyboard.up('Alt');
    await commands(2);
    expect((await stripes()).box).toEqual({ x: 0, y: 0, w: 300, h: 1200 });
    await settledOn(page);

    // 자르기의 밀대로 2배(놓을 때 setZoom 하나). focus는 가운데 그대로
    await photoBar.getByRole('button', { name: '자르기', exact: true }).click();
    const slider = page.getByRole('slider', { name: '확대' });
    await slider.waitFor();
    await settledOn(page); // 자르기 띠가 자리를 잡은 뒤에 밀대의 자리를 잰다
    await slideTo(page, slider, 2);
    await commands(3);
    const zoomed = await stripes();
    expect({ box: zoomed.box, zoom: zoomed.zoom, focus: zoomed.focus }).toEqual({ box: { x: 0, y: 0, w: 300, h: 1200 }, zoom: 2, focus: { x: 0.5, y: 0.5 } });
    expect((await readHistory()).undo[0]!.label).toBe('사진 확대 바꿈');
    await page.getByRole('toolbar', { name: '자르기 도구' }).getByRole('button', { name: '완료' }).click();
    await page.keyboard.press('Escape');
    await photoBar.waitFor({ state: 'detached' });
    await settledOn(page);
    const drawn = (await cell()).story;

    // 저장(PNG)
    await page.getByRole('button', { name: '긴 이미지로 저장' }).click();
    const dialog = page.getByRole('dialog', { name: '긴 이미지로 저장' });
    await dialog.getByText(/^1200 × /).waitFor({ timeout: 60_000 });
    await dialog.getByRole('button', { name: '저장', exact: true }).click();
    await dialog.getByText('저장했습니다').waitFor({ timeout: 60_000 });
    const png = await sharp(await fs.readFile(path.join(activityDir, '등록', `${ACTIVITY}.png`))).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    expect(png.info.width).toBe(1200);

    // 덮는 그림은 3600×2400(원본 1px = 저장한 1px): 칸의 가운데 한 줄에서 1px 줄이 살아 있다.
    // 내보내기가 사진마다의 한도를 버리고 옛 한도 2400을 쓰면 줄이 섞여 최솟값이 126이 된다(잰 값).
    // 한도가 확대만 빼먹으면(2 × 1800 = 3600 = 원본 폭) 이 조건에서는 줄어들지 않아 그대로 통과한다: 그것은 tests/core/export.test.ts의 imageLimits가 잡는다
    const y = Math.round(drawn.y + drawn.h / 2);
    let min = 255;
    let max = 0;
    for (let x = Math.round(drawn.x); x < Math.round(drawn.x + drawn.w); x++) {
      const i = (y * png.info.width + x) * png.info.channels;
      const luma = 0.299 * png.data[i]! + 0.587 * png.data[i + 1]! + 0.114 * png.data[i + 2]!;
      min = Math.min(min, luma);
      max = Math.max(max, luma);
    }
    expect(Math.round(drawn.w)).toBe(300);
    expect(min, `줄 y=${y}의 가장 어두운 밝기`).toBeLessThan(64);
    expect(max, `줄 y=${y}의 가장 밝은 밝기`).toBeGreaterThan(192);
  } finally {
    await browser?.close().catch(() => undefined);
    await app?.close().catch(() => undefined);
    if (webRoot) await fs.rm(webRoot, { recursive: true, force: true }).catch(() => undefined);
    await club?.cleanup().catch(() => undefined);
  }
}, 180_000);
