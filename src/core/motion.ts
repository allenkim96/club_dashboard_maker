export type Burst = { start: number; peak: number; end: number }; // 프레임 번호

const GRID_COLS = 6;
const GRID_ROWS = 8;
const CELLS = GRID_COLS * GRID_ROWS;
const TOP_CELLS = Math.max(1, Math.round(CELLS * 0.1));
const SMOOTH_FRAMES = 5;
const THRESHOLD_RATIO = 0.25;
const MERGE_SECONDS = 0.3;
const MIN_SECONDS = 0.1;
const NOISE_FLOOR = 4; // 평균 밝기 차(0~255). 시험 프레임에서 통째 흔들림의 잔여는 최대 2.8, 움직이는 상자는 30 안팎.

/** 프레임 번호별 움직임 값. [0]은 0. 화면 전체가 같이 움직이면 모든 칸이 함께 올라 중앙값으로 상쇄된다. */
export function motionScores(frames: Uint8Array[], width: number, height: number): number[] {
  if (width < GRID_COLS || height < GRID_ROWS) {
    throw new Error(`motionScores: frame size ${width}x${height} is smaller than the ${GRID_COLS}x${GRID_ROWS} grid`);
  }
  const size = width * height;
  frames.forEach((f, i) => {
    if (f.length < size) throw new Error(`motionScores: frame ${i} has ${f.length} bytes, expected ${size} (${width}x${height})`);
  });

  const colEdges = Array.from({ length: GRID_COLS + 1 }, (_, c) => Math.floor((c * width) / GRID_COLS));
  const rowEdges = Array.from({ length: GRID_ROWS + 1 }, (_, r) => Math.floor((r * height) / GRID_ROWS));
  const cellDiff = new Float64Array(CELLS);
  const sorted = new Float64Array(CELLS);
  const scores: number[] = frames.length ? [0] : [];

  for (let i = 1; i < frames.length; i++) {
    const cur = frames[i]!;
    const prev = frames[i - 1]!;
    for (let r = 0; r < GRID_ROWS; r++) {
      for (let c = 0; c < GRID_COLS; c++) {
        let sum = 0;
        for (let y = rowEdges[r]!; y < rowEdges[r + 1]!; y++) {
          const row = y * width;
          for (let x = colEdges[c]!; x < colEdges[c + 1]!; x++) sum += Math.abs(cur[row + x]! - prev[row + x]!);
        }
        cellDiff[r * GRID_COLS + c] = sum / ((rowEdges[r + 1]! - rowEdges[r]!) * (colEdges[c + 1]! - colEdges[c]!));
      }
    }
    sorted.set(cellDiff);
    sorted.sort();
    let top = 0;
    for (let k = CELLS - TOP_CELLS; k < CELLS; k++) top += sorted[k]!;
    const median = (sorted[CELLS / 2 - 1]! + sorted[CELLS / 2]!) / 2;
    scores.push(Math.max(0, top / TOP_CELLS - median));
  }
  return scores;
}

function movingAverage(scores: number[], window: number): number[] {
  const half = Math.floor(window / 2);
  return scores.map((_, i) => {
    const from = Math.max(0, i - half);
    const to = Math.min(scores.length - 1, i + half);
    let sum = 0;
    for (let k = from; k <= to; k++) sum += scores[k]!;
    return sum / (to - from + 1);
  });
}

/** 움직임이 이어진 덩어리들(앞에서 뒤로). 최댓값이 NOISE_FLOOR보다 작으면 []. */
export function findBursts(scores: number[], fps: number): Burst[] {
  const smooth = movingAverage(scores, SMOOTH_FRAMES);
  const max = smooth.reduce((m, v) => Math.max(m, v), 0);
  if (max < NOISE_FLOOR) return [];
  const threshold = Math.max(max * THRESHOLD_RATIO, NOISE_FLOOR);

  const runs: Burst[] = [];
  for (let i = 0; i < smooth.length; i++) {
    if (smooth[i]! < threshold) continue;
    const last = runs[runs.length - 1];
    if (last && last.end === i - 1) {
      last.end = i;
      if (smooth[i]! > smooth[last.peak]!) last.peak = i;
    } else {
      runs.push({ start: i, peak: i, end: i });
    }
  }

  const maxGap = Math.round(MERGE_SECONDS * fps);
  const merged: Burst[] = [];
  for (const run of runs) {
    const last = merged[merged.length - 1];
    if (last && run.start - last.end <= maxGap) {
      last.end = run.end;
      if (smooth[run.peak]! > smooth[last.peak]!) last.peak = run.peak;
    } else {
      merged.push({ ...run });
    }
  }
  const minFrames = Math.round(MIN_SECONDS * fps);
  // 길이는 평활 전 값으로 잰다: 평활하면 한 프레임짜리 튐도 다섯 프레임으로 퍼진다.
  return merged.filter((b) => {
    let raw = 0;
    for (let i = b.start; i <= b.end; i++) if (scores[i]! >= threshold) raw++;
    return raw >= minFrames;
  });
}

