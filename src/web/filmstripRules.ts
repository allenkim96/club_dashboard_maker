/** 필름 띠의 규칙(순수 함수): 컷 표시 옮기기·더하기·빼기, 띠 위의 자리와 프레임, 움짤 구간. 프레임 번호는 0부터다. */
import { GIF_MAX_SECONDS, GIF_MIN_SECONDS } from '../core/gifRules';

export const MAX_MARKERS = 6;
/** 필름 띠의 프레임 빠르기(서버의 PREVIEW_FPS와 같다). 컷의 t(초)는 프레임 번호 / 30이다. */
const STRIP_FPS = 30;

/** 문서의 컷 시각(초)에서 필름 띠의 프레임 번호로(컷 바꾸기). */
export const frameOfCut = (t: number): number => Math.round(t * STRIP_FPS);
/** 움짤 구간을 처음 잡을 때 첫 후보 앞, 마지막 후보 뒤에 두는 여유(초). */
const RANGE_MARGIN_SECONDS = 0.3;

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

/** index번째 표시를 to로 옮긴다. 이웃 표시를 넘지 못하고(이웃 ± 1 프레임에서 멈춘다), 0…frameCount−1 안에 머문다. */
export function moveMarker(markers: number[], index: number, to: number, frameCount: number): number[] {
  const lo = index > 0 ? markers[index - 1]! + 1 : 0;
  const hi = index < markers.length - 1 ? markers[index + 1]! - 1 : frameCount - 1;
  const next = [...markers];
  next[index] = clamp(Math.round(to), lo, hi);
  return next;
}

/** 가장 넓은 빈 구간(앞뒤 끝 포함)의 가운데에 표시를 하나 더한다. 6개이거나 빈 프레임이 없으면 null. */
export function addMarker(markers: number[], frameCount: number): { markers: number[]; added: number } | null {
  if (markers.length >= MAX_MARKERS) return null;
  if (markers.length === 0) {
    if (frameCount < 1) return null;
    const added = Math.floor((frameCount - 1) / 2);
    return { markers: [added], added };
  }
  // 빈 구간마다 [넓이, 넣을 자리]. 넓이는 사이에 남은 프레임 수다.
  const gaps: [number, number][] = [[markers[0]!, Math.floor(markers[0]! / 2)]];
  for (let k = 1; k < markers.length; k++) {
    const a = markers[k - 1]!;
    const b = markers[k]!;
    gaps.push([b - a - 1, Math.floor((a + b) / 2)]);
  }
  const last = markers.at(-1)!;
  gaps.push([frameCount - 1 - last, last + Math.ceil((frameCount - 1 - last) / 2)]);
  let best: [number, number] | null = null;
  for (const g of gaps) if (g[0] > 0 && (best === null || g[0] > best[0])) best = g;
  if (best === null) return null;
  const added = best[1];
  return { markers: [...markers, added].sort((x, y) => x - y), added };
}

/** index번째 표시를 뺀다. 하나만 남았으면 null. */
export function removeMarker(markers: number[], index: number): number[] | null {
  if (markers.length <= 1) return null;
  return markers.filter((_, k) => k !== index);
}

/** 띠의 왼쪽 끝에서 x만큼 떨어진 곳의 프레임. 띠 폭을 프레임 수로 똑같이 나눈 칸 가운데 x가 든 칸이다. */
export function frameAtX(x: number, stripWidth: number, frameCount: number): number {
  if (stripWidth <= 0 || frameCount <= 0) return 0;
  return clamp(Math.floor((x / stripWidth) * frameCount), 0, frameCount - 1);
}

/** 프레임 frame의 칸이 띠에서 시작하는 자리(px). frameAtX의 거꾸로다. */
export const xOfFrame = (frame: number, stripWidth: number, frameCount: number): number =>
  frameCount <= 0 ? 0 : (frame / frameCount) * stripWidth;

/**
 * 컷 번호표(띠 위의 끌 손잡이)를 겹치지 않게 놓는다. centers는 번호표가 가고 싶은 가운데(그 프레임의 가운데, 왼쪽에서 오른쪽 순).
 * 번호표의 폭은 size, 사이는 gap 이상. 모두 [size/2, width − size/2] 안에 머문다. 떨어져 있는 번호표는 제자리에 그대로 두고,
 * 붙은 것끼리는 한 무리로 묶어 무리의 가운데를 바라는 자리들의 가운데에 둔다(옮기는 거리의 제곱 합이 가장 작다).
 */
