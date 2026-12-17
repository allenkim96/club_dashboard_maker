import { memo, useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent, type RefObject } from 'react';
import type { Story } from '../core/types';
import { StoryView, type RenderCtx } from '../render/StoryView';
import type { PieceBox } from './StoryPane';
import { WidthControl } from './WidthControl';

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

/** 줄인 그림은 이야기가 바뀔 때만 다시 그린다(굴릴 때마다 그리지 않는다). */
const MiniPicture = memo(StoryView);

/**
 * 작업 면의 굴림을 스스로 듣는 미니맵. 굴릴 때 편집 화면 전체가 아니라 이것만 다시 그려진다.
 * pad: 작업 면 위 여백(화면 px), zoom: 종이의 배율.
 */
export function StageMinimap(props: {
  story: Story; ctx: RenderCtx; total: number;
  stage: RefObject<HTMLElement | null>; zoom: number; pad: number;
  pieces?: PieceBox[]; gap?: number;
  onJump(imageY: number): void;
  onPickWidth?(width: number): void;
}): React.JSX.Element {
  const { stage, zoom, pad } = props;
  const [scroll, setScroll] = useState({ top: 0, height: 0 });
  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const read = () => setScroll((p) => (p.top === el.scrollTop && p.height === el.clientHeight ? p : { top: el.scrollTop, height: el.clientHeight }));
    read();
    el.addEventListener('scroll', read, { passive: true });
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(read);
    ro?.observe(el);
    return () => {
      el.removeEventListener('scroll', read);
      ro?.disconnect();
    };
  }, [stage, props.total, zoom]);
  const view = { top: (scroll.top - pad) / zoom, height: scroll.height / zoom };
  return <Minimap story={props.story} ctx={props.ctx} total={props.total} view={view} onJump={props.onJump} pieces={props.pieces} gap={props.gap} onPickWidth={props.onPickWidth} />;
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
  /** 움짤이 있을 때 파일 조각의 자리(이미지 px). 움짤이 없으면 그리지 않는다. */
  pieces?: PieceBox[];
  /** 편집 화면의 조각 사이 틈(이미지 px): 미니맵 그림도 같은 틈으로 그려 자리가 맞는다 */
  gap?: number;
  /** 있으면 크기 표시 아래에 폭 단추를 둔다 */
  onPickWidth?(width: number): void;
}): React.JSX.Element {
  const { story, total, view } = props;
  const split = story.blocks.some((b) => b.type === 'gif');
  // 큰 움짤 파일은 받지 않는다: 같은 크기의 띠로 그린다
  const ctx = useMemo<RenderCtx>(() => ({ ...props.ctx, gifUrl: () => null }), [props.ctx]);
  const pieces = split ? props.pieces ?? [] : [];
  const images = pieces.filter((p) => p.kind === 'image').length;
  const gifs = pieces.length - images;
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
          className={`minimap-map${split ? ' is-split' : ''}`}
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
          <div
            className={`minimap-picture${split ? ' pieces' : ''}`}
            style={{ width: `${story.width}px`, transform: `scale(${k})`, ...(split ? { '--split-gap': `${props.gap ?? 0}px` } as CSSProperties : {}) }}
            aria-hidden="true"
          >
            <MiniPicture story={story} ctx={ctx} />
          </div>
          {ticks.map((t) => (
            <span key={t.y} className="minimap-tick num" style={{ top: `${t.y * k}px` }} aria-hidden="true">{t.label}</span>
          ))}
          <div className="minimap-frame" style={{ top: `${top * k}px`, height: `${height * k}px` }} aria-hidden="true" />
        </div>
      </div>
      {split ? (
        <p className="minimap-total num" title="저장될 파일"><span className="minimap-count">{`이미지 ${images}장,`}</span> <span className="minimap-count">{`움짤 ${gifs}개`}</span></p>
      ) : (
        <p className="minimap-total num" title="저장될 이미지의 세로 길이">{thousands.format(Math.round(total))}px</p>
      )}
      {props.onPickWidth && <WidthControl width={story.width} onPick={props.onPickWidth} />}
    </aside>
  );
}
