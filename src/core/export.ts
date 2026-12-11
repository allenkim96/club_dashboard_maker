import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { chromium, type Browser, type Page, type Route } from 'playwright-core';
import sharp from 'sharp';
import { renderStoryHtml } from '../render/html';
import { assetKey, type RenderCtx } from '../render/StoryView';
import { indexAssets } from './assetIndex';
import { readClub } from './config';
import { listAssets } from './library';
import { assertWritable, clubToolDir, outputDir, resolveAsset, userDir, type Roots } from './paths';
import type { StoryStore } from './store';
import type { AssetRef, Block, Story } from './types';

export class ExportError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'ExportError';
  }
}

export type Shot = { blockId: string; png: Buffer; height: number };
export type ExportOptions = { format: 'png' | 'jpg'; maxHeight: number | null; quality?: number };
export type ExportFile = { name: string; buffer: Buffer; width: number; height: number };

export const JPG_MAX_HEIGHT = 65535;
const DEFAULT_QUALITY = 88;
const ASSET_HOST = 'asset.invalid';
const CHANNELS = ['chrome', 'msedge'] as const;
const VIEWPORT_HEIGHT = 1000;
const JPEG_PHOTO_QUALITY = 92;
const WHITE = { r: 255, g: 255, b: 255 };

// ---------- 사진 요청에 직접 답하기 ----------

const refUrl = (ref: AssetRef) =>
  `http://${ASSET_HOST}/${ref.root}/${ref.path.split('/').map(encodeURIComponent).join('/')}`;

function refFromUrl(raw: string): AssetRef | null {
  const url = new URL(raw);
  if (url.protocol !== 'http:' || url.hostname !== ASSET_HOST) return null;
  const [root, ...rest] = url.pathname.split('/').slice(1).map(decodeURIComponent);
  if ((root !== 'activity' && root !== 'club') || rest.length === 0) return null;
  return { root, path: rest.join('/') };
}

/** 원본을 읽어 EXIF 방향을 적용하고, 긴 변이 maxSide를 넘으면 줄여서(키우지 않는다) 돌려준다. */
async function servedImage(abs: string, maxSide: number): Promise<{ body: Buffer; contentType: string }> {
  const ext = path.extname(abs).toLowerCase();
  const img = sharp(abs).rotate().resize({ width: maxSide, height: maxSide, fit: 'inside', withoutEnlargement: true });
  if (ext === '.jpg' || ext === '.jpeg') return { body: await img.jpeg({ quality: JPEG_PHOTO_QUALITY }).toBuffer(), contentType: 'image/jpeg' };
  return { body: await img.png().toBuffer(), contentType: 'image/png' };
}

async function installRouter(page: Page, allowed: Map<string, AssetRef>, roots: Roots, maxSide: number): Promise<void> {
  await page.route('**/*', async (route: Route) => {
    try {
      const ref = refFromUrl(route.request().url());
      const known = ref ? allowed.get(assetKey(ref)) : undefined;
      if (!known) return await route.abort();
      await route.fulfill(await servedImage(resolveAsset(known, roots), maxSide));
    } catch {
      await route.abort().catch(() => undefined);
    }
  });
}

// ---------- 브라우저 ----------

async function launch(): Promise<Browser> {
  let last: unknown;
  for (const channel of CHANNELS) {
    try {
      return await chromium.launch({ channel, headless: true });
    } catch (e) {
      last = e;
    }
  }
  throw new ExportError('Chrome 또는 Edge가 필요합니다', { cause: last });
}

async function waitForAssets(page: Page): Promise<void> {
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all(
      Array.from(document.images).map(async (img) => {
        try {
          await img.decode();
        } catch {
          // 읽지 못한 그림은 그대로 둔다.
        }
      }),
    );
  });
}

async function renderContext(story: Story, roots: Roots): Promise<{ story: Story; ctx: RenderCtx; allowed: Map<string, AssetRef> }> {
  const list = await listAssets(roots.activityDir);
  const assets = indexAssets(list); // 내용이 같은 복사본의 경로로도 찾는다
  const allowed = new Map<string, AssetRef>();
  for (const a of list) for (const r of [a.ref, ...a.aliases]) allowed.set(assetKey(r), r);

  let logoUrl: string | null = null;
  const club = await readClub(roots.clubRoot);
  if (club.logo) {
    const abs = path.join(clubToolDir(roots.clubRoot), club.logo);
    const exists = await fs.access(abs).then(() => true, () => false);
    if (exists) {
      const ref: AssetRef = { root: 'club', path: `${path.basename(clubToolDir(roots.clubRoot))}/${club.logo}` };
      allowed.set(assetKey(ref), ref);
      logoUrl = refUrl(ref);
    }
  }
  const blocks: Block[] = story.blocks;
  const withLogo = logoUrl !== null && !blocks.some((b) => b.type === 'logo') ? [...blocks, { id: 'logo', type: 'logo' as const }] : blocks;
  return { story: { ...story, blocks: withLogo }, ctx: { assets, urlFor: refUrl, logoUrl }, allowed };
}

