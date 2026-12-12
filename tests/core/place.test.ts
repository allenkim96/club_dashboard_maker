import { describe, expect, test } from 'vitest';
import { computeLayout } from '../../src/core/layout';
import {
  MAX_ASPECT, MAX_BUNDLE_HEIGHT, MIN_ASPECT, MIN_SIDE, MISSING_ASPECT, bundleGeometry, coverSize, fitBox, freezeRects, hits, isFree, pushDown,
  orderAfter, placeBelow, readingOrder, repairBoxes, resolvedLayout, round4, safeAspect, tidyBoxes, turnFrame, turnedAspect, turnedFocus, zoomOf,
} from '../../src/core/place';
import { cleanZoom, turnedBox } from "../../src/core/place";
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

describe('place: freezing a template bundle', () => {
  test('the limits', () => expect([MIN_SIDE, MAX_BUNDLE_HEIGHT, MIN_ASPECT, MAX_ASPECT]).toEqual([80, 20000, 0.05, 20]));

  test('safeAspect', () => expect([0, -1, NaN, Infinity, undefined, 1e9, 0.0001, 1.5].map(safeAspect)).toEqual([4/3, 4/3, 4/3, 4/3, 4/3, 20, 0.05, 1.5]));

  test('freezeRects keeps a 26px box and cuts what passes the width', () => {
    const l = computeLayout([0.1,1.5,1.5,1.5], 'row', 1200);
    expect(freezeRects(l, 1200)).toEqual([B(0,0,26,260), B(26,0,390,260), B(416,0,390,260), B(806,0,394,260)]);
    expect(freezeRects({ height: 300, rects: [B(900,0,400,300)] }, 1200)).toEqual([B(900,0,300,300)]);
  });

  test('fitBox: what a hand would not send is fixed at the edges', () => {
    const now = B(0, 0, 400, 300);
    expect(fitBox(B(900.4, -3, 400, 300), now, 1200)).toEqual(B(800, 0, 400, 300)); // 폭 밖, 음수, 소수
    expect(fitBox(B(0, 0, 30, 20), now, 1200)).toEqual(B(0, 0, 80, 80));            // 80보다 작게
    expect(fitBox(B(0, 0, 5000, 300), now, 1200)).toEqual(B(0, 0, 1200, 300));      // 폭보다 넓게
  });

  test('fitBox: a side already under 80 stays but cannot shrink', () => {
    expect(fitBox(B(0, 300, 10, 260), B(0, 0, 26, 260), 1200)).toEqual(B(0, 300, 26, 260));
    expect(fitBox(B(0, 0, 26, 10), B(0, 0, 26, 50), 1200)).toEqual(B(0, 0, 26, 50));
  });
});

