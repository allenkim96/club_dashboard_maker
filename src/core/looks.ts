import type { Rect } from './layout';
import { scaled } from './shapes';
import type { PhotosBlock } from './types';

/**
 * 사진 하나의 꾸밈(설계 5.4). 묶음의 배치(layout)가 정하고 따로 저장하지 않는다: 다른 배치로 바꾸면 사라진다.
 * circle은 얼굴 카드(동그라미 사진 + 아래 이름 자리), framed는 흰 테두리 사진("떠 있는 사진"), plain은 꾸밈 없음.
 */
export type Look = 'plain' | 'circle' | 'framed';

/** 얼굴 카드의 이름 자리 높이(폭 1200 기준 px) */
const NAME_HEIGHT = 84;
/** 흰 테두리의 두께(폭 1200 기준 px). 칸 크기가 테두리를 포함한다. */
const FRAME = 14;

/**
 * items 순서의 꾸밈. circles 묶음은 모두 circle(장수와 상관없이, 직접 놓은 묶음이어도).
 * inset 묶음은 2·3번째 사진(items[1], items[2])이 framed: 템플릿 묶음은 사진이 2~3장일 때만(그 밖의 장수는 다른 배치로 그려진다),
 * 직접 놓은 묶음은 늘. 그 밖은 모두 plain. 직접 놓은 묶음인지는 여기서 본다(place.ts를 부르지 않아 서로 부르는 일이 없다).
 */
export function looksOf(block: Pick<PhotosBlock, 'layout' | 'items'>): Look[] {
  const { items, layout } = block;
  if (layout === 'circles') return items.map((): Look => 'circle');
  if (layout !== 'inset') return items.map((): Look => 'plain');
  const free = items.length > 0 && items.every((i) => i.box !== undefined);
  const framed = free || items.length === 2 || items.length === 3;
  return items.map((_, i): Look => (framed && (i === 1 || i === 2) ? 'framed' : 'plain'));
}

/** 떠 있는 칸 표(items 순서): framed 사진만 떠 있다. 겹침을 검사하거나 고치는 곳이 이 표로 그 칸을 건너뛴다. */
export function floatingOf(block: Pick<PhotosBlock, 'layout' | 'items'>): boolean[] {
  return looksOf(block).map((l) => l === 'framed');
}

/**
 * 얼굴 카드 칸 rect를 동그라미와 이름 자리로 나눈다(설계 5.4). 지름 d = max(1, min(w, h − 84)), 동그라미는 칸의 위쪽 가운데,
 * 이름 자리는 동그라미 바로 아래로 칸의 폭, 높이 84. 칸이 비율에 맞지 않아도(setItemBox는 아무 크기나 받는다) 이 계산으로 그린다.
 */
export function faceCard(rect: Rect, width: number): { circle: Rect; name: Rect } {
  const nameH = scaled(NAME_HEIGHT, width);
  const d = Math.max(1, Math.min(rect.w, rect.h - nameH));
  const circle = { x: rect.x + Math.floor((rect.w - d) / 2), y: rect.y, w: d, h: d };
  return { circle, name: { x: rect.x, y: rect.y + d, w: rect.w, h: nameH } };
}

/** 사진을 그리는 자리: circle은 faceCard의 동그라미 정사각, framed는 사방으로 테두리만큼 줄인 칸(폭·높이는 최소 1), plain은 칸 그대로. */
export function pictureArea(look: Look, rect: Rect, width: number): Rect {
  if (look === 'circle') return faceCard(rect, width).circle;
  if (look === 'plain') return rect;
  const f = scaled(FRAME, width);
  return { x: rect.x + f, y: rect.y + f, w: Math.max(1, rect.w - 2 * f), h: Math.max(1, rect.h - 2 * f) };
}
