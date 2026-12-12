import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { Icon } from './Icon';

const DRAG_THRESHOLD = 4; // 화면 px: 이보다 적게 움직이면 누르기로 본다
/** 작업 면 끝에서 이만큼 안이면 굴린다(화면 px). 사진 끌기(StoryPane)도 같은 값을 쓴다. */
export const EDGE = 48;
/** 끄는 동안 한 프레임에 굴리는 양(화면 px) */
export const SCROLL_STEP = 14;

/** 이미지 y에서 가장 가까운 블록 경계(0..n). 경계 n은 마지막 블록의 끝이다. */
export function nearestBoundary(y: number, blockTops: number[], end: number): number {
  const bounds = [...blockTops, end];
  let best = 0;
  for (let i = 1; i < bounds.length; i++) if (Math.abs(bounds[i]! - y) < Math.abs(bounds[best]! - y)) best = i;
  return best;
}

type Drag = { from: number; startY: number; moved: boolean; boundary: number; y: number };

/**
 * 파일 딱지: 조각(저장되는 파일 하나)의 맨 위에, 손잡이 줄의 왼쪽 바깥에 늘 보인다. number가 없으면 저장되지 않는 움짤.
 * top은 이미지 px. size는 움짤 파일의 실제 크기 문자열(3.2MB).
 */
export type PieceTag = { key: string; top: number; kind: 'image' | 'gif'; number: number | null; size?: string };

function Tag({ tag, scale }: { tag: PieceTag; scale: number }): React.JSX.Element {
  const what = tag.kind === 'image' ? '이미지' : '움짤';
  return (
    <span className={`piece-tag is-${tag.kind}${tag.number === null ? ' is-unsaved' : ''}`} style={{ top: `${tag.top * scale}px` }}>
      {tag.number === null ? (
        `${what} 파일 없음`
      ) : (
        <>
          <span className="piece-no num">{tag.number}</span>
          {` ${what}`}
          {tag.size !== undefined && (
            <>
              {' '}
              <span className="piece-size num">{tag.size}</span>
            </>
          )}
        </>
      )}
    </span>
  );
}

/**
 * 종이 왼쪽 바깥의 블록 손잡이(⋮⋮). 가리킨 블록과 고른 블록에만 보인다. 누르면 그 블록을 고르고, 끌면 순서를 바꾼다.
 * 자리는 모두 이미지 px × scale.
 */
export function BlockHandles(props: {
  blockTops: number[];
  /** 마지막 블록의 끝(로고가 있으면 로고의 위) */
  end: number;
  scale: number;
  selectedIndex: number | null;
  hoverIndex: number | null;
  onSelect?(index: number): void;
  /** from번째 블록을 to(옮긴 뒤의 자리, moveBlock의 to)로 */
  onMove?(from: number, to: number): void;
  /** 끄는 동안 놓일 경계(0..n), 끝나면 null */
  onDragTarget?(boundary: number | null): void;
  /** 움짤이 있어 종이가 나뉘었을 때 조각마다의 파일 딱지 */
  tags?: PieceTag[];
}): React.JSX.Element {
  const { blockTops, end, scale, selectedIndex, hoverIndex } = props;
  const root = useRef<HTMLDivElement>(null);
  const [drag, setDragState] = useState<Drag | null>(null);
  const dragRef = useRef<Drag | null>(null);
  const pointerY = useRef(0);
  const frame = useRef<number | null>(null);
  const suppressClick = useRef(false);

  const setDrag = (d: Drag | null) => {
    dragRef.current = d;
    setDragState(d);
  };

  function imageY(clientY: number): number {
    const top = root.current?.getBoundingClientRect().top ?? 0;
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

  // 긴 이야기: 작업 면의 위·아래 끝에 닿으면 굴리며 계속 따라간다.
  function autoScroll() {
    frame.current = null;
    const d = dragRef.current;
    const scroller = root.current?.closest<HTMLElement>('.stage');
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
    <div className="block-handles" ref={root}>
      {props.tags?.map((t) => <Tag key={t.key} tag={t} scale={scale} />)}
      {blockTops.map((top, i) => {
        const dragging = drag?.moved === true && drag.from === i;
        const shown = dragging || hoverIndex === i || selectedIndex === i;
        return (
          <button
            key={i}
            type="button"
            className={`block-handle${shown ? ' is-shown' : ''}${dragging ? ' is-dragging' : ''}`}
            style={{ top: `${(dragging ? drag.y : top) * scale}px` }}
            aria-label={`${i + 1}번째 블록, 끌어서 순서 바꾸기`}
            title="끌어서 순서 바꾸기 (Alt+↑/↓)"
            aria-pressed={selectedIndex === i}
            onPointerDown={(e) => onPointerDown(i, e)}
            onPointerMove={(e) => {
              pointerY.current = e.clientY;
              follow(e.clientY);
            }}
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
          >
            <Icon name="grip" size={16} />
          </button>
        );
      })}
    </div>
  );
}