export function spreadBadges(centers: number[], width: number, size: number, gap = 4): number[] {
  const step = size + gap;
  const lo = size / 2;
  const hi = width - size / 2;
  // 무리: first번째부터 n개. sum은 (바라는 자리 − 무리 안 차례 × step)의 합, pos는 무리 첫 번호표의 자리.
  type Group = { first: number; n: number; sum: number; pos: number };
  const place = (g: Group) => {
    g.pos = Math.max(lo, Math.min(hi - (g.n - 1) * step, g.sum / g.n));
  };
  const groups: Group[] = [];
  centers.forEach((x, i) => {
    const g: Group = { first: i, n: 1, sum: x, pos: x };
    place(g);
    groups.push(g);
    for (;;) {
      const cur = groups.at(-1)!;
      const prev = groups.at(-2);
      if (!prev || prev.pos + prev.n * step <= cur.pos + 1e-9) break;
      prev.sum += cur.sum - cur.n * (cur.first - prev.first) * step;
      prev.n += cur.n;
      groups.pop();
      place(prev);
    }
  });
  return groups.flatMap((g) => Array.from({ length: g.n }, (_, k) => g.pos + k * step));
}

export type Range = { from: number; to: number };

const minFrames = (fps: number) => Math.ceil(GIF_MIN_SECONDS * fps);
const maxFrames = (fps: number) => Math.floor(GIF_MAX_SECONDS * fps);

/**
 * 첫 후보 − 0.3초 … 마지막 후보 + 0.3초. 0…frameCount−1 안으로 자르고, 0.5초보다 짧으면 넓히고 10초보다 길면
 * 가운데를 남겨 줄인다. 후보가 없으면 영상 가운데에서 시작한다.
 */
export function initialRange(candidates: number[], frameCount: number, fps: number): Range {
  const last = Math.max(0, frameCount - 1);
  const first = candidates.length > 0 ? Math.min(...candidates) : Math.floor(last / 2);
  const end = candidates.length > 0 ? Math.max(...candidates) : Math.floor(last / 2);
  const margin = Math.round(RANGE_MARGIN_SECONDS * fps);
  let from = clamp(first - margin, 0, last);
  let to = clamp(end + margin, 0, last);
  const min = Math.min(minFrames(fps), frameCount);
  const max = maxFrames(fps);
  if (to - from + 1 > max) {
    from = Math.round((from + to + 1 - max) / 2);
    to = from + max - 1;
  }
  if (to - from + 1 < min) {
    from = Math.max(0, Math.floor((from + to + 1 - min) / 2));
    to = from + min - 1;
    if (to > last) {
      to = last;
      from = Math.max(0, to - min + 1);
    }
  }
  return { from, to };
}

/**
 * 손잡이 하나(from 또는 to)를 to로 옮긴다. 길이(to − from + 1프레임)가 0.5초보다 짧아지거나 10초보다 길어지지 않는 곳,
 * 영상의 처음과 끝에서 멈춘다. 'both'는 구간을 통째로 옮겨 from을 to에 두고(길이는 그대로), 영상 끝에서 멈춘다.
 */
export function moveRange(range: Range, handle: 'from' | 'to' | 'both', to: number, frameCount: number, fps: number): Range {
  const last = frameCount - 1;
  const at = Math.round(to);
  if (handle === 'both') {
    const length = range.to - range.from;
    const from = clamp(at, 0, Math.max(0, last - length));
    return { from, to: from + length };
  }
  if (handle === 'from') {
    const lo = Math.max(0, range.to - maxFrames(fps) + 1);
    const hi = Math.max(lo, range.to - minFrames(fps) + 1);
    return { from: clamp(at, lo, hi), to: range.to };
  }
  const hi = Math.min(last, range.from + maxFrames(fps) - 1);
  const lo = Math.min(hi, range.from + minFrames(fps) - 1);
  return { from: range.from, to: clamp(at, lo, hi) };
}

/** 프레임 번호를 화면의 초로: 소수 한 자리(7.9초). */
export const secondsLabel = (frame: number, fps: number): string => `${(frame / fps).toFixed(1)}초`;

/** 영상 길이(초)를 자료 칸의 0:12 모양으로. */
export function clockLabel(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
