import type { Note, PhotosBlock } from './types';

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
