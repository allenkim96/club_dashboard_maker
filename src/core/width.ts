import type { Box } from './types';

/** 이야기 폭의 범위와 판의 고르기 값(설계 A1). */
export const WIDTH_RANGE = { min: 600, max: 2000 } as const;
export const WIDTH_CHOICES = [800, 1000, 1200, 1600] as const;

export const WIDTH_BAD = '폭은 600~2000px 사이의 정수로 정하세요';
export const WIDTH_SAME = '이미 그 폭입니다';

/** 칸의 변을 k배 해서 반올림한다(설계 A2): x1 = round(x·k), x2 = round((x+w)·k), w = x2 − x1. y·h도 같다 */
export function scaleEdges(box: Box, k: number): Box {
  const x = Math.round(box.x * k);
  const y = Math.round(box.y * k);
  return { x, y, w: Math.round((box.x + box.w) * k) - x, h: Math.round((box.y + box.h) * k) - y };
}
