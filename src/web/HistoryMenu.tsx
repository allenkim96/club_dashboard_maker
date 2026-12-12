import { useEffect, useRef, useState } from 'react';
import type { HistoryStep, JumpTo } from './api';
import { Icon } from './Icon';
import { whenText } from './timeText';
import type { HistoryState } from './useHistory';

/** 서버가 지키는 단계 수(되돌리기, 다시 하기 각각). */
export const HISTORY_STEPS = 10;

type Row = { step: HistoryStep; to: JumpTo; name: string };

/**
 * 머리줄의 `작업 내역` 단추와 그 아래에 뜨는 목록(포토샵의 작업 내역과 같은 결).
 * 위에서부터: 다시 할 수 있는 일(먼 것이 위) | 지금 | 되돌릴 수 있는 일(최근 것이 위).
 * 줄을 누르면 그 일까지 한 번에 되돌리거나 다시 하고 목록을 닫는다.
 */
export function HistoryMenu(props: {
  history: HistoryState;
  disabled: boolean;
  onJump(to: JumpTo): void;
  now?: () => Date;
}): React.JSX.Element {
  const [open, setOpen] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const { view, failed } = props.history;
  const now = (props.now ?? (() => new Date()))();

  const redo: Row[] = (view?.redo ?? []).map((step, i) => ({
    step, to: { redo: i + 1 }, name: `여기까지 다시 하기: ${step.label}, ${whenText(step.at, now)}`,
  })).reverse();
  const undo: Row[] = (view?.undo ?? []).map((step, i) => ({
    step, to: { undo: i + 1 }, name: `여기까지 되돌리기: ${step.label}, ${whenText(step.at, now)}`,
  }));

  const close = (refocus: boolean) => {
    setOpen(false);
    if (refocus) toggle.current?.focus();
  };

  // 읽지 못한 채였으면(기록 파일이 잠깐 잠겼을 수 있다) 열 때 다시 읽는다.
  const openList = () => {
    if (failed !== null) props.history.reload();
    setOpen(true);
  };
  const ready = view !== null;

  // 열리면 가장 최근 일(되돌릴 것이 없으면 가장 가까운 다시 할 일)에 초점을 둔다.
  useEffect(() => {
    if (!open) return;
    const rows = pop.current?.querySelectorAll<HTMLButtonElement>('.history-row');
    const first = pop.current?.querySelector<HTMLButtonElement>('.history-row.is-done') ?? rows?.[rows.length - 1];
    first?.focus();
  }, [open, ready]);

  // 바깥을 누르면 닫는다(초점은 누른 곳에 둔다).
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (!pop.current?.contains(target) && !toggle.current?.contains(target)) setOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, [open]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close(true);
      return;
    }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const rows = Array.from(pop.current?.querySelectorAll<HTMLButtonElement>('.history-row') ?? []);
    const at = rows.indexOf(document.activeElement as HTMLButtonElement);
    const next = rows[Math.min(rows.length - 1, Math.max(0, at + (e.key === 'ArrowDown' ? 1 : -1)))];
    next?.focus();
  };

  const row = (r: Row, done: boolean) => (
    <li key={`${done ? 'u' : 'r'}${'undo' in r.to ? r.to.undo : r.to.redo}`}>
      <button
        type="button"
        className={`history-row${done ? ' is-done' : ' is-future'}`}
        aria-label={r.name}
        title={done ? '여기까지 되돌리기' : '여기까지 다시 하기'}
        onClick={() => {
          props.onJump(r.to);
          close(true);
        }}
      >
        <span className="history-label">{r.step.label}</span>
        <span className="history-when num">{whenText(r.step.at, now)}</span>
      </button>
    </li>
  );

  const empty = view !== null && view.undo.length === 0 && view.redo.length === 0;

  return (
    <div className="history-menu">
      <button
        ref={toggle}
        type="button"
        className="icon-btn"
        aria-label="작업 내역"
        title={`작업 내역 (${HISTORY_STEPS}단계까지)`}
        aria-haspopup="dialog"
        aria-expanded={open}
        disabled={props.disabled}
        onClick={() => (open ? close(false) : openList())}
      >
        <Icon name="steps" />
      </button>
      {open && (
        <div ref={pop} className="history-pop float" role="dialog" aria-label="작업 내역" onKeyDown={onKeyDown}>
          <p className="history-head">
            <span className="history-title">작업 내역</span>
            <span className="history-limit">{`${HISTORY_STEPS}단계까지`}</span>
          </p>
          {failed !== null ? (
            <p className="history-note">{failed}</p>
          ) : view === null ? (
            <p className="history-note">읽는 중입니다</p>
          ) : empty ? (
            <p className="history-note">아직 한 일이 없습니다</p>
          ) : (
            <ol className="history-list">
              {redo.map((r) => row(r, false))}
              <li className="history-now" aria-current="step">지금</li>
              {undo.map((r) => row(r, true))}
            </ol>
          )}
        </div>
      )}
    </div>
  );
}