/** 프레임 번호 `count`개(기본 5): 모두 다르고 오름차순. 프레임이 `count`보다 적으면 있는 프레임 모두. */
export function pickCandidates(scores: number[], fps: number, count = 5): number[] {
  const n = scores.length;
  if (n <= count) return Array.from({ length: n }, (_, i) => i);

  const q = Math.round(0.4 * fps);
  const bursts = count === 5 ? findBursts(scores, fps) : [];
  const mid = (a: number, b: number) => Math.round((a + b) / 2);
  let picks: number[];
  if (bursts.length === 0) {
    picks = Array.from({ length: count }, (_, k) => Math.round(((k + 1) * (n - 1)) / (count + 1)));
  } else if (bursts.length === 1) {
    const b = bursts[0]!;
    picks = [b.start - q, mid(b.start, b.peak), b.peak, mid(b.peak, b.end), b.end + q];
  } else {
    const main = bursts[bursts.length - 1]!;
    const prev = bursts[bursts.length - 2]!;
    picks = [bursts[0]!.start - q, prev.peak, main.peak, mid(main.peak, main.end), main.end + q];
  }
  return spread(picks.map((f) => Math.min(Math.max(f, 0), n - 1)), n);
}

/**
 * 모아 보기에 보일 프레임 `count`개(기본 12): 도구 후보(`pickCandidates`)를 모두 넣고, 후보 구간을 앞뒤로 0.4초씩 넓힌
 * 범위(0…frameCount−1 안)에서 고르게 채운다. 모두 다르고 오름차순. 프레임이 `count`보다 적으면 있는 프레임 모두.
 * 후보가 없으면 영상 전체에서 고르게 고른다.
 */
export function framesAround(candidates: number[], frameCount: number, fps: number, count = 12): number[] {
  if (frameCount <= count) return Array.from({ length: frameCount }, (_, i) => i);
  const last = frameCount - 1;
  const picked = [...new Set(candidates.filter((f) => Number.isInteger(f) && f >= 0 && f <= last))].sort((a, b) => a - b);
  // 후보는 다섯 개라 이 경우는 없지만, 칸 수를 넘기지는 않는다.
  if (picked.length >= count) return picked.slice(0, count);

  const q = Math.round(0.4 * fps);
  let lo = picked.length > 0 ? Math.max(0, picked[0]! - q) : 0;
  let hi = picked.length > 0 ? Math.min(last, picked[picked.length - 1]! + q) : last;
  // 범위가 count프레임보다 좁으면(fps가 낮을 때) 양쪽으로 넓힌다. frameCount > count이므로 끝난다.
  while (hi - lo + 1 < count) {
    if (lo > 0) lo--;
    if (hi - lo + 1 < count && hi < last) hi++;
  }

  const taken = new Set(picked);
  const pool: number[] = [];
  for (let f = lo; f <= hi; f++) if (!taken.has(f)) pool.push(f);
  // pool은 need개 이상이므로 간격이 1 이상이고, 고른 자리는 겹치지 않는다.
  const need = count - picked.length;
  const fill = Array.from({ length: need }, (_, k) => pool[need === 1 ? Math.floor((pool.length - 1) / 2) : Math.round((k * (pool.length - 1)) / (need - 1))]!);
  return [...picked, ...fill].sort((a, b) => a - b);
}

/** 겹치거나 뒤집힌 값을 한 프레임씩 밀어 모두 다르고 오름차순이 되게 한다. 값은 0…n−1 안에 남는다(n ≥ 값의 수). */
function spread(frames: number[], n: number): number[] {
  const out = [...frames];
  for (let i = 1; i < out.length; i++) out[i] = Math.max(out[i]!, out[i - 1]! + 1);
  for (let i = out.length - 1; i >= 0; i--) {
    const limit = i === out.length - 1 ? n - 1 : out[i + 1]! - 1;
    out[i] = Math.min(out[i]!, limit);
  }
  return out;
}
