import type { Layout, Rect } from './layout';

export const MAX_ROW_RATIO = 0.9; // 한 줄 높이는 width * 0.9를 넘지 않는다.

const isPortrait = (a: number) => a < 1;

/** 폭 1200 기준 px을 이야기 폭에 맞춘다. */
export const scaled = (v: number, width: number): number => Math.round((v * width) / 1200);

/** 한 줄: 같은 높이로 폭에 맞춘다. 상한을 넘으면 높이를 줄이고 왼쪽에 붙인다. */
export function rowLayout(aspects: number[], width: number, y: number): Layout {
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

export function columnLayout(aspects: number[], width: number): Layout {
  let y = 0;
  const rects = aspects.map(a => {
    const h = Math.round(width / a);
    const r = { x: 0, y, w: width, h };
    y += h;
    return r;
  });
  return { height: y, rects };
}

export function bigTopLayout(aspects: number[], width: number): Layout {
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

export function gridLayout(aspects: number[], width: number): Layout {
  const leftW = Math.floor(width / 2);
  const mean = aspects.reduce((s, a) => s + a, 0) / aspects.length;
  const h = Math.round(leftW / mean);
  const rects = aspects.map((_, i) => {
    const col = i % 2;
    return { x: col ? leftW : 0, y: Math.floor(i / 2) * h, w: col ? width - leftW : leftW, h };
  });
  return { height: Math.ceil(aspects.length / 2) * h, rects };
}

export function halfLayout(aspects: number[], width: number): Layout {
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

/** 한 칸(x, 폭 w) 안에 높이 H를 장수로 나눠 위에서 아래로 쌓는다. 마지막 칸이 나머지 px을 가진다. */
function stackColumn(idxs: number[], x: number, w: number, H: number, rects: Rect[]): void {
  const each = Math.floor(H / idxs.length);
  idxs.forEach((idx, k) => {
    const last = k === idxs.length - 1;
    rects[idx] = { x, y: k * each, w, h: last ? H - k * each : each };
  });
}

/** 남는 사진을 y 아래에 4장씩 한 줄(row)로 놓는다. 돌려주는 값은 늘어난 높이다. */
function overflowRows(idxs: number[], aspects: number[], width: number, y: number, rects: Rect[]): number {
  let bottom = y;
  for (let i = 0; i < idxs.length; i += 4) {
    const chunk = idxs.slice(i, i + 4);
    const row = rowLayout(chunk.map(k => aspects[k]!), width, bottom);
    chunk.forEach((idx, k) => { rects[idx] = row.rects[k]!; });
    bottom += row.height;
  }
  return bottom;
}

/** 큰 사진+옆: 큰 사진은 처음 나오는 가로 사진(없으면 첫 사진), 옆에 4장까지 쌓고 남는 사진은 아래 줄로. 2장 이상을 받는다. */
export function bigSideLayout(aspects: number[], width: number): Layout {
  const found = aspects.findIndex(a => !isPortrait(a));
  const big = found === -1 ? 0 : found;
  const rest = aspects.map((_, i) => i).filter(i => i !== big);
  const side = rest.slice(0, 4);
  const bigW = Math.round(0.64 * width);
  const k = side.length;
  const H = k === 1 ? Math.round(bigW / 1.33) : k === 2 ? Math.round(bigW / 1.25) : Math.round(bigW * 0.9);
  const rects: Rect[] = new Array(aspects.length);
  rects[big] = { x: 0, y: 0, w: bigW, h: H };
  stackColumn(side, bigW, width - bigW, H, rects);
  return { height: overflowRows(rest.slice(4), aspects, width, H, rects), rects };
}

/** 가운데 큰 사진: 가운데는 처음 나오는 세로 사진(없으면 첫 사진), 나머지 6장까지 양옆(왼쪽이 올림)에 쌓고 남는 사진은 아래 줄로. 3장 이상을 받는다. */
export function bigCenterLayout(aspects: number[], width: number): Layout {
  const found = aspects.findIndex(isPortrait);
  const center = found === -1 ? 0 : found;
  const rest = aspects.map((_, i) => i).filter(i => i !== center);
  const side = rest.slice(0, 6);
  const centerW = Math.round(0.44 * width);
  const H = Math.round(centerW / 0.78);
  const leftW = Math.round(0.28 * width);
  const rightX = leftW + centerW;
  const nLeft = Math.ceil(side.length / 2);
  const rects: Rect[] = new Array(aspects.length);
  rects[center] = { x: leftW, y: 0, w: centerW, h: H };
  stackColumn(side.slice(0, nLeft), 0, leftW, H, rects);
  stackColumn(side.slice(nLeft), rightX, width - rightX, H, rects);
  return { height: overflowRows(rest.slice(6), aspects, width, H, rects), rects };
}

/** 가지런한 줄: 줄마다 폭에 꼭 맞고 사진을 자르지 않는다. */
export function justifiedLayout(aspects: number[], width: number): Layout {
  const target = scaled(360, width);
  const rects: Rect[] = [];
  let y = 0;
  let row: number[] = [];
  let sum = 0;
  const closeRow = (fit: boolean) => {
    let h = Math.round(width / sum);
    const loose = !fit && h > scaled(540, width);
    if (loose) h = target;
    let x = 0;
    row.forEach((i, k) => {
      const a = aspects[i]!;
      const last = k === row.length - 1;
      const w = loose ? Math.round(a * h) : last ? width - x : Math.floor(a * h);
      rects[i] = { x, y, w, h };
      x += w;
    });
    y += h;
    row = []; sum = 0;
  };
  aspects.forEach((a, i) => {
    row.push(i); sum += a;
    if (sum * target >= width) closeRow(true);
  });
  if (row.length) closeRow(false);
  return { height: y, rects };
}

/** 벽돌 쌓기: 폭이 반인 두 칸에 더 짧은 칸부터 채우고, 끝은 두 칸 높이의 평균으로 맞춘다. */
export function masonryLayout(aspects: number[], width: number): Layout {
  const leftW = Math.floor(width / 2);
  const cols = [
    { x: 0, w: leftW, y: 0, last: -1 },
    { x: leftW, w: width - leftW, y: 0, last: -1 },
  ];
  const rects: Rect[] = [];
  aspects.forEach((a, i) => {
    const c = cols[cols[1]!.y < cols[0]!.y ? 1 : 0]!;
    const h = Math.round(c.w / a);
    rects[i] = { x: c.x, y: c.y, w: c.w, h };
    c.y += h; c.last = i;
  });
  const end = Math.round((cols[0]!.y + cols[1]!.y) / 2);
  for (const c of cols) if (c.last >= 0) rects[c.last]!.h += end - c.y;
  return { height: end, rects };
}

/** 3열 격자: 줄 높이는 모두 W/3. 3장 줄을 기본으로 모자란 만큼 뒤의 줄을 2장으로 한다. */
export function grid3Layout(aspects: number[], width: number): Layout {
  const n = aspects.length;
  const rem = n % 3;
  const sizes: number[] = [];
  const fullRows = Math.floor(n / 3);
  if (rem === 0) for (let i = 0; i < fullRows; i++) sizes.push(3);
  else if (rem === 2) { for (let i = 0; i < fullRows; i++) sizes.push(3); sizes.push(2); }
  else { for (let i = 0; i < fullRows - 1; i++) sizes.push(3); sizes.push(2, 2); }
  const h = Math.round(width / 3);
  const rects: Rect[] = [];
  let at = 0;
  sizes.forEach((cnt, r) => {
    const cw = Math.floor(width / cnt);
    for (let k = 0; k < cnt; k++, at++) {
      const x = k * cw;
      rects[at] = { x, y: r * h, w: k === cnt - 1 ? width - x : cw, h };
    }
  });
  return { height: sizes.length * h, rects };
}

/** 속 사진: 첫 사진이 바탕, 둘째는 오른쪽 아래, 셋째는 왼쪽 아래에 작게. 2~3장을 받는다. */
export function insetLayout(aspects: number[], width: number): Layout {
  const baseH = Math.round((width * 2) / 3);
  const m = scaled(52, width);
  const sw = scaled(360, width);
  const small = (a: number) => Math.min(Math.round(sw / a), baseH - 2 * m);
  const rects: Rect[] = [{ x: 0, y: 0, w: width, h: baseH }];
  if (aspects.length > 1) { const h = small(aspects[1]!); rects.push({ x: width - m - sw, y: baseH - m - h, w: sw, h }); }
  if (aspects.length > 2) { const h = small(aspects[2]!); rects.push({ x: m, y: baseH - m - h, w: sw, h }); }
  return { height: baseH, rects };
}

/** 파노라마 띠: 사진마다 폭 W의 W/3 높이 띠를 쌓는다. */
export function panoramaLayout(aspects: number[], width: number): Layout {
  const h = scaled(400, width);
  return { height: aspects.length * h, rects: aspects.map((_, i) => ({ x: 0, y: i * h, w: width, h })) };
}

/** 동그라미 얼굴: 한 줄 4장까지, 줄마다 가운데로 모은다. 칸은 지름 d, 높이 d + 이름 자리. 아래 여백은 두지 않는다. */
export function circlesLayout(aspects: number[], width: number): Layout {
  const n = aspects.length;
  const rows = Math.ceil(n / 4);
  const per = Math.ceil(n / rows);
  const gap = scaled(56, width);
  const rowGap = scaled(24, width);
  const top = scaled(24, width);
  const name = scaled(84, width);
  const d = Math.min(scaled(340, width), Math.floor((width - scaled(80, width) - gap * (per - 1)) / per));
  const rects: Rect[] = [];
  for (let r = 0; r < rows; r++) {
    const cnt = Math.min(per, n - r * per);
    const x0 = Math.floor((width - (cnt * d + (cnt - 1) * gap)) / 2);
    const y = top + r * (d + name + rowGap);
    for (let k = 0; k < cnt; k++) rects.push({ x: x0 + k * (d + gap), y, w: d, h: d + name });
  }
  return { height: top + rows * (d + name) + (rows - 1) * rowGap, rects };
}
