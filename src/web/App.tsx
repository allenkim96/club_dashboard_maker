import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { indexAssets } from '../core/assetIndex';
import type { AssetInfo } from '../core/library';
import type { Command } from '../core/commands';
import type { AssetRef } from '../core/types';
import { assetKey, type RenderCtx } from '../render/StoryView';
import { ActivityPicker } from './ActivityPicker';
import { api, explain, type ConfigView } from './api';
import { AssetPane, DRAG_TYPE } from './AssetPane';
import { ExportDialog } from './ExportDialog';
import { Inspector } from './Inspector';
import { Setup } from './Setup';
import { findSelection, isTextField, StoryPane, type Selection } from './StoryPane';
import { useStory } from './useStory';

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

/**
 * 탐색기에서 파일(또는 다른 곳의 글·주소)을 페이지에 떨어뜨리면 브라우저가 그 파일로 탭을 바꿔 버린다.
 * 이 도구의 사진 끌기(DRAG_TYPE)가 아닌 것은 페이지 어디에서나 받지 않는다. 돌려준 함수로 푼다.
 */
function refuseForeignDrops(): () => void {
  const foreign = (e: DragEvent) => !Array.from(e.dataTransfer?.types ?? []).includes(DRAG_TYPE);
  const onOver = (e: DragEvent) => {
    if (!foreign(e)) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'none';
  };
  const onDrop = (e: DragEvent) => {
    if (foreign(e)) e.preventDefault();
  };
  window.addEventListener('dragover', onOver);
  window.addEventListener('drop', onDrop);
  return () => {
    window.removeEventListener('dragover', onOver);
    window.removeEventListener('drop', onDrop);
  };
}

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
  useEffect(refuseForeignDrops, []);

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

  return (
    <Editor
      key={activity}
      activity={activity}
      hasLogo={config.club?.logo != null}
      members={config.club?.members ?? []}
      onBack={() => writeHash(null)}
      onOpenSetup={() => setSetup('again')}
    />
  );
}

const NO_MEMBERS: string[] = [];

