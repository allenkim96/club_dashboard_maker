import { computeLayout, pickLayout } from './layout';
import type { Layout } from './layout';
import type { Box, LayoutKind, PhotoItem, PhotosBlock, Turn } from './types';

/** 비율을 모르는 사진(읽지 못한 파일)의 비율. */
export const MISSING_ASPECT = 4 / 3;
/** 손으로 줄일 때 한 변의 한계(px). 이미 더 작은 변은 더 줄이지 못할 뿐 그대로 둔다. */
export const MIN_SIDE = 80;
/** 손과 명령이 늘릴 수 있는 묶음 높이(px). 칸의 아래 끝은 max(이 값, 지금 묶음 높이)를 넘지 못한다. */
export const MAX_BUNDLE_HEIGHT = 20000;
/** 부르는 쪽이 보낸 비율을 이 범위로 자른다(20:1 파노라마, 1:20 긴 화면 캡처까지). */
export const MIN_ASPECT = 0.05;
export const MAX_ASPECT = 20;

/** 부르는 쪽(명령의 aspects·aspect)이 보낸 비율. 유한하고 0보다 크면 [0.05, 20]으로 자른 값, 아니면 4/3. 그리기는 쓰지 않는다. */
export function safeAspect(a?: number): number {
  if (a === undefined || !Number.isFinite(a) || a <= 0) return MISSING_ASPECT;
  return Math.min(MAX_ASPECT, Math.max(MIN_ASPECT, a));
}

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

/**
 * 템플릿의 칸을 box로 적을 수 있게 다듬는다: w = max(1, min(w, width − x)), h = max(1, h), 끝에 repairBoxes.
 * 보통은 아무것도 바꾸지 않는다. 폭을 넘는 부분은 .photos가 이미 잘라 그리므로 보이는 모습이 같다.
 */
export function freezeRects(layout: Layout, width: number): Box[] {
  const cut = layout.rects.map((r) => ({ x: r.x, y: r.y, w: Math.max(1, Math.min(r.w, width - r.x)), h: Math.max(1, r.h) }));
  return repairBoxes(cut, width);
}

