import { computeLayout, effectiveKind, pickLayout } from './layout';
import type { Layout } from './layout';
import { floatingOf } from './looks';
import { scaled } from './shapes';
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

/**
 * 순서대로: 반올림 → 폭·높이 → 자리 → 겹치면 아래로. 바른 칸은 그대로 돌려준다.
 * floating(items 순서의 떠 있는 칸 표, looks.ts의 floatingOf)에서 true인 칸은 반올림과 폭 안으로 넣기만 한다:
 * 밀려 내려가지도 않고 다른 칸을 밀지도 않는다(설계 5.4). 표가 없거나 짧으면 그 칸은 떠 있지 않다.
 */
export function repairBoxes(boxes: Box[], width: number, floating: readonly boolean[] = []): Box[] {
  const out: Box[] = [];
  const placed: Box[] = [];
  boxes.forEach((b, i) => {
    const w = Math.min(width, Math.max(1, Math.round(b.w)));
    const h = Math.max(1, Math.round(b.h));
    const x = Math.min(width - w, Math.max(0, Math.round(b.x)));
    const y = Math.max(0, Math.round(b.y));
    if (floating[i] === true) {
      out.push({ x, y, w, h });
      return;
    }
    const box = pushDown(placed, { x, y, w, h });
    out.push(box);
    placed.push(box);
  });
  return out;
}

/**
 * 템플릿의 칸을 box로 적을 수 있게 다듬는다: w = max(1, min(w, width − x)), h = max(1, h), 끝에 repairBoxes(floating은 그대로 넘긴다).
 * 보통은 아무것도 바꾸지 않는다. 폭을 넘는 부분은 .photos가 이미 잘라 그리므로 보이는 모습이 같다.
 */
export function freezeRects(layout: Layout, width: number, floating: readonly boolean[] = []): Box[] {
  const cut = layout.rects.map((r) => ({ x: r.x, y: r.y, w: Math.max(1, Math.min(r.w, width - r.x)), h: Math.max(1, r.h) }));
  return repairBoxes(cut, width, floating);
}

/** 받은 칸을 고친다(설계 6.2의 3, now는 그 사진의 지금 칸): 반올림, w는 [min(80, now.w), width], h ≥ min(80, now.h), x는 [0, width − w], y ≥ 0. */
export function fitBox(box: Box, now: Box, width: number): Box {
  const w = Math.min(width, Math.max(Math.min(MIN_SIDE, now.w), Math.round(box.w)));
  const h = Math.max(Math.min(MIN_SIDE, now.h), Math.round(box.h));
  return { x: Math.min(width - w, Math.max(0, Math.round(box.x))), y: Math.max(0, Math.round(box.y)), w, h };
}

/** 직접 놓은 묶음의 높이: 칸들 가운데 가장 낮은 아래 끝(칸이 없으면 0). 화면의 끌기도 이것으로 잰다. */
export function bundleBottom(boxes: Box[]): number {
  return Math.max(0, ...boxes.map((b) => b.y + b.h));
}

/** 두 칸이 같은 자리·크기인가 */
export function sameBox(a: Box, b: Box): boolean {
  return a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;
}

/** 묶음의 아래 끝이 갈 수 있는 가장 아래(설계 7.4): max(20000, 지금 묶음 높이). 이미 더 긴 묶음은 더 길어지지 않을 뿐 그 높이까지는 허용한다. */
export function heightLimit(bundleHeight: number): number {
  return Math.max(MAX_BUNDLE_HEIGHT, bundleHeight);
}

