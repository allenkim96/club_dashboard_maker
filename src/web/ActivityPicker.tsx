import { useEffect, useState } from 'react';
import type { Activity } from '../core/library';
import { api, explain } from './api';
import { Icon } from './Icon';

/** '20260524 베르힐 영종 CC' → 날짜 '2026. 5. 24.'와 이름 '베르힐 영종 CC'. 날짜가 없으면 이름만. */
export function splitActivityName(name: string): { date: string | null; place: string } {
  const m = /^(\d{4})(\d{2})(\d{2})[\s_-]*(.*)$/.exec(name);
  if (!m) return { date: null, place: name };
  const [, y, mo, d, rest] = m;
  return { date: `${y}. ${Number(mo)}. ${Number(d)}.`, place: rest!.trim() || name };
}

/** 활동 폴더 목록. 최신이 위(서버가 그 순서로 준다). 카드마다 날짜, 이름, 상태(아직 시작 안 함 / 만드는 중). */
export function ActivityPicker(props: {
  clubRoot: string;
  onPick(name: string): void;
  onOpenSetup(): void;
}): React.JSX.Element {
  const [activities, setActivities] = useState<Activity[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    setActivities(null);
    setError(null);
    api.activities().then(
      (list) => alive && setActivities(list),
      (e: unknown) => alive && setError(explain(e, '설정에서 동호회 폴더를 다시 고르세요')),
    );
    return () => {
      alive = false;
    };
  }, [props.clubRoot]);

  const clubName = props.clubRoot.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || props.clubRoot;

  return (
    <div className="picker page">
      <header className="bar">
        <h1 className="bar-title picker-club" title={props.clubRoot}>{clubName}</h1>
        <div className="bar-actions">
          <button type="button" className="icon-btn" aria-label="설정" title="설정" onClick={props.onOpenSetup}>
            <Icon name="gear" />
          </button>
        </div>
      </header>

      <main className="picker-main">
        <h2 className="picker-lead">어느 활동의 글을 만들까요?</h2>
        {error && <p className="error-line" role="alert">{error}</p>}
        {activities === null && !error && <p className="picker-note">활동 폴더를 읽는 중입니다.</p>}
        {activities !== null && activities.length === 0 && (
          <p className="picker-note">이 동호회 폴더 안에 활동 폴더가 없습니다. 설정에서 다른 폴더를 고르세요.</p>
        )}
        {activities !== null && activities.length > 0 && (
          <ul className="cards">
            {activities.map((a, i) => {
              const { date, place } = splitActivityName(a.name);
              const state = a.hasStory ? '만드는 중' : '아직 시작 안 함';
              return (
                <li key={a.name} style={{ animationDelay: `${Math.min(i, 11) * 40}ms` }}>
                  <button
                    type="button"
                    className="card"
                    aria-label={`${date !== null ? `${date} ` : ''}${place}, ${state}`}
                    onClick={() => props.onPick(a.name)}
                  >
                    <span className="card-date num">{date ?? '날짜 없음'}</span>
                    <span className="card-place">{place}</span>
                    <span className={`card-state${a.hasStory ? ' is-going' : ''}`}>{state}</span>
                    <span className="card-go" aria-hidden="true"><Icon name="chevron" size={16} /></span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </main>
    </div>
  );
}
