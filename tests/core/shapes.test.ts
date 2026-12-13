import { describe, expect, test } from 'vitest';
import { computeLayout, effectiveKind, type Rect } from '../../src/core/layout';

/** 같은 y끼리 묶어 y 순, 줄 안은 x 순. */
function rowsOf(rects: Rect[]): Rect[][] {
  const ys = [...new Set(rects.map((r) => r.y))].sort((a, b) => a - b);
  return ys.map((y) => rects.filter((r) => r.y === y).sort((a, b) => a.x - b.x));
}

describe('새 배치의 모양', () => {
  test('bigSide: 큰 사진 768, 옆 2장이면 높이 614', () => {
    const { height, rects } = computeLayout([1.5, 0.75, 0.75], 'bigSide', 1200);
    expect(height).toBe(614);
    expect(rects[0]).toEqual({ x: 0, y: 0, w: 768, h: 614 });
    expect(rects[1]).toEqual({ x: 768, y: 0, w: 432, h: 307 });
    expect(rects[2]).toEqual({ x: 768, y: 307, w: 432, h: 307 });
  });
  test('bigSide: 옆 1장 577, 3~4장 691, 큰 사진은 처음 나오는 가로 사진', () => {
    expect(computeLayout([0.75, 1.5], 'bigSide', 1200).height).toBe(577);
    expect(computeLayout([0.75, 0.75, 1.5, 0.75], 'bigSide', 1200).rects[2]).toMatchObject({ x: 0, w: 768, h: 691 });
  });
  test('bigSide 7장: 옆 4장, 남는 2장은 아래 한 줄', () => {
    const l = computeLayout([1.5, 1.5, 1.5, 1.5, 1.5, 1.5, 1.5], 'bigSide', 1200);
    expect(l.rects.slice(5).every((r) => r.y === 691)).toBe(true);
  });
  test('bigCenter: 가운데 528×677, 5장이면 2·2', () => {
    const l = computeLayout([1.5, 0.75, 1.5, 1.5, 1.5], 'bigCenter', 1200);
    expect(l.rects[1]).toEqual({ x: 336, y: 0, w: 528, h: 677 });
    expect(l.rects.filter((r) => r.x === 0)).toHaveLength(2);
    expect(l.rects.filter((r) => r.x === 864)).toHaveLength(2);
    expect(l.height).toBe(677);
  });
  test('justified: 줄마다 폭에 꼭 맞고 자르지 않는다', () => {
    const l = computeLayout([1.5, 1.5, 1.5, 0.75, 0.75, 1.5], 'justified', 1200);
    for (const row of rowsOf(l.rects)) expect(row.at(-1)!.x + row.at(-1)!.w).toBe(1200);
  });
  test('justified: 마지막 줄이 540보다 높아지면 360으로 왼쪽에', () => {
    const l = computeLayout([1.5, 1.5, 1.5, 0.75], 'justified', 1200);
    const last = l.rects.at(-1)!;
    expect(last.h).toBe(360); expect(last.x).toBe(0);
  });
  test('masonry: 두 칸의 끝이 같다', () => {
    const l = computeLayout([0.75, 1.5, 1.5, 0.75, 1.5], 'masonry', 1200);
    const bottom = (x: number) => Math.max(...l.rects.filter((r) => r.x === x).map((r) => r.y + r.h));
    expect(bottom(0)).toBe(bottom(600)); expect(l.height).toBe(bottom(0));
  });
  test.each([[4, [2, 2]], [5, [3, 2]], [6, [3, 3]], [7, [3, 2, 2]], [10, [3, 3, 2, 2]]])('grid3 %i장 줄 %j', (n, rows) => {
    const l = computeLayout(Array(n).fill(1.5), 'grid3', 1200);
    expect(rowsOf(l.rects).map((r) => r.length)).toEqual(rows);
    expect(l.rects.every((r) => r.h === 400)).toBe(true);
  });
  test('inset: 바탕 1200×800, 2번은 오른쪽 아래 52, 폭 360', () => {
    const l = computeLayout([1.5, 0.75, 1.5], 'inset', 1200);
    expect(l.rects[0]).toEqual({ x: 0, y: 0, w: 1200, h: 800 });
    expect(l.rects[1]).toEqual({ x: 788, y: 268, w: 360, h: 480 });
    expect(l.rects[2]).toEqual({ x: 52, y: 508, w: 360, h: 240 });
    expect(l.height).toBe(800);
  });
  test('panorama: 1200×400 띠를 쌓는다', () => {
    expect(computeLayout([1.5, 0.75], 'panorama', 1200).rects).toEqual([{ x: 0, y: 0, w: 1200, h: 400 }, { x: 0, y: 400, w: 1200, h: 400 }]);
  });
  test.each([[4, 238], [3, 336], [2, 340], [5, 336], [7, 238]])('circles %i장 지름 %i', (n, d) => {
    const l = computeLayout(Array(n).fill(0.75), 'circles', 1200);
    expect(l.rects.every((r) => r.w === d && r.h === d + 84)).toBe(true);
  });
  test('circles 5장 = 3·2, 위 여백 24, 아래 여백 없음, 줄마다 가운데', () => {
    const l = computeLayout(Array(5).fill(0.75), 'circles', 1200);
    expect(rowsOf(l.rects).map((r) => r.length)).toEqual([3, 2]);
    expect(l.rects[0]!.y).toBe(24);
    expect(l.height).toBe(24 + 2 * (336 + 84) + 24);
    const row2 = l.rects.slice(3);
    expect(row2[0]!.x).toBe(Math.floor((1200 - (2 * 336 + 56)) / 2));
  });
  test('폭 600이면 고정 px도 반으로', () => {
    expect(computeLayout([1.5, 1.5], 'panorama', 600).rects[0]).toEqual({ x: 0, y: 0, w: 600, h: 200 });
    const c = computeLayout(Array(4).fill(0.75), 'circles', 600);
    expect(c.rects[0]!.h).toBe(c.rects[0]!.w + 42);
  });
});

describe('effectiveKind', () => {
  test.each([
    ['bigSide', 1, 'row'], ['bigCenter', 2, 'row'], ['masonry', 3, 'row'], ['grid3', 2, 'row'],
    ['inset', 1, 'column'], ['inset', 4, 'bigTop'], ['inset', 3, 'inset'], ['circles', 1, 'circles'], ['grid', 9, 'grid'],
  ])('effectiveKind(%s, %i) = %s', (k, n, want) => expect(effectiveKind(k as never, n)).toBe(want));
  test('모자라면 대신 그린 배치와 같은 칸', () => {
    expect(computeLayout([0.75, 1.5], 'bigCenter', 1200)).toEqual(computeLayout([0.75, 1.5], 'row', 1200));
  });
});
