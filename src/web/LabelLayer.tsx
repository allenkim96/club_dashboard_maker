import { useRef, type CSSProperties, type PointerEvent } from 'react';
import type { Label } from '../core/types';
import { LABEL_SIZE, TILT } from './fields';
import { Icon } from './Icon';

type Point = { x: number; y: number };
/** 끌어서 바꾸는 값: 자리, 크기, 기울기 */
export type LabelPatch = Partial<Pick<Label, 'x' | 'y' | 'size' | 'rotate'>>;
type Shape = {
  kind: 'size' | 'rotate'; label: Label; box: { w: number; h: number }; photo: { w: number; h: number };
  cx: number; cy: number; startDist: number; startAngle: number; last: LabelPatch | null;
};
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
const CORNERS = ['nw', 'ne', 'sw', 'se'] as const;

/** 크기 손잡이: 글자 가운데에서 포인터까지의 거리가 달라진 비율만큼. 범위(20~96) 안의 정수로. */
export function resizedLabel(start: { size: number }, startDist: number, dist: number): number {
  if (startDist <= 0) return start.size;
  return Math.min(LABEL_SIZE.max, Math.max(LABEL_SIZE.min, Math.round((start.size * dist) / startDist)));
}

/** 돌리기 손잡이: 가운데에서 본 포인터의 각도가 달라진 만큼. -45~45도에서 멈춘다. */
export function rotatedLabel(start: { rotate: number }, startAngleDeg: number, angleDeg: number): number {
  let delta = angleDeg - startAngleDeg;
  while (delta > 180) delta -= 360;
  while (delta < -180) delta += 360;
  return Math.min(TILT.max, Math.max(TILT.min, Math.round(start.rotate + delta)));
}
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
 * 고른 사진 위에 겹쳐 그리는 자유 글자 손잡이. 고른 글자에는 네 모서리의 크기 손잡이와 위쪽의 돌리기 손잡이가 붙는다.
 * 끌면 글자가 사진 안에 머물도록 자리를 잡는다. 사진의 화면 자리와 같은 상자 안에서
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
  onPreview(labelId: string, patch: LabelPatch | null): void;
  onCommit(labelId: string, patch: LabelPatch): void;
}): React.JSX.Element {
  const layer = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const shape = useRef<Shape | null>(null);
  const s = props.scale;

  // ---------- 크기·돌리기 손잡이 ----------
  function startShape(kind: Shape['kind'], label: Label, e: PointerEvent<HTMLButtonElement>) {
    if (e.button !== 0 || !layer.current) return;
    e.stopPropagation();
    capture(e.currentTarget, e.pointerId);
    const rect = layer.current.getBoundingClientRect();
    const cx = rect.left + label.x * rect.width;
    const cy = rect.top + label.y * rect.height;
    shape.current = {
      kind, label, cx, cy, last: null,
      box: props.sizes[label.id] ?? { w: 0, h: 0 },
      photo: { w: rect.width / s, h: rect.height / s },
      startDist: Math.hypot(e.clientX - cx, e.clientY - cy),
      startAngle: (Math.atan2(e.clientY - cy, e.clientX - cx) * 180) / Math.PI,
    };
  }

  function followShape(e: PointerEvent<HTMLButtonElement>) {
    const d = shape.current;
    if (!d) return;
    const { label } = d;
    let size = label.size;
    let rotate = label.rotate;
    if (d.kind === 'size') size = resizedLabel(label, d.startDist, Math.hypot(e.clientX - d.cx, e.clientY - d.cy));
    else rotate = rotatedLabel(label, d.startAngle, (Math.atan2(e.clientY - d.cy, e.clientX - d.cx) * 180) / Math.PI);
    if (size === label.size && rotate === label.rotate) {
      d.last = null;
      props.onPreview(label.id, null);
      return;
    }
    // 커지거나 기울어 사진 밖으로 나가게 되면 가운데를 안쪽으로 당긴다(같은 명령에 싣는다).
    const k = size / label.size;
    const at = clampLabelCenter({ x: label.x, y: label.y }, { w: d.box.w * k, h: d.box.h * k }, rotate, d.photo);
    const patch: LabelPatch = d.kind === 'size' ? { size } : { rotate };
    if (at.x !== label.x) patch.x = at.x;
    if (at.y !== label.y) patch.y = at.y;
    d.last = patch;
    props.onPreview(label.id, patch);
  }

  function endShape(e: PointerEvent<HTMLButtonElement>, commit: boolean) {
    if (commit) followShape(e);
    const d = shape.current;
    shape.current = null;
    if (!d) return;
    if (commit && d.last) props.onCommit(d.label.id, d.last);
    else props.onPreview(d.label.id, null);
  }

  const shapeHandlers = (kind: Shape['kind'], label: Label) => ({
    onPointerDown: (e: PointerEvent<HTMLButtonElement>) => startShape(kind, label, e),
    onPointerMove: followShape,
    onPointerUp: (e: PointerEvent<HTMLButtonElement>) => endShape(e, true),
    onPointerCancel: (e: PointerEvent<HTMLButtonElement>) => endShape(e, false),
    onClick: (e: { stopPropagation(): void }) => e.stopPropagation(),
    onDoubleClick: (e: { stopPropagation(): void }) => e.stopPropagation(),
  });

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
        const frame = {
          left: `${l.x * 100}%`,
          top: `${l.y * 100}%`,
          width: `${w}px`,
          height: `${h}px`,
          transform: `translate(-50%, -50%) rotate(${l.rotate}deg)`,
        };
        return (
          <div key={l.id} className="label-slot">
            <button
              type="button"
              className="label-handle"
              aria-label={`글자 "${l.text}", 끌어서 옮기기`}
              aria-pressed={props.selectedId === l.id}
              style={frame}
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
            {props.selectedId === l.id && (
              <div className="label-frame" style={frame}>
                {CORNERS.map((c) => (
                  <button key={c} type="button" className={`label-grip is-${c}`} aria-label="글자 크기 바꾸기" title="끌어서 크기 바꾸기" tabIndex={-1} {...shapeHandlers('size', l)} />
                ))}
                <button type="button" className="label-turn" aria-label="글자 기울이기" title="끌어서 기울이기 ([ 와 ] 키)" tabIndex={-1} {...shapeHandlers('rotate', l)}>
                  <Icon name="rotate" size={12} />
                </button>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
