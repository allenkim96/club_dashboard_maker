import { useEffect, useRef, useState } from 'react';
import type { TemplateSummary } from '../core/templateStore';
import { api, explain } from './api';
import { Icon } from './Icon';
import { NAME_MAX, NAME_RULE, nameLength } from './TemplateSave';
import { dateClockText } from './timeText';

export const LIST_TITLE = '틀';
export const BUILTIN_LABEL = '기본 틀';
export const DELETE_WARN = '지운 틀은 되돌릴 수 없습니다';

/** 설정의 틀 칸: 틀 목록에서 이름을 바꾸고 지운다. 기본 틀은 고칠 수 없어 단추가 없다. */
export function TemplateList(): React.JSX.Element {
  const [list, setList] = useState<TemplateSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [asking, setAsking] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const alive = useRef(true);
  const field = useRef<HTMLInputElement>(null);

  useEffect(() => {
    alive.current = true;
    api.templates().then(
      (l) => alive.current && setList(l),
      (e: unknown) => alive.current && setError(explain(e, '잠시 뒤 다시 해 보세요')),
    );
    return () => {
      alive.current = false;
    };
  }, []);

  useEffect(() => {
    if (renaming !== null) field.current?.select();
  }, [renaming]);

  const len = nameLength(draft);
  const tooLong = len > NAME_MAX;

  async function rename(t: TemplateSummary) {
    if (busy || len < 1 || tooLong) return;
    setBusy(true);
    setError(null);
    try {
      const next = await api.renameTemplate(t.id, draft.trim());
      if (!alive.current) return;
      setList((cur) => cur?.map((x) => (x.id === t.id ? next : x)) ?? cur);
      setRenaming(null);
    } catch (e) {
      if (alive.current) setError(explain(e, '다른 이름을 적어 보세요'));
    } finally {
      if (alive.current) setBusy(false);
    }
  }

  async function remove(t: TemplateSummary) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await api.deleteTemplate(t.id);
      if (!alive.current) return;
      setList((cur) => cur?.filter((x) => x.id !== t.id) ?? cur);
      setAsking(null);
    } catch (e) {
      if (alive.current) setError(explain(e, '다시 해 보세요'));
    } finally {
      if (alive.current) setBusy(false);
    }
  }

  return (
    <section className="settings-body step" aria-labelledby="templates-title">
      <h2 id="templates-title" className="step-title">{LIST_TITLE}</h2>
      <p className="step-lead">이야기를 틀로 저장해 두면 다음 모임을 같은 짜임으로 시작합니다. 저장은 편집 화면의 작업 파일 메뉴에서 합니다.</p>
      {list === null ? (
        error === null && <p className="work-note" aria-busy="true">목록을 읽는 중입니다</p>
      ) : (
        <ul className="tpl-list" aria-label="틀 목록">
          {list.map((t) => (
            <li key={t.id} className="tpl-row">
              {renaming === t.id ? (
                <form
                  className="tpl-edit"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void rename(t);
                  }}
                >
                  <input
                    ref={field}
                    className="field"
                    type="text"
                    aria-label="틀 이름"
                    aria-invalid={tooLong}
                    value={draft}
                    disabled={busy}
                    spellCheck={false}
                    onChange={(e) => setDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') {
                        e.preventDefault();
                        e.stopPropagation();
                        setRenaming(null);
                      }
                    }}
                  />
                  <button type="submit" className="btn btn-go" disabled={busy || len < 1 || tooLong}>이름 저장</button>
                  <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => setRenaming(null)}>취소</button>
                  {tooLong && <p className="error-line tpl-edit-note">{NAME_RULE}</p>}
                </form>
              ) : (
                <>
                  <span className="tpl-main">
                    <span className="tpl-name">{t.name}</span>
                    {t.outline !== '' && <span className="tpl-outline" title={t.outline}>{t.outline}</span>}
                  </span>
                  <span className="tpl-meta num">{t.builtIn ? BUILTIN_LABEL : t.savedAt ? `${dateClockText(t.savedAt)}에 저장` : ''}</span>
                  {!t.builtIn && asking !== t.id && (
                    <span className="tpl-actions">
                      <button
                        type="button"
                        className="btn btn-ghost"
                        aria-label={`${t.name} 이름 바꾸기`}
                        onClick={() => {
                          setAsking(null);
                          setDraft(t.name);
                          setRenaming(t.id);
                        }}
                      >
                        이름 바꾸기
                      </button>
                      <button
                        type="button"
                        className="icon-btn is-danger"
                        aria-label={`${t.name} 지우기`}
                        title="지우기"
                        onClick={() => {
                          setRenaming(null);
                          setAsking(t.id);
                        }}
                      >
                        <Icon name="trash" size={16} />
                      </button>
                    </span>
                  )}
                  {asking === t.id && (
                    <div className="work-conflict tpl-ask">
                      <p>{DELETE_WARN}</p>
                      <div className="tpl-conflict-actions">
                        <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => setAsking(null)}>그만두기</button>
                        <button type="button" className="btn btn-ghost is-danger" disabled={busy} onClick={() => void remove(t)}>지우기</button>
                      </div>
                    </div>
                  )}
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      {error && <p className="error-line" role="alert">{error}</p>}
    </section>
  );
}
