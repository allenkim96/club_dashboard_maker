import { useCallback, useEffect, useRef, useState } from 'react';

export const ZOOM = { min: 0.25, max: 1, step: 0.05 } as const;

const round5 = (z: number) => Math.round(z * 20) / 20;
const clamp = (z: number) => Math.min(ZOOM.max, Math.max(ZOOM.min, round5(z)));
const keyFor = (activity: string) => `club-post-maker.zoom.${activity}`;

/** 종이가 작업 면 폭의 절반쯤 되는 배율(5% 단위, 25~100%). */
export function fitZoom(stageWidth: number, storyWidth: number): number {
  if (stageWidth <= 0 || storyWidth <= 0) return 1; // 아직 재지 못했다
  return clamp((stageWidth * 0.5) / storyWidth);
}

function readStored(activity: string): number | null {
  try {
    const v = Number(window.localStorage.getItem(keyFor(activity)));
    return Number.isFinite(v) && v >= ZOOM.min && v <= ZOOM.max ? v : null;
  } catch {
    return null;
  }
}

/**
 * 작업 면의 배율. 처음에는 폭에 맞추고, 사용자가 바꾸면 활동마다 기억한다.
 * Ctrl+휠, Ctrl+'+', Ctrl+'-', Ctrl+0(폭에 맞추기)을 듣는다. 저장되는 이미지의 크기와는 상관없다.
 */
export function useZoom(activity: string, stageWidth: number, storyWidth: number): {
  zoom: number;
  set(z: number): void;
  zoomIn(): void;
  zoomOut(): void;
  fit(): void;
} {
  const [chosen, setChosen] = useState<number | null>(() => readStored(activity));
  const fitted = fitZoom(stageWidth, storyWidth);
  const zoom = chosen ?? fitted;
  const now = useRef(zoom);
  now.current = zoom;

  const set = useCallback((z: number) => {
    const next = clamp(z);
    setChosen(next);
    try {
      window.localStorage.setItem(keyFor(activity), String(next));
    } catch {
      // 기억하지 못해도 배율은 바뀐다
    }
  }, [activity]);
  const zoomIn = useCallback(() => set(now.current + ZOOM.step), [set]);
  const zoomOut = useCallback(() => set(now.current - ZOOM.step), [set]);
  const fit = useCallback(() => {
    setChosen(null);
    try {
      window.localStorage.removeItem(keyFor(activity));
    } catch {
      // 위와 같다
    }
  }, [activity]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      if (e.key === '=' || e.key === '+') zoomIn();
      else if (e.key === '-') zoomOut();
      else if (e.key === '0') fit();
      else return;
      e.preventDefault();
    };
    const onWheel = (e: WheelEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.deltaY === 0) return;
      e.preventDefault();
      if (e.deltaY < 0) zoomIn();
      else zoomOut();
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('wheel', onWheel);
    };
  }, [zoomIn, zoomOut, fit]);

  return { zoom, set, zoomIn, zoomOut, fit };
}
