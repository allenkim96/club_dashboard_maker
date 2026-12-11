import { assetKey } from '../render/StoryView';
import type { AssetInfo } from './library';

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
