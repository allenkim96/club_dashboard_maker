import { bundleGeometry, hits } from './place';
import type { Box, Note, PhotosBlock } from './types';

export const NOTE_ONLY_PHOTOS = '글 상자는 사진 묶음에만 넣을 수 있습니다';
export const NOTE_EMPTY = '글 상자에 넣을 글을 쓰세요';
export const NOTE_TOO_LONG = '글 상자의 글은 1000자까지입니다';
export const NO_NOTE = '글 상자를 찾을 수 없습니다';

/** 글 상자 글자 수 한도(코드 포인트). */
export const NOTE_TEXT_MAX = 1000;
export const NOTE_SIZE = { min: 20, max: 80, initial: 30 } as const;
export const NOTE_COLORS = [
  { value: '#111111', name: '검정' },
  { value: '#FFFFFF', name: '흰색' },
  { value: '#F2792B', name: '주황' },
] as const;
export const NOTE_DEFAULTS = { size: 30, color: '#111111', align: 'left' } as const;
export const NOTE_LINE = 1.6;
export const NOTE_MIN_W = 120;
/** 빈 곳 안쪽 여백, 사진 아래에 붙일 때의 위 틈. */
export const NOTE_GAP = 24;
export const NOTE_SPOT_MIN = { w: 240, h: 120 } as const;

/** 한 줄 높이(px). */
export const lineHeight = (size: number): number => Math.ceil(size * NOTE_LINE);

const WIDE = /[\p{Script=Hangul}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\uFF00-\uFFEF\p{Extended_Pictographic}]/u;

/** 한 글자의 폭(em): 한글·한자·전각·그림 문자 1.0, 띄어쓰기 0.35, 나머지 0.6. */
const emOf = (ch: string): number => (ch === ' ' ? 0.35 : WIDE.test(ch) ? 1 : 0.6);

/** 폭 w(px)인 상자에 글을 다 담는 데 드는 높이(px). 줄마다 폭을 어림해 w에서 줄이 바뀐다고 본다. */
export function noteNeed(text: string, size: number, w: number): number {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  let count = 0;
  for (const line of lines) {
    let em = 0;
    for (const ch of line) em += emOf(ch);
    count += Math.max(1, Math.ceil((em * size) / w));
  }
  return count * lineHeight(size);
}

/** 글이 글 상자에 들어갈 수 없는 까닭(공백뿐이거나 너무 긴 글), 바르면 null. */
export function noteTextProblem(text: string): string | null {
  if (text.trim() === '') return NOTE_EMPTY;
  if ([...text].length > NOTE_TEXT_MAX) return NOTE_TOO_LONG;
  return null;
}

const clamp = (v: number, lo: number, hi: number): number => Math.min(Math.max(v, lo), hi);

/** 받기 전에 다듬는다(설계 7장): 크기·폭·자리를 범위에 넣고 h는 글을 다 담게 한다. */
export function fitNote(note: Omit<Note, 'id'>, width: number): Omit<Note, 'id'> {
  const size = clamp(Math.round(note.size), NOTE_SIZE.min, NOTE_SIZE.max);
  const w = clamp(Math.round(note.box.w), NOTE_MIN_W, width);
  const x = clamp(Math.round(note.box.x), 0, width - w);
  const y = Math.max(0, Math.round(note.box.y));
  const h = Math.max(Math.round(note.box.h), lineHeight(size), noteNeed(note.text, size, w));
  return { ...note, size, box: { x, y, w, h } };
}

/** 글 상자들의 y + h 가운데 가장 큰 값, 없으면 0. */
export function notesBottom(block: PhotosBlock): number {
  return Math.max(0, ...(block.notes ?? []).map((n) => n.box.y + n.box.h));
}

/** aspects: items 차례의 돌리기 전 비율(bundleGeometry와 같다). 사진 칸 높이와 글 상자 아래 끝 가운데 큰 쪽(설계 6장). */
export function bundleHeight(block: PhotosBlock, aspects: number[], width: number): number {
  return Math.max(bundleGeometry(block, aspects, width).height, notesBottom(block));
}

/** 빈 곳이 없을 때 사진 아래에 붙이는 글 상자의 왼쪽 여백(오른쪽도 같다). */
const UNDER_INSET = 40;

/** lo, hi와 cuts(lo~hi로 자른 값)를 겹침 없이 작은 차례로. */
const edges = (lo: number, hi: number, cuts: number[]): number[] =>
  [...new Set([lo, hi, ...cuts.map((v) => clamp(v, lo, hi))])].sort((a, b) => a - b);

/** a가 b보다 나은 빈 곳인가: 더 넓고, 넓이가 같으면 위쪽, 그다음 왼쪽. */
const roomier = (a: Box, b: Box): boolean => {
  const d = a.w * a.h - b.w * b.h;
  return d > 0 || (d === 0 && (a.y < b.y || (a.y === b.y && a.x < b.x)));
};

/**
 * 새 글 상자의 자리(설계 7장). 사진 칸(bundleGeometry의 rects)과 이미 있는 글 상자를 막힌 곳으로 보고,
 * 테두리(폭 width, 높이 bundleHeight) 안에서 x·y를 0, 테두리, 막힌 칸들의 변에서 고른 사각형 가운데
 * NOTE_SPOT_MIN 이상이고 막힌 곳과 겹치지 않는 가장 넓은 것(넓이가 같으면 위쪽, 그다음 왼쪽)의 안쪽 NOTE_GAP을 준다.
 * 그런 빈 곳이 없으면 사진 아래(x 40, 폭 − 80, 한 줄 높이)에 붙인다. aspects는 bundleHeight와 같다.
 */
export function noteSpot(block: PhotosBlock, aspects: number[], width: number, size: number = NOTE_DEFAULTS.size): Box {
  const blocked = [...bundleGeometry(block, aspects, width).rects, ...(block.notes ?? []).map((n) => n.box)];
  const height = bundleHeight(block, aspects, width);
  const line = lineHeight(size);
  const xs = edges(0, width, blocked.flatMap((b) => [b.x, b.x + b.w]));
  const ys = edges(0, height, blocked.flatMap((b) => [b.y, b.y + b.h]));
  let best: Box | null = null;
  for (const [i, y] of ys.entries()) {
    for (const y2 of ys.slice(i + 1)) {
      if (y2 - y < NOTE_SPOT_MIN.h) continue;
      for (const [j, x] of xs.entries()) {
        for (const x2 of xs.slice(j + 1)) {
          const r = { x, y, w: x2 - x, h: y2 - y };
          if (r.w < NOTE_SPOT_MIN.w || blocked.some((b) => hits(b, r))) continue;
          if (best === null || roomier(r, best)) best = r;
        }
      }
    }
  }
  if (best === null) return { x: UNDER_INSET, y: height + NOTE_GAP, w: width - 2 * UNDER_INSET, h: line };
  return { x: best.x + NOTE_GAP, y: best.y + NOTE_GAP, w: best.w - 2 * NOTE_GAP, h: Math.max(line, best.h - 2 * NOTE_GAP) };
}
