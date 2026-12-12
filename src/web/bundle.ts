import type { Aspects } from '../core/commands';
import type { AssetInfo } from '../core/library';
import type { PhotosBlock } from '../core/types';
import { assetAspect } from '../render/StoryView';

/** 묶음 사진들의 비율(items 순서, 돌리기 전): 그리기(StoryView)가 같은 자료 표로 쓰는 값 그대로다. */
export function aspectList(block: PhotosBlock, assets: Map<string, AssetInfo>): number[] {
  return block.items.map((it) => assetAspect(it.src, assets));
}

/** 사진 id → aspectList와 같은 값. 명령의 aspects(처음 손댈 때의 칸을 정하는 비율)로 싣는다. */
export function aspectsOf(block: PhotosBlock, assets: Map<string, AssetInfo>): Aspects {
  return Object.fromEntries(block.items.map((it) => [it.id, assetAspect(it.src, assets)]));
}
