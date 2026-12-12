import { MAX_BUNDLE_HEIGHT } from '../core/place';

/** 화면 px: 사진을 누른 채 이보다 많이 움직이면 끌기다. 그 안은 누르기(설계 9.1). */
export const DRAG_PX = 4;
/** 화면 px: 맞춤 거리(설계 7.5). 이야기 px로는 SNAP_PX / 배율. */
export const SNAP_PX = 6;

/**
 * 포인터 끌기에서 사진의 위 끝이 갈 수 있는 가장 아래(moveStep의 maxY, 설계 9.2).
 * 끌기를 시작할 때의 묶음 높이까지이고, 명령의 높이 한계(아래 끝 ≤ max(20000, 그 높이))도 지킨다(설계 17절 10).
 */
export function dragMaxY(startHeight: number, h: number): number {
  return Math.min(startHeight, Math.max(MAX_BUNDLE_HEIGHT, startHeight) - h);
}
