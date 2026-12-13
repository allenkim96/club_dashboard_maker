import { useEffect, useRef, useState } from 'react';
import type { Story } from '../core/types';
import { api, ApiError, explain, type WorkCheck, type WorkFile, type WorkSource } from './api';
import { Icon } from './Icon';
import { dateClockText } from './timeText';

/** 서버가 붙이는 확장자(약속: 설계 문서 2.3절). */
export const WORK_EXT = '.cpm.json';
/** 폴더 경로를 모를 때 보여 주는 자리: 연 폴더 안. */
const WORK_PLACE = '등록\\작업 파일';

const pad2 = (n: number) => String(n).padStart(2, '0');

/** `<연 폴더 이름> 작업 YYYY-MM-DD HHmm` */
export function defaultWorkName(folderName: string, now: Date): string {
  const date = `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
  return `${folderName} 작업 ${date} ${pad2(now.getHours())}${pad2(now.getMinutes())}`;
}

const sizeText = (f: { blocks: number; photos: number }) => `블록 ${f.blocks}개, 사진 ${f.photos}장`;

/** 머리줄의 `작업 파일` 단추와 그 아래 메뉴(내보내기, 불러오기, 틀로 저장). */
export function WorkFileMenu(props: {
  disabled: boolean;
  onExport(): void;
  onImport(): void;
  onSaveTemplate(): void;
  buttonRef?: React.Ref<HTMLButtonElement>;
}): React.JSX.Element {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const menu = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    menu.current?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus();
    const onDown = (e: PointerEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, [open]);

  const toggleButton = () => wrap.current?.querySelector<HTMLButtonElement>('.work-menu-btn');
  const choose = (act: () => void) => {
    setOpen(false);
    act();
  };
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
      toggleButton()?.focus();
      return;
    }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const items = Array.from(menu.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? []);
    const at = items.indexOf(document.activeElement as HTMLButtonElement);
    items[(at + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length]?.focus();
  };

  return (
    <div className="work-menu" ref={wrap}>
      <button
        ref={props.buttonRef}
        type="button"
        className="btn btn-ghost work-menu-btn"
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={props.disabled}
        onClick={() => setOpen((v) => !v)}
      >
        <Icon name="file" size={16} />
        작업 파일
        <Icon name="caret" size={14} />
      </button>
      {open && (
        <div ref={menu} className="work-menu-list float" role="menu" aria-label="작업 파일" onKeyDown={onKeyDown}>
          <button type="button" role="menuitem" className="work-menu-item" onClick={() => choose(props.onExport)}>
            <Icon name="upload" size={16} />
            <span>작업 파일로 내보내기…</span>
          </button>
          <button type="button" role="menuitem" className="work-menu-item" onClick={() => choose(props.onImport)}>
            <Icon name="download" size={16} />
            <span>작업 파일 불러오기…</span>
          </button>
          <button type="button" role="menuitem" className="work-menu-item" onClick={() => choose(props.onSaveTemplate)}>
            <Icon name="layers" size={16} />
            <span>틀로 저장…</span>
          </button>
        </div>
      )}
    </div>
  );
}

/** 대화 상자를 열고, 일하는 동안에는 Esc로 닫히지 않게 한다. */
export function useModal(busy: boolean) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = dialog.current;
    if (el && !el.open) el.showModal();
  }, []);
  const guard = {
    onCancel: (e: React.SyntheticEvent) => busy && e.preventDefault(),
    onKeyDown: (e: React.KeyboardEvent) => {
      if (e.key === 'Escape' && busy) e.preventDefault();
    },
  };
  return { dialog, guard, close: () => dialog.current?.close() };
}

/**
 * 지금까지의 작업을 파일 하나로 활동 폴더의 `등록\작업 파일`에 저장한다. 사진은 넣지 않고 자리만 적는다.
 * 같은 이름이 있으면 그 자리에서 덮어쓸지 묻는다.
 */
export function WorkExportDialog(props: { activity: string; /** 연 폴더의 이름(기본 파일 이름에 쓴다). 없으면 activity. */ name?: string; onClose(): void; now?: () => Date }): React.JSX.Element {
  const { activity } = props;
  const [name, setName] = useState(() => defaultWorkName(props.name ?? activity, (props.now ?? (() => new Date()))()));
  const [dir, setDir] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const alive = useRef(true);
  const closeButton = useRef<HTMLButtonElement>(null);
  const { dialog, guard, close } = useModal(saving);

  useEffect(() => {
    alive.current = true;
    api.workFiles(activity).then((l) => alive.current && setDir(l.dir), () => undefined);
    return () => {
      alive.current = false;
    };
  }, [activity]);

  useEffect(() => {
    if (saved !== null) closeButton.current?.focus();
  }, [saved]);

  const trimmed = name.trim();
  async function save(overwrite: boolean) {
    if (trimmed === '' || saving) return;
    setSaving(true);
    setError(null);
    try {
      const { path } = await api.exportWork(activity, trimmed, overwrite);
      if (!alive.current) return;
      setSaved(path);
      setConflict(false);
    } catch (e) {
      if (!alive.current) return;
      // 409가 둘이다: 덮어쓰지 않고 보냈으면 같은 이름의 작업 파일이 있다는 것(덮어쓸지 묻는다),
      // 덮어쓰기로 보냈는데 409면 그 이름이 작업 파일이 아닌 다른 파일이라는 것(서버 문장에 할 일까지 있다, 다시 묻지 않는다).
      if (e instanceof ApiError && e.status === 409 && !overwrite) setConflict(true);
      else if (e instanceof ApiError && e.status === 409) {
        setConflict(false);
        setError(e.message);
      } else setError(explain(e, '다시 해 보세요'));
    } finally {
      if (alive.current) setSaving(false);
    }
  }

  return (
    <dialog ref={dialog} className="work-dialog" aria-labelledby="work-export-title" aria-busy={saving} onClose={props.onClose} {...guard}>
      <h2 id="work-export-title" className="work-title">작업 파일로 내보내기</h2>
      {saved === null ? (
        <form
          className="work-form"
          onSubmit={(e) => {
            e.preventDefault();
            void save(false);
          }}
        >
          <p className="work-lead">
            지금까지의 작업을 파일 하나로 저장합니다. 사진과 영상은 파일에 넣지 않고 자리만 적으므로, 이 폴더의 사진이 그대로 있어야 다시 열립니다.
          </p>
          <div className="work-field">
            <label className="work-label" htmlFor="work-name">이름</label>
            <div className="work-name-row">
              <input
                id="work-name"
                className="field work-name-input"
                type="text"
                value={name}
                disabled={saving}
                spellCheck={false}
                onChange={(e) => {
                  setName(e.target.value);
                  setConflict(false);
                  setError(null);
                }}
              />
              <span className="work-ext num">{WORK_EXT}</span>
            </div>
          </div>
          <div className="work-field">
            <span className="work-label">저장할 곳</span>
            <span className="work-path num">{dir ?? WORK_PLACE}</span>
          </div>
          {conflict && (
            <div className="work-conflict">
              <p>같은 이름의 작업 파일이 있습니다.</p>
              <button type="button" className="btn btn-ghost is-danger" disabled={saving} onClick={() => void save(true)}>덮어쓰기</button>
            </div>
          )}
          {saving && <p className="work-progress" role="status">저장하는 중입니다</p>}
          {error && <p className="error-line" role="alert">{error}</p>}
          <div className="work-actions">
            <button type="button" className="btn btn-ghost" disabled={saving} onClick={close}>취소</button>
            <button type="submit" className="btn btn-go" disabled={saving || trimmed === ''}>내보내기</button>
          </div>
        </form>
      ) : (
        <div className="work-done">
          <p className="work-done-title" role="status">저장했습니다</p>
          <p className="work-path num">{saved}</p>
          <button
            type="button"
            className="btn btn-ghost work-copy"
            onClick={() => {
              void navigator.clipboard?.writeText(saved).then(
                () => alive.current && setCopied(true),
                () => alive.current && setError('경로를 복사하지 못했습니다. 위의 경로를 직접 골라 복사하세요'),
              );
            }}
          >
            <Icon name={copied ? 'check' : 'copy'} size={16} />
            {copied ? '복사했습니다' : '경로 복사'}
          </button>
          {error && <p className="error-line" role="alert">{error}</p>}
          <div className="work-actions">
            <button ref={closeButton} type="button" className="btn btn-ghost" onClick={close}>닫기</button>
          </div>
        </div>
      )}
    </dialog>
  );
}

type Picked = { key: string; src: WorkSource; title: string };

/**
 * 작업 파일을 불러온다. 활동 폴더의 `등록\작업 파일` 목록에서 고르거나, 다른 곳의 파일을 고른다(글자를 그대로 서버에 보낸다).
 * 고르면 서버가 살펴본 내용(다른 활동의 파일인지, 이 폴더에 없는 사진 수)을 보여 주고, 불러오면 문서가 바뀐다.
 */
export function WorkImportDialog(props: { activity: string; onLoaded(next: Story): void; onClose(): void }): React.JSX.Element {
  const { activity } = props;
  const [files, setFiles] = useState<WorkFile[] | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [picked, setPicked] = useState<Picked | null>(null);
  const [check, setCheck] = useState<WorkCheck | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const alive = useRef(true);
  const asked = useRef(0);
  const fileInput = useRef<HTMLInputElement>(null);
  const { dialog, guard, close } = useModal(loading);

  useEffect(() => {
    alive.current = true;
    api.workFiles(activity).then(
      (l) => alive.current && setFiles(l.files),
      (e: unknown) => alive.current && setListError(explain(e, '다른 위치의 파일을 골라 보세요')),
    );
    return () => {
      alive.current = false;
    };
  }, [activity]);

  const pick = (next: Picked) => {
    const n = ++asked.current;
    setPicked(next);
    setCheck(null);
    setError(null);
    api.checkWork(activity, next.src).then(
      (c) => alive.current && n === asked.current && setCheck(c),
      (e: unknown) => alive.current && n === asked.current && setError(explain(e, '다른 파일을 골라 보세요')),
    );
  };

  async function load() {
    if (picked === null || check === null || loading) return;
    setLoading(true);
    setError(null);
    try {
      const next = await api.loadWork(activity, picked.src);
      if (!alive.current) return;
      props.onLoaded(next);
      dialog.current?.close();
    } catch (e) {
      if (alive.current) setError(explain(e, '다시 해 보세요'));
    } finally {
      if (alive.current) setLoading(false);
    }
  }

  const fromDisk = picked !== null && 'content' in picked.src;

  return (
    <dialog ref={dialog} className="work-dialog" aria-labelledby="work-import-title" aria-busy={loading} onClose={props.onClose} {...guard}>
      <h2 id="work-import-title" className="work-title">작업 파일 불러오기</h2>
      <div className="work-form">
        <p className="work-label work-list-head">
          <span>이 활동의 작업 파일</span>
          <span className="work-list-place num">{WORK_PLACE}</span>
        </p>
        {listError ? (
          <p className="work-note">{listError}</p>
        ) : files === null ? (
          <p className="work-note" aria-busy="true">목록을 읽는 중입니다</p>
        ) : files.length === 0 ? (
          <p className="work-note">이 활동의 작업 파일 폴더가 비어 있습니다. 다른 곳에 둔 파일은 아래 단추로 고르세요.</p>
        ) : (
          <div className="work-list" role="radiogroup" aria-label="이 활동의 작업 파일">
            {files.map((f) => (
              <label key={f.name} className="work-row">
                <input
                  type="radio"
                  name="work-file"
                  checked={picked?.key === `name:${f.name}`}
                  disabled={loading}
                  onChange={() => pick({ key: `name:${f.name}`, src: { name: f.name }, title: f.name })}
                />
                <span className="work-name">{f.name}</span>
                <span className="work-meta num">{`${dateClockText(f.savedAt)}에 저장, ${sizeText(f)}`}</span>
              </label>
            ))}
          </div>
        )}
        <div className="work-elsewhere">
          <input
            ref={fileInput}
            className="sr-only"
            type="file"
            accept=".json,application/json"
            tabIndex={-1}
            aria-hidden="true"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (!f) return;
              void f.text().then((content) => alive.current && pick({ key: `file:${f.name}:${f.lastModified}`, src: { content }, title: f.name }));
            }}
          />
          <button type="button" className="btn btn-ghost" disabled={loading} onClick={() => fileInput.current?.click()}>
            <Icon name="folder" size={16} />
            다른 위치의 파일 고르기…
          </button>
          {fromDisk && (
            <p className="work-picked">
              <span className="work-label">고른 파일</span>
              <span className="work-name">{picked.title}</span>
            </p>
          )}
        </div>

        {check !== null && (
          <div className="work-check" aria-live="polite">
            <p className="work-meta num">{`${dateClockText(check.savedAt)}에 저장, ${sizeText(check)}`}</p>
            {!check.sameActivity && <p className="work-warn">{`다른 활동(${check.activity})에서 만든 파일입니다.`}</p>}
            {check.missing > 0 && <p className="work-warn">{`이 폴더에 없는 사진·영상 ${check.missing}개는 회색 칸으로 남습니다.`}</p>}
            <p className="work-note">지금 작업은 버전 기록에 남고, 불러온 뒤 Ctrl+Z로 돌아올 수 있습니다.</p>
          </div>
        )}
        {picked !== null && check === null && error === null && <p className="work-progress" role="status">파일을 살펴보는 중입니다</p>}
        {loading && <p className="work-progress" role="status">불러오는 중입니다</p>}
        {error && <p className="error-line" role="alert">{error}</p>}
        <div className="work-actions">
          <button type="button" className="btn btn-ghost" disabled={loading} onClick={close}>취소</button>
          <button type="button" className="btn btn-go" disabled={check === null || loading} onClick={() => void load()}>불러오기</button>
        </div>
      </div>
    </dialog>
  );
}
