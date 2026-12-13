import { useEffect, useRef, useState } from 'react';
import { api, ApiError, explain } from './api';
import { useModal } from './WorkFiles';

export const SAVE_TITLE = '틀로 저장';
export const KEEP_TEXT = '글 남기기';
export const DROP_TEXT = '글 비우기';
export const REPLACE_ASK = '같은 이름의 틀이 있습니다. 바꿀까요?';
/** 서버 templateStore의 NAME_RULE과 같은 글(서버 모듈은 웹에서 가져올 수 없다). */
export const NAME_RULE = '틀 이름은 1~40자로 적어 주세요';
export const NAME_MAX = 40;
export const gifNote = (n: number) => `움짤 ${n}개는 틀에 들어가지 않습니다`;
export const savedNote = (name: string) => `틀로 저장했습니다: ${name}`;

/** 앞뒤 공백을 뺀 이름의 글자 수(서버와 같게 코드 포인트로 센다). */
export const nameLength = (name: string) => Array.from(name.trim()).length;

/**
 * 지금 이야기를 틀로 저장하는 창. 사진은 빈 자리로 바뀌어 저장되고, 글은 남기거나 비운다(처음엔 비운다).
 * 같은 이름이 있으면 그 자리에서 바꿀지 묻는다. 저장하면 onSaved에 알릴 문장을 주고 창을 닫는다.
 */
export function TemplateSaveDialog(props: {
  activity: string;
  /** 이야기의 움짤 블록 수: 움짤은 틀에 들어가지 않는다. */
  gifs: number;
  onSaved(text: string): void;
  onClose(): void;
}): React.JSX.Element {
  const { activity, gifs } = props;
  const [name, setName] = useState('');
  const [keepText, setKeepText] = useState(false);
  const [saving, setSaving] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const alive = useRef(true);
  const input = useRef<HTMLInputElement>(null);
  const { dialog, guard, close } = useModal(saving);

  useEffect(() => {
    alive.current = true;
    input.current?.focus();
    return () => {
      alive.current = false;
    };
  }, []);

  const len = nameLength(name);
  const tooLong = len > NAME_MAX;
  const ready = len >= 1 && !tooLong;

  async function save(replace: boolean) {
    if (!ready || saving) return;
    setSaving(true);
    setError(null);
    const trimmed = name.trim();
    try {
      await api.saveTemplate(activity, { name: trimmed, keepText, ...(replace ? { replace: true } : {}) });
      if (!alive.current) return;
      props.onSaved(savedNote(trimmed));
      dialog.current?.close();
    } catch (e) {
      if (!alive.current) return;
      if (e instanceof ApiError && e.status === 409 && !replace) setConflict(true);
      else setError(explain(e, '다시 해 보세요'));
    } finally {
      if (alive.current) setSaving(false);
    }
  }

  const editName = () => setConflict(false);
  const asked = useRef(false);
  useEffect(() => {
    // 이름 고치기: 입력이 다시 켜진 뒤 초점을 돌린다
    if (conflict) asked.current = true;
    else if (asked.current) input.current?.focus();
  }, [conflict]);

  return (
    <dialog ref={dialog} className="work-dialog" aria-labelledby="tpl-save-title" aria-busy={saving} onClose={props.onClose} {...guard}>
      <h2 id="tpl-save-title" className="work-title">{SAVE_TITLE}</h2>
      <form
        className="work-form"
        onSubmit={(e) => {
          e.preventDefault();
          void save(false);
        }}
      >
        <p className="work-lead">지금 이야기의 짜임을 틀로 남깁니다. 사진과 영상은 빈 자리로 바뀌어, 다음에 틀로 시작할 때 새 사진을 채웁니다.</p>
        <div className="work-field">
          <label className="work-label" htmlFor="tpl-name">틀 이름</label>
          <input
            id="tpl-name"
            ref={input}
            className="field"
            type="text"
            value={name}
            disabled={saving || conflict}
            spellCheck={false}
            aria-invalid={tooLong}
            onChange={(e) => {
              setName(e.target.value);
              setError(null);
            }}
          />
          {tooLong && <p className="error-line" role="alert">{NAME_RULE}</p>}
        </div>
        <div className="work-field">
          <span className="work-label" id="tpl-text-label">이야기 속 글</span>
          <div className="seg tpl-text-seg" role="group" aria-labelledby="tpl-text-label">
            <button type="button" aria-pressed={!keepText} disabled={saving || conflict} onClick={() => setKeepText(false)}>{DROP_TEXT}</button>
            <button type="button" aria-pressed={keepText} disabled={saving || conflict} onClick={() => setKeepText(true)}>{KEEP_TEXT}</button>
          </div>
        </div>
        {gifs > 0 && <p className="work-note">{gifNote(gifs)}</p>}
        {conflict && (
          <div className="work-conflict">
            <p>{REPLACE_ASK}</p>
            <div className="tpl-conflict-actions">
              <button type="button" className="btn btn-ghost" disabled={saving} onClick={editName}>이름 고치기</button>
              <button type="button" className="btn btn-ghost is-danger" disabled={saving} onClick={() => void save(true)}>바꾸기</button>
            </div>
          </div>
        )}
        {saving && <p className="work-progress" role="status">저장하는 중입니다</p>}
        {error && <p className="error-line" role="alert">{error}</p>}
        <div className="work-actions">
          <button type="button" className="btn btn-ghost" disabled={saving} onClick={close}>취소</button>
          <button type="submit" className="btn btn-go" disabled={saving || conflict || !ready}>저장</button>
        </div>
      </form>
    </dialog>
  );
}
