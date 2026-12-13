import { moveRefusal } from '../core/commands';
import { heightLimit } from '../core/place';
import type { Block, Box, Story } from '../core/types';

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

/**
 * 종이 위의 놓을 곳: 블록 사이의 경계(index번째 블록 앞), 사진 묶음, 또는 빈 자리(설계 6.5: 자료 칸이나 밖에서 끌어온 것만 채운다).
 * 자료 칸에서 끌어온 것(사진, 영상)과 밖으로 끄는 사진이 함께 쓴다. 밖으로 끄는 사진에게 빈 자리는 놓을 곳이 아니다(MoveTarget).
 */
export type DropTarget = { kind: 'slot'; index: number } | { kind: 'block'; blockId: string } | { kind: 'blank'; blockId: string };
/** 이야기 안의 사진을 옮길 곳(movePhoto): 빈 자리는 아니다. */
export type MoveTarget = Exclude<DropTarget, { kind: 'blank' }>;
/** 밖으로 끄는 사진의 놓을 곳: dropFor의 값. full은 놓을 곳이 아니다(사진 12장이 든 묶음의 가운데: 놓을 곳 표시 없이 알림 글만 뜬다). */
export type MoveDrop = MoveTarget | { kind: 'full'; blockId: string };

/** 끌어오는 것의 종류: 자료 칸의 사진(밖의 사진 파일 포함), 또는 영상 하나. */
export type Carried = 'photos' | 'video';

/** 빈 자리가 이 끌기를 받는가(설계 6.5): 사진 자리는 사진을, 연속 컷 자리는 영상을 받는다. 빈 자리가 아니면 false. */
export function blankTakes(block: Block, carried: Carried): boolean {
  return block.type === 'blank' && block.want === (carried === 'video' ? 'sequence' : 'photos');
}

/**
 * 사진 옮기기의 놓을 곳(설계 9.2): 포인터 아래의 놓을 곳(targetAtPoint)을 movePhoto가 받아들이는 것만 남긴다. 거르는 규칙은 명령과 같은 하나다
 * (moveRefusal: 제 묶음, 사진 묶음이 아닌 블록, 사진 12장이 든 묶음, 한 장뿐인 묶음의 바로 위·아래 경계). 12장 묶음의 가운데는 { kind: 'full' }, 옮겨도 같은 곳과
 * 사진 묶음이 아닌 블록, 없는 사진은 null. 받아들이는 곳은 받은 target 그대로다. 이미 이야기에 있는 사진으로 빈 자리를 채우지는 않는다(설계 6.5): 빈 자리도 null.
 */
export function dropFor(story: Story, from: { blockId: string; itemId: string }, target: DropTarget | null): MoveDrop | null {
  if (!target || target.kind === 'blank') return null;
  const block = story.blocks.find((b) => b.id === from.blockId);
  if (block?.type !== 'photos' || !block.items.some((it) => it.id === from.itemId)) return null;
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
  return Math.min(startHeight, heightLimit(startHeight) - h);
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

/**
 * Alt+Shift+↑/↓의 "다음 놓을 곳"(설계 9.8): dir 방향으로 가며 차례로 만나는 것 — 제 묶음 바로 옆 경계 → 그다음 블록(사진 묶음이고 11장 이하일 때만 놓을 곳,
 * 12장(MAX_PER_BLOCK) 묶음은 지나며 passedFull, 글·영상·빈 자리 블록은 그냥 지난다) → 그 너머의 경계 → … 이 가운데 dropFor(= movePhoto의 moveRefusal)가 받지 않는 곳
 * (옮겨도 같은 곳)은 건너뛴다. 경계는 로고 블록의 앞까지만이다. 없으면 null.
 */
export function nextPlace(story: Story, blockId: string, dir: -1 | 1): { target: MoveTarget; passedFull: boolean } | null {
  const blocks = story.blocks;
  const from = blocks.findIndex((b) => b.id === blockId);
  const source = blocks[from];
  if (source?.type !== 'photos') return null;
  const limit = blocks[blocks.length - 1]?.type === 'logo' ? blocks.length - 1 : blocks.length;
  const itemId = source.items[0]?.id;
  if (!itemId) return null;
  let passedFull = false;
  // dir 1: 경계 from+1, 블록 from+1, 경계 from+2, … / dir -1: 경계 from, 블록 from-1, 경계 from-1, …
  for (let i = from + dir; i >= -1 && i <= blocks.length; i += dir) {
    const slot = dir === 1 ? i : i + 1;
    if (slot < 0 || slot > limit) return null;
    const slotTarget: MoveTarget = { kind: 'slot', index: slot };
    if (dropFor(story, { blockId, itemId }, slotTarget)) return { target: slotTarget, passedFull };
    const next = blocks[i]; // 그 경계를 지나 만나는 블록(dir 1: 경계 i 뒤, dir -1: 경계 i+1 앞)
    if (!next) return null;
    if (next.type === 'photos') {
      const drop = dropFor(story, { blockId, itemId }, { kind: 'block', blockId: next.id });
      if (drop?.kind === 'block') return { target: drop, passedFull };
      if (drop?.kind === 'full') passedFull = true;
    }
  }
  return null;
}
