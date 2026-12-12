import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { chromium, type Browser, type Page, type Route } from 'playwright-core';
import sharp from 'sharp';
import { renderStoryHtml } from '../render/html';
import { assetAspect, assetKey, type RenderCtx } from '../render/StoryView';
import { indexAssets } from './assetIndex';
import { RefusedError } from './errors';
import { readClub } from './config';
import { gifFilePath } from './gif';
import { listAssets, type AssetInfo } from './library';
import { bundleGeometry, coverSize, turnedAspect, zoomOf } from './place';
import { assertWritable, clubToolDir, outputDir, resolveAsset, toolDir, type Roots } from './paths';
import type { StoryStore } from './store';
import type { AssetRef, Block, GifBlock, Story } from './types';

export class ExportError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'ExportError';
  }
}

export type Shot = { blockId: string; png: Buffer; height: number };
export type ExportOptions = { format: 'png' | 'jpg'; maxHeight: number | null; quality?: number };
export type ExportFile = { name: string; buffer: Buffer; width: number; height: number };
/**
 * 올릴 순서대로 나눈 조각: 이어 붙일 블록 사진들(빈 묶음은 없다), 또는 움짤 블록의 GIF 파일 바이트 그대로.
 * 움짤 블록은 늘 끊는 자리라서, 파일이 빠진 움짤의 위·아래도 서로 다른 조각이다.
 */
export type ExportPart =
  | { kind: 'image'; shots: Shot[] }
  | { kind: 'gif'; blockId: string; src: AssetRef; data: Buffer; width: number; height: number };

export const JPG_MAX_HEIGHT = 65535;
/** 사진이 많을 때 페이지를 읽고 그림을 기다리는 가장 긴 시간(5분). */
export const EXPORT_TIMEOUT_MS = 5 * 60 * 1000;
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

/**
 * 원본을 읽어 EXIF 방향을 적용하고, 긴 변이 maxSide를 넘으면 줄여서(키우지 않는다) 돌려준다.
 * 파일은 버퍼로 읽어 넘긴다: sharp가 경로로 열면 Windows에서 GIF 파일이 잠긴다.
 */
async function servedImage(abs: string, maxSide: number): Promise<{ body: Buffer; contentType: string }> {
  const ext = path.extname(abs).toLowerCase();
  const img = sharp(await fs.readFile(abs)).rotate().resize({ width: maxSide, height: maxSide, fit: 'inside', withoutEnlargement: true });
  if (ext === '.jpg' || ext === '.jpeg') return { body: await img.jpeg({ quality: JPEG_PHOTO_QUALITY }).toBuffer(), contentType: 'image/jpeg' };
  return { body: await img.png().toBuffer(), contentType: 'image/png' };
}

/**
 * assetKey(item.src) → 그 사진을 줄여 줄 긴 변의 한도. box·zoom·turn이 없는 칸만 쓰는 사진은 넣지 않는다(기본 2 × story.width).
 * 칸을 덮는 그림(coverSize, 확대가 곱해져 있다)의 긴 변의 2배, 같은 사진을 여러 칸이 쓰면 가장 큰 값, 아래로는 2 × story.width.
 */
export function imageLimits(story: Story, assets: Map<string, AssetInfo>): Map<string, number> {
  const floor = 2 * story.width;
  const limits = new Map<string, number>();
  for (const block of story.blocks) {
    if (block.type !== 'photos') continue;
    const { rects } = bundleGeometry(block, block.items.map((it) => assetAspect(it.src, assets)), story.width);
    block.items.forEach((it, i) => {
      if (it.box === undefined && it.zoom === undefined && it.turn === undefined) return;
      const rect = rects[i];
      if (!rect) return;
      const cover = coverSize(turnedAspect(assetAspect(it.src, assets), it.turn), rect, zoomOf(it));
      const key = assetKey(it.src);
      limits.set(key, Math.max(floor, limits.get(key) ?? 0, 2 * Math.ceil(Math.max(cover.w, cover.h))));
    });
  }
  return limits;
}

