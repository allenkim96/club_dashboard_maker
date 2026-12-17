import { useEffect, useLayoutEffect, useRef, type CSSProperties, type DragEvent } from 'react';
import { NOTE_LINE } from '../core/notes';
import type { NoteAlign } from '../core/types';

export const START_TEMPLATE_LABEL = '틀로 시작하기';
export const EMPTY_MESSAGE = '왼쪽에서 사진을 끌어다 놓거나, 여기를 눌러 글을 쓰세요.';

type SlotHandlers = {
  onDragOver(e: DragEvent): void;
  onDragLeave(e: DragEvent): void;
  onDrop(e: DragEvent): void;
  /** 눌러서 글 입력 칸을 연다 */
  onWrite(): void;
  /** 왼쪽에서 고른 사진을 여기에 넣는다 */
  onPlace(): void;
};

/**
 * "여기에 넣기" 자리. between: 블록 경계 위에 겹쳐 그리는 얇은 자리(블록을 밀어내지 않는다).
 * 평소에는 누르기를 받지 않는다(가장자리 누르기는 블록 고르기다). 초점이 있거나, 끌어 놓는 중이거나,
 * 포인터가 경계 가까이 있을 때(near)만 단추를 드러낸다.
 * end: 종이 아래의 실제 자리(마지막 블록 다음, 빈 이야기에서는 안내 문장).
 */
export function DropSlot(props: SlotHandlers & {
  index: number;
  variant: 'between' | 'end';
  /** between일 때 경계의 화면 y(px) */
  top?: number;
  active: boolean;
  /** between일 때: 포인터가 경계 가까이에 있다(넣기 단추를 드러내고 누를 수 있게 한다) */
  near?: boolean;
  empty?: boolean;
  /** 빈 이야기의 안내 옆 `틀로 시작하기` 단추. 없으면 단추도 없다. */
  onTemplate?(): void;
  pendingCount: number;
}): React.JSX.Element {
  const { index, variant, active, pendingCount } = props;
  const style: CSSProperties | undefined = variant === 'between' ? { top: `${props.top ?? 0}px` } : undefined;
  const place = pendingCount > 0 && (
    <button
      type="button"
      className="slot-btn slot-place"
      onClick={(e) => {
        e.stopPropagation();
        props.onPlace();
      }}
    >
      고른 사진 {pendingCount}장 넣기
    </button>
  );
  return (
    <div
      className={`slot slot-${variant}${active ? ' is-active' : ''}${props.near ? ' is-near' : ''}${props.empty ? ' is-empty' : ''}`}
      data-slot-index={index}
      style={style}
      onDragOver={props.onDragOver}
      onDragLeave={props.onDragLeave}
      onDrop={props.onDrop}
      onClick={(e) => e.stopPropagation()}
    >
      {variant === 'between' && <span className="slot-line" aria-hidden="true" />}
      <div className="slot-actions">
        <button
          type="button"
          className="slot-btn slot-write"
          title="눌러서 글을 쓰거나, 사진을 끌어다 놓습니다"
          onClick={(e) => {
            e.stopPropagation();
            props.onWrite();
          }}
        >
          {props.empty ? EMPTY_MESSAGE : '여기에 넣기'}
        </button>
        {place}
        {props.empty && props.onTemplate && (
          <button
            type="button"
            className="slot-btn slot-template"
            onClick={(e) => {
              e.stopPropagation();
              props.onTemplate?.();
            }}
          >
            {START_TEMPLATE_LABEL}
          </button>
        )}
      </div>
    </div>
  );
}

/** 글 상자의 글씨(글 상자 설계 8장): 크기(이야기 px), 정렬, 색. */
export type EntryLook = { size: number; align: NoteAlign; color: string };

/**
 * 그 자리에서 여는 글 입력 칸. Enter는 줄바꿈, Ctrl+Enter나 바깥 누르기는 넣기, Escape는 취소.
 * 글씨는 저장될 이미지의 글 블록과 같은 모양을 축소 비율대로 쓴다. look이 있으면 저장될 글 상자와 같은 글씨다
 * (크기 × 축소 비율, 줄 높이 NOTE_LINE, 정렬, 색, 안쪽 여백 없음).
 * onCommit의 둘째 값은 입력 칸이 잰 글 높이(scrollHeight ÷ 축소 비율, 이야기 px)다. maxLength가 있으면 그보다 길게 쓸 수 없다
 * (글 상자: 코어가 긴 글을 거절하면 쓴 글이 사라진다).
 */
export function TextEntry(props: {
  initial: string;
  scale: number;
  style?: CSSProperties;
  label: string;
  look?: EntryLook;
  maxLength?: number;
  onCommit(text: string, contentHeight: number): void;
  onCancel(): void;
}): React.JSX.Element {
  const field = useRef<HTMLTextAreaElement>(null);
  const done = useRef(false);
  const latest = useRef(props);
  latest.current = props;

  const commit = () => {
    if (done.current) return;
    done.current = true;
    const el = field.current;
    const s = latest.current.scale > 0 ? latest.current.scale : 1;
    latest.current.onCommit(el?.value ?? '', (el?.scrollHeight ?? 0) / s);
  };
  const cancel = () => {
    if (done.current) return;
    done.current = true;
    latest.current.onCancel();
  };

  const grow = () => {
    const el = field.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  };

  useLayoutEffect(() => {
    const el = field.current;
    if (!el) return;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
    grow();
  }, []);

  // 바깥을 누르면 넣는다
  useEffect(() => {
    const onDown = (e: PointerEvent | MouseEvent) => {
      if (field.current && e.target instanceof Node && !field.current.contains(e.target)) commit();
    };
    document.addEventListener('pointerdown', onDown, true);
    return () => document.removeEventListener('pointerdown', onDown, true);
  }, []);

  const s = props.scale;
  const { look } = props;
  // 흰 글씨는 흰 칸에서 보이지 않는다: 어두운 칸에 쓴다
  const light = look !== undefined && look.color.toUpperCase() === '#FFFFFF';
  const lookStyle: CSSProperties = look
    ? { fontSize: `${look.size * s}px`, lineHeight: NOTE_LINE, textAlign: look.align, color: look.color, padding: 0 }
    : { fontSize: `${30 * s}px`, padding: `${12 * s}px ${40 * s}px` };
  return (
    <textarea
      ref={field}
      className={`entry${look ? ' is-note' : ''}${light ? ' is-light' : ''}`}
      aria-label={props.label}
      defaultValue={props.initial}
      maxLength={props.maxLength}
      rows={1}
      style={{ ...lookStyle, ...props.style }}
      onInput={grow}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
          e.preventDefault();
          commit();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          cancel();
        }
      }}
    />
  );
}
