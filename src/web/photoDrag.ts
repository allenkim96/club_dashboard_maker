import { MAX_BUNDLE_HEIGHT } from '../core/place';
import type { Box } from '../core/types';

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

const inside = (b: Box, p: { x: number; y: number }) => p.x >= b.x && p.x < b.x + b.w && p.y >= b.y && p.y < b.y + b.h;

/**
 * 맞바꿀 짝(설계 9.12): 포인터(묶음 안 이야기 px)가 든, 끄는 사진이 아닌 칸의 색인. 포인터가 끄는 사진의 지금 칸(live) 안이면 null
 * (사진이 포인터를 따라가는 동안은 짝이 없다). 칸의 위·왼쪽 끝은 안, 아래·오른쪽 끝은 밖이다. rects는 끌기를 시작할 때의 칸들(items 순서).
 * 맞바꾸면 보이는 순서가 달라지는지는 부르는 쪽이 swapChangesOrder로 본다.
 */
export function swapMate(rects: Box[], dragging: number, live: Box, p: { x: number; y: number }): number | null {
  if (inside(live, p)) return null;
  const found = rects.findIndex((r, i) => i !== dragging && inside(r, p));
  return found < 0 ? null : found;
}
