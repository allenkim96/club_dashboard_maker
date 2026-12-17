import { useEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent } from 'react';
import type { LibraryMeme } from '../core/memes';
import { api, ApiError, explain } from './api';
import { Icon } from './Icon';

/** 최근 짤을 끌 때 dataTransfer에 싣는 형식. 값은 보관함 id(이야기 칸이 받아 편집 화면에 넘긴다). */
export const MEME_DRAG_TYPE = 'application/x-club-meme';
/** 최근 짤이 하나도 없을 때의 안내. */
export const MEMES_EMPTY = '캡처한 그림을 Ctrl+V로 붙여 넣으면 여기에 쌓입니다.';
/** 이미지 검색 주소(짤 설계 8장). 검색어는 encodeURIComponent로 싼다. */
export const imageSearch = {
  google: (term: string) => `https://www.google.com/search?tbm=isch&q=${encodeURIComponent(term)}`,
  naver: (term: string) => `https://search.naver.com/search.naver?where=image&query=${encodeURIComponent(term)}`,
};
/** 칸을 접었는지(이 PC의 브라우저에 기억한다) */
const OPEN_KEY = 'club-post-maker.memes-open';

function readOpen(): boolean {
  try {
    return window.localStorage.getItem(OPEN_KEY) !== '0';
  } catch {
    return true;
  }
}

const reason = (e: unknown) => (e instanceof ApiError ? e.message : explain(e, '다시 해 보세요'));

/**
 * 자료 칸의 "짤" 칸(짤 설계 7장, 8장): 위에 짤 찾기(검색어, 구글, 네이버), 아래에 이 PC의 최근 짤.
 * 최근 짤은 마지막으로 쓴 것부터 같은 높이의 작은 그림으로 놓인다. 하나를 고르면 넣기·이름 바꾸기·목록에서 빼기가 나온다.
 * 작은 그림은 이야기에 끌어 놓을 수 있다(MEME_DRAG_TYPE, 값은 보관함 id). 넣기는 편집 화면이 한다(활동 폴더로 복사한 뒤 지금 자리에).
 */