describe('place: drawing a turned photo', () => {
  test('turnFrame: 90 and 270 swap the sides about the box centre; 180 is the box', () => {
    expect(turnFrame(300, 500, 90)).toEqual({ left: -100, top: 100, width: 500, height: 300 });
    expect(turnFrame(300, 500, 270)).toEqual({ left: -100, top: 100, width: 500, height: 300 });
    expect(turnFrame(500, 300, 90)).toEqual({ left: 100, top: -100, width: 300, height: 500 });
    expect(turnFrame(300, 500, 180)).toEqual({ left: 0, top: 0, width: 300, height: 500 });
    expect(turnFrame(400, 400, 90)).toEqual({ left: 0, top: 0, width: 400, height: 400 });
  });

  test('turnFrame: an odd difference takes half a px more on every side, centre kept, whole px', () => {
    const f = turnFrame(301, 500, 90); // 정확한 값: left −99.5, top 99.5, 500×301
    expect(f).toEqual({ left: -100, top: 99, width: 501, height: 302 });
    expect([f.left + f.width / 2, f.top + f.height / 2]).toEqual([301 / 2, 500 / 2]);
    expect(turnFrame(301, 500, 270)).toEqual(f);
    expect(turnFrame(301, 500, 180)).toEqual({ left: 0, top: 0, width: 301, height: 500 });
    // 가로가 더 긴 칸: 정확한 값은 left 99.5, top −99.5, 301×500
    const wide = turnFrame(500, 301, 90);
    expect(wide).toEqual({ left: 99, top: -100, width: 302, height: 501 });
    expect([wide.left + wide.width / 2, wide.top + wide.height / 2]).toEqual([500 / 2, 301 / 2]);
    expect(turnFrame(500, 301, 270)).toEqual(wide);
  });

  test('turnedFocus: the image point under the visible focus (design 8.3)', () => {
    const f = { x: 0.2, y: 0.5 };
    expect(turnedFocus(f, 90)).toEqual({ x: 0.5, y: 0.8 });
    expect(turnedFocus(f, 180)).toEqual({ x: 0.8, y: 0.5 });
    expect(turnedFocus(f, 270)).toEqual({ x: 0.5, y: 0.2 });
  });

  test('turnedFocus rounds to 4 decimals: 1 − 0.7 is exactly 0.3', () => {
    const f = { x: 0.7, y: 0.7 };
    expect(turnedFocus(f, 90)).toEqual({ x: 0.7, y: 0.3 }); // 반올림이 없으면 y 0.30000000000000004
    expect(turnedFocus(f, 270)).toEqual({ x: 0.3, y: 0.7 });
    expect(turnedFocus(f, 180)).toEqual({ x: 0.3, y: 0.3 });
    expect(round4(1 - 0.7)).toBe(0.3);
  });

  test('turnedFocus: four quarter turns return the start; 180 and 270 are two and three quarter turns', () => {
    const q = (p: { x: number; y: number }) => turnedFocus(p, 90);
    const rand = seeded(5);
    const starts = [{ x: 0.25, y: 0.625 }, { x: 0.2, y: 0.5 }, { x: 0.7, y: 0.43 }, { x: 0, y: 1 },
      ...Array.from({ length: 300 }, () => ({ x: round4(rand()), y: round4(rand()) }))]; // 소수 넷째 자리까지의 값
    for (const start of starts) {
      expect(q(q(q(q(start)))), JSON.stringify(start)).toEqual(start);
      expect(q(q(start)), JSON.stringify(start)).toEqual(turnedFocus(start, 180));
      expect(q(q(q(start))), JSON.stringify(start)).toEqual(turnedFocus(start, 270));
    }
  });
});

describe('place: placeBelow, readingOrder, resolvedLayout', () => {
  test('placeBelow (예 10)', () => {
    expect(placeBelow([B(0,0,400,600)], [1.5], 1200)).toEqual([B(0,600,1200,800)]);
    expect(placeBelow([B(0,0,400,600)], [0.75], 1200)).toEqual([B(0,600,600,800)]);
  });

  test('placeBelow starts at the lowest bottom edge of the existing boxes', () => {
    // 가장 아래 끝은 700이므로 새 칸의 y는 700이다
    expect(placeBelow([B(0,0,400,300), B(600,200,400,500)], [1.5], 1200)).toEqual([B(0,700,1200,800)]);
  });

  test('readingOrder (예 12, 12-2)', () => {
    expect(readingOrder([B(0,5,400,300), B(600,0,400,300), B(0,400,400,300)])).toEqual([0,1,2]);
    expect(readingOrder(computeLayout([0.75,1.5,0.75], 'bigTop', 1200).rects)).toEqual([1,0,2]);
  });

  test('readingOrder terminates on a zero-height, negative-height or NaN box', () => {
    expect(readingOrder([B(0,0,400,0), B(600,0,400,300)]).sort()).toEqual([0,1]);
    expect(readingOrder([B(0,0,400,-5), B(600,0,400,300)]).sort()).toEqual([0,1]);
    expect(readingOrder([B(0,NaN,400,300), B(600,0,400,300), B(0,400,400,300)]).sort()).toEqual([0,1,2]);
  });

  test('resolvedLayout uses the turned aspects', () => {
    const one = bundle('p', [photoItem('a')], 'auto');
    expect(resolvedLayout(one, [1.5])).toBe('row');
    const turned = bundle('p', [photoItem('a', { turn: 90 })], 'auto');
    expect(resolvedLayout(turned, [1.5])).toBe('half');
    expect(resolvedLayout(bundle('p', [photoItem('a')], 'grid'), [1.5])).toBe('grid');
  });
});

