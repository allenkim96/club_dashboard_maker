import { moveRefusal } from '../core/commands';
import { MAX_BUNDLE_HEIGHT } from '../core/place';
import type { Box, Story } from '../core/types';

/** 화면 px: 사진을 누른 채 이보다 많이 움직이면 끌기다. 그 안은 누르기(설계 9.1). */
export const DRAG_PX = 4;
/** 화면 px: 맞춤 거리(설계 7.5). 이야기 px로는 SNAP_PX / 배율. */
export const SNAP_PX = 6;
/** 화면 px: 포인터가 묶음의 위·아래 끝에서 이보다 넘게 벗어나면 끌기는 "밖"이다(설계 9.2). 배율과 상관없다. */
export const LEAVE_PX = 40;

/** 끌기의 두 상태(설계 9.2): 묶음 안에서 사진을 옮긴다, 묶음 밖에서 놓을 곳을 찾는다. */
export type Zone = 'in' | 'out';

/**
 * 끌기의 상태(설계 9.2의 오가는 규칙). 값은 모두 화면 px. top, bottom: 지금 그려진 .photos의 화면 위·아래 끝("밖"인 동안은 나간 순간의 높이).
 * in → out은 포인터가 위 끝보다, 또는 아래 끝보다 LEAVE_PX 넘게 벗어났을 때, out → in은 top ≤ y ≤ bottom일 때만(40px 띠에 들어온 것으로는
 * 돌아가지 않는다: 경계에서 떨리지 않는다). 좌우는 보지 않는다(종이 밖에 나가도 안이다).
 */
export function dragZone(prev: Zone, pointerY: number, top: number, bottom: number): Zone {
  if (prev === 'out') return pointerY >= top && pointerY <= bottom ? 'in' : 'out';
  return pointerY < top - LEAVE_PX || pointerY > bottom + LEAVE_PX ? 'out' : 'in';
}

/** 종이 위의 놓을 곳: 블록 사이의 경계(index번째 블록 앞) 또는 사진 묶음. 자료 칸에서 끌어온 사진과 밖으로 끄는 사진이 함께 쓴다. */
export type DropTarget = { kind: 'slot'; index: number } | { kind: 'block'; blockId: string };
/** 밖으로 끄는 사진의 놓을 곳: dropFor의 값. full은 놓을 곳이 아니다(사진 4장이 든 묶음의 가운데: 틀 없이 글만 뜬다). */
export type MoveDrop = DropTarget | { kind: 'full'; blockId: string };

/**
 * 사진 옮기기의 놓을 곳(설계 9.2): 포인터 아래의 놓을 곳(targetAtPoint)을 movePhoto가 받아들이는 것만 남긴다. 거르는 규칙은 명령과 같은 하나다
 * (moveRefusal: 제 묶음, 사진 4장이 든 묶음, 한 장뿐인 묶음의 바로 위·아래 경계). 4장 묶음의 가운데는 { kind: 'full' }, 옮겨도 같은 곳과
 * 사진 묶음이 아닌 블록, 없는 사진은 null. 받아들이는 곳은 받은 target 그대로다.
 */
export function dropFor(story: Story, from: { blockId: string; itemId: string }, target: DropTarget | null): MoveDrop | null {
  if (!target) return null;
  const block = story.blocks.find((b) => b.id === from.blockId);
  if (block?.type !== 'photos' || !block.items.some((it) => it.id === from.itemId)) return null;
  if (target.kind === 'block' && story.blocks.find((b) => b.id === target.blockId)?.type !== 'photos') return null;
  const why = moveRefusal(story.blocks, from.blockId, target.kind === 'block' ? { blockId: target.blockId } : { at: target.index });
  if (why === 'full' && target.kind === 'block') return { kind: 'full', blockId: target.blockId };
  return why === null ? target : null;
}

/** 두 놓을 곳이 같은가(같으면 화면을 다시 그리지 않는다). */
export function sameDrop(a: MoveDrop | null, b: MoveDrop | null): boolean {
  if (a === null || b === null) return a === b;
  if (a.kind !== b.kind) return false;
  return a.kind === 'slot' ? a.index === (b as { index: number }).index : a.blockId === (b as { blockId: string }).blockId;
}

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
