import { useEffect, useRef, useState } from 'react';
import { WIDTH_BAD, WIDTH_CHOICES, WIDTH_RANGE } from '../core/width';

const thousands = new Intl.NumberFormat('en-US');

/** 미니맵 아래의 이야기 폭 단추와, 누르면 열리는 고르기 판. 값은 범위 안의 정수만 받는다. */
export function WidthControl(props: { width: number; onPick(width: number): void }): React.JSX.Element {
  const { width, onPick } = props;
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(String(width));
  const [bad, setBad] = useState(false);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const toggle = () => {
    setDraft(String(width));
    setBad(false);
    setOpen((o) => !o);
  };
  const pick = (v: number) => {
    if (!Number.isInteger(v) || v < WIDTH_RANGE.min || v > WIDTH_RANGE.max) {
      setBad(true);
      return;
    }
    setOpen(false);
    if (v !== width) onPick(v);
  };

  return (
    <div className="width-control" ref={root}>
      <button type="button" className="width-button num" aria-label="이야기 폭" aria-expanded={open} onClick={toggle}>
        {`폭 ${thousands.format(width)}px`}
      </button>
      {open && (
        <div className="width-panel" role="dialog" aria-label="이야기 폭">
          <div className="seg">
            {WIDTH_CHOICES.map((w) => (
              <button key={w} type="button" className="num" aria-pressed={w === width} onClick={() => pick(w)}>{w}</button>
            ))}
          </div>
          <input
            className="field num"
            type="number"
            aria-label="폭(px)"
            min={WIDTH_RANGE.min}
            max={WIDTH_RANGE.max}
            value={draft}
            autoFocus
            onChange={(e) => {
              setDraft(e.target.value);
              setBad(false);
            }}
            onKeyDown={(e) => {
              if (e.key !== 'Enter') return;
              e.preventDefault();
              pick(draft.trim() === '' ? NaN : Number(draft));
            }}
          />
          {bad && <p className="width-bad" role="alert">{WIDTH_BAD}</p>}
        </div>
      )}
    </div>
  );
}