/** aspects: items 순서의, 돌리기 전 비율. 직접 놓은 묶음의 떠 있는 칸(floatingOf)은 겹쳐도 그 자리다. */
export function bundleGeometry(block: PhotosBlock, aspects: number[], width: number): Layout {
  if (!isFree(block)) {
    return computeLayout(block.items.map((it, i) => turnedAspect(aspects[i]!, it.turn)), block.layout, width);
  }
  const rects = repairBoxes(block.items.map((it) => it.box!), width, floatingOf(block));
  return { height: bundleBottom(rects), rects };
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
 * 얼굴 카드 n장의 칸(설계 5.3 circles의 줄 규칙, 지름은 card로 고정): 카드는 card × (card + 84), 한 줄에 4장까지(폭에 들어가는 만큼),
 * 줄 수 = ⌈n / 한 줄 최대⌉, 한 줄 장수 = ⌈n / 줄 수⌉(마지막 줄이 나머지), 줄마다 가운데로 모으고 칸 사이 56, 줄 사이 24. top은 첫 줄의 위.
 */
function cardRows(n: number, card: number, width: number, top: number): Box[] {
  const gap = scaled(56, width);
  const rowGap = scaled(24, width);
  const h = card + scaled(84, width);
  const most = Math.min(4, Math.max(1, Math.floor((width + gap) / (card + gap))));
  const rows = Math.ceil(n / most);
  const per = Math.ceil(n / rows);
  const out: Box[] = [];
  for (let r = 0; r < rows; r++) {
    const cnt = Math.min(per, n - r * per);
    const x0 = Math.max(0, Math.floor((width - (cnt * card + (cnt - 1) * gap)) / 2));
    for (let k = 0; k < cnt; k++) out.push({ x: x0 + k * (card + gap), y: top + r * (h + rowGap), w: card, h });
  }
  return out;
}

/**
 * 새 사진들을 있는 칸들 아래에 놓는다: 새 사진끼리 computeLayout(aspects, 'auto', width)로 놓고(freezeRects),
 * existing의 가장 아래 끝만큼 내린 뒤 repairBoxes([...existing, ...새 칸])을 지난 새 칸들만 돌려준다.
 * aspects는 safeAspect와 turnedAspect를 지난 값(돌린 비율)이다.
 * opts.floating: existing의 떠 있는 칸 표(새 칸은 떠 있지 않다). opts.card: 동그라미 얼굴 묶음이면 첫 카드의 지름(설계 5.4):
 * 새 사진은 사진 모양 칸이 아니라 같은 크기의 얼굴 카드를 받고, existing의 아래 끝에서 24 아래부터 줄 규칙대로 놓인다(cardRows).
 */
export function placeBelow(existing: Box[], aspects: number[], width: number, opts: { floating?: readonly boolean[]; card?: number } = {}): Box[] {
  const bottom = bundleBottom(existing);
  const fresh = opts.card !== undefined
    ? cardRows(aspects.length, opts.card, width, bottom + scaled(24, width))
    : freezeRects(computeLayout(aspects, 'auto', width), width).map((b) => ({ ...b, y: b.y + bottom }));
  const floating = [...existing.map((_, i) => opts.floating?.[i] === true), ...fresh.map(() => false)];
  return repairBoxes([...existing, ...fresh], width, floating).slice(existing.length);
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
  if (block.layout !== 'auto') return effectiveKind(block.layout, block.items.length);
  return pickLayout(block.items.map((it, i) => turnedAspect(aspects[i]!, it.turn)));
}

const overlapsOn = (a0: number, a1: number, b0: number, b1: number) => a0 < b1 && a1 > b0;

/**
 * 빈틈 정리(설계 7.7): 크기와 배열 순서는 그대로, 위로 그다음 왼쪽으로 당겨 붙이기를 아무것도 움직이지 않을 때까지 되풀이한다.
 * 칸은 위와 왼쪽으로만 가므로 끝난다. 바른 칸(겹치지 않는 칸)을 받는다.
 * floating에서 true인 칸(떠 있는 칸, 설계 5.4)은 당기지 않고 그 자리에 두며, 다른 칸이 걸리는 것으로도 보지 않는다.
 */
export function tidyBoxes(boxes: Box[], width: number, floating: readonly boolean[] = []): Box[] {
  void width;
  let cur = boxes.map((b) => ({ ...b }));
  const pulled = cur.map((_, k) => k).filter((k) => floating[k] !== true);
  for (;;) {
    let moved = false;
    const placed: Box[] = [];
    for (const i of pulled.slice().sort((a, b) => cur[a]!.y - cur[b]!.y || cur[a]!.x - cur[b]!.x || a - b)) {
      const b = cur[i]!;
      const top = Math.max(0, ...placed.filter((p) => overlapsOn(p.x, p.x + p.w, b.x, b.x + b.w)).map((p) => p.y + p.h));
      const y = Math.min(b.y, top);
      if (y !== b.y) moved = true;
      b.y = y;
      placed.push(b);
    }
    const done: Box[] = [];
    for (const i of pulled.slice().sort((a, b) => cur[a]!.x - cur[b]!.x || cur[a]!.y - cur[b]!.y || a - b)) {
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

/**
 * 두 사진 a, b를 맞바꾸면 화면에 달라지는가(설계 9.12). 직접 놓은 묶음은 칸이 서로 옮겨 가므로 늘 그렇다.
 * 템플릿 묶음은 items에서 두 자리(와 비율)를 맞바꾼 묶음의 보이는 순서(readingOrder)가 지금과 다를 때만 그렇다(큰 사진+아래의 경우 같다).
 * 같은 사진이거나 묶음에 없는 사진이면 false. aspects: items 순서의 돌리기 전 비율(safeAspect로 읽는다). swapPhotos 명령과 화면이 함께 쓴다.
 */
export function swapChangesOrder(block: PhotosBlock, aspects: number[], width: number, a: string, b: string): boolean {
  const i = block.items.findIndex((it) => it.id === a);
  const j = block.items.findIndex((it) => it.id === b);
  if (i < 0 || j < 0 || i === j) return false;
  if (isFree(block)) return true;
  const safe = block.items.map((_, k) => safeAspect(aspects[k]));
  const visible = (blk: PhotosBlock, asp: number[]) => readingOrder(bundleGeometry(blk, asp, width).rects).map((k) => blk.items[k]!.id);
  const seen = visible(block, safe);
  const items = block.items.slice();
  [items[i], items[j]] = [items[j]!, items[i]!];
  [safe[i], safe[j]] = [safe[j]!, safe[i]!];
  return visible({ ...block, items }, safe).some((id, k) => id !== seen[k]);
}

// ---------- 묶음 안에서 옮기기(설계 7.3, 7.5) ----------

/**
 * 명령(setItemBox 등)이 보는 묶음의 칸(items 순서): 직접 놓은 묶음은 repairBoxes(칸들), 그 밖은 얼린 템플릿
 * freezeRects(computeLayout(turnedAspect(safeAspect(비율), turn)들)). 화면의 끌기가 여기서 시작하면 미리 보기·명령과 같은 칸이다.
 * 둘 다 floatingOf(block)을 넘긴다: 떠 있는 칸은 겹친 그 자리다. aspects는 items 순서의 돌리기 전 비율(명령의 aspects로 함께 보낼 값).
 */
export function bundleBoxes(block: PhotosBlock, aspects: number[], width: number): Box[] {
  const floating = floatingOf(block);
  if (isFree(block)) return repairBoxes(block.items.map((it) => it.box!), width, floating);
  const ratios = block.items.map((it, i) => turnedAspect(safeAspect(aspects[i]), it.turn));
  return freezeRects(computeLayout(ratios, block.layout, width), width, floating);
}

/** 한 축으로 current에서 to까지 가 본다: 비어 있으면 to, 막히면 그 사이에서 다른 칸의 가장자리에 딱 붙는 빈 자리 가운데 to에 가장 가까운 것, 없으면 그대로. */
function slide(others: Box[], current: Box, axis: 'x' | 'y', to: number): Box {
  const at = (v: number): Box => (axis === 'x' ? { ...current, x: v } : { ...current, y: v });
  const clear = (b: Box) => !others.some((o) => hits(o, b));
  const from = current[axis];
  if (to === from || clear(at(to))) return to === from ? current : at(to);
  const size = axis === 'x' ? current.w : current.h;
  const lo = Math.min(from, to);
  const hi = Math.max(from, to);
  let best: number | null = null;
  for (const o of others) {
    // 오른쪽(아래)으로 갈 때는 o의 왼쪽(위) 가장자리에 내 오른쪽(아래)이, 반대로 갈 때는 o의 오른쪽(아래)에 내 왼쪽(위)이 붙는다
    const v = to > from ? o[axis] - size : o[axis] + (axis === 'x' ? o.w : o.h);
    if (v < lo || v > hi || !clear(at(v))) continue;
    if (best === null || Math.abs(to - v) < Math.abs(to - best)) best = v;
  }
  return best === null ? current : at(best);
}

/**
 * 끌어 옮기기 한 걸음(설계 7.3). current는 지금까지 받아들인 자리, want는 포인터가 바라는 왼쪽 위(이야기 px). 크기는 그대로다.
 * 바라는 자리를 폭 안과 [0, maxY]로 자른 뒤 가로, 그 결과에서 세로를 따로 해 본다: 막힌 쪽은 이웃의 가장자리에 붙어 멈추고
 * 막히지 않은 쪽은 계속 간다. 이것을 더 움직이지 않을 때까지 되풀이한다(세로로 이웃을 지나 가로가 열리면 한 걸음에 거기까지 간다):
 * 그래서 결과를 current로 다시 넣고 같은 want를 주면 같은 값이다. 축마다 to에 가까워지기만 하므로 끝난다.
 * maxY가 없으면 max(MAX_BUNDLE_HEIGHT − h, current.y). others와 current가 겹치지 않으면 결과도 겹치지 않는다.
 */
export function moveStep(others: Box[], current: Box, want: { x: number; y: number }, width: number, opts: { maxY?: number } = {}): Box {
  const maxY = opts.maxY ?? Math.max(MAX_BUNDLE_HEIGHT - current.h, current.y);
  const x = Math.min(width - current.w, Math.max(0, Math.round(want.x)));
  const y = Math.max(0, Math.min(maxY, Math.round(want.y)));
  let cur = current;
  for (;;) {
    const next = slide(others, slide(others, cur, 'x', x), 'y', y);
    if (next.x === cur.x && next.y === cur.y) return cur;
    cur = next;
  }
}

/** 맞춤 안내선의 자리(묶음 안 px). null이면 그 방향의 선이 없다. */
export type Guides = { x: number | null; y: number | null };

type Snap = { d: number; v: number; line: number };

/** 붙는 곳들 가운데 at에서 tol 안의 가장 가까운 것(같은 거리면 앞의 것). place는 그 선에 붙은 뒤의 자리, ok는 그 자리를 써도 되는가. */
function nearest(best: Snap | null, at: number, lines: number[], tol: number, place: (line: number) => number, ok: (v: number) => boolean): Snap | null {
  for (const line of lines) {
    const d = Math.abs(at - line);
    if (d > tol) continue;
    const v = place(line);
    if (!ok(v)) continue;
    if (best === null || d < best.d) best = { d, v, line };
  }
  return best;
}

/**
 * 옮길 때의 맞춤(설계 7.5). 가로: 왼쪽·오른쪽 가장자리는 묶음의 0, width, 가운데 round(width / 2)와 다른 사진들의 왼쪽·오른쪽 가장자리에,
 * 사진의 가운데는 묶음 가운데에만 붙는다. 세로: 위·아래 가장자리가 0과 다른 사진들의 위·아래 가장자리에 붙는다(묶음의 아래 끝과 세로 가운데는 아니다).
 * 축마다 tol 안에서 가장 가까운 하나에 붙고, 같은 거리면 왼쪽·오른쪽·가운데(세로는 위·아래) 순서다. 붙은 뒤에 폭 밖이나 묶음 위로 나가면 그것에는 붙지 않는다.
 * 붙은 좌표는 정수 px다(가운데에 붙을 때 반올림). 붙지 않은 축은 받은 값 그대로다. tol은 화면 6px에 해당하는 이야기 px(6 / 배율).
 */
export function snapMove(others: Box[], box: Box, width: number, tol: number): { box: Box; guides: Guides } {
  const mid = Math.round(width / 2);
  const xs = [0, width, mid, ...others.flatMap((o) => [o.x, o.x + o.w])];
  const ys = [0, ...others.flatMap((o) => [o.y, o.y + o.h])];
  const inWidth = (x: number) => x >= 0 && x + box.w <= width;
  let gx = nearest(null, box.x, xs, tol, (l) => l, inWidth);
  gx = nearest(gx, box.x + box.w, xs, tol, (l) => l - box.w, inWidth);
  gx = nearest(gx, box.x + box.w / 2, [mid], tol, (l) => Math.round(l - box.w / 2), inWidth);
  const below = (y: number) => y >= 0;
  let gy = nearest(null, box.y, ys, tol, (l) => l, below);
  gy = nearest(gy, box.y + box.h, ys, tol, (l) => l - box.h, below);
  return {
    box: { ...box, x: gx?.v ?? box.x, y: gy?.v ?? box.y },
    guides: { x: gx?.line ?? null, y: gy?.line ?? null },
  };
}

/**
 * 안내선은 걸음을 마친 칸이 실제로 그 선 위에 있을 때만 그린다(설계 7.5): 가로 선은 왼쪽·오른쪽 가장자리, 또는 (묶음 가운데 선이면) 사진의 가운데가
 * 그 위에 있을 때(홀수 폭의 가운데는 반 px 안), 세로 선은 위·아래 가장자리가 그 위에 있을 때.
 */
export function guidesOn(box: Box, guides: Guides, width: number): Guides {
  const onX = (l: number) => box.x === l || box.x + box.w === l || (l === Math.round(width / 2) && Math.abs(box.x + box.w / 2 - l) <= 0.5);
  const onY = (l: number) => box.y === l || box.y + box.h === l;
  return { x: guides.x !== null && onX(guides.x) ? guides.x : null, y: guides.y !== null && onY(guides.y) ? guides.y : null };
}

// ---------- 크기 바꾸기(설계 7.4, 7.5) ----------

/** 크기 손잡이: 네 변(n 위, s 아래, e 오른쪽, w 왼쪽)과 네 모서리. 모서리는 두 글자의 두 가장자리를 맡는다. */
export type Handle = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';
type Side = 'l' | 'r' | 't' | 'b';
/** 칸의 네 가장자리 좌표 */
type Edges = Record<Side, number>;

const edgesOf = (b: Box): Edges => ({ l: b.x, r: b.x + b.w, t: b.y, b: b.y + b.h });
const boxOf = (e: Edges): Box => ({ x: e.l, y: e.t, w: e.r - e.l, h: e.b - e.t });
const HANDLE_LETTER: Record<Side, string> = { l: 'w', r: 'e', t: 'n', b: 's' };
/** 손잡이가 그 가장자리를 맡는가 */
const owns = (handle: Handle, side: Side) => handle.includes(HANDLE_LETTER[side]);

/** 시작 칸에서 손잡이가 맡은 가장자리만 (dx, dy) 이야기 px 옮긴 칸: 화면의 손잡이 끌기가 resizeStep에 주는 want(설계 7.4). */
export function pullEdges(start: Box, handle: Handle, dx: number, dy: number): Box {
  const e = edgesOf(start);
  if (owns(handle, 'l')) e.l += dx;
  if (owns(handle, 'r')) e.r += dx;
  if (owns(handle, 't')) e.t += dy;
  if (owns(handle, 'b')) e.b += dy;
  return boxOf(e);
}

/** 손잡이가 맡은 가장자리는 want의 가장자리 좌표로, 맡지 않은 것은 current의 것으로 읽는다(설계 7.4). */
function readWant(current: Box, handle: Handle, want: Box): Edges {
  const c = edgesOf(current);
  const w = edgesOf(want);
  return { l: owns(handle, 'l') ? w.l : c.l, r: owns(handle, 'r') ? w.r : c.r, t: owns(handle, 't') ? w.t : c.t, b: owns(handle, 'b') ? w.b : c.b };
}

/** 읽은 칸의 폭·높이 가운데 start와 견주어 더 많이 달라진 쪽(같으면 폭). */
function leadOf(start: Box, read: Edges): 'x' | 'y' {
  const dw = Math.abs(read.r - read.l - start.w) / start.w;
  const dh = Math.abs(read.b - read.t - start.h) / start.h;
  return dh > dw ? 'y' : 'x';
}

/** 비율을 지킬 때 크기를 정하는 쪽(설계 7.4의 1): 포인터가 더 많이 간 쪽. start: 끌기를 시작할 때의 칸. 화면은 이 축만 맞춘다(snapResize의 lead). */
export function resizeLead(start: Box, handle: Handle, want: Box): 'x' | 'y' {
  return leadOf(start, readWant(start, handle, want));
}

/** v를 [lo, hi]로 자른다. 수가 아니거나 범위가 비면 keep(지금 값) 그대로. */
function clampOr(v: number, lo: number, hi: number, keep: number): number {
  if (!Number.isFinite(v) || lo > hi) return keep;
  return Math.min(hi, Math.max(lo, v));
}

/**
 * 가장자리 하나를 지금 값에서 to까지 옮겨 본다(moveStep의 slide와 같은 생각): 비어 있으면 to, 막히면 그 사이에서 다른 칸의 가장자리에 딱 붙는
 * 빈 자리 가운데 to에 가장 가까운 것, 없으면 그대로. 오른쪽·아래 가장자리는 이웃의 왼쪽·위에, 왼쪽·위 가장자리는 이웃의 오른쪽·아래에 붙는다.
 */
function slideEdge(others: Box[], e: Edges, side: Side, to: number): Edges {
  const from = e[side];
  if (to === from) return e;
  const at = (v: number): Edges => ({ ...e, [side]: v });
  const clear = (x: Edges) => {
    const b = boxOf(x);
    return !others.some((o) => hits(o, b));
  };
  if (clear(at(to))) return at(to);
  const lo = Math.min(from, to);
  const hi = Math.max(from, to);
  let best: number | null = null;
  for (const o of others) {
    const oe = edgesOf(o);
    const v = side === 'r' ? oe.l : side === 'b' ? oe.t : side === 'l' ? oe.r : oe.b;
    if (v < lo || v > hi || !clear(at(v))) continue;
    if (best === null || Math.abs(to - v) < Math.abs(to - best)) best = v;
  }
  return best === null ? e : at(best);
}

/**
 * 크기 바꾸기를 시작할 때 정하는 한계(설계 7.4): 변마다 min(80, 시작 길이)(이미 짧은 변은 더 줄지 않지만 늘 수는 있다),
 * 아래 끝은 max(20000, 시작할 때 묶음 높이). start: 바꿀 사진의 칸, boxes: 그 묶음의 칸 모두(start 포함). 손잡이와 키가 함께 쓴다.
 */
export function resizeLimits(start: Box, boxes: Box[]): { min: { w: number; h: number }; maxBottom: number } {
  return { min: { w: Math.min(MIN_SIDE, start.w), h: Math.min(MIN_SIDE, start.h) }, maxBottom: heightLimit(bundleBottom(boxes)) };
}

type ResizeOpts = { min: { w: number; h: number }; maxBottom: number; keepRatio?: number; start?: Box };

/**
 * 크기 바꾸기 한 걸음(설계 7.4). current는 지금까지 받아들인 칸. want에서는 손잡이가 맡은 가장자리만 가장자리 좌표로 읽는다(왼쪽 want.x,
 * 오른쪽 want.x + want.w, 위 want.y, 아래 want.y + want.h). 맡지 않은 가장자리(맞은편)는 want에 무엇이 있든 움직이지 않는다.
 * 한계: 왼쪽 0, 오른쪽 width, 위 0, 아래 opts.maxBottom(= max(20000, 시작할 때 묶음 높이)). 변은 opts.min(= min(80, 시작 크기))보다 짧아지지 않는다.
 * 비율 없이: 가장자리마다 바라는 값(반올림, 한계와 min 안)으로 옮겨 보고 막히면 이웃의 가장자리에 딱 붙어 멈춘다. 가로, 그 결과에서 세로를
 * 더 움직이지 않을 때까지 되풀이한다(moveStep처럼: 결과를 current로 다시 넣고 같은 want를 주면 같은 값이다).
 * keepRatio는 모서리 손잡이에서만 본다(설계 7.4의 비율을 지킬 때. 이끄는 쪽은 opts.start와 견준다. 없으면 current).
 * others와 current가 겹치지 않고 current가 한계와 min 안이면 결과도 그렇다. 정수 px.
 */
export function resizeStep(others: Box[], current: Box, handle: Handle, want: Box, width: number, opts: ResizeOpts): Box {
  const read = readWant(current, handle, want);
  const k = opts.keepRatio;
  if (k !== undefined && k > 0 && Number.isFinite(k) && handle.length === 2) return ratioStep(others, current, handle, read, width, opts, k);
  const c = edgesOf(current);
  const { min, maxBottom } = opts;
  const target: Edges = {
    l: owns(handle, 'l') ? clampOr(Math.round(read.l), 0, c.r - min.w, c.l) : c.l,
    r: owns(handle, 'r') ? clampOr(Math.round(read.r), c.l + min.w, width, c.r) : c.r,
    t: owns(handle, 't') ? clampOr(Math.round(read.t), 0, c.b - min.h, c.t) : c.t,
    b: owns(handle, 'b') ? clampOr(Math.round(read.b), c.t + min.h, maxBottom, c.b) : c.b,
  };
  let cur = c;
  for (;;) {
    let next = cur;
    for (const side of ['l', 'r', 't', 'b'] as const) next = slideEdge(others, next, side, target[side]);
    if (next.l === cur.l && next.r === cur.r && next.t === cur.t && next.b === cur.b) return boxOf(cur);
    cur = next;
  }
}

/**
 * 비율을 지키는 걸음(설계 7.4): 이끄는 쪽이 바라는 폭 W를 정한다(폭이면 읽은 폭, 높이면 읽은 높이 × k). 맞은편 모서리에 붙은
 * w = floor(W), h = floor(w / k) 칸 가운데 min 이상·한계 안·겹치지 않는 가장 큰 것(W 이하). 내림이라 한계나 이웃을 1px도 넘지 않는다.
 * W가 min을 채우는 가장 작은 폭보다 작으면 그 폭에서 멈춘다: 변 손잡이가 min에서 멈추는 것(예 6)과 같다(설계 9.9 "손잡이가 더 가지 않는다").
 * 그런 칸이 하나도 없으면 current 그대로다.
 */
function ratioStep(others: Box[], current: Box, handle: Handle, read: Edges, width: number, opts: ResizeOpts, k: number): Box {
  const c = edgesOf(current);
  const W = leadOf(opts.start ?? current, read) === 'x' ? read.r - read.l : (read.b - read.t) * k;
  // 맞은편 모서리(움직이지 않는다)와 그쪽으로 남은 자리
  const left = owns(handle, 'l');
  const up = owns(handle, 't');
  const ax = left ? c.r : c.l;
  const ay = up ? c.b : c.t;
  const roomX = left ? ax : width - ax;
  const roomY = up ? ay : opts.maxBottom - ay;
  const hOf = (w: number) => Math.floor(w / k + 1e-9); // 1e-9: 450.00000000000006 같은 나눗셈 끝수를 내림이 깎지 않게
  let lo = Math.max(opts.min.w, Math.ceil(opts.min.h * k - 1e-9)); // min을 채우는 가장 작은 폭
  while (hOf(lo) < opts.min.h) lo++;
  const clear = (b: Box) => !others.some((o) => hits(o, b));
  for (let w = Math.min(Math.max(Math.floor(W + 1e-9), lo), roomX); w >= lo; w--) {
    const h = hOf(w);
    if (h > roomY) continue;
    const box = { x: left ? ax - w : ax, y: up ? ay - h : ay, w, h };
    if (clear(box)) return box;
  }
  return current;
}

/**
 * 크기를 바꿀 때의 맞춤(설계 7.5): 손잡이가 움직이는 가장자리만 붙는다. 가로는 묶음의 0, width, 가운데 round(width / 2)와 다른 사진들의
 * 왼쪽·오른쪽 가장자리에, 세로는 0과 다른 사진들의 위·아래 가장자리에(snapMove와 같은 붙는 곳). 축마다 tol 안의 가장 가까운 하나(같은 거리면 앞의 것).
 * 붙어서 변이 min보다 짧아지면 그것에는 붙지 않는다. lead(비율을 지킬 때 이끄는 쪽)가 있으면 그 축만, 없으면 손잡이가 맡은 가장자리 모두.
 * box는 맞추기 전의 want다: 붙은 가장자리만 바꾸고(정수 px) 나머지는 받은 값 그대로 둔다. tol은 화면 6px에 해당하는 이야기 px(6 / 배율).
 */
export function snapResize(
  others: Box[], box: Box, handle: Handle, width: number, tol: number, min: { w: number; h: number }, lead?: 'x' | 'y',
): { box: Box; guides: Guides } {
  const e = edgesOf(box);
  const xs = [0, width, Math.round(width / 2), ...others.flatMap((o) => [o.x, o.x + o.w])];
  const ys = [0, ...others.flatMap((o) => [o.y, o.y + o.h])];
  const line = (l: number) => l;
  let gx: Snap | null = null;
  let gy: Snap | null = null;
  if (lead !== 'y') {
    if (owns(handle, 'r')) gx = nearest(null, e.r, xs, tol, line, (v) => v - e.l >= min.w);
    else if (owns(handle, 'l')) gx = nearest(null, e.l, xs, tol, line, (v) => e.r - v >= min.w);
  }
  if (lead !== 'x') {
    if (owns(handle, 'b')) gy = nearest(null, e.b, ys, tol, line, (v) => v - e.t >= min.h);
    else if (owns(handle, 't')) gy = nearest(null, e.t, ys, tol, line, (v) => e.b - v >= min.h);
  }
  let out = box;
  if (gx) out = owns(handle, 'r') ? { ...out, w: gx.v - e.l } : { ...out, x: gx.v, w: e.r - gx.v };
  if (gy) out = owns(handle, 'b') ? { ...out, h: gy.v - e.t } : { ...out, y: gy.v, h: e.b - gy.v };
  return { box: out, guides: { x: gx?.line ?? null, y: gy?.line ?? null } };
}


/** 키 한 걸음이 칸을 바꾸지 못한 까닭: 이웃에 닿음, 묶음 가장자리(폭 밖·위·아래 한계), 더 줄일 수 없음. */
export type Stuck = 'neighbour' | 'edge' | 'min';

/**
 * 키가 바란 칸(want, 지금 칸에서 한 걸음)이 받아들여지지 않았을 때 그 까닭(설계 9.9 알림). 바란 칸의 변이 min보다 짧으면 'min',
 * 폭 밖이나 위 0·아래 maxBottom 밖이면 'edge', 그 밖에는 이웃에 막힌 것이다(걸음이 칸을 바꾸지 못했다는 것을 부르는 쪽이 안다).
 */
export function stuckReason(want: Box, width: number, opts: { min: { w: number; h: number }; maxBottom: number }): Stuck {
  if (want.w < opts.min.w || want.h < opts.min.h) return 'min';
  if (want.x < 0 || want.y < 0 || want.x + want.w > width || want.y + want.h > opts.maxBottom) return 'edge';
  return 'neighbour';
}
