import { fitNote, lineHeight, NOTE_MIN_W } from '../core/notes';
import { guidesOn, pullEdges, sameBox, snapMove, snapResize, stuckReason, type Guides, type Handle, type Stuck } from '../core/place';
import type { Box, Note } from '../core/types';

// 글 상자 끌기·손잡이·키의 한 걸음(글 상자 설계 8장). 값은 묶음 안 이야기 px. 사진 끌기와 같은 맞춤(snapMove·snapResize)을 쓰지만
// 막는 칸은 없다: 글 상자는 사진과 다른 글 상자 위를 지나가고 겹쳐 놓을 수 있다. tol이 0이면 맞추지 않는다(Alt, 키).

const NO_GUIDES: Guides = { x: null, y: null };
/** v를 [lo, hi]로 자른다(범위가 비면 lo). */
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** 옮기기: x는 0~width−w, y는 0 이상이고 y+h ≤ maxBottom. 막는 칸 없이 맞춤선만(others는 사진 칸과 다른 글 상자) */
export function noteMoved(start: Box, dx: number, dy: number, others: Box[], width: number, maxBottom: number, tol: number): { box: Box; guides: Guides } {
  const want = { ...start, x: start.x + dx, y: start.y + dy };
  const snapped = tol > 0 ? snapMove(others, want, width, tol) : { box: want, guides: NO_GUIDES };
  const box = {
    ...start,
    x: clamp(Math.round(snapped.box.x), 0, width - start.w),
    y: clamp(Math.round(snapped.box.y), 0, maxBottom - start.h),
  };
  return { box, guides: guidesOn(box, snapped.guides, width) };
}

/** 손잡이로 크기 바꾸기: w ≥ NOTE_MIN_W, h ≥ minH(그 글 상자의 lineHeight), 폭 안, 반대쪽 변은 고정 */
export function noteResized(
  start: Box, handle: Handle, dx: number, dy: number, others: Box[], width: number, minH: number, maxBottom: number, tol: number,
): { box: Box; guides: Guides } {
  const want = pullEdges(start, handle, dx, dy);
  const snapped = tol > 0 ? snapResize(others, want, handle, width, tol, { w: NOTE_MIN_W, h: minH }) : { box: want, guides: NO_GUIDES };
  const s = snapped.box;
  const right = start.x + start.w;
  const bottom = start.y + start.h;
  // 손잡이가 맡은 가장자리만 바라는 자리로(한계와 최소 크기 안), 맡지 않은 가장자리는 시작 그대로
  const l = handle.includes('w') ? clamp(Math.round(s.x), 0, right - NOTE_MIN_W) : start.x;
  const r = handle.includes('e') ? clamp(Math.round(s.x + s.w), l + NOTE_MIN_W, width) : right;
  const t = handle.includes('n') ? clamp(Math.round(s.y), 0, bottom - minH) : start.y;
  const b = handle.includes('s') ? clamp(Math.round(s.y + s.h), t + minH, maxBottom) : bottom;
  const box = { x: l, y: t, w: r - l, h: b - t };
  return { box, guides: guidesOn(box, snapped.guides, width) };
}

/**
 * 코어처럼 다듬은 칸(fitNote: h를 글이 들어가는 높이까지 올린다). 위쪽 손잡이(n, nw, ne)면 늘어난 높이를 위로 올려 아래 변을 그대로 둔다:
 * 반대쪽 변은 고정이고, 글보다 낮게 줄이면 위 변이 글 높이에서 멈춘다(글 상자 설계 8장). 좁혀서 줄이 는 때도 같다. 위 끝(0)에 닿으면 그때만
 * 아래로 는다. 돌려주는 칸은 코어가 다시 다듬어도 그대로다. handle이 null이면(옮기기) fitNote 그대로.
 */
export function noteFitted(note: Omit<Note, 'id'>, box: Box, handle: Handle | null, width: number): Box {
  const fit = fitNote({ ...note, box }, width).box;
  if (!handle?.includes('n') || fit.h <= box.h) return fit;
  return { ...fit, y: Math.max(0, box.y + box.h - fit.h) };
}

/** 글 상자의 키(글 상자 설계 8장): 화살표는 옮기고 Ctrl+화살표는 오른쪽·아래 변을 바꾼다. 비율을 지키며 키우기([ ])는 없다. */
export type NoteKey = { move: [number, number] } | { edge: 'e' | 's'; by: number };

/**
 * 키 한 걸음: 끌기와 같은 noteMoved·noteResized(맞춤 없이)에 코어의 다듬기(fitNote: 글이 들어가는 높이)를 얹은 칸. note는 보이는 글 상자
 * (글·크기), cur는 지금 칸. 칸이 그대로면 stuck에 그 까닭: 가장자리(edge) 또는 더 줄일 수 없음(min, 높이는 글이 들어가는 높이까지).
 */
export function noteNudged(note: Omit<Note, 'id'>, cur: Box, key: NoteKey, width: number, maxBottom: number): { box: Box; stuck: Stuck | null } {
  const step = 'move' in key
    ? noteMoved(cur, key.move[0], key.move[1], [], width, maxBottom, 0)
    : noteResized(cur, key.edge, key.edge === 'e' ? key.by : 0, key.edge === 's' ? key.by : 0, [], width, lineHeight(note.size), maxBottom, 0);
  const box = fitNote({ ...note, box: step.box }, width).box;
  if (!sameBox(box, cur)) return { box, stuck: null };
  const want = 'move' in key ? { ...cur, x: cur.x + key.move[0], y: cur.y + key.move[1] } : key.edge === 'e' ? { ...cur, w: cur.w + key.by } : { ...cur, h: cur.h + key.by };
  const floor = fitNote({ ...note, box: { ...cur, h: 0 } }, width).box.h;
  return { box, stuck: stuckReason(want, width, { min: { w: NOTE_MIN_W, h: floor }, maxBottom }) };
}
