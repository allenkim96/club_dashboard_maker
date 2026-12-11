import type { LayoutKind } from './types';

export type Rect = { x: number; y: number; w: number; h: number };
export type Layout = { height: number; rects: Rect[] };

export const MAX_ROW_RATIO = 0.9; // 한 줄 높이는 width * 0.9를 넘지 않는다.

const isPortrait = (a: number) => a < 1;

export function pickLayout(aspects: number[]): Exclude<LayoutKind, 'auto'> {
  const n = aspects.length;
  if (n <= 1) return aspects.length === 1 && isPortrait(aspects[0]) ? 'half' : 'row';
  if (n === 2) return aspects.every(a => !isPortrait(a)) ? 'column' : 'row';
  if (aspects.every(isPortrait)) return 'row';
  return n === 3 ? 'bigTop' : 'grid';
}

export function computeLayout(aspects: number[], kind: LayoutKind, width: number): Layout {
  if (aspects.length === 0) return { height: 0, rects: [] };
  switch (kind === 'auto' ? pickLayout(aspects) : kind) {
    case 'row': return rowLayout(aspects, width, 0);
    case 'column': return columnLayout(aspects, width);
    case 'bigTop': return bigTopLayout(aspects, width);
    case 'grid': return gridLayout(aspects, width);
    case 'half': return halfLayout(aspects, width);
  }
}

/** 한 줄: 같은 높이로 폭에 맞춘다. 상한을 넘으면 높이를 줄이고 왼쪽에 붙인다. */
function rowLayout(aspects: number[], width: number, y: number): Layout {
  const sum = aspects.reduce((s, a) => s + a, 0);
  const full = Math.floor(width / sum);
  const cap = Math.floor(width * MAX_ROW_RATIO);
  const capped = full > cap;
  const h = capped ? cap : full;
  const rects: Rect[] = [];
  let x = 0;
  aspects.forEach((a, i) => {
    const last = i === aspects.length - 1;
    const w = capped ? Math.round(a * h) : last ? width - x : Math.floor(a * h);
    rects.push({ x, y, w, h });
    x += w;
  });
  return { height: h, rects };
}

function columnLayout(aspects: number[], width: number): Layout {
  let y = 0;
  const rects = aspects.map(a => {
    const h = Math.round(width / a);
    const r = { x: 0, y, w: width, h };
    y += h;
    return r;
  });
  return { height: y, rects };
}

function bigTopLayout(aspects: number[], width: number): Layout {
  const found = aspects.findIndex(a => !isPortrait(a));
  const top = found === -1 ? 0 : found;
  const rest = aspects.map((_, i) => i).filter(i => i !== top);
  const head = rowLayout([aspects[top]], width, 0);
  const tail = rest.length ? rowLayout(rest.map(i => aspects[i]), width, head.height) : { height: 0, rects: [] };
  const rects: Rect[] = new Array(aspects.length);
  rects[top] = head.rects[0];
  rest.forEach((idx, k) => { rects[idx] = tail.rects[k]; });
  return { height: head.height + tail.height, rects };
}

function gridLayout(aspects: number[], width: number): Layout {
  const leftW = Math.floor(width / 2);
  const mean = aspects.reduce((s, a) => s + a, 0) / aspects.length;
  const h = Math.round(leftW / mean);
  const rects = aspects.map((_, i) => {
    const col = i % 2;
    return { x: col ? leftW : 0, y: Math.floor(i / 2) * h, w: col ? width - leftW : leftW, h };
  });
  return { height: Math.ceil(aspects.length / 2) * h, rects };
}

function halfLayout(aspects: number[], width: number): Layout {
  const w = Math.floor(width / 2);
  let y = 0;
  const rects = aspects.map(a => {
    const h = Math.round(w / a);
    const r = { x: 0, y, w, h };
    y += h;
    return r;
  });
  return { height: y, rects };
}
