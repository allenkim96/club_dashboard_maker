import { GAP_MS } from '../core/arrange';
import type { AssetInfo } from '../core/library';

export type AssetFilter = 'all' | 'photo' | 'video' | 'unused';
/** startAt이 null이면 찍은 시각을 모르는 것들의 묶음이다. */
export type AssetGroup = { key: string; startAt: number | null; assets: AssetInfo[] };

/**
 * 받은 순서(찍은 시각 순) 그대로, 앞 자료와 10분 넘게 떨어지면 새 시간대로 나눈다.
 * 끌어 놓을 때의 묶기(core/arrange의 groupPhotos)와 같은 간격이지만 네 장씩 자르지는 않고, 영상도 함께 넣는다.
 * 시각을 모르는 것은 맨 끝의 한 묶음으로 모은다.
 */
export function groupByTime(assets: AssetInfo[]): AssetGroup[] {
  const groups: AssetGroup[] = [];
  const unknown: AssetInfo[] = [];
  let last: number | null = null;
  for (const a of assets) {
    if (a.takenAt === null) {
      unknown.push(a);
      continue;
    }
    const current = groups[groups.length - 1];
    if (!current || last === null || a.takenAt - last > GAP_MS) groups.push({ key: `t${a.takenAt}-${groups.length}`, startAt: a.takenAt, assets: [a] });
    else current.assets.push(a);
    last = a.takenAt;
  }
  if (unknown.length > 0) groups.push({ key: 'unknown', startAt: null, assets: unknown });
  return groups;
}

export function groupTitle(startAt: number | null): string {
  if (startAt === null) return '시간 모름';
  const d = new Date(startAt);
  const h = d.getHours();
  return `${h < 12 ? '오전' : '오후'} ${h % 12 === 0 ? 12 : h % 12}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export function groupNote(assets: AssetInfo[]): string {
  const photos = assets.filter((a) => a.kind === 'photo').length;
  const videos = assets.length - photos;
  return [photos > 0 ? `사진 ${photos}장` : '', videos > 0 ? `영상 ${videos}개` : ''].filter(Boolean).join(', ');
}

export function filterAssets(assets: AssetInfo[], filter: AssetFilter, used: Set<string>, keyOf: (a: AssetInfo) => string): AssetInfo[] {
  if (filter === 'all') return assets;
  if (filter === 'video') return assets.filter((a) => a.kind === 'video');
  if (filter === 'photo') return assets.filter((a) => a.kind === 'photo');
  return assets.filter((a) => a.kind === 'photo' && !used.has(keyOf(a)));
}
