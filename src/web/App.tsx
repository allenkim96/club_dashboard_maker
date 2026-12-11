import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { AssetInfo } from '../core/library';
import type { Story } from '../core/types';
import { assetKey } from '../render/StoryView';
import { ActivityPicker } from './ActivityPicker';
import { api, explain, type ConfigView } from './api';
import { AssetPane } from './AssetPane';
import { Setup } from './Setup';

/** 지금 활동은 주소의 # 뒤에 둔다: 새로 고쳐도 그 자리에 머문다. */
function readHash(): string | null {
  const raw = window.location.hash.replace(/^#\/?/, '');
  if (raw === '') return null;
  try {
    return decodeURIComponent(raw);
  } catch {
    return null;
  }
}

const writeHash = (name: string | null) => {
  window.location.hash = name === null ? '' : `/${encodeURIComponent(name)}`;
};

export function App(): React.JSX.Element {
  const [config, setConfig] = useState<ConfigView | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  // 'first': 처음 설정(폴더가 없거나 찾을 수 없다), 'again': 머리줄에서 다시 연 설정
  const [setup, setSetup] = useState<'first' | 'again' | null>(null);
  const [activity, setActivity] = useState<string | null>(readHash);

  const load = useCallback(() => {
    setLoadError(null);
    api.config().then(
      (c) => {
        setConfig(c);
        if (c.clubRoot === null || c.club === null) setSetup('first');
      },
      (e: unknown) => setLoadError(explain(e, '도구를 다시 실행하세요')),
    );
  }, []);

  useEffect(load, [load]);

  useEffect(() => {
    const onHash = () => setActivity(readHash());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  if (loadError) {
    return (
      <div className="center-note">
        <p className="error-line" role="alert">{loadError}</p>
        <button type="button" className="btn btn-quiet" onClick={load}>다시 시도</button>
      </div>
    );
  }
  if (!config) return <div className="center-note" aria-busy="true" />;

  const ready = config.clubRoot !== null && config.club !== null;
  if (!ready || setup !== null) {
    return (
      <Setup
        config={config}
        firstRun={!ready || setup === 'first'}
        onChange={(next) => {
          if (next.clubRoot !== config.clubRoot) writeHash(null); // 다른 동호회의 활동은 이어 보지 않는다
          setConfig(next);
        }}
        onClose={() => setSetup(null)}
      />
    );
  }

  if (activity === null) {
    return <ActivityPicker clubRoot={config.clubRoot!} onPick={writeHash} onOpenSetup={() => setSetup('again')} />;
  }

  return <Editor key={activity} activity={activity} onBack={() => writeHash(null)} onOpenSetup={() => setSetup('again')} />;
}

/** 편집 화면의 틀: 위에 활동 이름과 저장, 아래에 자료 | 이야기 | 설정 세 칸. */
function Editor(props: { activity: string; onBack(): void; onOpenSetup(): void }): React.JSX.Element {
  const { activity } = props;
  const [assets, setAssets] = useState<AssetInfo[] | null>(null);
  const [story, setStory] = useState<Story | null>(null);
  const [error, setError] = useState<string | null>(null);
  const rev = useRef<number | null>(null);

  useEffect(() => {
    let alive = true;
    const fail = (e: unknown) => alive && setError(explain(e, '활동 목록에서 다시 고르세요'));
    api.assets(activity).then((a) => alive && setAssets(a), fail);
    const loadStory = () => api.story(activity).then((s) => {
      if (!alive) return;
      rev.current = s.rev;
      setStory(s);
    }, fail);
    void loadStory();
    // 다른 곳(Claude, 다른 창)에서 이야기를 고치면 다시 읽는다.
    const stop = api.onRev(activity, (next) => {
      if (next !== rev.current) void loadStory();
    });
    return () => {
      alive = false;
      stop();
    };
  }, [activity]);

  const used = useMemo(() => {
    const keys = new Set<string>();
    for (const b of story?.blocks ?? []) if (b.type === 'photos') for (const it of b.items) keys.add(assetKey(it.src));
    return keys;
  }, [story]);

  return (
    <div className="editor">
      <header className="editor-head">
        <button type="button" className="btn btn-quiet" onClick={props.onBack}>활동 목록</button>
        <h1 className="display editor-title">{activity}</h1>
        <div className="editor-actions">
          <button type="button" className="btn btn-quiet" onClick={props.onOpenSetup}>설정</button>
          {/* Task 12: 저장 대화 상자를 연다 */}
          <button type="button" className="btn btn-primary" disabled title="다음 단계에서 지원">
            긴 이미지로 저장
          </button>
        </div>
      </header>

      {error ? (
        <div className="editor-error">
          <p className="error-line" role="alert">{error}</p>
          <button type="button" className="btn btn-quiet" onClick={props.onBack}>활동 목록</button>
        </div>
      ) : (
        <div className="editor-columns">
          <aside className="col col-assets">
            {assets === null ? (
              <p className="pane-empty">사진을 읽는 중입니다.</p>
            ) : (
              <AssetPane activity={activity} assets={assets} used={used} />
            )}
          </aside>
          {/* Task 10: 이야기(가운데 흰 종이와 야드 눈금자) */}
          <main className="col col-story" data-slot="story" aria-label="이야기">
            <p className="placeholder">이야기 편집은 다음 단계에서 이 자리에 들어옵니다.</p>
          </main>
          {/* Task 11: 고른 블록의 설정 */}
          <aside className="col col-settings" data-slot="settings" aria-label="블록 설정">
            <p className="placeholder">블록을 고르면 여기에서 설정을 바꿉니다.</p>
          </aside>
        </div>
      )}
    </div>
  );
}
