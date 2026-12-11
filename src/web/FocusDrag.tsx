import { useRef, type CSSProperties, type PointerEvent } from 'react';
import { pickLayout } from '../core/layout';
import type { AssetInfo } from '../core/library';
import type { LayoutKind, PhotoItem, PhotosBlock } from '../core/types';
import { assetKey } from '../render/StoryView';

type Point = { x: number; y: number };

const MISSING_ASPECT = 4 / 3; // StoryView와 같은 값: 사진을 찾을 수 없을 때
const DRAG_THRESHOLD = 3; // 화면 px: 이보다 적게 움직이면 누르기로 본다

/** 끄는 동안 포인터가 칸 밖으로 나가도 따라오게 한다. 이미 끝난 포인터면 그냥 둔다. */
function capture(el: Element, pointerId: number) {
  try {
    el.setPointerCapture?.(pointerId);
  } catch {
    // 포인터가 이미 떨어졌다(NotFoundError): 붙잡을 것이 없다
  }
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const round4 = (v: number) => Math.round(v * 10000) / 10000;

export function itemAspect(item: PhotoItem, assets: Map<string, AssetInfo>): number {
  const a = assets.get(assetKey(item.src));
  return a && a.width > 0 && a.height > 0 ? a.width / a.height : MISSING_ASPECT;
}

/** '자동'이면 지금 사진들로 풀린 배치. */
export function effectiveLayout(block: PhotosBlock, assets: Map<string, AssetInfo>): Exclude<LayoutKind, 'auto'> {
  return block.layout === 'auto' ? pickLayout(block.items.map((i) => itemAspect(i, assets))) : block.layout;
}

/**
 * object-fit: cover로 w×h 칸에 그린 사진을 (dx, dy) 이미지 px만큼 끌었을 때의 새 focus.
 * 사진을 왼쪽으로 끌면 오른쪽이 더 보인다(focus.x가 커진다). 넘치지 않는 방향은 그대로 둔다.
 */
export function focusAfterDrag(start: Point, dx: number, dy: number, w: number, h: number, aspect: number): Point {
  const overX = Math.max(w, h * aspect) - w;
  const overY = Math.max(h, w / aspect) - h;
  return {
    x: overX > 0.5 ? round4(clamp01(start.x - dx / overX)) : start.x,
    y: overY > 0.5 ? round4(clamp01(start.y - dy / overY)) : start.y,
  };
}

type Drag = { pointerId: number; x0: number; y0: number; moved: boolean; last: Point | null };

/**
 * 격자 배치에서 고른 사진 위에 덮는 끌기 자리. 끄는 동안 onPreview로 보이는 부분을 바로 옮기고,
 * 놓을 때 한 번 onCommit을 부른다.
 */
export function FocusDrag(props: {
  /** 종이 위 사진의 화면 자리(px) */
  style: CSSProperties;
  /** 사진 칸의 이미지 px 크기 */
  width: number;
  height: number;
  scale: number;
  aspect: number;
  focus: Point;
  blockId: string;
  onPreview(focus: Point | null): void;
  onCommit(focus: Point): void;
}): React.JSX.Element {
  const drag = useRef<Drag | null>(null);

  function onPointerDown(e: PointerEvent<HTMLDivElement>) {
    if (e.button !== 0) return;
    e.stopPropagation();
    capture(e.currentTarget, e.pointerId);
    drag.current = { pointerId: e.pointerId, x0: e.clientX, y0: e.clientY, moved: false, last: null };
  }

  function follow(e: PointerEvent<HTMLDivElement>) {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.x0;
    const dy = e.clientY - d.y0;
    if (!d.moved && Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
    d.moved = true;
    const s = props.scale > 0 ? props.scale : 1;
    d.last = focusAfterDrag(props.focus, dx / s, dy / s, props.width, props.height, props.aspect);
    props.onPreview(d.last);
  }

  function onPointerUp(e: PointerEvent<HTMLDivElement>) {
    follow(e);
    const d = drag.current;
    drag.current = null;
    if (!d?.moved || !d.last) return;
    if (d.last.x === props.focus.x && d.last.y === props.focus.y) props.onPreview(null);
    else props.onCommit(d.last);
  }

  return (
    <div
      className="focus-drag"
      style={props.style}
      data-overlay-block={props.blockId}
      aria-label="끌어서 보이는 부분 옮기기"
      title="끌어서 보이는 부분을 옮깁니다"
      onPointerDown={onPointerDown}
      onPointerMove={follow}
      onPointerUp={onPointerUp}
      onPointerCancel={() => {
        drag.current = null;
        props.onPreview(null);
      }}
      onClick={(e) => e.stopPropagation()}
    />
  );
}
