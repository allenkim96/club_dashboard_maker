import { useEffect, useRef, useState, type PointerEvent } from 'react';

const TICK_EVERY = 500;
const NUMBER_EVERY = 1000;
const DRAG_THRESHOLD = 4; // 화면 px: 이보다 적게 움직이면 누르기로 본다
const EDGE = 48; // 칸 끝에서 이만큼 안이면 굴린다(화면 px)
const SCROLL_STEP = 14;

const thousands = new Intl.NumberFormat('en-US');

/** 저장될 이미지 기준 0부터 500마다 눈금, 1000마다 숫자('1,000'). */
export function railTicks(totalHeight: number): { y: number; label: string | null }[] {
  const ticks: { y: number; label: string | null }[] = [];
  for (let y = 0; y <= totalHeight; y += TICK_EVERY) {
    ticks.push({ y, label: y % NUMBER_EVERY === 0 ? thousands.format(y) : null });
  }
  return ticks;
}

/** 이미지 y에서 가장 가까운 블록 경계(0..n). 경계 n은 마지막 블록의 끝이다. */
export function nearestBoundary(y: number, blockTops: number[], end: number): number {
  const bounds = [...blockTops, end];
  let best = 0;
  for (let i = 1; i < bounds.length; i++) if (Math.abs(bounds[i]! - y) < Math.abs(bounds[best]! - y)) best = i;
  return best;
}

type Drag = { from: number; startY: number; moved: boolean; boundary: number; y: number };

/**
 * 이야기 왼쪽의 야드 눈금자. 블록마다 둥근 티 마커(손잡이), 로고 자리에 깃대, 맨 아래에 전체 길이.
 * 위치는 모두 이미지 px × scale.
 */
export function YardRail(props: {
  blockTops: number[];
  totalHeight: number;
  scale: number;
  selectedIndex: number | null;
  /** 끝에 붙는 로고의 위치(이미지 px). 없으면 깃대를 세우지 않는다. */
  logoTop?: number | null;
  onSelect?(index: number): void;
  /** from번째 블록을 to(옮긴 뒤의 자리, moveBlock의 to)로 */
  onMove?(from: number, to: number): void;
  /** 끄는 동안 놓일 경계(0..n), 끝나면 null */
  onDragTarget?(boundary: number | null): void;
}): React.JSX.Element {
  const { blockTops, totalHeight, scale, selectedIndex, logoTop = null } = props;
  const rail = useRef<HTMLDivElement>(null);
  const [drag, setDragState] = useState<Drag | null>(null);
  const dragRef = useRef<Drag | null>(null);
  const pointerY = useRef(0);
  const frame = useRef<number | null>(null);
  const suppressClick = useRef(false);
  const end = logoTop ?? totalHeight;
  const height = totalHeight * scale;

  const setDrag = (d: Drag | null) => {
    dragRef.current = d;
    setDragState(d);
  };

  function imageY(clientY: number): number {
    const top = rail.current?.getBoundingClientRect().top ?? 0;
    return scale > 0 ? (clientY - top) / scale : 0;
  }

  function follow(clientY: number) {
    const d = dragRef.current;
    if (!d) return;
    const moved = d.moved || Math.abs(clientY - d.startY) > DRAG_THRESHOLD;
    if (!moved) return;
    const y = Math.max(0, Math.min(end, imageY(clientY)));
    const boundary = nearestBoundary(y, blockTops, end);
    if (boundary !== d.boundary || !d.moved) props.onDragTarget?.(boundary);
    setDrag({ ...d, moved, boundary, y });
  }

  // 긴 이야기: 칸의 위·아래 끝에 닿으면 칸을 굴리며 계속 따라간다.
  function autoScroll() {
    frame.current = null;
    const d = dragRef.current;
    const scroller = rail.current?.closest<HTMLElement>('.col');
    if (!d || !scroller) return;
    const r = scroller.getBoundingClientRect();
    const step = pointerY.current < r.top + EDGE ? -SCROLL_STEP : pointerY.current > r.bottom - EDGE ? SCROLL_STEP : 0;
    if (step !== 0 && d.moved) {
      scroller.scrollTop += step;
      follow(pointerY.current);
    }
    frame.current = requestAnimationFrame(autoScroll);
  }

  function onPointerDown(index: number, e: PointerEvent<HTMLButtonElement>) {
    if (e.button !== 0) return;
    // 끈 뒤의 click이 오지 않는 브라우저도 있다: 새로 누르면 지난 끌기의 click 막기는 끝난다.
    suppressClick.current = false;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    pointerY.current = e.clientY;
    setDrag({ from: index, startY: e.clientY, moved: false, boundary: index, y: blockTops[index] ?? 0 });
    if (typeof requestAnimationFrame === 'function') frame.current = requestAnimationFrame(autoScroll);
  }

  function onPointerMove(e: PointerEvent<HTMLButtonElement>) {
    pointerY.current = e.clientY;
    follow(e.clientY);
  }

  function finish(commit: boolean) {
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    frame.current = null;
    const d = dragRef.current;
    if (!d) return;
    if (d.moved) {
      suppressClick.current = true;
      props.onDragTarget?.(null);
      const { from, boundary } = d;
      if (commit && boundary !== from && boundary !== from + 1) props.onMove?.(from, boundary > from ? boundary - 1 : boundary);
    }
    setDrag(null);
  }

  useEffect(() => () => {
    if (frame.current !== null) cancelAnimationFrame(frame.current);
  }, []);

  return (
    <div className="rail" ref={rail} style={{ height: `${height}px` }} aria-label="야드 눈금자">
      <div className="rail-line" aria-hidden="true" />
      {railTicks(totalHeight).map((t) => (
        <div key={t.y} className={t.label === null ? 'rail-tick' : 'rail-tick is-major'} style={{ top: `${t.y * scale}px` }} aria-hidden="true">
          {t.label !== null && <span className="rail-number num">{t.label}</span>}
        </div>
      ))}
      {logoTop !== null && (
        <div className="rail-flag" style={{ top: `${logoTop * scale}px` }} title="로고가 붙는 자리" aria-hidden="true">
          <span className="rail-flag-pole" />
          <span className="rail-flag-cloth" />
        </div>
      )}
      {blockTops.map((top, i) => {
        const dragging = drag?.moved === true && drag.from === i;
        return (
          <button
            key={i}
            type="button"
            className={`rail-tee${dragging ? ' is-dragging' : ''}`}
            style={{ top: `${(dragging ? drag.y : top) * scale}px` }}
            aria-label={`${i + 1}번째 블록, 끌어서 순서 바꾸기`}
            aria-pressed={selectedIndex === i}
            onPointerDown={(e) => onPointerDown(i, e)}
            onPointerMove={onPointerMove}
            onPointerUp={() => finish(true)}
            onPointerCancel={() => finish(false)}
            onClick={(e) => {
              e.stopPropagation();
              if (suppressClick.current) {
                suppressClick.current = false;
                return;
              }
              props.onSelect?.(i);
            }}
          />
        );
      })}
      <p className="rail-total num" style={{ top: `${height}px` }}>
        전체 {thousands.format(Math.round(totalHeight))}px
      </p>
    </div>
  );
}