/** 사진 요청에 답한다. 목록에 있는데 읽거나 바꾸지 못한 사진은 failed에 넣는다. */
async function installRouter(page: Page, allowed: Map<string, AssetRef>, roots: Roots, limitFor: (key: string) => number, failed: Set<string>): Promise<void> {
  await page.route('**/*', async (route: Route) => {
    let known: AssetRef | undefined;
    try {
      const ref = refFromUrl(route.request().url());
      known = ref ? allowed.get(assetKey(ref)) : undefined;
      if (!known) return await route.abort();
      await route.fulfill(await servedImage(resolveAsset(known, roots), limitFor(assetKey(known))));
    } catch {
      if (known) failed.add(assetKey(known));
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

/** 글꼴과 그림을 기다린다. 그리지 못한 그림의 주소를 돌려준다. 너무 오래 걸리면(EXPORT_TIMEOUT_MS) 멈춘다. */
async function waitForAssets(page: Page): Promise<string[]> {
  const wait = page.evaluate(async () => {
    await document.fonts.ready;
    const broken: string[] = [];
    await Promise.all(
      Array.from(document.images).map(async (img) => {
        try {
          await img.decode();
        } catch {
          // 읽지 못한 그림은 그대로 두고 알린다.
        }
        if (!img.complete || img.naturalWidth === 0) broken.push(img.currentSrc || img.src);
      }),
    );
    return broken;
  });
  let timer: NodeJS.Timeout | undefined;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new ExportError('사진을 읽는 데 너무 오래 걸립니다. 사진 수를 줄여 다시 저장해 보세요')), EXPORT_TIMEOUT_MS);
  });
  try {
    return await Promise.race([wait, limit]);
  } finally {
    clearTimeout(timer);
  }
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

/** 이야기의 사진 칸, 연속 컷, 움짤이 가리키는 경로를 순서대로(같은 것은 한 번) 모은다. */
function storyRefs(story: Story): AssetRef[] {
  const seen = new Map<string, AssetRef>();
  for (const b of story.blocks) {
    const refs = b.type === 'photos' ? b.items.map((it) => it.src) : b.type === 'sequence' ? b.cuts.map((c) => c.src) : b.type === 'gif' ? [b.src] : [];
    for (const r of refs) if (!seen.has(assetKey(r))) seen.set(assetKey(r), r);
  }
  return [...seen.values()];
}

/** 움짤 폴더 바로 아래의 GIF 파일을 바이트 그대로 읽는다. 없거나, 그 폴더의 파일이 아니거나, GIF가 아니면 null. */
export async function readGifFile(block: GifBlock, roots: Roots): Promise<Buffer | null> {
  if (block.src.root !== 'activity') return null;
  const abs = await gifFilePath(roots.activityDir, block.src.path);
  if (!abs) return null;
  try {
    const data = await fs.readFile(abs);
    return data.subarray(0, 4).toString('latin1') === 'GIF8' ? data : null;
  } catch {
    return null;
  }
}

/** 블록 순서대로 이미지 묶음과 움짤을 나눈다. 빈 이미지 묶음은 만들지 않는다. 읽지 못한 움짤은 건너뛰되 끊는 자리는 남긴다. */
async function splitParts(blocks: Block[], shots: Shot[], roots: Roots): Promise<{ parts: ExportPart[]; unreadGifs: Set<string> }> {
  const byBlock = new Map(shots.map((x) => [x.blockId, x]));
  const parts: ExportPart[] = [];
  const unreadGifs = new Set<string>();
  let run: Shot[] = [];
  const endRun = () => {
    if (run.length > 0) parts.push({ kind: 'image', shots: run });
    run = [];
  };
  for (const b of blocks) {
    if (b.type !== 'gif') {
      const shot = byBlock.get(b.id);
      if (shot) run.push(shot);
      continue;
    }
    endRun();
    const data = await readGifFile(b, roots);
    if (data) parts.push({ kind: 'gif', blockId: b.id, src: b.src, data, width: b.width, height: b.height });
    else unreadGifs.add(assetKey(b.src));
  }
  endRun();
  return { parts, unreadGifs };
}

export async function shootBlocks(story: Story, roots: Roots): Promise<Shot[]> {
  return (await shootStory(story, roots)).shots;
}

/**
 * 움짤이 아닌 블록마다 한 장씩 찍고(shots), 움짤 블록에서 나눈 조각(parts)을 만든다.
 * missing: 이야기의 사진·컷·움짤 가운데 목록에 없거나, 읽거나 그리지 못한 것(이야기 순서).
 * 그런 사진은 화면과 같은 회색 칸으로 남고, 그런 움짤은 저장하지 않는다. 저장 전에 알리기 위해 돌려준다.
 */
export async function shootStory(story: Story, roots: Roots): Promise<{ shots: Shot[]; missing: AssetRef[]; parts: ExportPart[] }> {
  let browser: Browser | undefined;
  try {
    const prepared = await renderContext(story, roots);
    // 움짤 블록은 찍지 않는다: 그 자리에서 나눈다. 다른 블록은 저마다 따로 찍으므로 빼도 모습이 같다.
    const html = renderStoryHtml({ ...prepared.story, blocks: prepared.story.blocks.filter((b) => b.type !== 'gif') }, prepared.ctx);
    const failed = new Set<string>();
    browser = await launch();
    const context = await browser.newContext({ viewport: { width: story.width, height: VIEWPORT_HEIGHT }, deviceScaleFactor: 1 });
    context.setDefaultTimeout(EXPORT_TIMEOUT_MS);
    const page = await context.newPage();
    const limits = imageLimits(story, prepared.ctx.assets);
    await installRouter(page, prepared.allowed, roots, (key) => limits.get(key) ?? 2 * story.width, failed);
    await page.setContent(html, { waitUntil: 'load', timeout: EXPORT_TIMEOUT_MS });
    for (const src of await waitForAssets(page)) {
      const ref = URL.canParse(src) ? refFromUrl(src) : null;
      if (ref) failed.add(assetKey(ref));
    }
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
    const { parts, unreadGifs } = await splitParts(prepared.story.blocks, shots, roots);
    const gifKeys = new Set(story.blocks.flatMap((b) => (b.type === 'gif' ? [assetKey(b.src)] : [])));
    const missing = storyRefs(story).filter((r) => {
      const key = assetKey(r);
      return gifKeys.has(key) ? unreadGifs.has(key) : !prepared.ctx.assets.has(key) || failed.has(key);
    });
    return { shots, missing, parts };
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

/**
 * 조각들을 올릴 순서의 파일로 만든다. 이미지 묶음은 compose 그대로(높이 제한도 묶음 안에서), 움짤은 바이트 그대로.
 * 이름은 지금의 나눔과 같은 규칙을 전체에 적용한다: 파일이 하나면 '<이름>.<확장자>', 여럿이면 '<이름>-1.png', '<이름>-2.gif', …
 * 움짤이 없으면(조각 하나) compose의 결과와 바이트까지 같다.
 */
export async function composeParts(parts: ExportPart[], width: number, baseName: string, opts: ExportOptions): Promise<ExportFile[]> {
  if (parts.length === 0) throw new ExportError('내보낼 내용이 없습니다');
  const files: ExportFile[] = [];
  for (const part of parts) {
    if (part.kind === 'image') files.push(...(await compose(part.shots, width, baseName, opts)));
    else files.push({ name: `${baseName}.gif`, buffer: part.data, width: part.width, height: part.height });
  }
  if (files.length === 1) return [{ ...files[0]!, name: `${baseName}${path.extname(files[0]!.name)}` }];
  return files.map((f, i) => ({ ...f, name: `${baseName}-${i + 1}${path.extname(f.name)}` }));
}

// ---------- 저장 ----------

const sameName = (a: string, b: string) => (process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b);
const exists = (p: string) => fs.access(p).then(() => true, () => false);

/** 임시 파일은 같은 활동의 등록\_도구에 쓴다: 대상과 같은 드라이브이므로 이름 바꾸기 한 번으로 끝난다. */
async function writeAtomic(target: string, data: Buffer, roots: Roots, story: Story): Promise<void> {
  const tmp = path.join(toolDir(roots.activityDir), `export-${randomUUID()}.tmp`);
  assertWritable(tmp, roots, story);
  await fs.mkdir(path.dirname(tmp), { recursive: true });
  await fs.mkdir(path.dirname(target), { recursive: true });
  try {
    await fs.writeFile(tmp, data);
    await fs.rename(tmp, target);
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
    if (e instanceof ExportError || e instanceof RefusedError) throw e;
    throw new ExportError('파일을 저장하지 못했습니다', { cause: e });
  }
  return written;
}

/**
 * 도구가 예전에 저장한 파일(story.exports) 가운데 아직 등록 폴더에 있는데 이번에 쓰지 않은 것의 이름(기록된 순서).
 * 지우지 않는다: 화면이 "올릴 때 섞이지 않게" 알리는 데 쓴다. 도구가 만들지 않은 파일은 들어가지 않는다.
 */
export async function staleExports(roots: Roots, store: StoryStore, written: string[]): Promise<string[]> {
  const out = outputDir(roots.activityDir);
  const own = (await store.load()).exports;
  const left: string[] = [];
  for (const name of own) {
    if (name !== path.basename(name) || written.some((w) => sameName(w, name))) continue;
    if (await exists(path.join(out, name))) left.push(name);
  }
  return left;
}
