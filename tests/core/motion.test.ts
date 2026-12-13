import { describe, expect, test } from 'vitest';
import { findBursts, framesAround, motionScores, pickCandidates } from '../../src/core/motion';

const W = 64;
const H = 112;

/** 길이 n에서 from…to(포함)만 h인 배열 */
const pulse = (n: number, from: number, to: number, h: number) =>
  Array.from({ length: n }, (_, i) => (i >= from && i <= to ? h : 0));

/** 체크무늬 위에 잔 무늬를 얹은 배경. 밝기 100~142 */
const background = (x: number, y: number) =>
  (((x >> 3) + (y >> 3)) & 1 ? 130 : 100) + ((x * 7 + y * 13) % 5) * 3;

type Options = { shake?: boolean; box?: boolean; brightness?: (i: number) => number };

/** 프레임마다 배경이 1~2픽셀씩 통째로 움직인다(shake). 상자는 20~30프레임에서만 움직인다. */
function makeFrames(count: number, { shake = false, box = false, brightness }: Options): Uint8Array[] {
  const frames: Uint8Array[] = [];
  let ox = 0;
  let oy = 0;
  for (let i = 0; i < count; i++) {
    if (shake) { ox += 1 + (i % 2); oy += 1 + ((i >> 1) % 2); }
    const boxX = 8 + 6 * Math.min(Math.max(i - 20, 0), 10);
    const f = new Uint8Array(W * H);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        let v = background(x + ox, y + oy) + (brightness ? brightness(i) : 0);
        if (box && x >= boxX && x < boxX + 16 && y >= 48 && y < 64) v = 255;
        f[y * W + x] = v;
      }
    }
    frames.push(f);
  }
  return frames;
}

const shakeFrames = makeFrames(60, { shake: true });
const shakeWithBoxFrames = makeFrames(60, { shake: true, box: true });
const brightnessFrames = makeFrames(60, { brightness: (i) => (i >= 20 && i < 40 ? 40 : i % 2 ? 15 : 0) });
const shakeBrightnessFrames = makeFrames(60, { shake: true, brightness: (i) => (i >= 20 && i < 40 ? 40 : 0) });

describe('motionScores', () => {
  test('length equals frame count and the first score is 0', () => {
    const s = motionScores(shakeWithBoxFrames, W, H);
    expect(s).toHaveLength(60);
    expect(s[0]).toBe(0);
  });
  test('zero frames and one frame', () => {
    expect(motionScores([], W, H)).toEqual([]);
    expect(motionScores([new Uint8Array(W * H)], W, H)).toEqual([0]);
  });
  test('identical frames score 0 everywhere', () => {
    const f = shakeFrames[0]!;
    expect(motionScores([f, f.slice(), f.slice()], W, H)).toEqual([0, 0, 0]);
  });
  test('a moving box scores far above the still frames', () => {
    const s = motionScores(shakeWithBoxFrames, W, H);
    const still = Math.max(...s.slice(1, 19), ...s.slice(35));
    const moving = Math.max(...s.slice(20, 31));
    expect(moving).toBeGreaterThan(still * 3);
  });
  test('a frame buffer shorter than width x height is an error', () => {
    expect(() => motionScores([new Uint8Array(W * H), new Uint8Array(10)], W, H)).toThrow(/프레임|frame/i);
  });
});

