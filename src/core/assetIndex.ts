import type { AssetInfo } from './library';
import { MISSING_ASPECT } from './place';
import type { AssetRef, Story } from './types';

export function assetKey(ref: AssetRef): string {
  return `${ref.root}:${ref.path}`;
}

/** 이야기의 사진 칸, 연속 컷, 움짤이 가리키는 경로를 순서대로(같은 것은 한 번) 모은다. */
export function storyRefs(story: Story): AssetRef[] {
  const seen = new Map<string, AssetRef>();
  for (const b of story.blocks) {
    const refs = b.type === 'photos' ? b.items.map((it) => it.src) : b.type === 'sequence' ? b.cuts.map((c) => c.src) : b.type === 'gif' ? [b.src] : [];
    for (const r of refs) if (!seen.has(assetKey(r))) seen.set(assetKey(r), r);
  }
  return [...seen.values()];
}

/** 자료 목록의 가로/세로. 자료가 없거나 크기가 쓸 수 없으면 MISSING_ASPECT. */
export function assetAspect(src: AssetRef, assets: Map<string, AssetInfo>): number {
  const a = assets.get(assetKey(src));
  return a && a.width > 0 && a.height > 0 ? a.width / a.height : MISSING_ASPECT;
}

/**
 * 사진 목록을 `${root}:${path}` 키로 찾는 표로 만든다. 남긴 경로뿐 아니라 내용이 같아 뺀 경로(aliases)도
 * 같은 사진을 가리킨다: 이야기가 어느 복사본을 가리키든 "없는 사진"이 되지 않는다.
 * 화면(편집기)과 내보내기가 같은 표를 쓴다.
 */
export function indexAssets(list: AssetInfo[]): Map<string, AssetInfo> {
  const index = new Map<string, AssetInfo>();
  for (const a of list) index.set(assetKey(a.ref), a);
  for (const a of list) {
    for (const alias of a.aliases ?? []) {
      const key = assetKey(alias);
      if (!index.has(key)) index.set(key, a);
    }
  }
  return index;
}
