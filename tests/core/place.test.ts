import { describe, expect, test } from 'vitest';
import { computeLayout } from '../../src/core/layout';
import {
  MAX_ASPECT, MAX_BUNDLE_HEIGHT, MIN_ASPECT, MIN_SIDE, MISSING_ASPECT, bundleGeometry, coverSize, fitBox, freezeRects, hits, isFree, pushDown,
  orderAfter, placeBelow, readingOrder, repairBoxes, resolvedLayout, round4, safeAspect, tidyBoxes, turnFrame, turnedAspect, turnedFocus, zoomOf,
} from '../../src/core/place';
import { cleanZoom, turnedBox } from "../../src/core/place";
import { cropDrag, cropNudge, cropZoom, focusAfterDrag, focusAfterZoom } from '../../src/core/place';
import { bundleBottom, bundleBoxes, guidesOn, moveStep, snapMove } from '../../src/core/place';
import { pullEdges, resizeLead, resizeLimits, resizeStep, snapResize, type Handle } from '../../src/core/place';
import { stuckReason } from '../../src/core/place';
import { heightLimit, sameBox } from '../../src/core/place';
import { applyCommand } from '../../src/core/commands';
import { B, boxesOf, bundle, freeBundle, ids, photoItem, seeded, storyOf } from '../helpers/bundles';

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

  test('resolvedLayout은 모자라거나 넘치면 실제로 그려지는 배치를 돌려준다', () => {
    const four = bundle('p', ['a', 'b', 'c', 'd'].map((k) => photoItem(k)), 'inset');
    expect(resolvedLayout(four, [1.5, 1.5, 1.5, 1.5])).toBe('bigTop');
    const three = bundle('p', ['a', 'b', 'c'].map((k) => photoItem(k)), 'inset');
    expect(resolvedLayout(three, [1.5, 1.5, 1.5])).toBe('inset');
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

describe('place: moving a photo inside its bundle (설계 7.3)', () => {
  const A = B(0,0,400,800), C = B(800,0,400,800);
  test('moveStep: blocked one way, sliding the other (예 2)', () => {
    expect(moveStep([A, C], B(400,0,400,800), { x: 430, y: 0 }, 1200)).toEqual(B(400,0,400,800));
    expect(moveStep([A, C], B(400,0,400,800), { x: 430, y: 300 }, 1200)).toEqual(B(400,300,400,800));
  });

  test('moveStep: a fast drag still ends flush (예 3); a free place beyond is taken (예 4)', () => {
    expect(moveStep([B(700,0,300,300)], B(100,0,200,200), { x: 600, y: 0 }, 1200)).toEqual(B(500,0,200,200));
    expect(moveStep([B(300,0,100,300)], B(50,0,200,200), { x: 450, y: 0 }, 1200)).toEqual(B(450,0,200,200));
  });

  test('moveStep: maxY stops the top edge', () => expect(moveStep([], B(0,0,400,300), { x: 0, y: 900 }, 1200, { maxY: 800 })).toEqual(B(0,800,400,300)));

  test('moveStep: without maxY the top edge stops where the bundle would pass 20000', () => {
    expect(moveStep([], B(0,0,400,300), { x: 0, y: 50000 }, 1200)).toEqual(B(0, MAX_BUNDLE_HEIGHT - 300, 400, 300));
    // 이미 그보다 아래에 있는 칸은 거기까지는 간다
    expect(moveStep([], B(0,19900,400,300), { x: 0, y: 50000 }, 1200)).toEqual(B(0,19900,400,300));
  });

  test('moveStep: blocked going down at the old place, then free beyond the neighbour: it slides along and goes on', () => {
    // C 옆에서 오른쪽은 막혔다. 아래로 C를 지나면 오른쪽도 열린다: 한 걸음에 끝까지 간다(같은 want로 다시 걸어도 그대로다)
    expect(moveStep([C], B(400,0,400,800), { x: 600, y: 900 }, 1200)).toEqual(B(600,900,400,800));
  });

  test('moveStep on 300 random cases: inside the width, no overlap, and stepping again with the same want changes nothing', () => {
    const rnd = seeded(3);
    const int = (lo: number, hi: number) => lo + Math.floor(rnd() * (hi - lo));
    let free = 0;
    for (let n = 0; n < 300; n++) {
      const count = int(0, 5);
      // 마지막 칸이 끄는 사진이다. repairBoxes를 지나 서로 겹치지 않는다
      const all = repairBoxes(Array.from({ length: count + 1 }, () => B(int(0, 1100), int(0, 1500), int(40, 700), int(40, 700))), 1200);
      const current = all[count]!;
      const others = all.slice(0, count);
      const want = { x: -400 + rnd() * 2000, y: -400 + rnd() * 3000 };
      const opts = rnd() < 0.5 ? { maxY: current.y + int(0, 1200) } : undefined;
      const out = moveStep(others, current, want, 1200, opts);
      const seen = JSON.stringify({ others, current, want, opts, out });
      for (const k of ['x', 'y'] as const) expect(Number.isInteger(out[k]), seen).toBe(true);
      expect([out.w, out.h], seen).toEqual([current.w, current.h]);
      expect(out.x, seen).toBeGreaterThanOrEqual(0);
      expect(out.x + out.w, seen).toBeLessThanOrEqual(1200);
      expect(out.y, seen).toBeGreaterThanOrEqual(0);
      if (opts) expect(out.y, seen).toBeLessThanOrEqual(opts.maxY);
      for (const o of others) expect(hits(o, out), seen).toBe(false);
      expect(moveStep(others, out, want, 1200, opts), seen).toEqual(out);
      // 바라는 자리(폭과 maxY 안으로 자른 것)와, 가로를 먼저 해 보는 자리(지금 y에서 바라는 x)가 모두 비어 있으면 그리로 간다(설계 7.3의 2, 3)
      const maxY = opts?.maxY ?? Math.max(MAX_BUNDLE_HEIGHT - current.h, current.y);
      const target = { ...current, x: Math.min(1200 - current.w, Math.max(0, Math.round(want.x))), y: Math.max(0, Math.min(maxY, Math.round(want.y))) };
      const clear = (b: typeof current) => !others.some((o) => hits(o, b));
      if (clear({ ...current, x: target.x }) && clear(target)) {
        free++;
        expect(out, seen).toEqual(target);
      }
    }
    expect(free).toBeGreaterThan(30); // 빈 자리로 가는 경우도 충분히 보았다
  });
});

describe('place: snapping while moving (설계 7.5)', () => {
  test('snapMove (예 8)', () => {
    const o = [B(0,0,300,300)];
    expect(snapMove(o, B(297,400,200,200), 1200, 6)).toEqual({ box: B(300,400,200,200), guides: { x: 300, y: null } });
    expect(snapMove(o, B(293,400,200,200), 1200, 6).guides.x).toBeNull();
  });

  test('snapMove: the nearest of left, right and centre wins; never out of the width; the centre only to the middle of the bundle', () => {
    expect(snapMove([], B(497,50,200,200), 1200, 6)).toEqual({ box: B(500,50,200,200), guides: { x: 600, y: null } });   // 가운데가 600에
    expect(snapMove([], B(597,50,200,200), 1200, 6).box.x).toBe(600);                                                    // 왼쪽 가장자리가 600에
    expect(snapMove([], B(1003,300,200,200), 1200, 6).box.x).toBe(1000);                                                 // 오른쪽 가장자리가 1200에
    expect(snapMove([B(900,0,200,100)], B(1097,300,200,200), 1200, 6).box.x).toBe(1097);                                 // 왼쪽이 1100에 붙으면 폭 밖: 붙지 않는다
    // 설계 7.5를 따른다. 계획(Task 14)의 이 줄은 guides.x를 null로 적어 설계와 다르다: 이 칸의 오른쪽 가장자리(500 + 100)는
    // 묶음 가운데 600에 이미 있고(거리 0), 묶음 가운데는 가장자리에게도 붙는 곳이다(설계 7.5의 표, 위 둘째 줄). 그래서 세로 선도 함께 선다
    expect(snapMove([B(0,300,100,100)], B(500,297,100,100), 1200, 6)).toEqual({ box: B(500,300,100,100), guides: { x: 600, y: 300 } });
    // 가로로 붙을 곳이 없는 자리(계획의 줄이 보려던 것): 위·아래가 같은 거리면 위가 붙는다
    expect(snapMove([B(0,300,100,100)], B(520,297,100,100), 1200, 6)).toEqual({ box: B(520,300,100,100), guides: { x: null, y: 300 } });
  });

  test('snapMove: the centre of the photo snaps only to the middle, never to another photo\'s edge; ties go left, right, centre', () => {
    // 가운데 397은 다른 사진의 가장자리 400과 3 떨어져 있지만 붙지 않는다
    expect(snapMove([B(400,0,100,100)], B(347,300,100,100), 1200, 6).guides.x).toBeNull();
    // 왼쪽(297 → 300)과 오른쪽(503 → 500)이 같은 거리: 왼쪽
    expect(snapMove([B(0,0,300,100), B(500,0,300,100)], B(297,300,206,100), 1200, 6)).toEqual({ box: B(300,300,206,100), guides: { x: 300, y: null } });
    // 오른쪽(1197 → 1200, 3)과 가운데(603 → 600, 3)가 같은 거리: 오른쪽. 왼쪽 9는 0에서 9 떨어져 붙지 않는다
    expect(snapMove([], B(9,300,1188,100), 1200, 6)).toEqual({ box: B(12,300,1188,100), guides: { x: 1200, y: null } });
  });

  test('snapMove: a top or bottom edge snaps to 0 and to the other photos\' top and bottom, never above the bundle', () => {
    const o = [B(0,0,300,300)];
    expect(snapMove(o, B(700,296,100,100), 1200, 6)).toEqual({ box: B(700,300,100,100), guides: { x: null, y: 300 } }); // 위 끝이 아래 끝 300에
    expect(snapMove(o, B(700,197,100,100), 1200, 6)).toEqual({ box: B(700,200,100,100), guides: { x: null, y: 300 } }); // 아래 끝이 300에
    expect(snapMove(o, B(700,4,100,100), 1200, 6)).toEqual({ box: B(700,0,100,100), guides: { x: null, y: 0 } });       // 위 끝이 묶음 위 0에
    // 아래 끝이 0에 붙으면 묶음 위로 나간다: 붙지 않는다
    expect(snapMove(o, B(700,-97,100,100), 1200, 6)).toEqual({ box: B(700,-97,100,100), guides: { x: null, y: null } });
  });

  test('guidesOn keeps a line only while an edge (or the centre on the middle) is on it', () => {
    const g = { x: 300, y: 400 };
    expect(guidesOn(B(300,400,200,200), g, 1200)).toEqual(g);                     // 왼쪽, 위
    expect(guidesOn(B(100,200,200,200), g, 1200)).toEqual(g);                     // 오른쪽, 아래
    expect(guidesOn(B(301,401,200,200), g, 1200)).toEqual({ x: null, y: null });  // 막혀 다른 자리에서 멈췄다
    expect(guidesOn(B(500,0,201,100), { x: 600, y: null }, 1200)).toEqual({ x: 600, y: null }); // 홀수 폭의 가운데(600.5)
    expect(guidesOn(B(250,0,100,100), { x: 300, y: null }, 1200)).toEqual({ x: null, y: null }); // 가운데는 묶음 가운데에만
  });
});

describe('place: resizing a photo (설계 7.4, 7.5)', () => {
  const M = { min: { w: 80, h: 80 }, maxBottom: 20000 };
  test('resizeLimits: a side may not go under min(80, its start), the bottom under max(20000, the bundle bottom) (설계 7.4)', () => {
    expect(resizeLimits(B(0, 0, 400, 300), [B(0, 0, 400, 300), B(600, 0, 600, 800)])).toEqual({ min: { w: 80, h: 80 }, maxBottom: MAX_BUNDLE_HEIGHT });
    // 이미 80보다 작은 변은 그 길이가 한계다(줄일 수는 없고 늘릴 수는 있다)
    expect(resizeLimits(B(0, 0, 50, 300), [B(0, 0, 50, 300)])).toEqual({ min: { w: 50, h: 80 }, maxBottom: MAX_BUNDLE_HEIGHT });
    expect(resizeLimits(B(0, 0, 400, 60), [B(0, 0, 400, 60)]).min).toEqual({ w: 80, h: 60 });
    // 20,000px보다 긴 묶음은 지금 높이까지
    expect(resizeLimits(B(0, 0, 400, 300), [B(0, 0, 400, 300), B(0, 25000, 100, 300)]).maxBottom).toBe(25300);
    expect(MIN_SIDE).toBe(80);
  });
  test('resizeStep: an edge handle stops flush at a neighbour (예 5)', () =>
    expect(resizeStep([B(600,0,600,800)], B(0,0,400,800), 'e', B(0,0,650,800), 1200, M)).toEqual(B(0,0,600,800)));
  test('resizeStep: the smallest side (예 6)', () => expect(resizeStep([], B(0,0,400,300), 'e', B(0,0,30,300), 1200, M)).toEqual(B(0,0,80,300)));
  test('resizeStep: Shift on a corner keeps the ratio with floor (예 7)', () =>
    expect(resizeStep([B(600,0,600,800)], B(0,0,400,300), 'se', B(0,0,800,300), 1200, { ...M, keepRatio: 4 / 3 })).toEqual(B(0,0,600,450)));
  test('resizeStep: the opposite edge never moves; an edge handle ignores the other axis of want', () => {
    expect(resizeStep([], B(400,300,400,300), 'nw', B(350,250,450,350), 1200, M)).toEqual(B(350,250,450,350));
    expect(resizeStep([], B(0,0,400,300), 's', B(50,50,900,500), 1200, M)).toEqual(B(0,0,400,550));   // 's'는 want의 아래 가장자리 50 + 500만 읽는다
  });
  test('resizeStep: a side that starts under 80 may stay but not shrink', () =>
    expect(resizeStep([], B(0,0,26,260), 'e', B(0,0,10,260), 1200, { min: { w: 26, h: 80 }, maxBottom: 20000 })).toEqual(B(0,0,26,260)));

  test('resizeStep: the limits are 0, the width and maxBottom', () => {
    expect(resizeStep([], B(100,100,400,300), 'nw', B(-50,-40,700,500), 1200, M)).toEqual(B(0,0,500,400));
    expect(resizeStep([], B(1000,0,100,100), 'e', B(1000,0,900,100), 1200, M)).toEqual(B(1000,0,200,100));
    expect(resizeStep([], B(0,19800,100,100), 's', B(0,19800,100,900), 1200, M)).toEqual(B(0,19800,100,200));
    // 이미 20000보다 긴 묶음(얼린 템플릿)에서는 시작할 때의 묶음 높이까지(maxBottom을 부르는 쪽이 정한다)
    expect(resizeStep([], B(0,25000,100,100), 's', B(0,25000,100,900), 1200, { ...M, maxBottom: 25300 })).toEqual(B(0,25000,100,300));
  });

  test('resizeStep with keepRatio: the axis the pointer went further on leads; the box keeps the opposite corner', () => {
    // 높이가 이끈다(150 / 300 > 20 / 400): W = 450 × 4/3 = 600
    expect(resizeStep([], B(0,0,400,300), 'se', B(0,0,420,450), 1200, { ...M, keepRatio: 4 / 3 })).toEqual(B(0,0,600,450));
    // 왼쪽 위를 끌면 오른쪽 아래 모서리가 그대로다
    expect(resizeStep([], B(400,300,400,300), 'nw', B(200,300,600,300), 1200, { ...M, keepRatio: 4 / 3 })).toEqual(B(200,150,600,450));
    // 이끄는 쪽은 start와 견준다(current가 아니라): 시작 400×300에서 폭은 +100(0.25), 높이는 +30(0.1) → 폭이 이끈다
    expect(resizeStep([], B(0,0,480,360), 'se', B(0,0,500,330), 1200, { ...M, keepRatio: 4 / 3, start: B(0,0,400,300) })).toEqual(B(0,0,500,375));
    // 위의 한계(0)에 닿으면 그 안의 가장 큰 칸: 534 × 3/4 = 400.5 → 400(내림), 535는 401이라 넘는다
    expect(resizeStep([], B(400,100,400,300), 'ne', B(400,100,800,300), 1200, { ...M, keepRatio: 4 / 3 })).toEqual(B(400,0,534,400));
    // Shift는 변 손잡이에서는 아무 일도 하지 않는다
    expect(resizeStep([], B(0,0,400,300), 'e', B(0,0,600,300), 1200, { ...M, keepRatio: 4 / 3 })).toEqual(B(0,0,600,300));
  });

  test('resizeStep with keepRatio: shrinking past the smallest side stops at the smallest box that keeps the ratio', () => {
    // 설계 9.9 "크기를 80px 아래로 줄이려 한다 → 손잡이가 더 가지 않는다"와 7.4의 예 6(가장자리를 80에서 멈춘다)처럼, 바라는 W가 min을 채우는 가장
    // 작은 W보다 작으면 그 W에서 멈춘다(설계 7.4의 3은 "바라는 W 이하"의 칸만 말한다. 그대로 읽으면 current에 남아 빠르게 끈 손잡이가 min 앞에서 선다)
    expect(resizeStep([], B(0,0,400,300), 'se', B(0,0,10,10), 1200, { ...M, keepRatio: 4 / 3 })).toEqual(B(0,0,107,80));
    // 왼쪽 위를 끌어도 같다: 오른쪽 아래 모서리(460, 360)에 붙은 107×80
    expect(resizeStep([B(0,0,50,50)], B(60,60,400,300), 'nw', B(400,300,60,60), 1200, { ...M, keepRatio: 4 / 3 })).toEqual(B(353,280,107,80));
    // 그 가장 작은 칸도 놓을 수 없으면(지금 칸보다 넓어 이웃에 겹친다) current 그대로다
    expect(resizeStep([B(100,0,50,50)], B(0,0,90,300), 'se', B(0,0,10,10), 1200, { ...M, keepRatio: 4 / 3, start: B(0,0,400,300) })).toEqual(B(0,0,90,300));
  });

  test('pullEdges moves only the edges the handle owns; resizeLead is the axis the pointer went further on (a tie goes to the width)', () => {
    const s = B(100,100,400,300);
    expect(pullEdges(s, 'e', 50, 70)).toEqual(B(100,100,450,300));
    expect(pullEdges(s, 's', 50, 70)).toEqual(B(100,100,400,370));
    expect(pullEdges(s, 'nw', -20, -10)).toEqual(B(80,90,420,310));
    expect(pullEdges(s, 'sw', 30, 30)).toEqual(B(130,100,370,330));
    expect(resizeLead(s, 'se', pullEdges(s, 'se', 40, 20))).toBe('x');
    expect(resizeLead(s, 'se', pullEdges(s, 'se', 40, 30))).toBe('x'); // 0.1과 0.1: 폭
    expect(resizeLead(s, 'se', pullEdges(s, 'se', 40, 31))).toBe('y');
    expect(resizeLead(s, 'nw', pullEdges(s, 'nw', 0, -60))).toBe('y');
  });

  test('resizeStep on 300 random cases, with and without keepRatio: inside the limits, at least min, no overlap, idempotent', () => {
    const rnd = seeded(4);
    const int = (lo: number, hi: number) => lo + Math.floor(rnd() * (hi - lo));
    const handles: Handle[] = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'];
    let free = 0;
    let kept = 0;
    for (let n = 0; n < 300; n++) {
      const count = int(0, 5);
      // 마지막 칸이 크기를 바꾸는 사진이다. repairBoxes를 지나 서로 겹치지 않는다. 80보다 작은 변도 나온다
      const all = repairBoxes(Array.from({ length: count + 1 }, () => B(int(0, 1100), int(0, 1500), int(20, 700), int(20, 700))), 1200);
      const current = all[count]!;
      const others = all.slice(0, count);
      const handle = handles[int(0, 8)]!;
      const want = pullEdges(current, handle, -800 + rnd() * 1600, -800 + rnd() * 1600);
      const keepRatio = rnd() < 0.5 ? current.w / current.h : undefined;
      const opts = { min: { w: Math.min(MIN_SIDE, current.w), h: Math.min(MIN_SIDE, current.h) }, maxBottom: Math.max(MAX_BUNDLE_HEIGHT, bundleBottom(all)), keepRatio, start: current };
      const out = resizeStep(others, current, handle, want, 1200, opts);
      const seen = JSON.stringify({ others, current, handle, want, opts, out });
      for (const k of ['x', 'y', 'w', 'h'] as const) expect(Number.isInteger(out[k]), seen).toBe(true);
      expect(out.x, seen).toBeGreaterThanOrEqual(0);
      expect(out.x + out.w, seen).toBeLessThanOrEqual(1200);
      expect(out.y, seen).toBeGreaterThanOrEqual(0);
      expect(out.y + out.h, seen).toBeLessThanOrEqual(opts.maxBottom);
      expect(out.w, seen).toBeGreaterThanOrEqual(opts.min.w);
      expect(out.h, seen).toBeGreaterThanOrEqual(opts.min.h);
      for (const o of others) expect(hits(o, out), seen).toBe(false);
      // 맡지 않은 가장자리(맞은편)는 움직이지 않는다
      if (!handle.includes('w')) expect(out.x, seen).toBe(current.x);
      if (!handle.includes('e')) expect(out.x + out.w, seen).toBe(current.x + current.w);
      if (!handle.includes('n')) expect(out.y, seen).toBe(current.y);
      if (!handle.includes('s')) expect(out.y + out.h, seen).toBe(current.y + current.h);
      expect(resizeStep(others, out, handle, want, 1200, opts), seen).toEqual(out);
      if (keepRatio !== undefined && handle.length === 2) {
        // 비율: 바뀐 칸은 h = floor(w / keepRatio)
        if (out.w !== current.w || out.h !== current.h) {
          kept++;
          expect(out.h, seen).toBe(Math.floor(out.w / keepRatio + 1e-9));
        }
        continue;
      }
      // 비율 없이: 가장자리를 한계와 min 안으로 자른 칸과, 가로를 먼저 옮긴 칸이 모두 비어 있으면 그리로 간다(설계 7.4)
      const r0 = current.x + current.w;
      const b0 = current.y + current.h;
      const l = handle.includes('w') ? Math.min(r0 - opts.min.w, Math.max(0, Math.round(want.x))) : current.x;
      const r = handle.includes('e') ? Math.min(1200, Math.max(current.x + opts.min.w, Math.round(want.x + want.w))) : r0;
      const t = handle.includes('n') ? Math.min(b0 - opts.min.h, Math.max(0, Math.round(want.y))) : current.y;
      const b = handle.includes('s') ? Math.min(opts.maxBottom, Math.max(current.y + opts.min.h, Math.round(want.y + want.h))) : b0;
      const clear = (box: typeof current) => !others.some((o) => hits(o, box));
      const target = B(l, t, r - l, b - t);
      if (clear(B(l, current.y, r - l, current.h)) && clear(target)) {
        free++;
        expect(out, seen).toEqual(target);
      }
    }
    expect(free).toBeGreaterThan(30); // 빈 자리로 가는 경우도 충분히 보았다
    expect(kept).toBeGreaterThan(30); // 비율을 지켜 바뀐 경우도
  });

  test('snapResize: only the moving edge snaps, the bundle centre counts (예 8-2), and never below min', () => {
    expect(snapResize([], B(0,0,596,300), 'e', 1200, 6, { w: 80, h: 80 })).toEqual({ box: B(0,0,600,300), guides: { x: 600, y: null } });
    expect(snapResize([B(0,400,82,100)], B(0,0,84,300), 'e', 1200, 6, { w: 84, h: 80 }).box.w).toBe(84);     // 82에 붙으면 min보다 짧다
    expect(snapResize([], B(0,0,596,297), 'se', 1200, 6, { w: 80, h: 80 }, 'y').box).toEqual(B(0,0,596,297)); // 이끄는 쪽이 세로면 가로는 붙지 않는다
  });

  test('snapResize: a left or top edge snaps to the other photos\' edges; the fixed edges stay', () => {
    expect(snapResize([B(0,0,300,300)], B(304,303,200,200), 'nw', 1200, 6, { w: 80, h: 80 })).toEqual({ box: B(300,300,204,203), guides: { x: 300, y: 300 } });
    // 가로가 이끌면 위 가장자리는 붙지 않는다
    expect(snapResize([B(0,0,300,300)], B(304,303,200,200), 'nw', 1200, 6, { w: 80, h: 80 }, 'x')).toEqual({ box: B(300,303,204,200), guides: { x: 300, y: null } });
    // 변 손잡이 'n'은 가로를 보지 않는다: 왼쪽 304는 그대로
    expect(snapResize([B(0,0,300,300)], B(304,296,200,200), 'n', 1200, 6, { w: 80, h: 80 })).toEqual({ box: B(304,300,200,196), guides: { x: null, y: 300 } });
  });
});

describe('place: the boxes a drag starts from', () => {
  test('bundleBoxes is what setItemBox freezes: the other photos keep exactly these boxes', () => {
    // 비율 30은 명령이 20으로 자른다(safeAspect). 돌린 사진은 돌린 비율로.
    // 명령의 aspects는 id로 적힌 값이다: 적힌 순서(c, a, b)가 items 순서와 달라도 items 순서로 짝지어 얼린다
    const block = bundle('p', [photoItem('a'), photoItem('b', { turn: 90 }), photoItem('c')], 'auto');
    const asp = { c: 0.75, a: 30, b: 1.5 };
    const s = storyOf(block);
    const boxes = bundleBoxes(block, [30, 1.5, 0.75], 1200);
    const after = applyCommand(s, { type: 'setItemBox', blockId: 'p', itemId: 'b', box: { ...boxes[1]!, y: boxes[1]!.y + 5000 }, aspects: asp }, ids());
    expect(boxesOf(after, 'p').a).toEqual(boxes[0]);
    expect(boxesOf(after, 'p').c).toEqual(boxes[2]);
    expect(boxes).toEqual(freezeRects(computeLayout([20, 1 / 1.5, 0.75], 'auto', 1200), 1200));
  });

  test('bundleBottom is the lowest bottom edge of the boxes, 0 with none', () => {
    expect(bundleBottom([B(0,0,400,800), B(400,300,400,800), B(800,0,400,200)])).toBe(1100);
    expect(bundleBottom([B(0,500,100,100)])).toBe(600);
    expect(bundleBottom([])).toBe(0);
  });

  test('bundleBoxes of a free bundle is its repaired boxes', () =>
    expect(bundleBoxes(freeBundle('p', { a: B(0,0,600,400), b: B(300,200,600,400) }), [1, 1], 1200)).toEqual([B(0,0,600,400), B(300,400,600,400)]));
});

describe('place: the crop arithmetic (설계 7.10)', () => {
  test('focusAfterDrag with zoom: the overflow grows with the zoom', () => {
    expect(focusAfterDrag({ x: 0.5, y: 0.5 }, -61, 40, 600, 633, 4 / 3)).toEqual({ x: 0.75, y: 0.5 });       // 지금의 값 그대로(zoom 1)
    expect(focusAfterDrag({ x: 0.5, y: 0.5 }, -120, -60, 600, 600, 1.5, 2)).toEqual({ x: 0.6, y: 0.6 });    // 넘침 1200, 600
  });

  test('focusAfterZoom keeps the point under the pointer', () => {
    // 칸 600×600, 비율 1.5, focus 0.5/0.5, zoom 1 → 2, p (0, 300): 그림의 왼쪽 1/6 지점이 x = 0에 남는다
    expect(focusAfterZoom({ x: 0.5, y: 0.5 }, 1, 2, { x: 0, y: 300 }, 600, 600, 1.5)).toEqual({ x: 0.25, y: 0.5 });
    // 1배로 돌아가면 넘치지 않는 세로는 그대로 둔다
    expect(focusAfterZoom({ x: 0.25, y: 0.3 }, 2, 1, { x: 300, y: 300 }, 600, 600, 1.5).y).toBe(0.3);
  });

  test('cropDrag without a turn is focusAfterDrag', () => {
    expect(cropDrag({ x: 0.5, y: 0.5 }, -120, -60, 600, 600, 1.5, 2)).toEqual({ x: 0.6, y: 0.6 });
  });

  test('cropDrag on a turned photo moves what is seen the way the pointer goes', () => {
    // 칸 600×400, 돌리기 전 비율 1.5를 90도: 보이는 그림은 세로(600×900)라 세로로만 500px 넘친다.
    // 위로 100px 끌면 아래가 더 보인다(focus.y +0.2). 넘치지 않는 가로는 그대로
    expect(cropDrag({ x: 0.2, y: 0.5 }, -50, -100, 600, 400, 1.5, 1, 90)).toEqual({ x: 0.2, y: 0.7 });
    expect(cropDrag({ x: 0.2, y: 0.5 }, -50, -100, 600, 400, 1.5, 1, 270)).toEqual({ x: 0.2, y: 0.7 });
    // 180도: 칸 600×400, 비율 2 → 가로로 200px 넘친다. 왼쪽으로 50px 끌면 오른쪽이 더 보인다
    expect(cropDrag({ x: 0.3, y: 0.5 }, -50, 30, 600, 400, 2, 1, 180)).toEqual({ x: 0.55, y: 0.5 });
  });

  test('cropDrag on a turned photo uses the frame the renderer draws (turnFrame), not the exact box', () => {
    // 칸 601×400(차가 홀수) 90도: 틀은 401×602, 그림은 903×602 → 502px 넘친다(정확한 칸이면 501.5).
    // 위로 100px: 0.5 + 100/502 = 0.69920… (정확한 칸으로 셈하면 0.6998)
    expect(cropDrag({ x: 0.5, y: 0.5 }, 0, -100, 601, 400, 1.5, 1, 90)).toEqual({ x: 0.5, y: 0.6992 });
  });

  test('cropZoom without a turn is focusAfterZoom; on a turned photo it keeps the point under the pointer', () => {
    expect(cropZoom({ x: 0.5, y: 0.5 }, 1, 2, { x: 0, y: 300 }, 600, 600, 1.5)).toEqual({ x: 0.25, y: 0.5 });
    // 칸 600×400, 비율 1.5를 90도(보이는 그림 600×900), 칸 위 가운데 (300, 0)을 붙잡고 1 → 2배:
    // 그 점은 그림 위에서 250/900 지점이다. 2배(1200×1800)에서 그 점이 다시 칸 위 끝에 오려면 그림의 위는 −500,
    // focus.y = −500 / (400 − 1800) = 0.3571. 가로는 가운데 그대로
    expect(cropZoom({ x: 0.5, y: 0.5 }, 1, 2, { x: 300, y: 0 }, 600, 400, 1.5, 90)).toEqual({ x: 0.5, y: 0.3571 });
  });

  test('cropNudge moves only the side that overflows, as the photo is seen, and stops at the ends', () => {
    // 600×633 칸에 4:3 사진: 가로로만 넘친다
    expect(cropNudge({ x: 0.5, y: 0.5 }, 0.01, 0.01, 600, 633, 4 / 3, 1)).toEqual({ x: 0.51, y: 0.5 });
    // 90도 돌린 600×400: 세로로만 넘친다
    expect(cropNudge({ x: 0.5, y: 0.5 }, 0.01, 0.01, 600, 400, 1.5, 1, 90)).toEqual({ x: 0.5, y: 0.51 });
    // 2배면 두 쪽 다 넘친다. 끝에서 멈춘다
    expect(cropNudge({ x: 0.98, y: 0.02 }, 0.05, -0.05, 600, 633, 4 / 3, 2)).toEqual({ x: 1, y: 0 });
  });
});

describe('place: why a key step did not change the box (설계 9.8 알림)', () => {
  const min = { w: 80, h: 80 };
  const lim = { min, maxBottom: 20000 };
  test('a wanted box that touches a neighbour is blocked by it', () => {
    expect(stuckReason(B(201, 0, 400, 300), 1200, lim)).toBe('neighbour');
  });
  test('a wanted box outside the width, above the top or under the bottom limit is the bundle edge', () => {
    expect(stuckReason(B(-1, 0, 400, 300), 1200, lim)).toBe('edge');
    expect(stuckReason(B(0, -1, 400, 300), 1200, lim)).toBe('edge');
    expect(stuckReason(B(800, 0, 401, 300), 1200, lim)).toBe('edge');
    expect(stuckReason(B(0, 19700, 400, 301), 1200, lim)).toBe('edge');
  });
  test('a wanted side shorter than the minimum cannot shrink, and that wins over the edge', () => {
    expect(stuckReason(B(0, 0, 79, 80), 1200, lim)).toBe('min');
    expect(stuckReason(B(0, 0, 49, 300), 1200, { min: { w: 50, h: 80 }, maxBottom: 20000 })).toBe('min');
  });
});

describe('sameBox and heightLimit', () => {
  test('sameBox compares all four sides', () => {
    expect(sameBox(B(1, 2, 3, 4), B(1, 2, 3, 4))).toBe(true);
    for (const other of [B(0, 2, 3, 4), B(1, 0, 3, 4), B(1, 2, 0, 4), B(1, 2, 3, 0)]) expect(sameBox(B(1, 2, 3, 4), other)).toBe(false);
  });
  test('heightLimit is the larger of the fixed limit and the bundle height already there', () => {
    expect(heightLimit(0)).toBe(MAX_BUNDLE_HEIGHT);
    expect(heightLimit(MAX_BUNDLE_HEIGHT)).toBe(MAX_BUNDLE_HEIGHT);
    expect(heightLimit(MAX_BUNDLE_HEIGHT + 500)).toBe(MAX_BUNDLE_HEIGHT + 500);
  });
});

describe('place: floating (framed) photos (설계 5.4)', () => {
  const base = { x: 0, y: 0, w: 1200, h: 800 };
  const small = { x: 788, y: 268, w: 360, h: 480 };

  test('떠 있는 칸은 밀리지 않고 남을 밀지 않는다', () => {
    expect(repairBoxes([base, small], 1200, [false, true])).toEqual([base, small]);
    expect(repairBoxes([base, small], 1200)[1]!.y).toBe(800); // 표가 없으면 지금처럼
    expect(repairBoxes([small, base], 1200, [true, false])).toEqual([small, base]); // 앞에 있어도 남을 밀지 않는다
  });

  test('a floating box is still rounded and kept inside the width', () =>
    expect(repairBoxes([B(1000.4, -3, 400, 300.6), B(0, 0, 400, 300)], 1200, [true, false])).toEqual([B(800, 0, 400, 301), B(0, 0, 400, 300)]));

  test('two plain boxes still push each other when a floating one is between them', () =>
    expect(repairBoxes([B(0, 0, 600, 400), B(100, 100, 200, 200), B(300, 200, 600, 400)], 1200, [false, true, false]))
      .toEqual([B(0, 0, 600, 400), B(100, 100, 200, 200), B(300, 400, 600, 400)]));

  test('freezeRects keeps a template inset where it is drawn', () => {
    const drawn = computeLayout([1.5, 0.75, 0.75], 'inset', 1200);
    expect(drawn.rects).toEqual([base, small, B(52, 268, 360, 480)]);
    expect(freezeRects(drawn, 1200, [false, true, true])).toEqual(drawn.rects);
    expect(freezeRects(drawn, 1200)[1]!.y).toBe(800);
  });

  test('빈틈 정리는 떠 있는 칸을 그대로 둔다', () => {
    // 바탕을 y 100에 두고 tidy → 바탕 y 0, 떠 있는 칸은 제자리
    const boxes = [B(0, 100, 1200, 800), B(788, 368, 360, 480), B(52, 368, 360, 480)];
    expect(tidyBoxes(boxes, 1200, [false, true, true])).toEqual([B(0, 0, 1200, 800), B(788, 368, 360, 480), B(52, 368, 360, 480)]);
  });

  test('tidyBoxes does not stop a plain box at a floating one', () => {
    const boxes = [B(0, 0, 400, 300), B(0, 300, 400, 200), B(0, 600, 400, 300)];
    expect(tidyBoxes(boxes, 1200)).toEqual([B(0, 0, 400, 300), B(0, 300, 400, 200), B(0, 500, 400, 300)]);
    expect(tidyBoxes(boxes, 1200, [false, true, false])).toEqual([B(0, 0, 400, 300), B(0, 300, 400, 200), B(0, 300, 400, 300)]);
  });

  test('placeBelow takes the floating table: the framed photo stays and the new photos land below the bundle', () => {
    expect(placeBelow([base, small], [1.5], 1200, { floating: [false, true] })).toEqual([B(0, 800, 1200, 800)]);
    expect(placeBelow([base, small], [1.5], 1200)).toEqual([B(0, 1280, 1200, 800)]); // 표가 없으면 지금처럼
  });

  test('직접 놓은 circles에 더하면 첫 카드와 같은 크기, 24 아래부터', () => {
    const boxes = placeBelow([{ x: 0, y: 24, w: 238, h: 322 }], [1.5, 0.75], 1200, { card: 238 });
    expect(boxes.every((b) => b.w === 238 && b.h === 322)).toBe(true);
    expect(boxes[0]!.y).toBe(24 + 322 + 24);
  });

  test('cards: four to a row at most, every row centred, 56 apart, rows 24 apart', () => {
    // 5장 = 3·2. 3장 줄의 폭 3·238 + 2·56 = 826 → x 187, 2장 줄 532 → x 334
    expect(placeBelow([B(40, 24, 238, 322)], [1, 1, 1, 1, 1], 1200, { card: 238 })).toEqual([
      B(187, 370, 238, 322), B(481, 370, 238, 322), B(775, 370, 238, 322), B(334, 716, 238, 322), B(628, 716, 238, 322),
    ]);
  });

  test('cards: a card too wide for four in a row takes as many as fit, and the sizes scale with the width', () => {
    // 340은 한 줄에 셋까지(3·340 + 2·56 = 1132): 4장 = 2·2
    expect(placeBelow([B(430, 24, 340, 424)], [1, 1, 1, 1], 1200, { card: 340 })).toEqual([
      B(232, 472, 340, 424), B(628, 472, 340, 424), B(232, 920, 340, 424), B(628, 920, 340, 424),
    ]);
    // 폭 600: 카드 높이 card + 42, 아래 12부터, 칸 사이 28
    expect(placeBelow([B(20, 12, 119, 161)], [1, 1], 600, { card: 119 })).toEqual([B(167, 185, 119, 161), B(314, 185, 119, 161)]);
  });

  test('bundleGeometry and bundleBoxes leave the framed photos of a free inset where they are', () => {
    const free = freeBundle('p', { a: base, b: small, c: B(52, 268, 360, 480) }, 'inset');
    expect(bundleGeometry(free, [1.5, 0.75, 0.75], 1200)).toEqual({ height: 800, rects: [base, small, B(52, 268, 360, 480)] });
    expect(bundleBoxes(free, [], 1200)).toEqual([base, small, B(52, 268, 360, 480)]);
    const row = freeBundle('p', { a: base, b: small, c: B(52, 268, 360, 480) }, 'row'); // 같은 칸이라도 떠 있지 않으면 밀린다
    expect(bundleBoxes(row, [], 1200)[1]!.y).toBe(800);
  });

  test('bundleBoxes of a template inset freezes it where it is drawn', () => {
    const tpl = bundle('p', [photoItem('a'), photoItem('b'), photoItem('c')], 'inset');
    expect(bundleBoxes(tpl, [1.5, 0.75, 0.75], 1200)).toEqual(computeLayout([1.5, 0.75, 0.75], 'inset', 1200).rects);
  });
});
