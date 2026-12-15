import { bundleGeometry, hits } from './place';
import type { Box, Note, PhotosBlock } from './types';

export const NOTE_ONLY_PHOTOS = '글 상자는 사진 묶음에만 넣을 수 있습니다';
export const NOTE_EMPTY = '글 상자에 넣을 글을 쓰세요';
export const NOTE_TOO_LONG = '글 상자의 글은 1000자까지입니다';
export const NO_NOTE = '글 상자를 찾을 수 없습니다';
export const NOTE_SAME = '글 상자가 그대로입니다';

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

const PICTO = /\p{Extended_Pictographic}/u;
const WIDE = /[\p{Script=Hangul}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\uFF00-\uFFEF]/u;

/**
 * 한 글자의 폭(em, 글 상자 설계 5장). 이야기 글꼴(굵게)을 Chrome에서 잰 폭보다 작지 않게 잡았다: 한글·한자·가나·전각 1.0(잰 값 1.0),
 * 그림 문자 1.4(1.37), M W m w @ % &(0.79~1.01)와 그 밖의 ASCII 밖 글자(기호·따옴표, 대개 1.03 이하) 1.05, 라틴 대문자·숫자 0.75(0.31~0.96,
 * 평균 0.64), 띄어쓰기 0.36(0.352), 나머지 ASCII 0.6(소문자 평균 0.54).
 */
function emOf(ch: string): number {
  if (ch === ' ') return 0.36;
  if (PICTO.test(ch)) return 1.4;
  if (WIDE.test(ch)) return 1;
  if (ch > '\u007F' || /[MWmw@%&]/.test(ch)) return 1.05;
  if (/[A-Z0-9]/.test(ch)) return 0.75;
  return 0.6;
}

/**
 * 폭 w(px)인 상자에 글을 다 담는 데 드는 높이(px, 글 상자 설계 5장). 그리기처럼(`word-break: keep-all`, `overflow-wrap: anywhere`)
 * 줄(\n)마다 띄어쓰기로 나뉜 낱말을 앞에서부터 한 줄에 들어가는 만큼 채운다: 낱말 사이의 띄어쓰기도 폭을 차지하고, 들어가지 않는 낱말은
 * 다음 줄에서 시작한다(줄 끝의 띄어쓰기는 매달려 줄을 늘리지 않는다). 한 줄보다 긴 낱말은 글자 단위로 끊는다. 빈 줄도 한 줄이다.
 */
export function noteNeed(text: string, size: number, w: number): number {
  const space = emOf(' ') * size;
  let rows = 0;
  for (const line of text.replace(/\r\n/g, '\n').split('\n')) {
    rows += 1;
    let x = 0; // 지금 줄에 찬 폭(px)
    for (const [i, word] of line.split(' ').entries()) {
      const chars = [...word].map((ch) => emOf(ch) * size);
      const ww = chars.reduce((a, b) => a + b, 0);
      if (i > 0) {
        if (x + space + ww <= w) {
          x += space + ww;
          continue;
        }
        if (ww === 0) {
          x = w; // 겹친 띄어쓰기는 줄 끝에 매달리고, 다음 낱말은 다음 줄에서 시작한다
          continue;
        }
        rows += 1;
        x = 0;
      }
      for (const cw of chars) {
        if (x > 0 && x + cw > w) {
          rows += 1;
          x = 0;
        }
        x += cw;
      }
    }
  }
  return rows * lineHeight(size);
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

/**
 * 글이나 글씨나 폭이 바뀐 글 상자를 다시 맞춘다(글 상자 설계 7장, 부록 A2). next의 x·y·w·size는 fitNote처럼 다듬고(next.box.h는 보지 않는다),
 * h는 새 글이 쓰는 높이(noteNeed)에 prev의 남는 높이(h − 그때 글이 쓰던 높이, 손으로 늘린 만큼)를 k배 해서 더한다. 그래서 글자 크기를
 * 30→40→30으로 바꾸거나 폭을 줄였다가 되돌리면 h도 (반올림 안에서) 돌아온다. h를 통째로 k배 하면 좁아져 늘어난 글 높이까지 불어난다.
 */
export function refitNote(prev: Omit<Note, 'id'>, next: Omit<Note, 'id'>, width: number, k = 1): Omit<Note, 'id'> {
  const fit = fitNote({ ...next, box: { ...next.box, h: 0 } }, width);
  const slack = Math.max(0, prev.box.h - noteNeed(prev.text, prev.size, prev.box.w));
  const h = Math.max(lineHeight(fit.size), noteNeed(fit.text, fit.size, fit.box.w) + Math.round(slack * k));
  return { ...fit, box: { ...fit.box, h } };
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
