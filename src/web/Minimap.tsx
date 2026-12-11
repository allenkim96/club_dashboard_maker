import { useEffect, useMemo, useRef, type PointerEvent } from 'react';
import type { Story } from '../core/types';
import { StoryView, type RenderCtx } from '../render/StoryView';

export const MINI_WIDTH = 56;
const TICK_EVERY = 1000;
const thousands = new Intl.NumberFormat('en-US');

/** 저장될 이미지 기준 1,000px마다의 눈금(0은 없다). */
export function miniTicks(total: number): { y: number; label: string }[] {
  const ticks: { y: number; label: string }[] = [];
  for (let y = TICK_EVERY; y <= total; y += TICK_EVERY) ticks.push({ y, label: thousands.format(y) });
  return ticks;
}

/** 미니맵이 자기 칸보다 길 때: 보는 틀이 칸 가운데쯤 오도록 미니맵을 굴릴 자리(px). */
export function miniScroll(mapHeight: number, frameTop: number, frameHeight: number, boxHeight: number): number {
  if (boxHeight <= 0 || mapHeight <= boxHeight) return 0;
  const want = frameTop + frameHeight / 2 - boxHeight / 2;
  return Math.max(0, Math.min(mapHeight - boxHeight, want));
}

/**
 * 작업 면 오른쪽의 전체 보기: 저장될 긴 이미지를 통째로 줄인 그림, 지금 보는 부분의 틀, 1,000px 눈금, 전체 길이.
 * 누르거나 끌면 그 자리로 간다.
 */
export function Minimap(props: {
  story: Story;
  /** urlFor는 작은 사본(320)을 준다 */
  ctx: RenderCtx;
  /** 이야기의 전체 높이(이미지 px) */
  total: number;
  /** 지금 작업 면에 보이는 부분(이미지 px) */
  view: { top: number; height: number };
  onJump(imageY: number): void;
}): React.JSX.Element {
  const { story, total, view } = props;
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);
  const k = MINI_WIDTH / story.width;
  const top = Math.max(0, Math.min(total, view.top));
  const height = Math.max(0, Math.min(total - top, view.height - Math.max(0, top - view.top)));
  const ticks = useMemo(() => miniTicks(total), [total]);

  useEffect(() => {
    const el = box.current;
    if (el) el.scrollTop = miniScroll(total * k, top * k, height * k, el.clientHeight);
  }, [total, top, height, k]);

  function jump(e: PointerEvent) {
    const rect = map.current?.getBoundingClientRect();
    if (!rect) return;
    props.onJump(Math.max(0, Math.min(total, (e.clientY - rect.top) / k)));
  }

  return (
    <aside className="minimap" aria-label="전체 보기">
      <div className="minimap-box" ref={box}>
        <div
          className="minimap-map"
          ref={map}
          style={{ width: `${MINI_WIDTH}px`, height: `${total * k}px` }}
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            dragging.current = true;
            e.currentTarget.setPointerCapture?.(e.pointerId);
            jump(e);
          }}
          onPointerMove={(e) => {
            if (dragging.current) jump(e);
          }}
          onPointerUp={() => { dragging.current = false; }}
          onPointerCancel={() => { dragging.current = false; }}
        >
          <div className="minimap-picture" style={{ width: `${story.width}px`, transform: `scale(${k})` }} aria-hidden="true">
            <StoryView story={story} ctx={props.ctx} />
          </div>
          {ticks.map((t) => (
            <span key={t.y} className="minimap-tick num" style={{ top: `${t.y * k}px` }} aria-hidden="true">{t.label}</span>
          ))}
          <div className="minimap-frame" style={{ top: `${top * k}px`, height: `${height * k}px` }} aria-hidden="true" />
        </div>
      </div>
      <p className="minimap-total num" title="저장될 이미지의 세로 길이">{thousands.format(Math.round(total))}px</p>
    </aside>
  );
}