describe('findBursts', () => {
  test('global shake is not motion', () => {
    expect(findBursts(motionScores(shakeFrames, W, H), 30)).toEqual([]);
  });
  test('a moving box over a shaking background is one burst', () => {
    const b = findBursts(motionScores(shakeWithBoxFrames, W, H), 30);
    expect(b).toHaveLength(1);
    expect(b[0]!.peak).toBeGreaterThanOrEqual(19);
    expect(b[0]!.peak).toBeLessThanOrEqual(31);
    expect(b[0]!.start).toBeLessThanOrEqual(b[0]!.peak);
    expect(b[0]!.peak).toBeLessThanOrEqual(b[0]!.end);
  });
  test('a brightness change over the whole frame is not motion', () => {
    expect(findBursts(motionScores(brightnessFrames, W, H), 30)).toEqual([]);
    expect(findBursts(motionScores(shakeBrightnessFrames, W, H), 30)).toEqual([]);
  });
  test('nearby bursts merge, a single-frame spike is dropped', () => {
    const near = pulse(120, 40, 50, 40).map((v, i) => (i >= 55 && i <= 65 ? 40 : v));
    expect(findBursts(near, 30)).toHaveLength(1);
    const far = pulse(160, 40, 50, 40).map((v, i) => (i >= 100 && i <= 110 ? 40 : v));
    expect(findBursts(far, 30)).toHaveLength(2);
    const spike = pulse(120, 40, 55, 40).map((v, i) => (i === 100 ? 40 : v));
    expect(findBursts(spike, 30)).toHaveLength(1);
  });
  test('a lone glitch that clears the threshold after the swing is not a burst', () => {
    const s = pulse(200, 60, 75, 40).map((v, i) => (i === 150 ? 50 : v));
    const b = findBursts(s, 30);
    expect(b).toHaveLength(1);
    expect(b[0]!.peak).toBeGreaterThanOrEqual(58);
    expect(b[0]!.end).toBeLessThanOrEqual(80);
    const c = pickCandidates(s, 30);
    expect(c[2]).toBeGreaterThanOrEqual(58);
    expect(c[2]).toBeLessThanOrEqual(77);
    expect(c[4]).toBeLessThan(100);
  });
  test('scores below the noise floor give no burst, also when empty', () => {
    expect(findBursts([], 30)).toEqual([]);
    expect(findBursts(new Array(100).fill(0), 30)).toEqual([]);
    expect(findBursts(pulse(100, 40, 60, 0.5), 30)).toEqual([]);
  });
  test('a burst reports start <= peak <= end around the pulse', () => {
    const [b] = findBursts(pulse(150, 60, 75, 40), 30);
    expect(b!.start).toBeGreaterThanOrEqual(56);
    expect(b!.start).toBeLessThanOrEqual(62);
    expect(b!.end).toBeGreaterThanOrEqual(73);
    expect(b!.end).toBeLessThanOrEqual(79);
    expect(b!.peak).toBeGreaterThanOrEqual(b!.start);
    expect(b!.peak).toBeLessThanOrEqual(b!.end);
  });
  test('other frame rates scale the merge gap', () => {
    // 10 fps: 0.3 s = 3 frames, 30 fps: 9 frames; a 7-frame gap between smoothed bursts
    const s = pulse(80, 20, 29, 40).map((v, i) => (i >= 40 && i <= 49 ? 40 : v));
    expect(findBursts(s, 10)).toHaveLength(2);
    expect(findBursts(s, 30)).toHaveLength(1);
  });
});

describe('pickCandidates', () => {
  test('no motion → evenly spaced', () =>
    expect(pickCandidates(new Array(121).fill(0), 30)).toEqual([20, 40, 60, 80, 100]));
  test('one burst → setup, backswing, impact, follow, finish', () => {
    const c = pickCandidates(pulse(150, 60, 75, 40), 30);
    expect(c).toHaveLength(5);
    expect(c[0]).toBeLessThan(58); expect(c[0]).toBeGreaterThan(40);
    expect(c[2]).toBeGreaterThanOrEqual(58); expect(c[2]).toBeLessThanOrEqual(77);
    expect(c[4]).toBeGreaterThan(77); expect(c[4]).toBeLessThan(95);
  });
  test('two bursts → one cut from the earlier burst, three around the last', () => {
    const s = pulse(240, 40, 55, 30).map((v, i) => (i >= 160 && i <= 178 ? 40 : v));
    const c = pickCandidates(s, 30);
    expect(c[0]).toBeLessThan(40);
    expect(c[1]).toBeGreaterThanOrEqual(38); expect(c[1]).toBeLessThanOrEqual(57);
    expect(c[2]).toBeGreaterThanOrEqual(158); expect(c[2]).toBeLessThanOrEqual(180);
    expect(c[4]).toBeGreaterThan(178);
  });
  test('candidates are distinct and ascending', () => {
    for (const s of [pulse(40, 0, 6, 40), pulse(40, 33, 39, 40), pulse(8, 2, 5, 40)]) {
      const c = pickCandidates(s, 30);
      expect(c).toHaveLength(5);
      expect(new Set(c).size).toBe(c.length);
      expect([...c].sort((a, b) => a - b)).toEqual(c);
      c.forEach((f) => { expect(f).toBeGreaterThanOrEqual(0); expect(f).toBeLessThan(s.length); });
    }
  });
  test('fewer frames than count → every frame', () => {
    expect(pickCandidates([0, 0, 0], 30)).toEqual([0, 1, 2]);
    expect(pickCandidates([], 30)).toEqual([]);
    expect(pickCandidates([40], 30)).toEqual([0]);
  });
  test('a count other than 5 is spaced evenly', () =>
    expect(pickCandidates(pulse(100, 40, 50, 40), 30, 4)).toEqual([20, 40, 59, 79]));
  test('works at other frame rates', () => {
    const c = pickCandidates(pulse(100, 40, 50, 40), 10);
    expect(c).toHaveLength(5);
    expect([...new Set(c)].sort((a, b) => a - b)).toEqual(c);
  });
});

