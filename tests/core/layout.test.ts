import { describe, expect, test } from 'vitest';
import { computeLayout, pickLayout } from '../../src/core/layout';

describe('pickLayout', () => {
  test.each([[[1.5], 'row'], [[0.56], 'half'], [[1.5, 1.5], 'column'], [[0.56, 0.56], 'row'], [[0.56, 1.5], 'row'],
    [[0.56, 0.56, 0.56], 'row'], [[1.5, 1.5, 0.56], 'bigTop'], [[0.56, 0.56, 0.56, 0.56], 'row'], [[1.5, 1.5, 1.5, 0.56], 'grid']])(
    'pickLayout %j → %s', (a, k) => expect(pickLayout(a as number[])).toBe(k));
});

describe('computeLayout', () => {
  test('row fills width with equal heights, no gaps', () => {
    const { height, rects } = computeLayout([0.5, 0.5, 0.5], 'row', 1200);
    expect(rects.map(r => r.w)).toEqual([400, 400, 400]); expect(height).toBe(800);
    expect(rects[1].x).toBe(400);
  });
  test('row is capped and left aligned', () => {
    const { height, rects } = computeLayout([0.5, 0.5], 'row', 1200);
    expect(height).toBe(1080); expect(rects[0].x).toBe(0); expect(rects[1].x + rects[1].w).toBe(1080);
  });
  test('uncapped row ends exactly at width', () => {
    const { rects } = computeLayout([0.56, 0.75, 1.33], 'row', 1200);
    const last = rects[rects.length - 1];
    expect(last.x + last.w).toBe(1200);
  });
  test('half uses half width', () => expect(computeLayout([0.5], 'half', 1200)).toEqual({ height: 1200, rects: [{ x: 0, y: 0, w: 600, h: 1200 }] }));
  test('column stacks', () => {
    const { height, rects } = computeLayout([2, 2], 'column', 1200);
    expect(height).toBe(1200);
    expect(rects).toEqual([{ x: 0, y: 0, w: 1200, h: 600 }, { x: 0, y: 600, w: 1200, h: 600 }]);
  });
  test('bigTop puts first landscape on top', () => {
    const { rects } = computeLayout([0.5, 2, 2], 'bigTop', 1200);
    expect(rects[1]).toEqual({ x: 0, y: 0, w: 1200, h: 600 }); expect(rects[0].y).toBe(600);
  });
  test('bigTop falls back to first photo when none is landscape', () => {
    const { rects } = computeLayout([0.5, 0.5, 0.5], 'bigTop', 1200);
    expect(rects[0].y).toBe(0); expect(rects[1].y).toBe(rects[0].h);
  });
  test('grid has 2 equal columns and leaves odd cell empty', () => {
    const { height, rects } = computeLayout([1.5, 1.5, 1.5], 'grid', 1200);
    expect(rects).toEqual([{ x: 0, y: 0, w: 600, h: 400 }, { x: 600, y: 0, w: 600, h: 400 }, { x: 0, y: 400, w: 600, h: 400 }]);
    expect(height).toBe(800);
  });
  test('grid cell aspect is the mean aspect', () => {
    const { rects } = computeLayout([1, 2], 'grid', 1200);
    expect(rects[0].h).toBe(400);
  });
  test('auto equals pickLayout', () => expect(computeLayout([1.5], 'auto', 1200)).toEqual(computeLayout([1.5], 'row', 1200)));
  test('rects are whole pixels', () => {
    for (const kind of ['row', 'column', 'bigTop', 'grid', 'half'] as const) {
      const { height, rects } = computeLayout([0.56, 0.75, 1.33], kind, 1201);
      expect(Number.isInteger(height)).toBe(true);
      rects.forEach(r => [r.x, r.y, r.w, r.h].forEach(v => expect(Number.isInteger(v)).toBe(true)));
    }
  });
  test('empty input has no height', () => expect(computeLayout([], 'auto', 1200)).toEqual({ height: 0, rects: [] }));
});