export async function shootBlocks(story: Story, roots: Roots): Promise<Shot[]> {
  let browser: Browser | undefined;
  try {
    const prepared = await renderContext(story, roots);
    const html = renderStoryHtml(prepared.story, prepared.ctx);
    browser = await launch();
    const context = await browser.newContext({ viewport: { width: story.width, height: VIEWPORT_HEIGHT }, deviceScaleFactor: 1 });
    const page = await context.newPage();
    await installRouter(page, prepared.allowed, roots, 2 * story.width);
    await page.setContent(html, { waitUntil: 'load' });
    await waitForAssets(page);

    const sections = page.locator('section[data-block-id]');
    const count = await sections.count();
    const shots: Shot[] = [];
    for (let i = 0; i < count; i++) {
      const section = sections.nth(i);
      const blockId = (await section.getAttribute('data-block-id')) ?? '';
      const png = await section.screenshot({ type: 'png' });
      const height = (await sharp(png).metadata()).height ?? 0;
      shots.push({ blockId, png, height });
    }
    return shots;
  } catch (e) {
    if (e instanceof ExportError) throw e;
    throw new ExportError('이미지를 만드는 중 문제가 생겼습니다', { cause: e });
  } finally {
    await browser?.close().catch(() => undefined);
  }
}

// ---------- 이어 붙이기 ----------

export function planPages(heights: number[], maxHeight: number | null): number[][] {
  const pages: number[][] = [];
  let current: number[] = [];
  let total = 0;
  heights.forEach((h, i) => {
    if (current.length > 0 && maxHeight !== null && total + h > maxHeight) {
      pages.push(current);
      current = [];
      total = 0;
    }
    current.push(i);
    total += h;
  });
  if (current.length > 0) pages.push(current);
  return pages;
}

export async function compose(shots: Shot[], width: number, baseName: string, opts: ExportOptions): Promise<ExportFile[]> {
  if (shots.length === 0) throw new ExportError('내보낼 내용이 없습니다');
  const jpg = opts.format === 'jpg';
  const limit = jpg ? Math.min(opts.maxHeight ?? JPG_MAX_HEIGHT, JPG_MAX_HEIGHT) : opts.maxHeight;
  if (jpg && shots.some((s) => s.height > JPG_MAX_HEIGHT)) {
    throw new ExportError(`블록 하나가 JPG의 최대 높이(${JPG_MAX_HEIGHT}px)보다 큽니다. PNG를 선택해 주세요.`);
  }
  const pages = planPages(shots.map((s) => s.height), limit);
  const ext = jpg ? 'jpg' : 'png';
  const files: ExportFile[] = [];
  try {
    for (const [n, indices] of pages.entries()) {
      let top = 0;
      const layers = indices.map((i) => {
        const layer = { input: shots[i]!.png, left: 0, top };
        top += shots[i]!.height;
        return layer;
      });
      const canvas = sharp({ create: { width, height: top, channels: 3, background: WHITE }, limitInputPixels: false }).composite(layers);
      const buffer = jpg
        ? await canvas.jpeg({ quality: opts.quality ?? DEFAULT_QUALITY }).toBuffer()
        : await canvas.png().toBuffer();
      files.push({ name: pages.length === 1 ? `${baseName}.${ext}` : `${baseName}-${n + 1}.${ext}`, buffer, width, height: top });
    }
  } catch (e) {
    throw new ExportError('이미지를 이어 붙이는 중 문제가 생겼습니다', { cause: e });
  }
  return files;
}

// ---------- 저장 ----------

const sameName = (a: string, b: string) => (process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b);
const exists = (p: string) => fs.access(p).then(() => true, () => false);

async function writeAtomic(target: string, data: Buffer, roots: Roots, story: Story): Promise<void> {
  const tmp = path.join(userDir(), 'cache', `${randomUUID()}.tmp`);
  assertWritable(tmp, roots, story);
  await fs.mkdir(path.dirname(tmp), { recursive: true });
  await fs.mkdir(path.dirname(target), { recursive: true });
  try {
    await fs.writeFile(tmp, data);
    try {
      await fs.rename(tmp, target);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EXDEV') throw e;
      await fs.writeFile(target, data); // 다른 드라이브면 이름을 바꿀 수 없어 직접 쓴다.
    }
  } finally {
    await fs.rm(tmp, { force: true });
  }
}

export async function saveExport(files: ExportFile[], roots: Roots, store: StoryStore): Promise<string[]> {
  const out = outputDir(roots.activityDir);
  const written: string[] = [];
  try {
    for (const file of files) {
      const own = (await store.load()).exports;
      const ext = path.extname(file.name);
      const stem = file.name.slice(0, file.name.length - ext.length);
      const isFree = async (name: string) =>
        own.some((o) => sameName(o, name)) || (!written.some((w) => sameName(w, name)) && !(await exists(path.join(out, name))));
      let name = file.name;
      for (let n = 2; !(await isFree(name)); n++) name = `${stem} (${n})${ext}`;

      const recorded = await store.recordExport(name);
      const target = path.join(out, name);
      assertWritable(target, roots, recorded);
      await writeAtomic(target, file.buffer, roots, recorded);
      written.push(name);
    }
  } catch (e) {
    if (e instanceof ExportError) throw e;
    throw new ExportError('파일을 저장하지 못했습니다', { cause: e });
  }
  return written;
}
