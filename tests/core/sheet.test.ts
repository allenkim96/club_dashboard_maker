import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import type { Shot } from '../../src/core/export';
import { contactSheet, previewPages } from '../../src/core/sheet';

const solid = (w: number, h: number, color = '#888888') =>
  sharp({ create: { width: w, height: h, channels: 3, background: color } }).png().toBuffer();
const many = async (n: number) => Promise.all(Array.from({ length: n }, () => solid(500, 300)));
const shot = async (w: number, h: number): Promise<Shot> => ({ blockId: 'b', png: await solid(w, h, '#336699'), height: h });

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
});