describe('framesAround', () => {
  /** 모두 다르고 오름차순인지, 후보를 모두 담는지. */
  const check = (out: number[], candidates: number[], frameCount: number, count = 12) => {
    expect(out).toHaveLength(Math.min(count, frameCount));
    expect([...new Set(out)].sort((a, b) => a - b)).toEqual(out);
    for (const c of candidates) expect(out).toContain(c);
    out.forEach((f) => { expect(f).toBeGreaterThanOrEqual(0); expect(f).toBeLessThan(frameCount); });
  };

  test('keeps every candidate and fills evenly within 0.4 s around them', () => {
    // 몸통을 이루는 프레임(움직임 덩어리)으로 고른 후보와 같은 꼴.
    const candidates = pickCandidates(pulse(600, 300, 330, 40), 30);
    const out = framesAround(candidates, 600, 30);
    check(out, candidates, 600);
    expect(out[0]).toBe(candidates[0]! - 12);
    expect(out[out.length - 1]).toBe(candidates[candidates.length - 1]! + 12);
    // 고르게: 이웃한 두 프레임 사이가 범위를 칸 수로 나눈 것의 두 배를 넘지 않는다.
    const span = out[out.length - 1]! - out[0]!;
    for (let i = 1; i < out.length; i++) expect(out[i]! - out[i - 1]!).toBeLessThanOrEqual(Math.ceil((2 * span) / 11));
  });

  test('stays inside the video at both ends', () => {
    check(framesAround([0, 1, 2, 3, 4], 60, 30), [0, 1, 2, 3, 4], 60);
    expect(Math.max(...framesAround([0, 1, 2, 3, 4], 60, 30))).toBeLessThanOrEqual(4 + 12);
    check(framesAround([55, 56, 57, 58, 59], 60, 30), [55, 56, 57, 58, 59], 60);
    expect(Math.min(...framesAround([55, 56, 57, 58, 59], 60, 30))).toBeGreaterThanOrEqual(55 - 12);
  });

  test('a short video gives every frame', () => {
    expect(framesAround([1, 2, 3, 4, 5], 8, 30)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(framesAround([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], 12, 30)).toHaveLength(12);
    expect(framesAround([], 0, 30)).toEqual([]);
  });

  test('widens a narrow range at a low frame rate', () => {
    // 5fps면 0.4초는 2프레임이다. 후보 둘레 범위가 12프레임보다 좁으면 넓힌다.
    check(framesAround([50, 51, 52], 100, 5), [50, 51, 52], 100);
    check(framesAround([0, 1], 13, 5), [0, 1], 13);
  });

  test('without candidates it spreads over the whole video', () => {
    const out = framesAround([], 300, 30);
    check(out, [], 300);
    expect(out).toEqual([0, 27, 54, 82, 109, 136, 163, 190, 217, 245, 272, 299]);
    expect(out[0]).toBe(0);
    expect(out[out.length - 1]).toBe(299);
  });
});
