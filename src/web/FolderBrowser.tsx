import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api, explain, type DirListing } from './api';
import { Icon } from './Icon';

/** 경로를 누를 수 있는 조각으로 나눈다: 'C:\\동호회\\골프' → C: / 동호회 / 골프. 조각마다 그 폴더까지의 경로가 붙는다. */
export function pathCrumbs(p: string): { label: string; path: string }[] {
  const sep = p.includes('\\') ? '\\' : '/';
  const parts = p.split(/[\\/]+/).filter((x) => x !== '');
  const crumbs: { label: string; path: string }[] = [];
  let at = p.startsWith('/') ? '' : null;
  if (p.startsWith('/')) crumbs.push({ label: '/', path: '/' });
  for (const part of parts) {
    at = at === null ? part : `${at}${sep}${part}`;
    // 드라이브(C:)는 뿌리 경로(C:\)로 연다
    crumbs.push({ label: part, path: /^[A-Za-z]:$/.test(at) ? `${at}${sep}` : at });
  }
  return crumbs;
}

/**
 * 폴더 둘러보기: 경로 붙여 넣기(이동)와 드라이브·폴더 목록. Windows 폴더 창은 띄우지 않는다(사용자 결정, 2026-12-12).
 * start: 처음 보여 줄 폴더(''이면 드라이브 목록, 읽지 못하면 드라이브 목록으로 간다).
 * action: 지금 보이는 폴더로 할 일의 단추 이름. onAction이 실패하면(던지면) 그 까닭과 할 일을 보여 준다.
 * noteFor: 지금 보이는 폴더에 대해 단추 아래에 알릴 한 줄(없으면 null).
 */
export function FolderBrowser(props: {
  start: string;
  action: string;
  onAction(path: string): Promise<void>;
  noteFor?(path: string): string | null;
}): React.JSX.Element {
  const [listing, setListing] = useState<DirListing | null>(null);
  const [typed, setTyped] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const alive = useRef(true);

  async function go(p: string, quiet = false): Promise<boolean> {
    setError(null);
    try {
      const l = await api.dirs(p);
      if (!alive.current) return true;
      setListing(l);
      setTyped(l.path);
      return true;
    } catch (e) {
      if (alive.current && !quiet) setError(explain(e, '경로를 확인하고 다시 이동하세요'));
      return false;
    }
  }

  useEffect(() => {
    alive.current = true;
    // 처음 한 번만 연다. 기억한 자리가 없어졌으면 드라이브 목록에서 시작한다.
    void go(props.start, props.start !== '').then((ok) => {
      if (!ok) void go('');
    });
    return () => {
      alive.current = false;
    };
  }, []);

  async function act() {
    if (!listing || listing.path === '') return;
    setBusy(true);
    setError(null);
    try {
      await props.onAction(listing.path);
    } catch (e) {
      if (alive.current) setError(explain(e, '다른 폴더를 고르세요'));
    } finally {
      if (alive.current) setBusy(false);
    }
  }

  function onGo(e: FormEvent) {
    e.preventDefault();
    if (typed.trim() !== '') void go(typed.trim());
  }

  const atDrives = listing !== null && listing.path === '';
  const note = listing !== null && !atDrives ? props.noteFor?.(listing.path) ?? null : null;

  return (
    <div className="browser">
      <form className="path-row" onSubmit={onGo}>
        <label className="sr-only" htmlFor="folder-path">폴더 경로</label>
        <input
          id="folder-path"
          className="field path-input"
          value={typed}
          placeholder="폴더 경로를 붙여 넣고 Enter"
          onChange={(e) => setTyped(e.target.value)}
          spellCheck={false}
        />
        <button type="submit" className="btn btn-ghost">이동</button>
      </form>

      {listing !== null && !atDrives && (
        <nav className="crumbs" aria-label="지금 폴더">
          <button type="button" className="crumb" onClick={() => void go('')}>내 PC</button>
          {pathCrumbs(listing.path).map((c, i, all) => (
            <span key={c.path} className="crumb-part">
              <Icon name="chevron" size={12} />
              <button type="button" className="crumb" aria-current={i === all.length - 1 ? 'location' : undefined} onClick={() => void go(c.path)}>
                {c.label}
              </button>
            </span>
          ))}
        </nav>
      )}
      <div className="folder-list" role="group" aria-label={atDrives ? '드라이브' : `${listing?.path ?? ''} 안의 폴더`}>
        {listing === null ? (
          <p className="folder-empty">폴더를 읽는 중입니다.</p>
        ) : (
          <ul>
            {listing.parent !== null && (
              <li>
                <button type="button" className="folder-row folder-up" onClick={() => void go(listing.parent!)}>
                  <Icon name="back" size={16} />
                  {listing.parent === '' ? '드라이브 목록으로' : '한 단계 위로'}
                </button>
              </li>
            )}
            {listing.dirs.map((d) => {
              const sep = listing.path.includes('\\') ? '\\' : '/';
              const target = atDrives ? d : `${listing.path.replace(/[\\/]+$/, '')}${sep}${d}`;
              return (
                <li key={d}>
                  <button type="button" className="folder-row" onClick={() => void go(target)}>
                    <Icon name="folder" size={16} />
                    {d}
                  </button>
                </li>
              );
            })}
            {listing.dirs.length === 0 && <li className="folder-empty">안에 폴더가 없습니다.</li>}
          </ul>
        )}
      </div>

      {error && <p className="error-line" role="alert">{error}</p>}
      <div className="browser-actions">
        <button type="button" className="btn btn-go" disabled={!listing || atDrives || busy} onClick={() => void act()}>
          {props.action}
        </button>
        {listing !== null && !atDrives && (
          <p className="browser-target" title={listing.path}>
            <Icon name="folder" size={14} />
            <span>{pathCrumbs(listing.path).pop()?.label ?? listing.path}</span>
          </p>
        )}
      </div>
      {note && <p className="browser-note">{note}</p>}
    </div>
  );
}
