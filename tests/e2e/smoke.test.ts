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
import { chromium, type Browser } from 'playwright-core';
import sharp from 'sharp';
import { build } from 'vite';
import { expect, test } from 'vitest';
import type { AssetInfo } from '../../src/core/library';
import type { Story } from '../../src/core/types';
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
    const { activityDir, clubRoot } = club.roots;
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
    await api('PUT', '/api/config', { clubRoot });
    const activityApi = `/api/activities/${encodeURIComponent(ACTIVITY)}`;

    browser = await launchBrowser();
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(base);
    await page.getByRole('button', { name: new RegExp('베르힐 영종 CC') }).click();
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
    await fs.rm(webRoot, { recursive: true, force: true });
    await club.cleanup();
  }
}, 120_000);

const VIDEO_NAME = '스윙 영상 1.mp4';

test('sequence cuts from a video: strip, story, title, saved image and untouched originals', async () => {
  const webRoot = await fs.mkdtemp(path.join(os.tmpdir(), '화면 빌드 '));
  const club = await makeClub({ photos: PHOTOS.slice(0, 2) });
  let app: FastifyInstance | undefined;
  let browser: Browser | undefined;
  try {
    const { activityDir, clubRoot } = club.roots;
    // 휴대폰 세로 영상(HEVC 180×320, 90프레임), 프레임마다 번호 표식
    await makeVideo(activityDir, { name: VIDEO_NAME, width: 180, height: 320, frames: 90, mark: true, draw: () => ({}) });
    const before = await snapshot(activityDir);
    const namesBefore = (await fs.readdir(activityDir)).sort();
    expect([...before.keys()].sort()).toEqual(['IMG_0001.jpg', 'IMG_0002.jpg', VIDEO_NAME]);

    await build({ root: REPO, configFile: path.join(REPO, 'vite.config.ts'), logLevel: 'silent', build: { outDir: webRoot, emptyOutDir: true } });
    app = await buildApp({ webRoot, pollMs: 100 });
    await app.listen({ host: '127.0.0.1', port: 0 });
    const base = `http://127.0.0.1:${(app.server.address() as net.AddressInfo).port}`;
    const put = await fetch(`${base}/api/config`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ clubRoot }) });
    expect(put.ok).toBe(true);

    browser = await launchBrowser();
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(base);
    await page.getByRole('button', { name: new RegExp('베르힐 영종 CC') }).click();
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
    await stopAllFfmpeg();
    await fs.rm(webRoot, { recursive: true, force: true });
    await club.cleanup();
  }
}, 180_000);
