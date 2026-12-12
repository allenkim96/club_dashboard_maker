import { useEffect, useRef, type CSSProperties, type PointerEvent } from 'react';
import { cleanZoom, cropDrag, cropZoom } from '../core/place';
import type { Turn } from '../core/types';

type Point = { x: number; y: number };
/** 자르기의 값: 확대와 보이는 부분(보이는 모습 기준 focus). */
export type CropValue = { zoom: number; focus: Point };

const DRAG_THRESHOLD = 3; // 화면 px: 이보다 적게 움직이면 누르기로 본다
const ZOOM_STEP = 0.1; // 휠 한 칸
const NOTCH = 100; // 화면 px로 재는 휠의 한 칸(Windows의 Chrome·Edge가 마우스 한 칸에 주는 값)

/** 끄는 동안 포인터가 칸 밖으로 나가도 따라오게 한다. 이미 끝난 포인터면 그냥 둔다. */
function capture(el: Element, pointerId: number) {
  try {
    el.setPointerCapture?.(pointerId);
  } catch {
    // 포인터가 이미 떨어졌다(NotFoundError): 붙잡을 것이 없다
  }
}

type Drag = { pointerId: number; x0: number; y0: number; start: CropValue; moved: boolean; last: Point | null };

/**
 * 자르기 상태에서 고른 사진 칸을 덮는 층(설계 9.5). 칸은 그대로이고 안의 그림만 움직인다.
 * 끌면 보이는 부분이 옮겨 간다(끄는 동안 onPreview, 놓을 때 onCommit 한 번). 휠은 포인터 자리를 붙잡고 0.1배씩 확대·축소한다.
 * Ctrl+휠은 종이의 배율이므로 건드리지 않는다. 그 밖의 휠은 작업 면을 굴리지 않게 막는다(React의 onWheel은 막을 수 없다).
 */
export function CropLayer(props: {
  /** 종이 위 사진 칸의 화면 자리(px) */
  style: CSSProperties;
  blockId: string;
  /** 사진 칸의 이야기 px 크기 */
  width: number;
  height: number;
  scale: number;
  /** 돌리기 전 비율 */
  aspect: number;
  turn?: Turn;
  /** 지금 보이는 확대와 보이는 부분(모아 두고 아직 보내지 않은 값까지). 끌기와 휠이 여기서 시작한다. */
  now(): CropValue;
  onPreview(next: CropValue | null): void;
  onCommit(next: CropValue): void;
  onWheel(next: CropValue): void;
}): React.JSX.Element {
  const el = useRef<HTMLDivElement>(null);
  const latest = useRef(props);
  latest.current = props;
  const drag = useRef<Drag | null>(null);
  const stopKeys = useRef<(() => void) | null>(null);

  // ---------- 휠: passive가 아닌 듣기라야 작업 면이 굴러가지 않게 막을 수 있다 ----------
  useEffect(() => {
    const node = el.current;
    if (!node) return;
    let gathered = 0; // 터치패드의 잘게 나뉜 휠을 한 칸이 될 때까지 모은다
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) return; // 종이의 배율(useZoom)이 맡는다
      e.preventDefault();
      let dy = e.deltaY;
      if (dy === 0) return;
      if (e.deltaMode === 0 && Math.abs(dy) < NOTCH / 2) {
        gathered = Math.sign(gathered) === Math.sign(dy) ? gathered + dy : dy;
        if (Math.abs(gathered) < NOTCH) return;
        dy = gathered;
      }
      gathered = 0;
      const p = latest.current;
      const now = p.now();
      const next = cleanZoom(now.zoom + (dy < 0 ? ZOOM_STEP : -ZOOM_STEP)) ?? 1;
      if (next === now.zoom) return;
      const box = node.getBoundingClientRect();
      const s = p.scale > 0 ? p.scale : 1;
      const at = { x: (e.clientX - box.left) / s, y: (e.clientY - box.top) / s };
      p.onWheel({ zoom: next, focus: cropZoom(now.focus, now.zoom, next, at, p.width, p.height, p.aspect, p.turn) });
    };
    node.addEventListener('wheel', onWheel, { passive: false });
    return () => node.removeEventListener('wheel', onWheel);
  }, []);

  useEffect(() => () => stopKeys.current?.(), []);

  /** 끌기를 그만둔다: 명령 없이 미리 보기만 걷는다. 끄는 중이 아니면 아무것도 하지 않는다. */
  function cancel() {
    if (!drag.current) return;
    drag.current = null;
    stopKeys.current?.();
    latest.current.onPreview(null);
  }

  function onPointerDown(e: PointerEvent<HTMLDivElement>) {
    if (e.button !== 0) return;
    e.stopPropagation();
    capture(e.currentTarget, e.pointerId);
    drag.current = { pointerId: e.pointerId, x0: e.clientX, y0: e.clientY, start: props.now(), moved: false, last: null };
    // Esc는 먼저 끌기를 그만둔다(자르기에서 나가기보다 먼저, 설계 9.8의 차례). 창을 떠나도 그만둔다.
    const onKey = (k: KeyboardEvent) => {
      if (k.key !== 'Escape' || !drag.current) return;
      k.preventDefault();
      k.stopPropagation();
      cancel();
    };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('blur', cancel);
    stopKeys.current?.();
    stopKeys.current = () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('blur', cancel);
      stopKeys.current = null;
    };
  }

  function follow(e: PointerEvent<HTMLDivElement>) {
    const d = drag.current;
    if (!d || e.pointerId !== d.pointerId) return;
    const dx = e.clientX - d.x0;
    const dy = e.clientY - d.y0;
    if (!d.moved && Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
    d.moved = true;
    const s = props.scale > 0 ? props.scale : 1;
    d.last = cropDrag(d.start.focus, dx / s, dy / s, props.width, props.height, props.aspect, d.start.zoom, props.turn);
    props.onPreview({ zoom: d.start.zoom, focus: d.last });
  }

  function onPointerUp(e: PointerEvent<HTMLDivElement>) {
    follow(e);
    const d = drag.current;
    if (!d || e.pointerId !== d.pointerId) return;
    drag.current = null;
    stopKeys.current?.();
    if (!d.moved || !d.last) return;
    if (d.last.x === d.start.focus.x && d.last.y === d.start.focus.y) props.onPreview(null);
    else props.onCommit({ zoom: d.start.zoom, focus: d.last });
  }

  const third = (axis: 'v' | 'h', at: string) => (
    <i className={`crop-third is-${axis}`} style={axis === 'v' ? { left: at } : { top: at }} aria-hidden="true" />
  );

  return (
    <div
      ref={el}
      className="crop-layer"
      style={props.style}
      role="group"
      data-overlay-block={props.blockId}
      aria-label="끌어서 보이는 부분 옮기기"
      title="끌어서 보이는 부분 옮기기"
      onPointerDown={onPointerDown}
      onPointerMove={follow}
      onPointerUp={onPointerUp}
      onPointerCancel={cancel}
      onLostPointerCapture={cancel}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
    >
      {third('v', '33.3333%')}
      {third('v', '66.6667%')}
      {third('h', '33.3333%')}
      {third('h', '66.6667%')}
    </div>
  );
}
