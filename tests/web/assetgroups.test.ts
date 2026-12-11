import { expect, test } from 'vitest';
import type { AssetInfo } from '../../src/core/library';
import { filterAssets, groupByTime, groupNote, groupTitle } from '../../src/web/assetGroups';

const at = (h: number, m: number) => new Date(2026, 4, 24, h, m).getTime();
const asset = (name: string, kind: 'photo' | 'video', takenAt: number | null): AssetInfo => ({
  ref: { root: 'activity', path: name }, aliases: [], kind, name, bytes: 1, width: kind === 'photo' ? 400 : 0, height: kind === 'photo' ? 300 : 0, takenAt, topLuma: null,
});

test('a gap over ten minutes starts a new group; videos join by time', () => {
  const groups = groupByTime([
    asset('a', 'photo', at(7, 2)), asset('b', 'photo', at(7, 4)),
    asset('c', 'photo', at(8, 40)), asset('v', 'video', at(8, 45)), asset('d', 'photo', at(8, 46)),
  ]);
  expect(groups.map((g) => g.assets.map((x) => x.name))).toEqual([['a', 'b'], ['c', 'v', 'd']]);
  expect(groups[1]!.startAt).toBe(at(8, 40));
});

test('assets without takenAt go last', () => {
  const groups = groupByTime([asset('k1', 'photo', null), asset('a', 'photo', at(7, 2)), asset('k2', 'video', null)]);
  expect(groups.map((g) => g.assets.map((x) => x.name))).toEqual([['a'], ['k1', 'k2']]);
  expect(groups[1]!.startAt).toBeNull();
  expect(groupTitle(null)).toBe('시간 모름');
});

test('groupTitle and groupNote', () => {
  expect(groupTitle(at(8, 40))).toBe('오전 8:40');
  expect(groupTitle(at(13, 5))).toBe('오후 1:05');
  const p = asset('p', 'photo', 1);
  const v = asset('v', 'video', 1);
  expect(groupNote([p, p, v])).toBe('사진 2장, 영상 1개');
  expect(groupNote([p])).toBe('사진 1장');
  expect(groupNote([v])).toBe('영상 1개');
});

test('filterAssets keeps photos, videos or unused photos', () => {
  const list = [asset('a', 'photo', 1), asset('v', 'video', 2), asset('b', 'photo', 3)];
  const used = new Set(['activity:a']);
  const key = (x: AssetInfo) => `${x.ref.root}:${x.ref.path}`;
  expect(filterAssets(list, 'photo', used, key).map((x) => x.name)).toEqual(['a', 'b']);
  expect(filterAssets(list, 'video', used, key).map((x) => x.name)).toEqual(['v']);
  expect(filterAssets(list, 'unused', used, key).map((x) => x.name)).toEqual(['b']);
  expect(filterAssets(list, 'all', used, key)).toHaveLength(3);
});
