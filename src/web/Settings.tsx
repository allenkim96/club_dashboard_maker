import { useEffect, useRef, useState } from 'react';
import { api, explain } from './api';
import { ClaudeConnect } from './ClaudeConnect';
import { Icon } from './Icon';
import { TemplateList } from './TemplateList';

/** 적거나 붙여 넣은 이름(줄·쉼표로 나눔)을 목록 끝에 더한다. 이미 있는 이름은 더하지 않는다. */
export function addMembers(current: string[], typed: string): string[] {
  const out = [...current];
  for (const name of typed.split(/[\r\n,]+/).map((m) => m.trim())) if (name !== '' && !out.includes(name)) out.push(name);
  return out;
}

/**
 * 설정: 회원 이름(약속: docs/superpowers/specs/2026-12-12-photo-folder-design.md 7절)과 Claude와 연결. 회원 이름은 이 PC의 도구 설정 폴더에 하나뿐이다.
 * 동호회 폴더 단계는 없어졌고(사진 폴더는 시작 화면에서 연다), 로고 단계는 그 전에 뺐다.
 */
export function Settings(props: { members: string[]; onSaved(members: string[]): void; onClose(): void }): React.JSX.Element {
  const [list, setList] = useState(props.members);
  const [typed, setTyped] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const count = list.length;

  useEffect(() => {
    field.current?.focus();
  }, []);

  function add(text: string) {
    setList((prev) => addMembers(prev, text));
    setTyped('');
    setSaved(false);
  }

  async function save() {
    setError(null);
    try {
      const club = await api.setMembers(addMembers(list, typed)); // 아직 Enter를 누르지 않은 이름도 함께
      setList(club.members);
      setTyped('');
      setSaved(true);
      props.onSaved(club.members);
    } catch (e) {
      setError(explain(e, '잠시 뒤 다시 저장하세요'));
    }
  }

  return (
    <div className="setup page">
      <div className="setup-card">
        <header className="setup-head">
          <h1 className="setup-title">설정</h1>
          <button type="button" className="icon-btn" aria-label="닫기" title="닫기" onClick={props.onClose}>
            <Icon name="close" />
          </button>
        </header>
        <section className="settings-body step" aria-labelledby="members-title">
          <h2 id="members-title" className="step-title">회원 이름</h2>
          <p className="step-lead">이름을 적고 Enter를 누릅니다. 여러 줄을 붙여 넣으면 줄마다 한 명이 됩니다. 사진 제목에 이름을 붙일 때 여기에서 고릅니다.</p>
          <div className="member-box" onClick={() => field.current?.focus()}>
            <ul className="member-list" aria-label="회원 이름 목록">
              {list.map((m) => (
                <li key={m} className="member-chip">
                  {m}
                  <button
                    type="button"
                    className="member-remove"
                    aria-label={`${m} 빼기`}
                    title="빼기"
                    onClick={() => {
                      setList((prev) => prev.filter((x) => x !== m));
                      setSaved(false);
                    }}
                  >
                    <Icon name="close" size={12} />
                  </button>
                </li>
              ))}
            </ul>
            <input
              ref={field}
              className="member-input"
              type="text"
              aria-label="회원 이름 더하기"
              value={typed}
              placeholder={list.length === 0 ? '이름을 적고 Enter (예: Theo)' : '이름 더하기'}
              onChange={(e) => {
                // 여러 줄을 붙여 넣으면 줄마다 한 명
                if (/[\r\n,]/.test(e.target.value)) add(e.target.value);
                else setTyped(e.target.value);
              }}
              onPaste={(e) => {
                const text = e.clipboardData.getData('text');
                if (!/[\r\n,]/.test(text)) return;
                e.preventDefault();
                add(text);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  if (typed.trim() !== '') add(typed);
                } else if (e.key === 'Backspace' && typed === '' && list.length > 0) {
                  setList((prev) => prev.slice(0, -1));
                  setSaved(false);
                }
              }}
            />
          </div>
          <p className="step-note num">{count}명</p>
          {error && <p className="error-line" role="alert">{error}</p>}
          <div className="step-actions">
            <button type="button" className="btn btn-go" onClick={() => void save()}>저장</button>
            {saved && <span className="step-done" role="status">저장했습니다.</span>}
          </div>
        </section>
        <TemplateList />
        <ClaudeConnect />
      </div>
    </div>
  );
}
