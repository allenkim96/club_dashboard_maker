import { describe, expect, test } from 'vitest';
import { computeLayout } from '../../src/core/layout';
import {
  MAX_ASPECT, MAX_BUNDLE_HEIGHT, MIN_ASPECT, MIN_SIDE, MISSING_ASPECT, bundleGeometry, coverSize, fitBox, freezeRects, hits, isFree, pushDown,
  orderAfter, placeBelow, readingOrder, repairBoxes, resolvedLayout, round4, safeAspect, tidyBoxes, turnFrame, turnedAspect, turnedFocus, zoomOf,
} from '../../src/core/place';
import { cleanZoom, turnedBox } from "../../src/core/place";
import { cropDrag, cropNudge, cropZoom, focusAfterDrag, focusAfterZoom } from '../../src/core/place';
import { bundleBottom, bundleBoxes, guidesOn, moveStep, snapMove } from '../../src/core/place';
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
