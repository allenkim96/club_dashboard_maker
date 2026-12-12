import { useEffect, useRef, useState } from 'react';
import { api, explain, type Folder } from './api';
import { FolderBrowser } from './FolderBrowser';
import { Icon } from './Icon';

/** '20260524 베르힐 영종 CC' → 날짜 '2026. 5. 24.'와 이름 '베르힐 영종 CC'. 날짜가 없으면 이름만. */
export function splitActivityName(name: string): { date: string | null; place: string } {
  const m = /^(\d{4})(\d{2})(\d{2})[\s_-]*(.*)$/.exec(name);
  if (!m) return { date: null, place: name };
  const [, y, mo, d, rest] = m;
  return { date: `${y}. ${Number(mo)}. ${Number(d)}.`, place: rest!.trim() || name };
}

/** 폴더가 놓인 곳: 'G:\\동호회\\송년회' → 'G:\\동호회'. 드라이브 바로 아래면 'G:\\', 드라이브 자체면 ''. */
export function parentPath(p: string): string {
  const sep = p.includes('\\') ? '\\' : '/';
  const trimmed = p.replace(/[\\/]+$/, '');
  const cut = Math.max(trimmed.lastIndexOf('\\'), trimmed.lastIndexOf('/'));
  if (cut < 0) return '';
  const up = trimmed.slice(0, cut);
  if (up === '') return '/';
  return /^[A-Za-z]:$/.test(up) ? `${up}${sep}` : up;
}

const sameDir = (a: string, b: string) => a.replace(/[\\/]+$/, '').toLowerCase() === b.replace(/[\\/]+$/, '').toLowerCase();

/** 이 폴더 바로 안에 최근에 연 폴더가 있는가: 여기서 열면 하위 폴더인 그 폴더들의 사진까지 한 글에 다 나온다. */
export function holdsRecent(p: string, recent: Folder[]): boolean {
  return p !== '' && recent.some((f) => sameDir(parentPath(f.path), p));
}
const HOLDS_RECENT_NOTE = '이 폴더 안에 최근에 연 폴더가 있습니다. 여기서 열면 그 폴더들의 사진까지 모두 한 글에 나옵니다.';

const stateOf = (f: Folder) => (!f.exists ? '찾을 수 없음' : f.hasStory ? '만드는 중' : '아직 시작 안 함');

/**
 * 시작 화면(약속: docs/superpowers/specs/2026-12-12-photo-folder-design.md 7절). 위에 사진 폴더 열기(경로 붙여 넣기와 둘러보기),
 * 그 아래에 최근 연 폴더(최근 것이 위). 고른 폴더 하나가 글 하나다. note: 앱이 알릴 한 줄(예: 주소의 폴더가 최근 목록에 없다).
 */
export function Start(props: { note?: string | null; onOpened(folder: Folder): void; onOpenSettings(): void }): React.JSX.Element {
  const [folders, setFolders] = useState<Folder[] | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [opening, setOpening] = useState<string | null>(null);
  const alive = useRef(true);

  const reload = () =>
    api.folders().then(
      (list) => alive.current && setFolders(list),
      (e: unknown) => {
        if (!alive.current) return;
        setFolders((cur) => cur ?? []);
        setListError(explain(e, '도구를 다시 실행하세요'));
      },
    );

  useEffect(() => {
    alive.current = true;
    void reload();
    return () => {
      alive.current = false;
    };
  }, []);

  async function openRecent(f: Folder) {
    setOpening(f.id);
    setListError(null);
    try {
      props.onOpened(await api.openFolder(f.path));
    } catch (e) {
      if (!alive.current) return;
      setListError(explain(e, '폴더가 옮겨졌다면 새 자리에서 다시 여세요'));
      void reload(); // 없어진 폴더는 서버가 그렇다고 알려 준다
    } finally {
      if (alive.current) setOpening(null);
    }
  }

  async function forget(f: Folder) {
    setListError(null);
    try {
      await api.forgetFolder(f.id);
      if (alive.current) setFolders((cur) => cur?.filter((x) => x.id !== f.id) ?? null);
    } catch (e) {
      if (alive.current) setListError(explain(e, '다시 해 보세요'));
    }
  }

  // 둘러보기는 가장 최근에 연 폴더가 놓인 곳에서 시작한다: 다음 행사의 폴더가 보통 그 옆에 있다.
  const newest = folders?.find((f) => f.exists);
  const recent = folders ?? [];

  return (
    <div className="start page">
      <header className="bar">
        <h1 className="bar-title start-app">동호회 글 만들기</h1>
        <div className="bar-actions">
          <button type="button" className="icon-btn" aria-label="설정" title="설정" onClick={props.onOpenSettings}>
            <Icon name="gear" />
          </button>
        </div>
      </header>

      <main className="start-main">
        {props.note && <p className="error-line start-note" role="alert">{props.note}</p>}

        <section className="start-open" aria-labelledby="start-open-title">
          <h2 id="start-open-title" className="start-title">사진 폴더 열기</h2>
          <p className="start-lead">
            글에 쓸 사진과 영상이 든 폴더를 찾아 "이 폴더 열기"를 누르세요. 하위 폴더의 사진도 함께 보이고, 만든 이미지는 그 폴더 안의 등록 폴더에 저장됩니다.
          </p>
          {folders === null ? (
            <p className="folder-empty">폴더를 읽는 중입니다.</p>
          ) : (
            <FolderBrowser
              start={newest ? parentPath(newest.path) : ''}
              action="이 폴더 열기"
              noteFor={(p) => (holdsRecent(p, recent) ? HOLDS_RECENT_NOTE : null)}
              onAction={async (p) => props.onOpened(await api.openFolder(p))}
            />
          )}
        </section>

        {(recent.length > 0 || listError) && (
          <section className="start-recent" aria-labelledby="start-recent-title">
            <div className="start-recent-head">
              <h2 id="start-recent-title" className="start-title">최근 연 폴더</h2>
              {recent.length > 0 && <p className="start-count num">{recent.length}개</p>}
            </div>
            {listError && <p className="error-line" role="alert">{listError}</p>}
            {recent.length > 0 && (
              <ul className="recent-list" aria-label="최근 연 폴더">
                {recent.map((f) => {
                  const { date, place } = splitActivityName(f.name);
                  const where = parentPath(f.path) || f.path;
                  const isOpening = opening === f.id;
                  const state = isOpening ? '여는 중' : stateOf(f);
                  const tone = !f.exists ? ' is-gone' : f.hasStory ? ' is-going' : '';
                  return (
                    <li key={f.id} className={`recent-row${tone}`}>
                      <button
                        type="button"
                        className="recent-open"
                        aria-label={`${date !== null ? `${date} ` : ''}${place}, ${state}, ${where}`}
                        aria-busy={isOpening || undefined}
                        title={f.path}
                        disabled={!f.exists || opening !== null}
                        onClick={() => void openRecent(f)}
                      >
                        <span className="recent-name">
                          {date !== null && <span className="recent-date num">{date}</span>}
                          <span className="recent-place">{place}</span>
                        </span>
                        <span className="recent-path">{where}</span>
                        <span className="recent-state">{state}</span>
                        <span className="recent-go" aria-hidden="true"><Icon name="chevron" size={16} /></span>
                      </button>
                      <button
                        type="button"
                        className="icon-btn recent-forget"
                        aria-label={`${f.name} 목록에서 빼기`}
                        title="목록에서 빼기(폴더와 파일은 그대로 둡니다)"
                        onClick={() => void forget(f)}
                      >
                        <Icon name="close" size={16} />
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        )}
      </main>
    </div>
  );
}
