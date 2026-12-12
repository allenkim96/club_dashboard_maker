import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Story } from '../core/types';
import { StoryView, type RenderCtx } from '../render/StoryView';
import { api, type VersionInfo, type VersionReason } from './api';
import { Icon } from './Icon';
import { withEndLogo } from './StoryPane';
import { clockText, dayHeading, dayKey, stampText } from './timeText';

/** 이유 딱지. 자동으로 남긴 것은 딱지가 없다. */
const TAGS: Record<VersionReason, string | null> = {
  auto: null,
  export: '이미지로 저장함',
  restore: '되돌리기 전',
  import: '불러오기 전',
};

export const versionSize = (v: { blocks: number; photos: number }) => `블록 ${v.blocks}개, 사진 ${v.photos}장`;

type Group = { key: string; heading: string; items: VersionInfo[]; today: boolean };

/**
 * 서버가 준 순서(새 id가 위)를 그대로 두고, 날짜가 바뀌는 곳마다 머리글을 단다.
 * PC 시계가 뒤로 간 적이 있으면 at이 순서와 어긋날 수 있다: 다시 정렬하거나 같은 날을 한데 모으지 않는다.
 */
function groupByDay(list: VersionInfo[], now: Date): Group[] {
  const todayKey = dayKey(now.toISOString());
  let last: Group = { key: todayKey, heading: '오늘', items: [], today: true };
  const groups: Group[] = [last];
  for (const v of list) {
    const key = dayKey(v.at);
    if (key !== last.key) {
      last = { key, heading: dayHeading(v.at, now), items: [], today: false };
      groups.push(last);
    }
    last.items.push(v);
  }
  return groups;
}

/**
 * 작업 면 오른쪽의 `버전 기록` 칸(엑셀의 버전 기록과 같은 자리). 자동 저장과 따로 서버가 남긴 판을 날짜별로 보여 준다.
 * 판을 고르면 부르는 쪽이 작업 면에 그 판을 읽기 전용으로 그린다. 맨 위 `지금`은 고치고 있는 문서로 돌아간다.
 */
export function VersionPanel(props: {
  activity: string;
  /** 문서가 바뀌면(새 버전이 남았을 수 있다) 목록을 다시 읽는다. */
  rev: number;
  /** 문서는 그대로인데 목록이 바뀌었을 수 있을 때(긴 이미지로 저장한 뒤: 딱지가 붙는다) 올린다. */
  refresh?: number;
  selected: string | null;
  onSelect(v: VersionInfo | null): void;
  onClose(): void;
  now?: () => Date;
}): React.JSX.Element {
  const { activity, rev, refresh } = props;
  const [list, setList] = useState<VersionInfo[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [tries, setTries] = useState(0);
  const now = (props.now ?? (() => new Date()))();

  useEffect(() => {
    let alive = true;
    api.versions(activity).then(
      (l) => {
        if (!alive) return;
        setList(l);
        setFailed(false);
      },
      () => alive && setFailed(true),
    );
    return () => {
      alive = false;
    };
  }, [activity, rev, refresh, tries]);

  const retry = useCallback(() => {
    setFailed(false);
    setTries((n) => n + 1);
  }, []);

  const groups = groupByDay(list ?? [], now);

  return (
    <aside className="version-panel" aria-label="버전 기록">
      <header className="version-head">
        <h2 className="version-title">버전 기록</h2>
        <button type="button" className="icon-btn" aria-label="버전 기록 닫기" title="닫기" onClick={props.onClose}>
          <Icon name="close" />
        </button>
      </header>
      <p className="version-intro">10분마다, 그리고 되돌리거나 불러오기 전에 자동으로 남깁니다.</p>
      {failed ? (
        <div className="version-state">
          <p className="error-line" role="alert">버전 기록을 읽지 못했습니다</p>
          <button type="button" className="btn btn-ghost" onClick={retry}>다시 시도</button>
        </div>
      ) : (
        <div className="version-scroll">
          {groups.map((g, i) => (g.items.length === 0 && !g.today ? null : (
            <section key={`${g.key}#${i}`} className="version-day">
              <h3 className="version-day-title">{g.heading}</h3>
              <ol className="version-list">
                {g.today && (
                  <li>
                    <button
                      type="button"
                      className="version-row is-now"
                      aria-label="지금 문서"
                      aria-pressed={props.selected === null}
                      onClick={() => props.onSelect(null)}
                    >
                      <span className="version-time">지금</span>
                      <span className="version-size">고치고 있는 문서</span>
                    </button>
                  </li>
                )}
                {g.items.map((v) => {
                  const tag = TAGS[v.reason];
                  const time = clockText(v.at);
                  return (
                    <li key={v.id}>
                      <button
                        type="button"
                        className="version-row"
                        aria-label={[`${time} 버전`, tag, `블록 ${v.blocks}개`, `사진 ${v.photos}장`].filter(Boolean).join(', ')}
                        aria-pressed={props.selected === v.id}
                        onClick={() => props.onSelect(v)}
                      >
                        <span className="version-time num">{time}</span>
                        {tag && <span className={`version-tag is-${v.reason}`}>{tag}</span>}
                        <span className="version-size">{versionSize(v)}</span>
                      </button>
                    </li>
                  );
                })}
              </ol>
            </section>
          )))}
          {list === null && <p className="version-note" aria-busy="true">버전을 읽는 중입니다</p>}
          {list !== null && list.length === 0 && (
            <p className="version-note">아직 남은 버전이 없습니다. 고치기 시작하면 10분마다 남깁니다.</p>
          )}
        </div>
      )}
    </aside>
  );
}

/** 고른 판: 서버에서 읽는 중이면 story가 null. */
export type Viewing = { info: VersionInfo; story: Story | null; error: string | null; restoring: boolean };

/**
 * 작업 면에 고른 판을 읽기 전용으로 그린다. 위에는 날짜 딱지와 `이 버전으로 되돌리기`가 있는 띠,
 * 종이 왼쪽 위에는 필름 카메라의 날짜 찍기 같은 주황 숫자.
 */
export function VersionPreview(props: {
  viewing: Viewing;
  ctx: RenderCtx;
  zoom: number;
  onRestore(): void;
  onBack(): void;
}): React.JSX.Element {
  const { info, story, error, restoring } = props.viewing;
  const stamp = stampText(info.at);
  const shown = useMemo(() => (story === null ? null : withEndLogo(story, props.ctx)), [story, props.ctx]);
  return (
    <div className="version-view">
      <div className="version-banner float" role="region" aria-label="버전 보기">
        <span className="date-stamp num">{stamp}</span>
        <p className="version-banner-text">이 버전을 보는 중입니다. 고칠 수 없습니다.</p>
        <button type="button" className="btn btn-go" disabled={story === null || restoring} onClick={props.onRestore}>
          이 버전으로 되돌리기
        </button>
        <button type="button" className="btn btn-ghost" onClick={props.onBack}>지금 문서로</button>
      </div>
      {error && <p className="error-line version-error" role="alert">{error}</p>}
      {shown === null ? (
        !error && <p className="pane-empty" aria-busy="true">버전을 읽는 중입니다.</p>
      ) : (
        <div key={info.id} className="version-paper" style={{ width: shown.width * props.zoom }}>
          <span className="paper-stamp num" aria-hidden="true">{stamp}</span>
          <div className="version-paper-inner" style={{ zoom: props.zoom }} inert>
            <StoryView story={shown} ctx={props.ctx} />
          </div>
        </div>
      )}
    </div>
  );
}
