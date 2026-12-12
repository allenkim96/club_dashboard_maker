import { computeLayout } from './layout';
import type { Layout } from './layout';
import type { Box, PhotoItem, PhotosBlock, Turn } from './types';

/** 비율을 모르는 사진(읽지 못한 파일)의 비율. */
export const MISSING_ASPECT = 4 / 3;

/** 돌린 뒤의 비율. 90·270도면 가로와 세로가 바뀐다. */
export function turnedAspect(aspect: number, turn?: Turn): number {
  return turn === 90 || turn === 270 ? 1 / aspect : aspect;
}

/** 사진이 있고 모든 사진에 box가 있는 묶음. */
export function isFree(block: PhotosBlock): boolean {
  return block.items.length > 0 && block.items.every((i) => i.box !== undefined);
}

/** 두 칸이 겹치는가. 가장자리가 맞닿는 것은 겹침이 아니다. */
export function hits(a: Box, b: Box): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

/** box가 placed의 어느 것과 겹치는 동안, 겹치는 것들 가운데 가장 낮은 아래 끝으로 y를 내린다. */
export function pushDown(placed: Box[], box: Box): Box {
  let cur = box;
  for (;;) {
    const over = placed.filter((p) => hits(p, cur));
    if (over.length === 0) return cur;
    cur = { ...cur, y: Math.max(...over.map((p) => p.y + p.h)) };
  }
}

/** 순서대로: 반올림 → 폭·높이 → 자리 → 겹치면 아래로. 바른 칸은 그대로 돌려준다. */
export function repairBoxes(boxes: Box[], width: number): Box[] {
  const out: Box[] = [];
  for (const b of boxes) {
    const w = Math.min(width, Math.max(1, Math.round(b.w)));
    const h = Math.max(1, Math.round(b.h));
    const x = Math.min(width - w, Math.max(0, Math.round(b.x)));
    const y = Math.max(0, Math.round(b.y));
    out.push(pushDown(out, { x, y, w, h }));
  }
  return out;
}

/** aspects: items 순서의, 돌리기 전 비율. */
export function bundleGeometry(block: PhotosBlock, aspects: number[], width: number): Layout {
  if (!isFree(block)) {
    return computeLayout(block.items.map((it, i) => turnedAspect(aspects[i]!, it.turn)), block.layout, width);
  }
  const rects = repairBoxes(block.items.map((it) => it.box!), width);
  return { height: Math.max(...rects.map((r) => r.y + r.h)), rects };
}

/** 칸을 덮는 그림의 크기. aspect는 돌린 비율. */
export function coverSize(aspect: number, box: { w: number; h: number }, zoom: number): { w: number; h: number } {
  return { w: Math.max(box.w, box.h * aspect) * zoom, h: Math.max(box.h, box.w / aspect) * zoom };
}

/** 확대. 없으면 1, 손으로 고친 값은 1~4로 자른다. */
export function zoomOf(item: PhotoItem): number {
  return Math.min(4, Math.max(1, item.zoom ?? 1));
}
