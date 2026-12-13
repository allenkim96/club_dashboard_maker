import type { Aspects } from '../core/commands';
import type { AssetInfo } from '../core/library';
import type { LayoutKind, PhotosBlock } from '../core/types';
import { bundleBoxes, bundleGeometry, isFree, orderAfter, readingOrder, resolvedLayout, safeAspect, tidyBoxes } from '../core/place';
import { assetAspect } from '../render/StoryView';
import { LAYOUT_NAMES } from '../core/layout';
import { floatingOf } from '../core/looks';

/** 묶음 사진들의 비율(items 순서, 돌리기 전): 그리기(StoryView)가 같은 자료 표로 쓰는 값 그대로다. */
export function aspectList(block: PhotosBlock, assets: Map<string, AssetInfo>): number[] {
  return block.items.map((it) => assetAspect(it.src, assets));
}

/** 사진 id → aspectList와 같은 값. 명령의 aspects(처음 손댈 때의 칸을 정하는 비율)로 싣는다. */
export function aspectsOf(block: PhotosBlock, assets: Map<string, AssetInfo>): Aspects {
  return Object.fromEntries(block.items.map((it) => [it.id, assetAspect(it.src, assets)]));
}

const layoutName = (id: LayoutKind) => LAYOUT_NAMES[id];

/** 묶음의 상태 글자(설계 9.6): '직접 놓음' | '템플릿: 격자' | '템플릿: 자동 (큰 사진+아래)' */
export function bundleState(block: PhotosBlock, assets: Map<string, AssetInfo>): string {
  if (isFree(block)) return '직접 놓음';
  if (block.layout !== 'auto') return `템플릿: ${layoutName(block.layout)}`;
  return `템플릿: 자동 (${layoutName(resolvedLayout(block, aspectList(block, assets)))})`;
}

export const ORDER_LABEL = { '-1': '순서 앞으로', '1': '순서 뒤로' } as const;
export const BIGTOP_ORDER = '이 배치에서는 가로 사진이 늘 위에 놓입니다';
export const BIGSIDE_ORDER = '이 배치에서는 가로 사진이 늘 왼쪽에 크게 놓입니다';
export const BIGCENTER_ORDER = '이 배치에서는 세로 사진이 늘 가운데 크게 놓입니다';
/** 큰 사진의 자리가 규칙으로 정해지는 배치(풀린 템플릿)와 그 까닭 */
const RULED_ORDER: Partial<Record<LayoutKind, string>> = { bigTop: BIGTOP_ORDER, bigSide: BIGSIDE_ORDER, bigCenter: BIGCENTER_ORDER };

/**
 * 사진 하나를 보이는 순서로 한 칸 앞(-1)·뒤(1)로 옮기는 reorderPhoto의 인자. 옮길 수 없으면 move가 null이다(맨 앞·맨 뒤, 사진이 하나뿐,
 * 옮겨도 보이는 것이 같을 때). 명령과 같은 규칙(orderAfter, 비율은 명령처럼 safeAspect를 지난다)이라 화면이 명령이 거절할 옮기기를 내밀지 않는다.
 * why는 꺼진 단추의 title이다: 풀린 템플릿이 큰 사진의 자리를 규칙으로 정하는 배치(큰 사진+아래·큰 사진+옆·가운데 큰 사진)이고
 * 보이는 순서의 끝이 아닌데 옮겨지지 않을 때만 그 까닭이다.
 */
export function orderStep(
  block: PhotosBlock,
  assets: Map<string, AssetInfo>,
  width: number,
  itemId: string,
  dir: -1 | 1,
): { move: { to: number; aspects?: Aspects } | null; why: string } {
  const aspects = aspectList(block, assets).map((a) => safeAspect(a));
  const visible = readingOrder(bundleGeometry(block, aspects, width).rects).map((i) => block.items[i]!.id);
  const at = visible.indexOf(itemId);
  const to = at + dir;
  const name = ORDER_LABEL[`${dir}`];
  if (at < 0 || to < 0 || to >= visible.length) return { move: null, why: name };
  if (orderAfter(block, aspects, width, itemId, to) === null) {
    const why = (!isFree(block) && RULED_ORDER[resolvedLayout(block, aspects)]) || name;
    return { move: null, why };
  }
  return { move: { to, ...(isFree(block) ? {} : { aspects: aspectsOf(block, assets) }) }, why: name };
}

/**
 * 빈틈 정리가 켜지는가: 동그라미 얼굴 묶음이 아닌 직접 놓은 묶음이고 tidyBoxes가 칸을 하나라도 바꾼다(tidyBlock 명령과 같은 규칙:
 * 동그라미 얼굴 묶음은 거절하고, 떠 있는 칸은 당기지도 걸리지도 않는다).
 */
export function canTidy(block: PhotosBlock, width: number): boolean {
  if (block.layout === 'circles' || !isFree(block)) return false;
  const boxes = bundleBoxes(block, [], width);
  return tidyBoxes(boxes, width, floatingOf(block)).some((b, i) => b.x !== boxes[i]!.x || b.y !== boxes[i]!.y);
}
