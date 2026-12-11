import { useRef, type CSSProperties, type PointerEvent } from 'react';
import type { Label } from '../core/types';

type Point = { x: number; y: number };
type Drag = { labelId: string; rotate: number; x0: number; y0: number; start: Point; rect: DOMRect; moved: boolean; last: Point };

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
 * 자유 글자의 가운데(사진 안 0~1)를, 잰 글자 상자(이미지 px, 기울이기 전)를 rotate만큼 기울인 바깥 상자가
 * 사진(이미지 px) 안에 들도록 옮긴다. 글자가 사진보다 크면 그 방향으로는 가운데에 둔다.
 * 재지 못한 크기(0)는 가운데만 0~1로 자른다.
 */
export function clampLabelCenter(at: Point, size: { w: number; h: number }, rotateDeg: number, photo: { w: number; h: number }): Point {
  const rad = (rotateDeg * Math.PI) / 180;
  const cos = Math.abs(Math.cos(rad));
  const sin = Math.abs(Math.sin(rad));
  const halfW = (size.w * cos + size.h * sin) / 2;
  const halfH = (size.w * sin + size.h * cos) / 2;
  const axis = (v: number, half: number, total: number) => {
    if (total <= 0) return clamp01(v);
    const lo = half / total;
    return lo >= 0.5 ? 0.5 : Math.min(1 - lo, Math.max(lo, v));
  };
  return { x: round4(axis(at.x, halfW, photo.w)), y: round4(axis(at.y, halfH, photo.h)) };
}

/**
 * 고른 사진 위에 겹쳐 그리는 자유 글자 손잡이. 끌면 글자가 사진 안에 머물도록 자리를 잡는다. 사진의 화면 자리와 같은 상자 안에서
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
    drag.current = {
      labelId: label.id, rotate: label.rotate, x0: e.clientX, y0: e.clientY, start,
      rect: layer.current.getBoundingClientRect(), moved: false, last: start,
    };
  }

  function follow(e: PointerEvent<HTMLButtonElement>) {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.x0;
    const dy = e.clientY - d.y0;
    if (!d.moved && Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
    if (d.rect.width <= 0 || d.rect.height <= 0) return;
    d.moved = true;
    // 글자 상자(기울인 모습 그대로)가 사진 밖으로 나가 잘리지 않도록 가운데를 잡아 둔다.
    const size = props.sizes[d.labelId] ?? { w: 0, h: 0 };
    const photo = { w: d.rect.width / s, h: d.rect.height / s }; // 화면 px → 이미지 px
    d.last = clampLabelCenter({ x: d.start.x + dx / d.rect.width, y: d.start.y + dy / d.rect.height }, size, d.rotate, photo);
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
