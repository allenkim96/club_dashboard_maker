import { randomBytes } from 'node:crypto';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import type { Shot } from '../../src/core/export';
import { contactSheet, PREVIEW, previewPages } from '../../src/core/sheet';

const solid = (w: number, h: number, color = '#888888') =>
  sharp({ create: { width: w, height: h, channels: 3, background: color } }).png().toBuffer();
const many = async (n: number) => Promise.all(Array.from({ length: n }, () => solid(500, 300)));
const shot = async (w: number, h: number): Promise<Shot> => ({ blockId: 'b', png: await solid(w, h, '#336699'), height: h });
/** 화소마다 아무 값인 블록 그림. */
const noise = async (w: number, h: number): Promise<Shot> =>
  ({ blockId: 'n', png: await sharp(randomBytes(w * h * 3), { raw: { width: w, height: h, channels: 3 } }).png({ compressionLevel: 0 }).toBuffer(), height: h });

describe('contactSheet', () => {
  it('lays out three images in one row', async () => {
    const meta = await sharp(await contactSheet(await many(3))).metadata();
    expect([meta.width, meta.height, meta.format]).toEqual([1152, 384, 'jpeg']);
  });

  it('lays out twelve in four columns', async () => {
    const meta = await sharp(await contactSheet(await many(12))).metadata();
    expect([meta.width, meta.height]).toEqual([1536, 1152]);
  });

  it('refuses more than twelve and none', async () => {
    await expect(contactSheet(await many(13))).rejects.toThrow();
    await expect(contactSheet([])).rejects.toThrow();
  });

  it('draws a number in the corner', async () => {
    const gray = await Promise.all([solid(384, 384, '#808080')]);
    const { data } = await sharp(await contactSheet(gray)).extract({ left: 0, top: 0, width: 48, height: 48 }).greyscale().raw().toBuffer({ resolveWithObject: true });
    const mean = data.reduce((s, v) => s + v, 0) / data.length;
    const sd = Math.sqrt(data.reduce((s, v) => s + (v - mean) ** 2, 0) / data.length);
    expect(sd).toBeGreaterThan(20);
  });
  it('draws a different digit in each cell', async () => {
    const same = await solid(384, 384, '#808080');
    const jpg = await contactSheet([same, same]);
    const region = (left: number) => sharp(jpg).extract({ left, top: 0, width: 48, height: 48 }).raw().toBuffer();
    // 두 칸의 그림은 같으므로 번호 "1"과 "2"의 글자만 다르다. 글자가 없으면 두 영역이 같아진다.
    expect((await region(0)).equals(await region(384))).toBe(false);
  });
});

describe('previewPages', () => {
  it('packs blocks into pages and splits a tall block', async () => {
    const { pages, truncated } = await previewPages([await shot(1200, 1200), await shot(1200, 4500)], 1200);
    const heights = await Promise.all(pages.map(async (p) => (await sharp(p).metadata()).height));
    expect(heights).toEqual([800, 1568, 1432]);
    expect((await sharp(pages[0]!).metadata()).width).toBe(800);
    expect(truncated).toBe(false);
  });

  it('preview stops at eight pages and says so', async () => {
    const { pages, truncated } = await previewPages([await shot(1200, 20000)], 1200);
    expect(pages).toHaveLength(8);
    expect(truncated).toBe(true);
  });

  it('preview stops before the pages pass the byte budget', async () => {
    // 잡음은 JPEG로 잘 줄지 않는다: 800×1568 한 장이 PREVIEW.maxBytes의 절반을 넘는다.
    // 세 장은 모두 같은 잡음이라 크기가 비슷하므로, 둘째 장을 더하면 한도를 넘는다.
    const { pages, truncated } = await previewPages([await noise(800, PREVIEW.pageHeight * 3)], 800);
    expect(pages[0]!.length).toBeGreaterThan(PREVIEW.maxBytes / 2);
    expect(pages).toHaveLength(1);
    expect(truncated).toBe(true);
  });

  it('preview keeps as many pages as fit in the byte budget', async () => {
    // 장마다 잡음 690줄 + 흰 878줄(= 1568). 잡음 한 장 크기의 절반쯤인 장이 네 장 나온다.
    const shots: Shot[] = [];
    for (let i = 0; i < 4; i++) shots.push(await noise(800, 690), await shot(800, PREVIEW.pageHeight - 690));
    const { pages, truncated } = await previewPages(shots, 800);
    const total = pages.reduce((s, p) => s + p.length, 0);
    expect(pages.length).toBeGreaterThanOrEqual(2);
    expect(pages.length).toBeLessThan(4);
    expect(total).toBeLessThanOrEqual(PREVIEW.maxBytes);
    expect(truncated).toBe(true);
  });

  it('preview always returns the first page, even past the budget', async () => {
    const two = await previewPages([await shot(1200, 1200), await shot(1200, 3000)], 1200, 1);
    expect(two.pages).toHaveLength(1);
    expect((await sharp(two.pages[0]!).metadata()).height).toBe(800);
    expect(two.truncated).toBe(true);
    // 한 장뿐이면 남긴 것이 없다.
    const one = await previewPages([await shot(1200, 1200)], 1200, 1);
    expect(one.pages).toHaveLength(1);
    expect(one.truncated).toBe(false);
  });
});
