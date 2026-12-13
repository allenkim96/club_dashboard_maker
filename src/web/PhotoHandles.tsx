import type { CSSProperties, PointerEvent } from 'react';
import type { Handle } from '../core/place';
import type { Box } from '../core/types';

/** 손잡이의 이름(설계 9.8). 그리는 차례도 이것이다: 왼쪽 위에서 시계 방향 */
export const HANDLE_NAMES: Record<Handle, string> = {
  nw: '왼쪽 위 모서리, 끌어서 크기 바꾸기',
  n: '위 변, 끌어서 크기 바꾸기',
  ne: '오른쪽 위 모서리, 끌어서 크기 바꾸기',
  e: '오른쪽 변, 끌어서 크기 바꾸기',
  se: '오른쪽 아래 모서리, 끌어서 크기 바꾸기',
  s: '아래 변, 끌어서 크기 바꾸기',
  sw: '왼쪽 아래 모서리, 끌어서 크기 바꾸기',
  w: '왼쪽 변, 끌어서 크기 바꾸기',
};

/** 손잡이마다의 커서. 끄는 동안은 작업 면 어디서든 그 손잡이의 커서다(StoryPane의 is-resizing). */
export const HANDLE_CURSOR: Record<Handle, string> = {
  nw: 'nwse-resize', se: 'nwse-resize', ne: 'nesw-resize', sw: 'nesw-resize', n: 'ns-resize', s: 'ns-resize', e: 'ew-resize', w: 'ew-resize',
};

const ORDER = Object.keys(HANDLE_NAMES) as Handle[];
/** 화면 px: 변이 이보다 짧으면 그 변의 가운데 손잡이를 숨긴다(모서리 손잡이와 겹친다, 설계 9.3) */
const SIDE_MIN_PX = 40;
const CORNER_TITLE = '끌어서 크기 바꾸기. Shift를 누르면 비율을 지킵니다';
const SIDE_TITLE = '끌어서 크기 바꾸기';
const stop = (e: { stopPropagation(): void }) => e.stopPropagation();
/**
 * 브라우저는 누른 단추에 초점을 준다(tabIndex −1이어도). 손잡이가 초점을 가지면 놓은 뒤의 Enter가 단추의 일로 보여 자르기로 들지
 * 않는다(설계 9.8). mousedown의 기본 동작(초점 옮기기)을 막는다: 끌기는 pointer 사건이 맡으므로 다른 것은 바뀌지 않는다.
 */
const keepFocus = (e: { preventDefault(): void }) => e.preventDefault();

/**
 * 고른 사진의 크기 손잡이 여덟 개(설계 9.3). rect: 종이 위 사진의 칸(이야기 px), scale: 종이의 배율.
 * 손잡이만 포인터를 받는다(층의 나머지는 지나간다: 사진 끌기가 그 아래에서 시작한다). Tab 차례에는 들지 않는다(키로는 Ctrl+화살표).
 * 누르면 onStart: 끌기는 StoryPane이 맡는다. 손잡이를 누른 click·두 번 누르기는 고른 것을 바꾸거나 자르기로 들지 않는다.
 */
export function PhotoHandles(props: {
  rect: Box;
  scale: number;
  blockId: string;
  /** 지금 끄는 손잡이(파랗게 찬다) */
  active?: Handle;
  /** 모서리 손잡이만(동그라미 얼굴 카드: 늘 비율을 지킨다). cornerTitle은 그 손잡이의 title */
  cornersOnly?: boolean;
  cornerTitle?: string;
  onStart(handle: Handle, e: PointerEvent): void;
}): React.JSX.Element {
  const { rect, scale: s } = props;
  const w = rect.w * s;
  const h = rect.h * s;
  // 'n'·'s'는 가로 변(길이 w), 'e'·'w'는 세로 변(길이 h) 위에 선다
  const shown = ORDER.filter((hd) => hd.length === 2 || (!props.cornersOnly && (hd === 'n' || hd === 's' ? w : h) >= SIDE_MIN_PX));
  return (
    <div className="photo-handles" data-overlay-block={props.blockId} style={{ left: `${rect.x * s}px`, top: `${rect.y * s}px`, width: `${w}px`, height: `${h}px` }}>
      {shown.map((hd) => (
        <button
          key={hd}
          type="button"
          className={`photo-handle is-${hd}${hd === props.active ? ' is-active' : ''}`}
          aria-label={HANDLE_NAMES[hd]}
          title={hd.length === 2 ? props.cornerTitle ?? CORNER_TITLE : SIDE_TITLE}
          tabIndex={-1}
          style={{ '--cursor': HANDLE_CURSOR[hd] } as CSSProperties}
          onPointerDown={(e) => props.onStart(hd, e)}
          onMouseDown={keepFocus}
          onClick={stop}
          onDoubleClick={stop}
        />
      ))}
    </div>
  );
}
