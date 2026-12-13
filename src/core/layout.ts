import {
  bigCenterLayout, bigSideLayout, bigTopLayout, circlesLayout, columnLayout, grid3Layout, gridLayout, halfLayout, insetLayout,
  justifiedLayout, masonryLayout, panoramaLayout, rowLayout,
} from './shapes';
import type { Box, LayoutKind } from './types';

export type Rect = Box;
export type Layout = { height: number; rects: Rect[] };

export { MAX_ROW_RATIO } from './shapes';

const isPortrait = (a: number) => a < 1;

/** 화면의 고르기 판·MCP 안내·시험이 같이 쓰는 "N장에 잘 맞는" 범위(설계 5.1). 권하는 범위일 뿐 밖이어도 그려진다. */
export const LAYOUT_FIT: Record<LayoutKind, { min: number; max: number }> = {
  auto: { min: 1, max: 12 },
  row: { min: 1, max: 4 },
  column: { min: 1, max: 3 },
  bigTop: { min: 2, max: 5 },
  grid: { min: 4, max: 8 },
  half: { min: 1, max: 1 },
  bigSide: { min: 2, max: 5 },
  bigCenter: { min: 3, max: 7 },
  justified: { min: 4, max: 12 },
  masonry: { min: 4, max: 10 },
  grid3: { min: 6, max: 12 },
  inset: { min: 2, max: 3 },
  panorama: { min: 1, max: 4 },
  circles: { min: 3, max: 8 },
};

export const LAYOUT_NAMES: Record<LayoutKind, string> = {
  auto: '자동',
  row: '한 줄',
  column: '쌓기',
  bigTop: '큰 사진+아래',
  grid: '격자',
  half: '절반',
  bigSide: '큰 사진+옆',
  bigCenter: '가운데 큰 사진',
  justified: '가지런한 줄',
  masonry: '벽돌 쌓기',
  grid3: '3열 격자',
  inset: '속 사진',
  panorama: '파노라마 띠',
  circles: '동그라미 얼굴',
};

export function pickLayout(aspects: number[]): Exclude<LayoutKind, 'auto'> {
  const n = aspects.length;
  if (n <= 1) return aspects.length === 1 && isPortrait(aspects[0]) ? 'half' : 'row';
  if (n >= 5) return 'justified';
  if (n === 2) return aspects.every(a => !isPortrait(a)) ? 'column' : 'row';
  if (aspects.every(isPortrait)) return 'row';
  return n === 3 ? 'bigTop' : 'grid';
}

/** 사진 수가 모자라거나 넘칠 때 실제로 그려지는 배치. 모양 함수는 이 결과만 받는다. */
export function effectiveKind(kind: Exclude<LayoutKind, 'auto'>, n: number): Exclude<LayoutKind, 'auto'> {
  switch (kind) {
    case 'bigSide': return n <= 1 ? 'row' : kind;
    case 'bigCenter': return n <= 2 ? 'row' : kind;
    case 'masonry': return n <= 3 ? 'row' : kind;
    case 'grid3': return n <= 2 ? 'row' : kind;
    case 'inset': return n <= 1 ? 'column' : n >= 4 ? 'bigTop' : kind;
    default: return kind;
  }
}

export function computeLayout(aspects: number[], kind: LayoutKind, width: number): Layout {
  const n = aspects.length;
  if (n === 0) return { height: 0, rects: [] };
  switch (kind === 'auto' ? pickLayout(aspects) : effectiveKind(kind, n)) {
    case 'row': return rowLayout(aspects, width, 0);
    case 'column': return columnLayout(aspects, width);
    case 'bigTop': return bigTopLayout(aspects, width);
    case 'grid': return gridLayout(aspects, width);
    case 'half': return halfLayout(aspects, width);
    case 'bigSide': return bigSideLayout(aspects, width);
    case 'bigCenter': return bigCenterLayout(aspects, width);
    case 'justified': return justifiedLayout(aspects, width);
    case 'masonry': return masonryLayout(aspects, width);
    case 'grid3': return grid3Layout(aspects, width);
    case 'inset': return insetLayout(aspects, width);
    case 'panorama': return panoramaLayout(aspects, width);
    case 'circles': return circlesLayout(aspects, width);
  }
}
