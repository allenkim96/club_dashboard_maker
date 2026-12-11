import { describe, expect, test } from 'vitest';
import { groupPhotos } from '../../src/core/arrange';

const p = (t: number | null, aspect = 1.5) => ({ src: { root: 'activity', path: `${t}.jpg` } as const, takenAt: t, aspect });
const min = 60_000;

describe('groupPhotos', () => {
  test.each([[1, [1]], [4, [4]], [5, [3, 2]], [6, [3, 3]], [7, [4, 3]], [9, [3, 3, 3]]])('splits %i evenly', (n, sizes) =>
    expect(groupPhotos(Array.from({ length: n }, (_, i) => p(i * min))).map(g => g.length)).toEqual(sizes));
  test('breaks at time gap', () =>
    expect(groupPhotos([p(0), p(1 * min), p(30 * min), p(31 * min)]).map(g => g.length)).toEqual([2, 2]));
  test('null times never break', () => expect(groupPhotos([p(null), p(null), p(null)]).length).toBe(1));
  test('keeps input order', () =>
    expect(groupPhotos([p(5 * min), p(0)]).flat().map(x => x.takenAt)).toEqual([5 * min, 0]));
  test('empty input gives no groups', () => expect(groupPhotos([])).toEqual([]));
  test('a gap of exactly GAP_MS does not break', () =>
    expect(groupPhotos([p(0), p(10 * min)]).length).toBe(1));
});
