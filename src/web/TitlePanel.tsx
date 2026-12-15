import { useEffect, useRef } from 'react';
import type { Overlay } from '../core/types';
import { clampSize, SIZE_STEPS, TITLE_COLORS, TITLE_SIZE, useDraft, withMember } from './fields';

/** 색 견본. 칩은 이야기 속 글자 색 그대로 보여 준다. */
export function Swatches(props: { label: string; options: readonly { value: string; name: string }[]; value: string; onPick(v: string): void }): React.JSX.Element {
  return (
    <div className="swatches" role="group" aria-label={props.label}>
      {props.options.map((o) => (
        <button
          key={o.value}
          type="button"
          className={`swatch${o.value === 'auto' ? ' is-auto' : ''}`}
          aria-label={o.name}
          title={o.name}
          aria-pressed={props.value === o.value}
          style={o.value === 'auto' ? undefined : { background: o.value }}
          onClick={() => props.value !== o.value && props.onPick(o.value)}
        />
      ))}
    </div>
  );
}

/** 크기: 세 단계 단추(steps, 기본 SIZE_STEPS)와(with number) 숫자 칸. 범위 밖의 숫자는 범위 끝으로 맞춘다. */
export function SizePicker(props: {
  label: string;
  value: number;
  range: { min: number; max: number };
  number?: boolean;
  steps?: readonly { name: string; value: number }[];
  onPick(v: number): void;
}): React.JSX.Element {
  const { value, range, steps = SIZE_STEPS } = props;
  const num = useDraft(String(value), (t) => {
    const v = Number(t);
    if (t.trim() === '' || !Number.isFinite(v)) return false;
    const next = clampSize(v, range);
    if (next === value) return false;
    props.onPick(next);
  });
  return (
    <div className="size-picker" role="group" aria-label={props.label}>
      <div className="seg">
        {steps.map((s) => (
          <button key={s.value} type="button" aria-pressed={value === s.value} onClick={() => value !== s.value && props.onPick(s.value)}>
            {s.name}
          </button>
        ))}
      </div>
      {props.number && (
        <input
          className="field size-number num"
          type="number"
          aria-label={`${props.label} 숫자`}
          min={range.min}
          max={range.max}
          value={num.draft}
          onChange={(e) => num.setDraft(e.target.value)}
          onBlur={() => num.commit(num.draft)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              num.commit(num.draft);
            }
          }}
        />
      )}
    </div>
  );
}

/** 동그라미 얼굴 카드의 이름 판 아래 글 */
export const FACE_NOTE = '동그라미 아래에 이 사진의 제목으로 들어갑니다.';

/**
 * 도구 띠의 `제목`이 여는 작은 판: 제목 글, 회원 이름 딱지, 색, 크기, 글로 내리기.
 * 글은 칸을 떠나거나 Enter를 누를 때 한 번 보낸다.
 * face(동그라미 얼굴 카드): 사진 제목이 동그라미 아래 이름이 된다. 딱지는 이름 앞에 붙이지 않고 이름 자체가 되며, 쓰는 글과 맞는 딱지가 밝아진다.
 */
export function TitlePanel(props: {
  legend: '묶음 제목' | '사진 제목' | '이름';
  overlay: Overlay | undefined;
  members: string[];
  /** 열릴 때 초점을 둘 곳 */
  focus: 'text' | 'members';
  /** 제목을 사진 아래 글로 내릴 수 있다(묶음 제목이 있을 때) */
  canLower: boolean;
  /** 빈 제목 칸의 안내 글. 기본 '사진 왼쪽 위에 얹을 제목' */
  placeholder?: string;
  /** 동그라미 얼굴 카드의 이름 */
  face?: boolean;
  onCommit(title: Overlay | null): void;
  onLower(): void;
  onClose(): void;
}): React.JSX.Element {
  const { overlay, members } = props;
  const field = useRef<HTMLInputElement>(null);
  const chips = useRef<HTMLDivElement>(null);
  const discard = useRef(false); // Esc로 닫는 중: 쓰던 글을 보내지 않는다
  const text = useDraft(overlay?.text ?? '', (t) => {
    if (t.trim() === '') {
      if (overlay) props.onCommit(null);
      else return false;
      return;
    }
    props.onCommit({ text: t, color: overlay?.color ?? 'auto', size: overlay?.size ?? TITLE_SIZE.initial });
  });

  useEffect(() => {
    const first = props.focus === 'members' ? chips.current?.querySelector<HTMLElement>('button') : null;
    (first ?? field.current)?.focus();
    // 열릴 때 한 번
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function pickMember(member: string) {
    const next = props.face ? member : withMember(text.draft, member, members);
    text.setDraft(next);
    text.commit(next);
    const el = field.current;
    if (el) {
      el.focus();
      requestAnimationFrame(() => el.setSelectionRange(next.length, next.length));
    }
  }

  /** 색·크기를 누를 때: 방금 쓴 글(아직 답이 오지 않았을 수 있다)을 함께 싣는다. 비웠으면 문서의 글. */
  const typed = (saved: string) => text.draft.trim() || saved;

  return (
    <div
      className="title-panel float"
      role="dialog"
      aria-label={props.legend}
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return;
        e.preventDefault();
        e.stopPropagation();
        discard.current = true;
        text.reset();
        props.onClose();
      }}
    >
      <input
        ref={field}
        className="field title-input"
        type="text"
        aria-label={props.legend}
        value={text.draft}
        placeholder={props.placeholder ?? (props.face ? '이름' : '사진 왼쪽 위에 얹을 제목')}
        onChange={(e) => text.setDraft(e.target.value)}
        onBlur={() => !discard.current && text.commit(text.draft)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            text.commit(text.draft);
          }
        }}
      />
      {members.length > 0 ? (
        <div className="member-chips" ref={chips} role="group" aria-label={props.face ? '회원 이름 고르기' : '회원 이름 붙이기'}>
          {members.map((m) => {
            const typed = text.draft.trim();
            const hit = props.face === true && typed !== '' && typed !== m && m.toLowerCase().includes(typed.toLowerCase());
            return (
              <button
                key={m}
                type="button"
                className={`chip${hit ? ' is-hit' : ''}`}
                aria-pressed={props.face ? typed === m : undefined}
                // 얼굴 카드: 이름 칸이 초점을 잃지 않게 한다(쓰던 글자가 먼저 이름으로 가지 않고, 고른 회원 이름 하나만 간다)
                onMouseDown={props.face ? (e) => e.preventDefault() : undefined}
                onClick={() => pickMember(m)}
              >
                {m}
              </button>
            );
          })}
        </div>
      ) : (
        <p className="panel-note">설정에서 회원 이름을 넣으면 여기에서 골라 붙입니다.</p>
      )}
      {props.face && <p className="panel-note">{FACE_NOTE}</p>}
      {/* 색과 크기는 제목이 생긴 뒤에 고른다 */}
      {overlay && (
        <div className="panel-row" role="group" aria-label={`${props.legend} 설정`}>
          <Swatches label={`${props.legend} 색`} options={TITLE_COLORS} value={overlay.color} onPick={(color) => props.onCommit({ ...overlay, text: typed(overlay.text), color })} />
          <SizePicker label="크기" number value={overlay.size} range={TITLE_SIZE} onPick={(size) => props.onCommit({ ...overlay, text: typed(overlay.text), size })} />
        </div>
      )}
      {props.canLower && (
        <button type="button" className="btn btn-ghost panel-lower" title="제목이 사진 바로 아래 글이 됩니다" onClick={props.onLower}>
          글로 내리기
        </button>
      )}
    </div>
  );
}
