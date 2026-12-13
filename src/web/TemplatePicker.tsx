import { useEffect, useMemo, useRef, useState } from 'react';
import { cleanMembers, type Template } from '../core/templates';
import type { TemplateSummary } from '../core/templateStore';
import { api, explain } from './api';

export { START_TEMPLATE_LABEL as START_LABEL } from './DropSlot';
export const PICKER_TITLE = '틀 고르기';
export const MEMBERS_TITLE = '참석 회원';
export const EXTRA_LABEL = '목록에 없는 이름(쉼표로 나눠 적기)';
export const NO_MEMBERS_LABEL = '회원 없이 시작';
export const startLabel = (n: number) => `${n}명으로 시작`;

/** 회원마다 하나씩 펼쳐지는 자리가 있는 틀인가. */
export const hasMemberSlot = (t: Template) => t.blocks.some((b) => b.type === 'blank' && b.want === 'sequence' && b.perMember === true);

/**
 * 빈 이야기를 틀로 시작하는 창. 틀을 고르고, 회원별 자리가 있으면 참석 회원을 고른 뒤 onStart를 부른다.
 * 보내는 회원은 체크한 이름(설정의 차례) 다음에 적은 이름(적은 차례)이다.
 */
export function TemplatePicker(props: {
  /** 설정의 회원 이름 */
  members: string[];
  onStart(template: Template, members: string[]): void;
  onClose(): void;
  /** 목록을 읽지 못했을 때: 창은 닫히고 이 문장을 알린다 */
  onError(message: string): void;
}): React.JSX.Element {
  const [list, setList] = useState<TemplateSummary[] | null>(null);
  const [chosen, setChosen] = useState<Template | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [checked, setChecked] = useState<ReadonlySet<string>>(new Set());
  const [extra, setExtra] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  const alive = useRef(true);
  const latest = useRef(props);
  latest.current = props;

  useEffect(() => {
    const el = dialog.current;
    if (el && !el.open) el.showModal();
    alive.current = true;
    api.templates().then(
      (l) => alive.current && setList(l),
      (e: unknown) => {
        if (!alive.current) return;
        latest.current.onError(explain(e, '잠시 뒤 다시 해 보세요'));
        dialog.current?.close();
      },
    );
    return () => {
      alive.current = false;
    };
  }, []);

  const names = useMemo(() => {
    const typed = extra.split(',');
    return cleanMembers([...props.members.filter((m) => checked.has(m)), ...typed]);
  }, [props.members, checked, extra]);

  const close = () => dialog.current?.close();
  const start = (t: Template, members: string[]) => {
    props.onStart(t, members);
    close();
  };

  async function choose(id: string) {
    if (loading) return;
    setLoading(true);
    setError(null);
    try {
      const t = await api.template(id);
      if (!alive.current) return;
      if (hasMemberSlot(t)) setChosen(t);
      else start(t, []);
    } catch (e) {
      if (alive.current) setError(explain(e, '다른 틀을 골라 보세요'));
    } finally {
      if (alive.current) setLoading(false);
    }
  }

  const toggle = (name: string) =>
    setChecked((cur) => {
      const next = new Set(cur);
      if (!next.delete(name)) next.add(name);
      return next;
    });

  return (
    <dialog
      ref={dialog}
      className="work-dialog tpl-dialog"
      aria-labelledby="tpl-title"
      aria-busy={loading}
      onClose={props.onClose}
    >
      {chosen === null ? (
        <>
          <h2 id="tpl-title" className="work-title">{PICKER_TITLE}</h2>
          {list === null ? (
            <p className="work-note tpl-wait" aria-busy="true">틀을 읽는 중입니다</p>
          ) : (
            <ul className="tpl-list">
              {list.map((t) => (
                <li key={t.id}>
                  <button type="button" className="tpl-row" disabled={loading} onClick={() => void choose(t.id)}>
                    <span className="tpl-head">
                      <span className="work-name">{t.name}</span>
                      {t.builtIn && <span className="tpl-tag">기본 틀</span>}
                    </span>
                    <span className="tpl-outline">{t.outline}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {error && <p className="error-line" role="alert">{error}</p>}
          <div className="work-actions">
            <button type="button" className="btn btn-ghost" onClick={close}>취소</button>
          </div>
        </>
      ) : (
        <form
          className="tpl-members"
          onSubmit={(e) => {
            e.preventDefault();
            start(chosen, names);
          }}
        >
          <h2 id="tpl-title" className="work-title">{MEMBERS_TITLE}</h2>
          <p className="work-lead">{`'${chosen.name}'의 회원별 자리가 참석한 회원마다 하나씩 만들어집니다.`}</p>
          {props.members.length > 0 && (
            <div className="tpl-checks">
              {props.members.map((m) => (
                <label key={m} className="tpl-check">
                  <input type="checkbox" checked={checked.has(m)} onChange={() => toggle(m)} />
                  <span>{m}</span>
                </label>
              ))}
            </div>
          )}
          <div className="work-field">
            <label className="work-label" htmlFor="tpl-extra">{EXTRA_LABEL}</label>
            <input id="tpl-extra" className="field" type="text" value={extra} spellCheck={false} onChange={(e) => setExtra(e.target.value)} />
          </div>
          <div className="work-actions">
            <button type="button" className="btn btn-ghost" onClick={() => setChosen(null)}>다른 틀 고르기</button>
            <button type="submit" className="btn btn-go">{names.length === 0 ? NO_MEMBERS_LABEL : startLabel(names.length)}</button>
          </div>
        </form>
      )}
    </dialog>
  );
}
