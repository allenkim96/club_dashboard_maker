import { expect, test } from 'vitest';
import type { PhotoItem, PhotosBlock } from '../../src/core/types';
import { blockersFor, ratioLocked } from '../../src/web/dragRules';

const item = (id: string, box?: PhotoItem['box']): PhotoItem => ({ id, src: { root: 'activity', path: `${id}.jpg` }, focus: { x: 0.5, y: 0.5 }, labels: [], ...(box ? { box } : {}) });
const BASE = { x: 0, y: 0, w: 1200, h: 800 };
const SMALL = { x: 788, y: 268, w: 360, h: 480 };
const LEFT = { x: 52, y: 268, w: 360, h: 480 };
const inset = (): Pick<PhotosBlock, 'layout' | 'items'> => ({ layout: 'inset', items: [item('a', BASE), item('b', SMALL), item('c', LEFT)] });

test('a framed photo meets nothing while it is dragged', () => {
  expect(blockersFor(inset(), [BASE, SMALL, LEFT], 1)).toEqual([]);
  expect(blockersFor(inset(), [BASE, SMALL, LEFT], 2)).toEqual([]);
});

test('the base photo is not stopped by the framed photos on it', () => {
  expect(blockersFor(inset(), [BASE, SMALL, LEFT], 0)).toEqual([]);
});

test('photos in other layouts still meet every other photo', () => {
  const row: Pick<PhotosBlock, 'layout' | 'items'> = { layout: 'row', items: [item('a', BASE), item('b', SMALL)] };
  expect(blockersFor(row, [BASE, SMALL], 0)).toEqual([SMALL]);
});

test('only face cards keep their ratio', () => {
  expect(ratioLocked({ layout: 'circles' })).toBe(true);
  expect(ratioLocked({ layout: 'inset' })).toBe(false);
  expect(ratioLocked({ layout: 'auto' })).toBe(false);
});
