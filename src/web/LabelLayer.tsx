import { useRef, type CSSProperties, type PointerEvent } from 'react';
import type { Label } from '../core/types';

type Point = { x: number; y: number };
type Drag = { labelId: string; x0: number; y0: number; start: Point; rect: DOMRect; moved: boolean; last: Point };

const DRAG_THRESHOLD = 3; // 화면 px
const MIN_HANDLE = 24; // 재지 못했을 때(글꼴이 늦게 읽힐 때 등) 손잡이의 가장 작은 크기
const PAD = 14; // 글자 획을 가리지 않도록 테두리를 조금 띄운다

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

/**
 * 고른 사진 위에 겹쳐 그리는 자유 글자 손잡이. 사진의 화면 자리와 같은 상자 안에서
 * 각 글자와 같은 자리·크기·기울기로 선다. 끄는 동안은 onPreview로 따라오고, 놓을 때 한 번 onCommit.
 */
export function LabelLayer(props: {
  /** 종이 위 사진의 화면 자리(px) */
  style: CSSProperties;
  blockId: string;
  labels: Label[];
  /** 그려진 글자의 이미지 px 크기(기울이기 전) */
  sizes: Record<string, { w: number; h: number }>;
  scale: number;
  selectedId: string | undefined;
  onSelect(labelId: string): void;
  onPreview(labelId: string, at: Point | null): void;
  onCommit(labelId: string, at: Point): void;
}): React.JSX.Element {
  const layer = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const s = props.scale;

  function onPointerDown(label: Label, e: PointerEvent<HTMLButtonElement>) {
    if (e.button !== 0 || !layer.current) return;
    e.stopPropagation();
    capture(e.currentTarget, e.pointerId);
    props.onSelect(label.id);
    const start = { x: label.x, y: label.y };
    drag.current = { labelId: label.id, x0: e.clientX, y0: e.clientY, start, rect: layer.current.getBoundingClientRect(), moved: false, last: start };
  }

  function follow(e: PointerEvent<HTMLButtonElement>) {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.x0;
    const dy = e.clientY - d.y0;
    if (!d.moved && Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
    if (d.rect.width <= 0 || d.rect.height <= 0) return;
    d.moved = true;
    d.last = { x: round4(clamp01(d.start.x + dx / d.rect.width)), y: round4(clamp01(d.start.y + dy / d.rect.height)) };
    props.onPreview(d.labelId, d.last);
  }

  function onPointerUp(e: PointerEvent<HTMLButtonElement>) {
    follow(e);
    const d = drag.current;
    drag.current = null;
    if (!d?.moved) return;
    if (d.last.x === d.start.x && d.last.y === d.start.y) props.onPreview(d.labelId, null);
    else props.onCommit(d.labelId, d.last);
  }

  return (
    <div className="label-layer" ref={layer} style={props.style} data-overlay-block={props.blockId}>
      {props.labels.map((l) => {
        const size = props.sizes[l.id];
        const w = Math.max(MIN_HANDLE, (size?.w ?? 0) * s) + PAD;
        const h = Math.max(MIN_HANDLE, (size?.h ?? 0) * s) + PAD;
        return (
          <button
            key={l.id}
            type="button"
            className="label-handle"
            aria-label={`글자 "${l.text}", 끌어서 옮기기`}
            aria-pressed={props.selectedId === l.id}
            style={{
              left: `${l.x * 100}%`,
              top: `${l.y * 100}%`,
              width: `${w}px`,
              height: `${h}px`,
              transform: `translate(-50%, -50%) rotate(${l.rotate}deg)`,
            }}
            onPointerDown={(e) => onPointerDown(l, e)}
            onPointerMove={follow}
            onPointerUp={onPointerUp}
            onPointerCancel={() => {
              const d = drag.current;
              drag.current = null;
              if (d) props.onPreview(d.labelId, null);
            }}
            onClick={(e) => {
              e.stopPropagation();
              props.onSelect(l.id);
            }}
            onDoubleClick={(e) => e.stopPropagation()}
          />
        );
      })}
    </div>
  );
}
