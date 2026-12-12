import { describe, expect, test } from 'vitest';
import { computeLayout } from '../../src/core/layout';
import {
  MISSING_ASPECT, bundleGeometry, coverSize, hits, isFree, pushDown, repairBoxes, turnedAspect, zoomOf,
} from '../../src/core/place';
import { B, bundle, freeBundle, photoItem, seeded } from '../helpers/bundles';

describe('place: reading a bundle', () => {
  test('MISSING_ASPECT is 4/3; turnedAspect flips on 90 and 270', () => {
    expect(MISSING_ASPECT).toBe(4 / 3);
    expect(turnedAspect(2)).toBe(2);
    expect(turnedAspect(2, 180)).toBe(2);
    expect(turnedAspect(2, 90)).toBe(0.5);
    expect(turnedAspect(2, 270)).toBe(0.5);
  });

  test('hits: touching edges do not overlap', () => {
    expect(hits(B(0, 0, 400, 800), B(400, 0, 400, 800))).toBe(false);
    expect(hits(B(0, 0, 400, 800), B(399, 0, 400, 800))).toBe(true);
    expect(hits(B(0, 0, 400, 400), B(0, 400, 400, 400))).toBe(false);
  });

  test('pushDown moves below the lowest box it overlaps (예 9)', () =>
    expect(pushDown([B(0, 0, 600, 400)], B(300, 200, 600, 400))).toEqual(B(300, 400, 600, 400)));

  test('pushDown keeps going until clear', () =>
    expect(pushDown([B(0, 0, 600, 400), B(0, 400, 600, 100)], B(0, 200, 600, 300))).toEqual(B(0, 500, 600, 300)));

  test('repairBoxes leaves correct boxes alone', () => {
    const ok = [B(0, 0, 400, 800), B(400, 0, 400, 800), B(800, 0, 400, 800)];
    expect(repairBoxes(ok, 1200)).toEqual(ok);
  });

  test('repairBoxes rounds, clamps into the width and pushes later boxes down', () => {
    expect(repairBoxes([B(-10.4, -5, 1300.6, 0)], 1200)).toEqual([B(0, 0, 1200, 1)]);
    expect(repairBoxes([B(1000, 0, 400, 300)], 1200)).toEqual([B(800, 0, 400, 300)]);
    expect(repairBoxes([B(0, 0, 600, 400), B(300, 200, 600, 400)], 1200))
      .toEqual([B(0, 0, 600, 400), B(300, 400, 600, 400)]);
  });

  test('repairBoxes on 200 random sets: integers, inside the width, no overlap, and a second pass changes nothing', () => {
    const rnd = seeded(1);
    const v = () => -500 + rnd() * 3000;
    for (let n = 0; n < 200; n++) {
      const count = 1 + Math.floor(rnd() * 4);
      const input = Array.from({ length: count }, () => B(v(), v(), v(), v()));
      const out = repairBoxes(input, 1200);
      expect(out).toHaveLength(count);
      for (const b of out) {
        for (const k of ['x', 'y', 'w', 'h'] as const) expect(Number.isInteger(b[k])).toBe(true);
        expect(b.x).toBeGreaterThanOrEqual(0);
        expect(b.y).toBeGreaterThanOrEqual(0);
        expect(b.w).toBeGreaterThanOrEqual(1);
        expect(b.h).toBeGreaterThanOrEqual(1);
        expect(b.x + b.w).toBeLessThanOrEqual(1200);
      }
      for (let i = 0; i < count; i++) for (let j = i + 1; j < count; j++) expect(hits(out[i]!, out[j]!)).toBe(false);
      expect(repairBoxes(out, 1200)).toEqual(out);
    }
  });

  test('bundleGeometry: template and mixed bundles are computeLayout; a turned photo flips its aspect', () => {
    const t = bundle('p', [photoItem('a'), photoItem('b'), photoItem('c')], 'row');
    expect(bundleGeometry(t, [0.5, 0.5, 0.5], 1200))
      .toEqual({ height: 800, rects: [B(0, 0, 400, 800), B(400, 0, 400, 800), B(800, 0, 400, 800)] }); // 예 1
    t.items[0]!.box = B(5, 5, 10, 10); // 섞인 묶음
    expect(bundleGeometry(t, [0.5, 0.5, 0.5], 1200)).toEqual(computeLayout([0.5, 0.5, 0.5], 'row', 1200));
    const r = bundle('q', [photoItem('a', { turn: 90 }), photoItem('b')], 'row');
    expect(bundleGeometry(r, [1.5, 1.5], 1200)).toEqual(computeLayout([1 / 1.5, 1.5], 'row', 1200));
  });

  test('bundleGeometry: a free bundle is its repaired boxes and its height is the lowest bottom', () =>
    expect(bundleGeometry(freeBundle('p', { a: B(0, 0, 600, 400), b: B(300, 200, 600, 400) }), [1, 1], 1200))
      .toEqual({ height: 800, rects: [B(0, 0, 600, 400), B(300, 400, 600, 400)] }));

  test('bundleGeometry: an empty bundle is height 0', () =>
    expect(bundleGeometry(bundle('e', []), [], 1200)).toEqual({ height: 0, rects: [] }));

  test('coverSize (예 13)', () => expect(coverSize(1.5, { w: 600, h: 600 }, 2)).toEqual({ w: 1800, h: 1200 }));

  test('coverSize at zoom 1 covers the box', () => {
    expect(coverSize(2, { w: 400, h: 400 }, 1)).toEqual({ w: 800, h: 400 });
    expect(coverSize(0.5, { w: 400, h: 400 }, 1)).toEqual({ w: 400, h: 800 });
  });

  test('zoomOf: none is 1, a hand-edited value is cut to 1..4', () => {
    expect(zoomOf(photoItem('a'))).toBe(1);
    expect(zoomOf(photoItem('a', { zoom: 9 }))).toBe(4);
    expect(zoomOf(photoItem('a', { zoom: 0.5 }))).toBe(1);
    expect(zoomOf(photoItem('a', { zoom: 2.5 }))).toBe(2.5);
  });

  test('isFree needs a photo and a box on every photo', () => {
    expect(isFree(bundle('e', []))).toBe(false);
    expect(isFree(bundle('t', [photoItem('a')]))).toBe(false);
    expect(isFree(bundle('m', [photoItem('a', { box: B(0, 0, 1, 1) }), photoItem('b')]))).toBe(false);
    expect(isFree(freeBundle('f', { a: B(0, 0, 10, 10), b: B(10, 0, 10, 10) }))).toBe(true);
  });
});
