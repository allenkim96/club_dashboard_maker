import type { AssetRef } from './types';

export type PhotoInput = { src: AssetRef; takenAt: number | null; aspect: number }; // aspect = 가로/세로

export const GAP_MS = 10 * 60 * 1000;
const MAX_PER_GROUP = 4;

/** 받은 순서를 지키며 시간 간격이 큰 곳에서 끊고, 각 구간을 ceil(n/4)개 묶음으로 고르게 나눈다. */
export function groupPhotos(photos: PhotoInput[]): PhotoInput[][] {
  const segments: PhotoInput[][] = [];
  for (const photo of photos) {
    const seg = segments[segments.length - 1];
    const prev = seg?.[seg.length - 1];
    const breaks = prev && prev.takenAt !== null && photo.takenAt !== null
      && Math.abs(photo.takenAt - prev.takenAt) > GAP_MS;
    if (!seg || breaks) segments.push([photo]);
    else seg.push(photo);
  }
  return segments.flatMap(splitEvenly);
}

function splitEvenly(seg: PhotoInput[]): PhotoInput[][] {
  const count = Math.ceil(seg.length / MAX_PER_GROUP);
  const base = Math.floor(seg.length / count);
  const extra = seg.length % count; // 앞 묶음이 하나씩 더 가진다
  const out: PhotoInput[][] = [];
  let at = 0;
  for (let i = 0; i < count; i++) {
    const size = base + (i < extra ? 1 : 0);
    out.push(seg.slice(at, at + size));
    at += size;
  }
  return out;
}