export function MemePanel(props: {
  /** 바뀔 때마다 최근 짤 목록을 다시 받는다(붙여넣기나 확장으로 짤이 들어왔을 때). */
  reloadKey?: number;
  /** 처음 검색어 칸에 둘 말(편집 화면이 기억하는 마지막 검색어). */
  term?: string;
  /** 검색했다(앞뒤 공백을 뗀 검색어): 붙여넣는 짤의 이름이 된다. */
  onSearch(term: string): void;
  /** 고른 짤을 지금 자리에 넣는다. 끝날 때까지 넣기 단추는 쉰다. */
  onPlace(id: string): Promise<void>;
}): React.JSX.Element {
  const { reloadKey, onSearch, onPlace } = props;
  const [open, setOpen] = useState(readOpen);
  const [term, setTerm] = useState(props.term ?? '');
  const [filter, setFilter] = useState('');
  const [list, setList] = useState<LibraryMeme[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  // 이름을 고치는 중이면 그 글. editing은 저장을 한 번만 하려고 바로 읽는 값(Enter 뒤의 blur, 취소 뒤의 blur).
  const [draft, setDraft] = useState<string | null>(null);
  const editing = useRef(false);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [placing, setPlacing] = useState(false);
  const alive = useRef(true);
  const nameField = useRef<HTMLInputElement>(null);
  const renameButton = useRef<HTMLButtonElement>(null);
  const focusName = useRef(false);
  const refocus = useRef(false);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  // 처음과 reloadKey가 바뀔 때마다 받는다. 다시 받기가 실패하면 있던 목록을 그대로 둔다.
  useEffect(() => {
    let current = true;
    api.memes().then(
      (l) => {
        if (!current) return;
        setList(l);
        setLoadError(null);
      },
      (e: unknown) => current && setLoadError(explain(e, '잠시 뒤 다시 해 보세요')),
    );
    return () => {
      current = false;
    };
  }, [reloadKey]);

  const sorted = useMemo(() => [...(list ?? [])].sort((a, b) => b.usedAt - a.usedAt), [list]);
  const needle = filter.trim().toLowerCase();
  const shown = useMemo(() => (needle === '' ? sorted : sorted.filter((m) => m.name.toLowerCase().includes(needle))), [sorted, needle]);
  const chosen = shown.find((m) => m.id === picked) ?? null;

  // 이름 칸을 열면 그 칸에 초점을 두고 글을 고른다. 키(Enter, Esc)로 닫으면 초점을 `이름 바꾸기`로 돌린다(다른 곳을 눌러 닫았으면 그대로).
  useEffect(() => {
    if (draft !== null && focusName.current) {
      focusName.current = false;
      nameField.current?.focus();
      nameField.current?.select();
    } else if (draft === null && refocus.current) {
      refocus.current = false;
      renameButton.current?.focus();
    }
  }, [draft]);

  function toggle() {
    const next = !open;
    setOpen(next);
    try {
      window.localStorage.setItem(OPEN_KEY, next ? '1' : '0');
    } catch {
      // 기억하지 못해도 접고 편다
    }
  }

  const query = term.trim();
  function search(engine: keyof typeof imageSearch) {
    if (query === '') return;
    window.open(imageSearch[engine](query), '_blank', 'noopener');
    onSearch(query);
  }

  function pick(id: string) {
    editing.current = false;
    setDraft(null);
    setNote(null);
    setPicked((cur) => (cur === id ? null : id));
  }

  function onDragStart(m: LibraryMeme, e: DragEvent) {
    e.dataTransfer.setData(MEME_DRAG_TYPE, m.id);
    e.dataTransfer.effectAllowed = 'copy';
  }

  async function place(m: LibraryMeme) {
    setPlacing(true);
    try {
      await onPlace(m.id);
    } finally {
      if (alive.current) setPlacing(false);
    }
  }

  function startRename(m: LibraryMeme) {
    setNote(null);
    editing.current = true;
    focusName.current = true;
    setDraft(m.name);
  }
  function stopRename(keyboard: boolean) {
    editing.current = false;
    refocus.current = keyboard;
    setDraft(null);
    setNote(null);
  }
  // 바꾼 이름은 목록에만 쓴다(활동 폴더의 파일 이름은 그대로, 설계 7장). 같은 이름이면 보내지 않는다. 비었으면 서버의 까닭을 보인다.
  async function saveRename(m: LibraryMeme, keyboard: boolean) {
    if (!editing.current || draft === null) return;
    const name = draft.trim();
    if (name === m.name) {
      stopRename(keyboard);
      return;
    }
    editing.current = false;
    setBusy(true);
    setNote(null);
    try {
      const next = await api.renameMeme(m.id, name);
      if (!alive.current) return;
      setList((cur) => cur?.map((x) => (x.id === m.id ? next : x)) ?? cur);
      stopRename(keyboard);
    } catch (e) {
      if (!alive.current) return;
      editing.current = true; // 칸을 열어 둔다: 고쳐서 다시 Enter, 또는 Esc
      setNote(reason(e));
    } finally {
      if (alive.current) setBusy(false);
    }
  }
  function onNameKey(m: LibraryMeme, e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Enter') {
      e.preventDefault();
      void saveRename(m, true);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      stopRename(true);
    }
  }

  // 목록에서만 뺀다: 활동 폴더에 넣은 짤 파일과 이야기는 그대로다(설계 7장). 그래서 묻지 않는다.
  async function remove(m: LibraryMeme) {
    setBusy(true);
    setNote(null);
    try {
      await api.removeMeme(m.id);
      if (!alive.current) return;
      editing.current = false;
      setDraft(null);
      setPicked(null);
      setList((cur) => cur?.filter((x) => x.id !== m.id) ?? cur);
    } catch (e) {
      if (alive.current) setNote(reason(e));
    } finally {
      if (alive.current) setBusy(false);
    }
  }

  return (
    <section className={`meme-panel${open ? ' is-open' : ''}`} aria-labelledby="meme-panel-title">
      <div className="meme-head">
        <h3 id="meme-panel-title" className="meme-title">
          <button type="button" className="meme-toggle" aria-expanded={open} aria-controls="meme-panel-body" onClick={toggle}>
            <Icon name="caret" size={16} />
            짤
          </button>
        </h3>
        {list !== null && list.length > 0 && <p className="meme-count num">{`최근 ${list.length}개`}</p>}
      </div>

      {open && (
        <div id="meme-panel-body" className="meme-body">
          <form
            className="meme-search"
            onSubmit={(e) => {
              e.preventDefault();
              search('google');
            }}
          >
            <input
              className="field meme-term"
              type="text"
              aria-label="짤 찾기"
              placeholder="찾을 짤 (예: 무한도전 좌절)"
              enterKeyHint="search"
              spellCheck={false}
              value={term}
              onChange={(e) => setTerm(e.target.value)}
            />
            <button type="submit" className="btn meme-engine" disabled={query === ''} title="구글 이미지 검색을 새 탭에서 엽니다">구글</button>
            <button type="button" className="btn meme-engine" disabled={query === ''} title="네이버 이미지 검색을 새 탭에서 엽니다" onClick={() => search('naver')}>
              네이버
            </button>
          </form>

          <div className="meme-recent-head">
            <h4 className="meme-recent-title">최근 짤</h4>
            {sorted.length > 0 && (
              <input
                className="field meme-filter"
                type="text"
                aria-label="이름으로 거르기"
                placeholder="이름으로 찾기"
                spellCheck={false}
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
              />
            )}
          </div>

          {list === null ? (
            <p className="meme-empty" aria-busy={loadError === null}>{loadError ?? '최근 짤을 읽는 중입니다.'}</p>
          ) : sorted.length === 0 ? (
            <p className="meme-empty">{MEMES_EMPTY}</p>
          ) : shown.length === 0 ? (
            <p className="meme-empty">{`이름에 ‘${filter.trim()}’이 든 짤이 없습니다.`}</p>
          ) : (
            <ul className="meme-grid" aria-label="최근 짤">
              {shown.map((m) => (
                <li key={m.id}>
                  <button
                    type="button"
                    className="meme"
                    aria-pressed={picked === m.id}
                    aria-label={m.name}
                    title={m.name}
                    style={{ aspectRatio: m.width > 0 && m.height > 0 ? `${m.width} / ${m.height}` : '1 / 1' }}
                    draggable
                    onClick={() => pick(m.id)}
                    onDragStart={(e) => onDragStart(m, e)}
                  >
                    <img
                      src={api.memeImageUrl(m.id)}
                      alt=""
                      loading="lazy"
                      decoding="async"
                      draggable={false}
                      onLoad={(e) => e.currentTarget.classList.add('is-loaded')}
                    />
                  </button>
                </li>
              ))}
            </ul>
          )}

          {chosen && (
            <div className="meme-picked" role="group" aria-label="고른 짤">
              {draft !== null ? (
                <input
                  ref={nameField}
                  className="field meme-name-field"
                  type="text"
                  aria-label="짤 이름"
                  aria-invalid={note !== null}
                  spellCheck={false}
                  readOnly={busy}
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={(e) => onNameKey(chosen, e)}
                  onBlur={() => void saveRename(chosen, false)}
                />
              ) : (
                <div className="meme-picked-row">
                  <p className="meme-picked-name" title={chosen.name}>{chosen.name}</p>
                  <button ref={renameButton} type="button" className="meme-rename" disabled={busy} onClick={() => startRename(chosen)}>
                    이름 바꾸기
                  </button>
                </div>
              )}
              <div className="meme-picked-actions">
                <button type="button" className="btn btn-go meme-place" disabled={placing} onClick={() => void place(chosen)}>
                  이 자리에 넣기
                </button>
                <button type="button" className="btn btn-ghost meme-remove" disabled={busy} onClick={() => void remove(chosen)}>
                  목록에서 빼기
                </button>
              </div>
              {note !== null && <p className="error-line meme-note" role="alert">{note}</p>}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
