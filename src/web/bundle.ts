import type { Aspects } from '../core/commands';
import type { AssetInfo } from '../core/library';
import type { PhotosBlock } from '../core/types';
import { bundleBoxes, isFree, resolvedLayout, tidyBoxes } from '../core/place';
import { assetAspect } from '../render/StoryView';
import { LAYOUTS } from './fields';

/** 묶음 사진들의 비율(items 순서, 돌리기 전): 그리기(StoryView)가 같은 자료 표로 쓰는 값 그대로다. */
export function aspectList(block: PhotosBlock, assets: Map<string, AssetInfo>): number[] {
  return block.items.map((it) => assetAspect(it.src, assets));
}

/** 사진 id → aspectList와 같은 값. 명령의 aspects(처음 손댈 때의 칸을 정하는 비율)로 싣는다. */
export function aspectsOf(block: PhotosBlock, assets: Map<string, AssetInfo>): Aspects {
  return Object.fromEntries(block.items.map((it) => [it.id, assetAspect(it.src, assets)]));
}

const layoutName = (id: string) => LAYOUTS.find((l) => l.id === id)!.name;

/** 묶음의 상태 글자(설계 9.6): '직접 놓음' | '템플릿: 격자' | '템플릿: 자동 (큰 사진+아래)' */
export function bundleState(block: PhotosBlock, assets: Map<string, AssetInfo>): string {
  if (isFree(block)) return '직접 놓음';
  if (block.layout !== 'auto') return `템플릿: ${layoutName(block.layout)}`;
  return `템플릿: 자동 (${layoutName(resolvedLayout(block, aspectList(block, assets)))})`;
}

/** 빈틈 정리가 켜지는가: 직접 놓은 묶음이고 tidyBoxes가 칸을 하나라도 바꾼다. */
export function canTidy(block: PhotosBlock, width: number): boolean {
  if (!isFree(block)) return false;
  const boxes = bundleBoxes(block, [], width);
  return tidyBoxes(boxes, width).some((b, i) => b.x !== boxes[i]!.x || b.y !== boxes[i]!.y);
}
