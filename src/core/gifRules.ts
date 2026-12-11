/**
 * 움짤의 규칙 가운데 Node 없이 계산되는 것(화면도 쓴다): 장 수, 길이 한계, 크기, 바이트 어림값.
 * 파일을 만드는 쪽은 gif.ts다.
 */
import type { AssetRef } from './types';

export const GIF_FPS = 15;
export const GIF_MIN_SECONDS = 0.5;
export const GIF_MAX_SECONDS = 10;
export const GIF_PORTRAIT_WIDTH = 360;                      // 보는 방향으로 세로가 더 긴 영상
export const GIF_LANDSCAPE_WIDTH = 640;
export type GifSpeed = 1 | 0.5;
export type GifFile = { src: AssetRef; from: number; to: number; speed: GifSpeed; width: number; height: number; bytes: number };

/**
 * 바이트 어림값의 상수(바이트 / (폭 × 높이 × 장 수)). 화면 전체가 장마다 움직이는 시험 영상들에서 0.24(640×360)~0.42(360×640)로
 * 잰 값의 가운데다. 거의 멈춘 시험 영상은 0.06~0.09로 훨씬 작다. 실제 휴대폰 영상으로 다시 맞춘다.
 */
const BYTES_PER_PIXEL_FRAME = 0.32;

/** 폭은 세로 영상 360, 가로 영상 640(원본이 더 좁으면 원본 폭), 높이는 비율대로 반올림. 크기는 보는 방향 기준. */
export function gifSize(videoWidth: number, videoHeight: number): { width: number; height: number } {
  const limit = videoHeight > videoWidth ? GIF_PORTRAIT_WIDTH : GIF_LANDSCAPE_WIDTH;
  const width = Math.min(limit, videoWidth);
  return { width, height: Math.round((videoHeight * width) / videoWidth) };
}

/** 화면의 "약 3MB"용 어림값: 장 수 × 폭 × 높이 × 상수. */
export function estimateGifBytes(width: number, height: number, frames: number): number {
  return Math.round(frames * width * height * BYTES_PER_PIXEL_FRAME);
}

/**
 * 움짤에 들어가는 미리보기 프레임 번호(보이는 차례). 속도 1은 from, from+2, …(초당 30장을 15장으로, 짝수 장 구간은
 * 끝 프레임 하나 앞에서 끝난다), 속도 0.5는 모든 프레임(한 장이 1/15초씩 보여 두 배 느리다). gif.ts의 select와 같은 규칙이다.
 */
export function gifFrames(from: number, to: number, speed: GifSpeed): number[] {
  const step = speed === 1 ? 2 : 1;
  const out: number[] = [];
  for (let f = from; f <= to; f += step) out.push(f);
  return out;
}
