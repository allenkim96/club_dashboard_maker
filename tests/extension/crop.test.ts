import { describe, expect, test } from 'vitest';
import { cropRect, MIN_CROP, toVisual } from '../../extension/lib/crop.js';

const fullHd = { width: 1920, height: 1080 };

describe('cropRect: the dragged CSS rectangle in real pixels of the captured image', () => {
  test('dpr 1: the same rectangle', () => {
    expect(cropRect({ x: 10, y: 20, w: 100, h: 50 }, 1, fullHd)).toEqual({ x: 10, y: 20, w: 100, h: 50 });
  });

  test('dpr 1.25 (125%): left and top round down, right and bottom round up', () => {
    // 12.5 → 12, 25 → 25, 오른쪽 137.5 → 138, 아래 87.5 → 88
    expect(cropRect({ x: 10, y: 20, w: 100, h: 50 }, 1.25, { width: 2400, height: 1350 })).toEqual({ x: 12, y: 25, w: 126, h: 63 });
  });

  test('dpr 1.5 (150%): a drag past the right edge is cut at the edge of the image', () => {
    // 화면 1920×1080 CSS 화소 = 2880×1620 실제 화소. 1800~2100 CSS 화소 → 2700~3150, 그림은 2880까지.
    expect(cropRect({ x: 1800, y: 100, w: 300, h: 100 }, 1.5, { width: 2880, height: 1620 })).toEqual({ x: 2700, y: 150, w: 180, h: 150 });
    // 아래 가장자리도 같다.
    expect(cropRect({ x: 0, y: 1000, w: 100, h: 200 }, 1.5, { width: 2880, height: 1620 })).toEqual({ x: 0, y: 1500, w: 150, h: 120 });
  });

  test('a drag that starts left of or above the image starts at 0', () => {
    expect(cropRect({ x: -20, y: 10, w: 100, h: 50 }, 1, fullHd)).toEqual({ x: 0, y: 10, w: 80, h: 50 });
    expect(cropRect({ x: 5, y: -4, w: 30, h: 30 }, 2, { width: 3840, height: 2160 })).toEqual({ x: 10, y: 0, w: 60, h: 52 });
  });

  test('a 3×3 CSS pixel drag is too small: null', () => {
    expect(MIN_CROP).toBe(8);
    expect(cropRect({ x: 100, y: 100, w: 3, h: 3 }, 1, fullHd)).toBeNull();
    expect(cropRect({ x: 100, y: 100, w: 3, h: 3 }, 2, fullHd)).toBeNull(); // 6×6 실제 화소
    expect(cropRect({ x: 100, y: 100, w: 4, h: 4 }, 2, fullHd)).toEqual({ x: 200, y: 200, w: 8, h: 8 });
    // 한 쪽만 작아도 null
    expect(cropRect({ x: 100, y: 100, w: 300, h: 7 }, 1, fullHd)).toBeNull();
  });

  test('what is left inside the image decides: a drag mostly outside is null', () => {
    expect(cropRect({ x: 1915, y: 0, w: 200, h: 200 }, 1, fullHd)).toBeNull(); // 그림 안에 5화소만
    expect(cropRect({ x: 3000, y: 0, w: 200, h: 200 }, 1, fullHd)).toBeNull(); // 그림 밖
  });

  test('floating-point noise does not add a pixel (100 CSS px at 110% is 110 px)', () => {
    expect(cropRect({ x: 0, y: 0, w: 100, h: 100 }, 1.1, fullHd)).toEqual({ x: 0, y: 0, w: 110, h: 110 });
    expect(cropRect({ x: 10, y: 10, w: 30, h: 30 }, 1.1, fullHd)).toEqual({ x: 11, y: 11, w: 33, h: 33 });
  });

  test('a drag up and to the left (negative size) is the same rectangle', () => {
    expect(cropRect({ x: 110, y: 70, w: -100, h: -50 }, 1, fullHd)).toEqual({ x: 10, y: 20, w: 100, h: 50 });
  });

  test('numbers that are not usable give null', () => {
    expect(cropRect({ x: 10, y: 20, w: 100, h: 50 }, Number.NaN, fullHd)).toBeNull();
    expect(cropRect({ x: 10, y: 20, w: 100, h: 50 }, 0, fullHd)).toBeNull();
    expect(cropRect({ x: Number.NaN, y: 20, w: 100, h: 50 }, 1, fullHd)).toBeNull();
    expect(cropRect({ x: 10, y: 20, w: 100, h: 50 }, 1, { width: 0, height: 0 })).toBeNull();
  });
});

describe('toVisual: a pinch-zoomed page is captured as its visual viewport', () => {
  const rect = { x: 300, y: 80, w: 200, h: 100 };

  test('no pinch zoom (or no visualViewport): the same rectangle', () => {
    expect(toVisual(rect, { offsetLeft: 0, offsetTop: 0, scale: 1 })).toEqual(rect);
    expect(toVisual(rect, null)).toEqual(rect);
    expect(toVisual(rect, undefined)).toEqual(rect);
  });

  test('zoomed 2× and panned to (80, 40): moved by the offset, then scaled', () => {
    expect(toVisual(rect, { offsetLeft: 80, offsetTop: 40, scale: 2 })).toEqual({ x: 440, y: 80, w: 400, h: 200 });
    // 그다음 화면 배율 125%로: 실제 화소 (550, 100) 500×250
    expect(cropRect(toVisual(rect, { offsetLeft: 80, offsetTop: 40, scale: 2 }), 1.25, { width: 1100, height: 800 }))
      .toEqual({ x: 550, y: 100, w: 500, h: 250 });
  });

  test('a part scrolled out of the zoomed view is cut at the edge by cropRect', () => {
    const r = toVisual({ x: 50, y: 50, w: 100, h: 100 }, { offsetLeft: 80, offsetTop: 40, scale: 2 }); // x는 보이는 곳 왼쪽 밖에서 시작
    expect(r).toEqual({ x: -60, y: 20, w: 200, h: 200 });
    expect(cropRect(r, 1, { width: 800, height: 600 })).toEqual({ x: 0, y: 20, w: 140, h: 200 });
  });

  test('viewport numbers that are not usable leave the rectangle as it is', () => {
    expect(toVisual(rect, { offsetLeft: 0, offsetTop: 0, scale: 0 })).toEqual(rect);
    expect(toVisual(rect, { offsetLeft: Number.NaN, offsetTop: 0, scale: 2 })).toEqual(rect);
    expect(toVisual(rect, { offsetLeft: 0, offsetTop: 0, scale: Number.POSITIVE_INFINITY })).toEqual(rect);
  });
});