/** 편집 화면의 틀: 위에 활동 이름과 저장, 아래에 자료 | 이야기 | 설정 세 칸. */
export function Editor(props: {
  activity: string;
  hasLogo: boolean;
  members?: string[];
  onBack(): void;
  onOpenSetup(): void;
}): React.JSX.Element {
  const { activity, hasLogo } = props;
  const members = props.members ?? NO_MEMBERS;
  const [assets, setAssets] = useState<AssetInfo[] | null>(null);
  const [assetError, setAssetError] = useState<string | null>(null);
  const { story, run, undo, redo, error } = useStory(activity);
  const [selected, setSelected] = useState<Selection>(null);
  const [pending, setPending] = useState<AssetRef[]>([]);
  const [clearPick, setClearPick] = useState(0);
  const [preview, setPreview] = useState<Command | null>(null);
  const logoVersion = useRef(Date.now());
  const [exporting, setExporting] = useState(false);
  const saveButton = useRef<HTMLButtonElement>(null);

  // 고른 것이 문서에서 사라지면(되돌리기, 지우기, 바깥 변경) 고른 것을 푼다.
  const live = story !== null && findSelection(story, selected) !== null ? selected : null;
  useEffect(() => {
    if (story !== null && selected !== null && live === null) setSelected(null);
  }, [story, selected, live]);
  const placed = useCallback(() => setClearPick((n) => n + 1), []);

  // 사진 목록은 처음에 한 번, 그리고 창으로 돌아올 때마다(폴더에 사진을 더 넣었을 수 있다)다시 읽는다.
  useEffect(() => {
    let alive = true;
    let loaded = false;
    const load = () => {
      api.assets(activity).then(
        (a) => {
          if (!alive) return;
          loaded = true;
          setAssets(a);
        },
        // 처음 읽기만 편집 화면을 막는다. 다시 읽기가 실패하면 있던 목록을 그대로 둔다.
        (e: unknown) => alive && !loaded && setAssetError(explain(e, '활동 목록에서 다시 고르세요')),
      );
    };
    load();
    window.addEventListener('focus', load);
    return () => {
      alive = false;
      window.removeEventListener('focus', load);
    };
  }, [activity]);

  // Ctrl+Z 되돌리기, Ctrl+Y / Ctrl+Shift+Z 다시 하기. 글 입력 중에는 브라우저에 맡긴다.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || isTextField(e.target)) return;
      if (e.target instanceof Element && e.target.closest('dialog')) return; // 저장 대화 상자가 떠 있는 동안은 이야기를 바꾸지 않는다
      const key = e.key.toLowerCase();
      if (key === 'z' && !e.shiftKey) {
        e.preventDefault();
        undo();
      } else if (key === 'y' || (key === 'z' && e.shiftKey)) {
        e.preventDefault();
        redo();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [undo, redo]);

  // 내용이 같은 복사본의 경로로도 사진을 찾는다(내보내기와 같은 표).
  const assetIndex = useMemo(() => indexAssets(assets ?? []), [assets]);
  // 영상에서 뽑은 컷은 문서가 쓰는 그림이지 고를 자료가 아니다: 왼쪽 자료 칸에는 넘기지 않는다.
  const paneAssets = useMemo(() => assets?.filter((a) => a.kind !== 'cut') ?? null, [assets]);

  // 이야기가 복사본을 가리켜도 목록에 남은 사진에 "사용됨"을 붙인다.
  const used = useMemo(() => {
    const keys = new Set<string>();
    for (const b of story?.blocks ?? []) {
      if (b.type !== 'photos') continue;
      for (const it of b.items) {
        keys.add(assetKey(it.src));
        const a = assetIndex.get(assetKey(it.src));
        if (a) keys.add(assetKey(a.ref));
      }
    }
    return keys;
  }, [story, assetIndex]);

  const ctx = useMemo<RenderCtx>(() => ({
    assets: assetIndex,
    urlFor: (ref) => api.imageUrl(activity, ref, 1600),
    logoUrl: hasLogo ? api.logoUrl(logoVersion.current) : null,
  }), [assetIndex, activity, hasLogo]);

  // 처음 읽기에 실패했을 때만 편집 화면 대신 오류를 보여 준다. 그 뒤의 실패는 한 줄로 알린다.
  const fatal = assetError ?? (story === null ? error : null);

  return (
    <div className="editor">
      <header className="editor-head">
        <button type="button" className="btn btn-quiet" onClick={props.onBack}>활동 목록</button>
        <h1 className="display editor-title">{activity}</h1>
        <div className="editor-actions">
          <button type="button" className="btn btn-quiet" onClick={props.onOpenSetup}>설정</button>
          <button
            ref={saveButton}
            type="button"
            className="btn btn-primary"
            disabled={story === null || story.blocks.length === 0}
            onClick={() => setExporting(true)}
          >
            긴 이미지로 저장
          </button>
        </div>
      </header>
      {exporting && (
        <ExportDialog
          activity={activity}
          onClose={() => {
            setExporting(false);
            saveButton.current?.focus();
          }}
        />
      )}

      {fatal ? (
        <div className="editor-error">
          <p className="error-line" role="alert">{fatal}</p>
          <button type="button" className="btn btn-quiet" onClick={props.onBack}>활동 목록</button>
        </div>
      ) : (
        <div className="editor-columns">
          <aside className="col col-assets">
            {paneAssets === null ? (
              <p className="pane-empty">사진을 읽는 중입니다.</p>
            ) : (
              <AssetPane activity={activity} assets={paneAssets} used={used} onSelectionChange={setPending} clearKey={clearPick} />
            )}
          </aside>
          <main className="col col-story" data-slot="story" aria-label="이야기">
            {error && <p className="error-line story-error" role="alert">{error}</p>}
            {story === null || assets === null ? (
              <p className="pane-empty" aria-busy="true">이야기를 읽는 중입니다.</p>
            ) : (
              <StoryPane
                story={story}
                ctx={ctx}
                selected={live}
                onSelect={setSelected}
                run={run}
                pendingAssets={pending}
                onPlaced={placed}
                preview={preview}
              />
            )}
          </main>
          <aside className="col col-settings" data-slot="settings" aria-label="블록 설정">
            {story === null ? (
              <p className="placeholder">블록을 고르면 여기에서 설정을 바꿉니다.</p>
            ) : (
              <Inspector
                story={story}
                selected={live}
                members={members}
                run={run}
                onSelect={setSelected}
                onPreview={setPreview}
                assets={ctx.assets}
              />
            )}
          </aside>
        </div>
      )}
    </div>
  );
}