describe('place: tidy and reorder', () => {
  test('tidyBoxes pulls up, then left (예 11)', () =>
    expect(tidyBoxes([B(0,0,400,300), B(600,100,400,300), B(0,500,400,300)], 1200)).toEqual([B(0,0,400,300), B(400,0,400,300), B(0,300,400,300)]));

  test('tidyBoxes on 200 random repaired sets: no overlap, same sizes, nothing moves down or right, a second pass changes nothing', () => {
    const rnd = seeded(2);
    for (let n = 0; n < 200; n++) {
      const count = 1 + Math.floor(rnd() * 4);
      const raw = Array.from({ length: count }, () => B(Math.floor(rnd() * 1100), Math.floor(rnd() * 1500), 80 + Math.floor(rnd() * 500), 80 + Math.floor(rnd() * 500)));
      const boxes = repairBoxes(raw, 1200);
      const out = tidyBoxes(boxes, 1200);
      expect(out).toHaveLength(boxes.length);
      out.forEach((o, i) => {
        expect([o.w, o.h]).toEqual([boxes[i]!.w, boxes[i]!.h]);
        expect(o.x).toBeLessThanOrEqual(boxes[i]!.x);
        expect(o.y).toBeLessThanOrEqual(boxes[i]!.y);
        expect(o.x).toBeGreaterThanOrEqual(0);
        expect(o.y).toBeGreaterThanOrEqual(0);
        out.forEach((p, j) => { if (j > i) expect(hits(o, p)).toBe(false); });
      });
      expect(tidyBoxes(out, 1200)).toEqual(out);
    }
  });

  test('orderAfter in 큰 사진+아래 (설계 6.5의 세 예)', () => {
    const b = bundle('p', [photoItem('P1'), photoItem('L2'), photoItem('P3')], 'bigTop');
    const asp = [0.75, 1.5, 0.75];
    expect(orderAfter(b, asp, 1200, 'P1', 0)).toBeNull();
    expect(orderAfter(b, asp, 1200, 'L2', 1)).toBeNull();
    expect(orderAfter(b, asp, 1200, 'P3', 1)).toEqual(['L2', 'P3', 'P1']);
  });

  test('orderAfter in a free bundle: reading order, clamped to, null when nothing changes', () => {
    const b = freeBundle('p', { a: B(400,0,400,300), b: B(0,0,400,300), c: B(0,300,400,300) });
    expect(orderAfter(b, [1, 1, 1], 1200, 'c', 0)).toEqual(['c', 'b', 'a']);
    expect(orderAfter(b, [1, 1, 1], 1200, 'b', 99)).toEqual(['a', 'c', 'b']);
    expect(orderAfter(b, [1, 1, 1], 1200, 'a', 1)).toBeNull();
    expect(orderAfter(b, [1, 1, 1], 1200, 'c', 2)).toBeNull();
    expect(orderAfter(b, [1, 1, 1], 1200, 'a', -5)).toEqual(['a', 'b', 'c']);
  });
});

describe('place: zoom and turn of a box', () => {
  test('cleanZoom', () => expect([1, 0.2, 9, 2.348, 1.004, 1.006].map(cleanZoom)).toEqual([undefined, undefined, 4, 2.35, undefined, 1.01]));
  test('cleanZoom drops a value that is not a number', () => expect([NaN, Infinity].map(cleanZoom)).toEqual([undefined, 4]));
  test('turnedBox (설계 6.9)', () => expect(turnedBox(B(400,100,300,500))).toEqual(B(300,200,500,300)));
  test('turnedBox rounds a half pixel', () => expect(turnedBox(B(10,10,101,100))).toEqual(B(11,10,100,101)));
});