/** 받은 칸을 고친다(설계 6.2의 3, now는 그 사진의 지금 칸): 반올림, w는 [min(80, now.w), width], h ≥ min(80, now.h), x는 [0, width − w], y ≥ 0. */
export function fitBox(box: Box, now: Box, width: number): Box {
  const w = Math.min(width, Math.max(Math.min(MIN_SIDE, now.w), Math.round(box.w)));
  const h = Math.max(Math.min(MIN_SIDE, now.h), Math.round(box.h));
  return { x: Math.min(width - w, Math.max(0, Math.round(box.x))), y: Math.max(0, Math.round(box.y)), w, h };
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

/** 소수 넷째 자리로 반올림한다. 적히는 focus·글자 자리의 규칙. */
export const round4 = (v: number): number => Math.round(v * 10000) / 10000;

/** 확대 값을 적을 수 있는 값으로: 1~4로 자르고 소수 둘째 자리로 맞춘다. 1이면(또는 숫자가 아니면) undefined(적지 않는다). */
export function cleanZoom(zoom: number): number | undefined {
  if (Number.isNaN(zoom)) return undefined;
  const z = Math.round(Math.min(4, Math.max(1, zoom)) * 100) / 100;
  return z === 1 ? undefined : z;
}

/** 직접 놓은 칸을 90도 돌릴 때의 칸: 가운데를 붙잡고 폭과 높이를 맞바꾼다(설계 6.9). 들어가는지는 부르는 쪽이 본다. */
export function turnedBox(box: Box): Box {
  return { x: Math.round(box.x + box.w / 2 - box.h / 2), y: Math.round(box.y + box.h / 2 - box.w / 2), w: box.h, h: box.w };
}

/**
 * 칸 w×h에 돌린 사진을 그릴 때 돌리기 전 그림을 놓는 틀(칸 기준 px). 그 가운데(= 칸의 가운데)를 기준으로 turn만큼 돌리면 칸을 덮는다.
 * w, h는 정수 px여야 한다(칸은 늘 정수 px다). 아래의 짝수·홀수 규칙과 "정수 px에 놓는다"는 이것을 깔고 있다.
 * 180도는 칸 그대로, 90·270도는 가로·세로를 바꿔 칸의 가운데에 놓는다: 차가 짝수면 left (w−h)/2, top (h−w)/2, h×w 그대로다.
 * 차가 홀수면 가운데는 그대로 두고 사방으로 반 px씩 넓혀 정수 px에 놓는다(반 px 자리는 브라우저가 가장자리를 회색 바탕과 섞는다).
 */
export function turnFrame(w: number, h: number, turn: Turn): { left: number; top: number; width: number; height: number } {
  if (turn === 180) return { left: 0, top: 0, width: w, height: h };
  const odd = (w - h) % 2 !== 0;
  return odd
    ? { left: Math.floor((w - h) / 2), top: Math.floor((h - w) / 2), width: h + 1, height: w + 1 }
    : { left: (w - h) / 2, top: (h - w) / 2, width: h, height: w };
}

/**
 * focus는 보이는 모습 기준이다. 돌리기 전 그림에서 그 점의 좌표 (u, v)(설계 8.3의 표): object-position·transform-origin에 쓴다.
 * round4로 반올림한다: 1 − 0.7이 0.30000000000000004가 되어 HTML에 긴 소수로 적히지 않게.
 */
export function turnedFocus(focus: { x: number; y: number }, turn: Turn): { x: number; y: number } {
  const [x, y] = turn === 90 ? [focus.y, 1 - focus.x] : turn === 180 ? [1 - focus.x, 1 - focus.y] : [1 - focus.y, focus.x];
  return { x: round4(x), y: round4(y) };
}

// ---------- 자르기의 셈(설계 7.10): 칸은 그대로이고 그 안의 그림만 움직인다 ----------

type Point = { x: number; y: number };

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
/** 넘침이 이보다 작은 쪽(반 px)은 움직이지 않는다: 나눌 것이 없다. */
const NO_OVERFLOW = 0.5;

/**
 * object-fit: cover로 w×h 칸에 그리고 zoom배로 키운 사진을 (dx, dy) 이야기 px만큼 끌었을 때의 새 focus.
 * 사진을 왼쪽으로 끌면 오른쪽이 더 보인다(focus.x가 커진다). 넘치지 않는 쪽은 그대로 둔다. aspect는 칸에 그려지는 비율.
 */
export function focusAfterDrag(start: Point, dx: number, dy: number, w: number, h: number, aspect: number, zoom = 1): Point {
  const cover = coverSize(aspect, { w, h }, zoom);
  const overX = cover.w - w;
  const overY = cover.h - h;
  return {
    x: overX > NO_OVERFLOW ? round4(clamp01(start.x - dx / overX)) : start.x,
    y: overY > NO_OVERFLOW ? round4(clamp01(start.y - dy / overY)) : start.y,
  };
}

/** 칸 안의 점 p(칸의 왼쪽 위에서 잰 px)를 붙잡고 zoom을 next로 바꿀 때의 새 focus (설계 7.10). 값은 소수 넷째 자리로 */
export function focusAfterZoom(focus: Point, zoom: number, next: number, p: Point, w: number, h: number, aspect: number): Point {
  const from = coverSize(aspect, { w, h }, zoom);
  const to = coverSize(aspect, { w, h }, next);
  // 그 점의 그림 안 비율 t를 지킨다. 넘치지 않는 쪽(box − cover' = 0)은 나누지 않고 그대로 둔다.
  const axis = (f: number, at: number, box: number, c0: number, c1: number) => {
    if (c1 - box <= NO_OVERFLOW) return f;
    const t = (at - (box - c0) * f) / c0;
    return round4(clamp01((at - t * c1) / (box - c1)));
  };
  return { x: axis(focus.x, p.x, w, from.w, to.w), y: axis(focus.y, p.y, h, from.h, to.h) };
}

/** 보이는 칸에서 잰 벡터를 돌리기 전 틀의 벡터로(그리기의 rotate(turn)을 거꾸로). */
function unturn(dx: number, dy: number, turn: Turn): [number, number] {
  return turn === 90 ? [dy, -dx] : turn === 180 ? [-dx, -dy] : [-dy, dx];
}

/** turnedFocus의 역: 네 번 돌리면 처음이므로 (360 − turn)만큼 더 돌린다. */
const backTurn = (turn: Turn): Turn => ((360 - turn) % 360) as Turn;

/**
 * 자르기에서 끌기(설계 9.5): 보이는 칸 w×h에서 (dx, dy) 이야기 px. aspect는 돌리기 전 비율이다.
 * 돌린 사진은 그리기가 그림을 놓는 틀(turnFrame, 차가 홀수면 반 px씩 넓다)의 좌표로 옮겨 셈하고 보이는 모습 기준 focus로 돌려준다.
 */
export function cropDrag(focus: Point, dx: number, dy: number, w: number, h: number, aspect: number, zoom: number, turn?: Turn): Point {
  if (turn === undefined) return focusAfterDrag(focus, dx, dy, w, h, aspect, zoom);
  const frame = turnFrame(w, h, turn);
  const [u, v] = unturn(dx, dy, turn);
  return turnedFocus(focusAfterDrag(turnedFocus(focus, turn), u, v, frame.width, frame.height, aspect, zoom), backTurn(turn));
}

/** 자르기에서 점 p(보이는 칸의 왼쪽 위에서 잰 px)를 붙잡고 확대를 바꾼다. 돌린 사진은 cropDrag처럼 틀의 좌표로 셈한다. */
export function cropZoom(focus: Point, zoom: number, next: number, p: Point, w: number, h: number, aspect: number, turn?: Turn): Point {
  if (turn === undefined) return focusAfterZoom(focus, zoom, next, p, w, h, aspect);
  const frame = turnFrame(w, h, turn);
  // 틀의 가운데는 칸의 가운데다(turnFrame): 가운데에서 잰 자리를 거꾸로 돌린다.
  const [u, v] = unturn(p.x - w / 2, p.y - h / 2, turn);
  const at = { x: frame.width / 2 + u, y: frame.height / 2 + v };
  return turnedFocus(focusAfterZoom(turnedFocus(focus, turn), zoom, next, at, frame.width, frame.height, aspect), backTurn(turn));
}

/** 자르기의 화살표: 보이는 모습에서 넘치는 쪽만 (dx, dy)만큼(focus의 0~1 값) 옮기고 끝에서 멈춘다. */
export function cropNudge(focus: Point, dx: number, dy: number, w: number, h: number, aspect: number, zoom: number, turn?: Turn): Point {
  let over: { x: boolean; y: boolean };
  if (turn === undefined) {
    const c = coverSize(aspect, { w, h }, zoom);
    over = { x: c.w - w > NO_OVERFLOW, y: c.h - h > NO_OVERFLOW };
  } else {
    const frame = turnFrame(w, h, turn);
    const c = coverSize(aspect, { w: frame.width, h: frame.height }, zoom);
    const u = c.w - frame.width > NO_OVERFLOW;
    const v = c.h - frame.height > NO_OVERFLOW;
    over = turn === 180 ? { x: u, y: v } : { x: v, y: u }; // 90·270도는 보이는 가로가 틀의 세로다
  }
  return {
    x: over.x ? round4(clamp01(focus.x + dx)) : focus.x,
    y: over.y ? round4(clamp01(focus.y + dy)) : focus.y,
  };
}

/**
 * 새 사진들을 있는 칸들 아래에 놓는다: 새 사진끼리 computeLayout(aspects, 'auto', width)로 놓고(freezeRects),
 * existing의 가장 아래 끝만큼 내린 뒤 repairBoxes([...existing, ...새 칸])을 지난 새 칸들만 돌려준다.
 * aspects는 safeAspect와 turnedAspect를 지난 값(돌린 비율)이다.
 */
export function placeBelow(existing: Box[], aspects: number[], width: number): Box[] {
  const bottom = existing.length === 0 ? 0 : Math.max(...existing.map((b) => b.y + b.h));
  const fresh = freezeRects(computeLayout(aspects, 'auto', width), width).map((b) => ({ ...b, y: b.y + bottom }));
  return repairBoxes([...existing, ...fresh], width).slice(existing.length);
}

/**
 * 왼쪽 위에서 오른쪽 아래로 읽는 순서의 색인. 칸들을 (y, x, 색인) 순으로 늘어놓고, 줄에 들지 않은 첫 칸이 줄의 머리다:
 * 위 끝이 머리의 y + h / 2보다 위인 칸이 모두 그 줄이다. 줄 안은 (x, 색인) 순이다.
 */
export function readingOrder(boxes: Box[]): number[] {
  const left = boxes.map((_, i) => i).sort((a, b) => boxes[a]!.y - boxes[b]!.y || boxes[a]!.x - boxes[b]!.x || a - b);
  const order: number[] = [];
  while (left.length > 0) {
    const head = boxes[left[0]!]!;
    const mid = head.y + head.h / 2;
    const row = left.filter((i, k) => k === 0 || boxes[i]!.y < mid).sort((a, b) => boxes[a]!.x - boxes[b]!.x || a - b);
    order.push(...row);
    for (const i of row) left.splice(left.indexOf(i), 1);
  }
  return order;
}

/** 템플릿 묶음이 실제로 그려지는 템플릿. 'auto'면 돌린 비율들로 고른 것, 아니면 block.layout. aspects는 돌리기 전 비율이다. */
export function resolvedLayout(block: PhotosBlock, aspects: number[]): Exclude<LayoutKind, 'auto'> {
  if (block.layout !== 'auto') return block.layout;
  return pickLayout(block.items.map((it, i) => turnedAspect(aspects[i]!, it.turn)));
}

const overlapsOn = (a0: number, a1: number, b0: number, b1: number) => a0 < b1 && a1 > b0;

/**
 * 빈틈 정리(설계 7.7): 크기와 배열 순서는 그대로, 위로 그다음 왼쪽으로 당겨 붙이기를 아무것도 움직이지 않을 때까지 되풀이한다.
 * 칸은 위와 왼쪽으로만 가므로 끝난다. 바른 칸(겹치지 않는 칸)을 받는다.
 */
export function tidyBoxes(boxes: Box[], width: number): Box[] {
  void width;
  let cur = boxes.map((b) => ({ ...b }));
  for (;;) {
    let moved = false;
    const placed: Box[] = [];
    for (const i of cur.map((_, k) => k).sort((a, b) => cur[a]!.y - cur[b]!.y || cur[a]!.x - cur[b]!.x || a - b)) {
      const b = cur[i]!;
      const top = Math.max(0, ...placed.filter((p) => overlapsOn(p.x, p.x + p.w, b.x, b.x + b.w)).map((p) => p.y + p.h));
      const y = Math.min(b.y, top);
      if (y !== b.y) moved = true;
      b.y = y;
      placed.push(b);
    }
    const done: Box[] = [];
    for (const i of cur.map((_, k) => k).sort((a, b) => cur[a]!.x - cur[b]!.x || cur[a]!.y - cur[b]!.y || a - b)) {
      const b = cur[i]!;
      const left = Math.max(0, ...done.filter((p) => overlapsOn(p.y, p.y + p.h, b.y, b.y + b.h)).map((p) => p.x + p.w));
      const x = Math.min(b.x, left);
      if (x !== b.x) moved = true;
      b.x = x;
      done.push(b);
    }
    if (!moved) return cur;
  }
}

/**
 * reorderPhoto가 적을 items의 id 순서. 보이는 순서(readingOrder)가 달라지지 않으면 null. to는 [0, 사진 수 − 1]로 자른다.
 * 템플릿 묶음은 items를 그 순서로 둔 묶음의 보이는 순서가 지금과 같을 때, 직접 놓은 묶음은 순서가 지금과 같을 때 null이다.
 * aspects: items 순서의 돌리기 전 비율.
 */
export function orderAfter(block: PhotosBlock, aspects: number[], width: number, itemId: string, to: number): string[] | null {
  const visible = (b: PhotosBlock, a: number[]) => {
    const rects = bundleGeometry(b, a, width).rects;
    return readingOrder(rects).map((i) => b.items[i]!.id);
  };
  const seen = visible(block, aspects);
  if (!seen.includes(itemId)) return null;
  const next = seen.filter((id) => id !== itemId);
  next.splice(Math.min(seen.length - 1, Math.max(0, Math.trunc(to))), 0, itemId);
  if (next.every((id, i) => id === seen[i])) return null;
  if (isFree(block)) return next;
  const byId = new Map(block.items.map((it, i) => [it.id, { it, aspect: aspects[i]! }]));
  const moved = { ...block, items: next.map((id) => byId.get(id)!.it) };
  const after = visible(moved, next.map((id) => byId.get(id)!.aspect));
  return after.every((id, i) => id === seen[i]) ? null : next;
}
