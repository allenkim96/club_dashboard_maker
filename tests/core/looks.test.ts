import { describe, expect, test } from 'vitest';
import { faceCard, floatingOf, looksOf, pictureArea } from '../../src/core/looks';
import { LAYOUT_KINDS } from '../../src/core/types';
import { B, bundle, freeLayoutBundle, layoutBundle, photoItem } from '../helpers/bundles';

// 칸 없는 묶음(layoutBundle)은 템플릿 묶음, 모든 사진에 box가 있으면(freeLayoutBundle) 직접 놓은 묶음
describe('looksOf (설계 5.4)', () => {
  test('circles는 장수와 상관없이 모두 circle', () => {
    expect(looksOf(layoutBundle('circles', 1))).toEqual(['circle']);
    expect(looksOf(layoutBundle('circles', 9))).toEqual(Array(9).fill('circle'));
    expect(looksOf(freeLayoutBundle('circles', 5))).toEqual(Array(5).fill('circle'));
  });

  test('inset 템플릿 2~3장만 framed, 4장은 plain', () => {
    expect(looksOf(layoutBundle('inset', 1))).toEqual(['plain']);
    expect(looksOf(layoutBundle('inset', 2))).toEqual(['plain', 'framed']);
    expect(looksOf(layoutBundle('inset', 3))).toEqual(['plain', 'framed', 'framed']);
    expect(looksOf(layoutBundle('inset', 4))).toEqual(Array(4).fill('plain'));
    expect(looksOf(freeLayoutBundle('inset', 5))).toEqual(['plain', 'framed', 'framed', 'plain', 'plain']);
  });

  test('a free inset frames items[1] and items[2] whatever the count', () => {
    expect(looksOf(freeLayoutBundle('inset', 1))).toEqual(['plain']);
    expect(looksOf(freeLayoutBundle('inset', 2))).toEqual(['plain', 'framed']);
    expect(looksOf(freeLayoutBundle('inset', 12))).toEqual(['plain', 'framed', 'framed', ...Array(9).fill('plain')]);
  });

  test('a mixed inset bundle (a box on some photos only) is read as a template bundle', () => {
    const mixed = bundle('p', [photoItem('a', { box: B(0, 0, 10, 10) }), photoItem('b'), photoItem('c'), photoItem('d')], 'inset');
    expect(looksOf(mixed)).toEqual(Array(4).fill('plain'));
  });

  test('every other layout is plain, template or free', () => {
    for (const kind of LAYOUT_KINDS.filter((k) => k !== 'circles' && k !== 'inset')) {
      for (const n of [1, 2, 3, 5]) {
        expect(looksOf(layoutBundle(kind, n)), `${kind} ${n}`).toEqual(Array(n).fill('plain'));
        expect(looksOf(freeLayoutBundle(kind, n)), `${kind} ${n} free`).toEqual(Array(n).fill('plain'));
      }
    }
  });

  test('an empty bundle has no looks', () => {
    expect(looksOf(layoutBundle('circles', 0))).toEqual([]);
    expect(looksOf(layoutBundle('inset', 0))).toEqual([]);
  });

  test('floatingOf is true for the framed photos only', () => {
    expect(floatingOf(layoutBundle('inset', 3))).toEqual([false, true, true]);
    expect(floatingOf(freeLayoutBundle('inset', 4))).toEqual([false, true, true, false]);
    expect(floatingOf(layoutBundle('circles', 3))).toEqual([false, false, false]);
    expect(floatingOf(layoutBundle('row', 2))).toEqual([false, false]);
  });
});

describe('faceCard and pictureArea (설계 5.4)', () => {
  test('faceCard: 지름 = min(w, h − 84), 위 가운데', () => {
    expect(faceCard({ x: 10, y: 20, w: 238, h: 322 }, 1200)).toEqual({
      circle: { x: 10, y: 20, w: 238, h: 238 }, name: { x: 10, y: 258, w: 238, h: 84 } });
    expect(faceCard({ x: 0, y: 0, w: 300, h: 184 }, 1200).circle).toEqual({ x: 100, y: 0, w: 100, h: 100 });
  });

  test('faceCard: the name place is right below the circle, as wide as the card', () =>
    expect(faceCard({ x: 0, y: 0, w: 300, h: 184 }, 1200).name).toEqual({ x: 0, y: 100, w: 300, h: 84 }));

  test('faceCard: the diameter is at least 1 even when the card is too short', () =>
    expect(faceCard({ x: 0, y: 0, w: 50, h: 60 }, 1200)).toEqual({ circle: { x: 24, y: 0, w: 1, h: 1 }, name: { x: 0, y: 1, w: 50, h: 84 } }));

  test('faceCard: the name height scales with the story width', () =>
    expect(faceCard({ x: 0, y: 12, w: 119, h: 161 }, 600)).toEqual({ circle: { x: 0, y: 12, w: 119, h: 119 }, name: { x: 0, y: 131, w: 119, h: 42 } }));

  test('pictureArea: framed는 사방 14 안쪽', () =>
    expect(pictureArea('framed', { x: 788, y: 268, w: 360, h: 480 }, 1200)).toEqual({ x: 802, y: 282, w: 332, h: 452 }));

  test('pictureArea: plain is the box, circle is the face card circle', () => {
    const r = { x: 10, y: 20, w: 238, h: 322 };
    expect(pictureArea('plain', r, 1200)).toEqual(r);
    expect(pictureArea('circle', r, 1200)).toEqual(faceCard(r, 1200).circle);
  });

  test('pictureArea: the frame scales with the width and never leaves less than 1 px', () => {
    expect(pictureArea('framed', { x: 0, y: 0, w: 100, h: 100 }, 600)).toEqual({ x: 7, y: 7, w: 86, h: 86 });
    expect(pictureArea('framed', { x: 0, y: 0, w: 20, h: 10 }, 1200)).toEqual({ x: 14, y: 14, w: 1, h: 1 });
  });
});
