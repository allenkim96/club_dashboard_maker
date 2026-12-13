import sharp, { type OverlayOptions } from 'sharp';
import type { Shot } from './export';

export const SHEET = { cell: 384, cols: 4, max: 12, quality: 80 } as const;
/** maxBytes: 한 번에 돌려주는 미리보기 JPEG의 바이트 합. 도구 결과 하나가 너무 커지지 않게 한다. */
export const PREVIEW = { width: 800, pageHeight: 1568, maxPages: 8, quality: 80, maxBytes: 900_000 } as const;

export const SHEET_COUNT = `한 번에 모아 볼 수 있는 그림은 1~${SHEET.max}개입니다`;

const CELL_BG = '#EEEEEE';

/** 칸 왼쪽 위에 찍을 번호표: 검은 둥근 사각 위의 흰 굵은 글자. */
function badge(n: number): Buffer {
  const w = n >= 10 ? 48 : 36;
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="36">` +
    `<rect x="0" y="0" width="${w}" height="36" rx="8" ry="8" fill="#000000"/>` +
    `<text x="${w / 2}" y="26" font-family="Arial, sans-serif" font-size="24" font-weight="bold" fill="#FFFFFF" text-anchor="middle">${n}</text>` +
    '</svg>';
  return Buffer.from(svg);
}

/** 1..n 번호를 칸 왼쪽 위에 찍은 JPEG. 칸은 읽는 순서(왼→오, 위→아래). n은 1~12. */
export async function contactSheet(images: Buffer[]): Promise<Buffer> {
  const n = images.length;
  if (n < 1 || n > SHEET.max) throw new RangeError(SHEET_COUNT);
  const cols = Math.min(SHEET.cols, n);
  const rows = Math.ceil(n / cols);
  const layers: OverlayOptions[] = [];
  for (let i = 0; i < n; i++) {
    const left = (i % cols) * SHEET.cell;
    const top = Math.floor(i / cols) * SHEET.cell;
    // 칸 안에 다 보이게(contain) 넣는다. 방향 정보는 먼저 반영한다.
    const cell = await sharp(images[i]!)
      .rotate()
      .resize({ width: SHEET.cell, height: SHEET.cell, fit: 'contain', background: CELL_BG })
      .png()
      .toBuffer();
    layers.push({ input: cell, left, top });
    layers.push({ input: badge(i + 1), left: left + 6, top: top + 6 });
  }
  return sharp({ create: { width: cols * SHEET.cell, height: rows * SHEET.cell, channels: 3, background: CELL_BG } })
    .composite(layers)
    .jpeg({ quality: SHEET.quality })
    .toBuffer();
}

type Slice = { png: Buffer; height: number };

/**
 * 블록 사진들을 이어 폭 800으로 줄이고 한 장 높이 1568 이하로 나눈 JPEG들. 8장까지, 모두 합쳐 maxBytes까지(첫 장은 언제나).
 * 그래서 남긴 것이 있으면 truncated. maxBytes는 시험용이고, 실제로는 PREVIEW.maxBytes를 쓴다.
 */
export async function previewPages(shots: Shot[], storyWidth: number, maxBytes: number = PREVIEW.maxBytes): Promise<{ pages: Buffer[]; truncated: boolean }> {
  const done: Slice[][] = [];
  let current: Slice[] = [];
  let used = 0;
  let truncated = false;

  const flush = (): void => {
    if (current.length > 0) done.push(current);
    current = [];
    used = 0;
  };

  outer: for (const shot of shots) {
    const height = Math.max(1, Math.round((shot.height * PREVIEW.width) / storyWidth));
    const scaled = await sharp(shot.png).resize({ width: PREVIEW.width, height, fit: 'fill' }).png().toBuffer();
    // 한 장보다 높은 블록은 1568씩 잘라 여러 조각으로 나눈다.
    const slices: Slice[] = [];
    for (let top = 0; top < height; top += PREVIEW.pageHeight) {
      const h = Math.min(PREVIEW.pageHeight, height - top);
      const png = height <= PREVIEW.pageHeight
        ? scaled
        : await sharp(scaled).extract({ left: 0, top, width: PREVIEW.width, height: h }).png().toBuffer();
      slices.push({ png, height: h });
    }
    for (const s of slices) {
      if (used + s.height > PREVIEW.pageHeight) flush();
      if (done.length >= PREVIEW.maxPages) {
        truncated = true;
        break outer;
      }
      current.push(s);
      used += s.height;
    }
  }
  if (!truncated) flush();
  else current = [];

  const pages: Buffer[] = [];
  let bytes = 0;
  for (const slices of done) {
    const total = slices.reduce((sum, s) => sum + s.height, 0);
    let top = 0;
    const layers = slices.map((s) => {
      const layer = { input: s.png, left: 0, top };
      top += s.height;
      return layer;
    });
    const jpeg = await sharp({ create: { width: PREVIEW.width, height: total, channels: 3, background: '#FFFFFF' } })
      .composite(layers)
      .jpeg({ quality: PREVIEW.quality })
      .toBuffer();
    // 한 장은 언제나 보낸다. 그다음 장부터는 모두 합쳐 maxBytes를 넘기기 전에 멈춘다.
    if (pages.length > 0 && bytes + jpeg.length > maxBytes) {
      truncated = true;
      break;
    }
    pages.push(jpeg);
    bytes += jpeg.length;
  }
  return { pages, truncated };
}
