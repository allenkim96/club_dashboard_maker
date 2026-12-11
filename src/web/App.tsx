import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { indexAssets } from '../core/assetIndex';
import type { AssetInfo } from '../core/library';
import type { Command } from '../core/commands';
import type { AssetRef } from '../core/types';
import { assetKey, type RenderCtx } from '../render/StoryView';
import { ActivityPicker, splitActivityName } from './ActivityPicker';
import { api, explain, type ConfigView } from './api';
import { AssetPane, DRAG_TYPE } from './AssetPane';
import { ExportDialog } from './ExportDialog';
import { Icon } from './Icon';
import { Inspector } from './Inspector';
import { Minimap } from './Minimap';
import { Setup } from './Setup';
import { findSelection, isTextField, StoryPane, withEndLogo, type Selection } from './StoryPane';
import { useStory } from './useStory';
import { useZoom } from './useZoom';
import { ZoomBar } from './ZoomBar';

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
const STAGE_PAD = 32; // app.css의 .stage 위 여백과 같다

/** 편집 화면의 틀: 위에 머리줄(활동 이름, 저장 상태, 되돌리기, 저장), 아래에 아이콘 띠 | 자료 칸 | 작업 면. */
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
  const { story, run, undo, redo, error, busy } = useStory(activity);
  const [assetsOpen, setAssetsOpen] = useState(true);
  const [writeKey, setWriteKey] = useState(0);
  const { date, place } = splitActivityName(activity);
  const stage = useRef<HTMLElement>(null);
  const [stageWidth, setStageWidth] = useState(0);
  const [insertRequest, setInsertRequest] = useState<{ key: number; refs: AssetRef[] } | null>(null);
  const zoom = useZoom(activity, stageWidth, story?.width ?? 1200);
  const ready = story !== null && assets !== null;
  const [total, setTotal] = useState(0);
  const [scroll, setScroll] = useState({ top: 0, height: 0 });
  const onGeometry = useCallback((g: { total: number }) => setTotal(g.total), []);
  const readScroll = useCallback(() => {
    const el = stage.current;
    if (el) setScroll((prev) => (prev.top === el.scrollTop && prev.height === el.clientHeight ? prev : { top: el.scrollTop, height: el.clientHeight }));
  }, []);

  // 작업 면의 폭: 처음 배율(폭에 맞추기)을 정하는 데 쓴다.
  useLayoutEffect(() => {
    const el = stage.current;
    if (!el) return;
    const read = () => {
      setStageWidth(el.clientWidth);
      readScroll();
    };
    read();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ready, readScroll]);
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

  // 자료 칸의 "묶음으로 넣기", "이야기 끝에 넣기": 종이가 받아 이야기 끝에 넣는다(사진이 날아가 앉는다).
  const insertAtEnd = useCallback((refs: AssetRef[]) => {
    setInsertRequest((prev) => ({ key: (prev?.key ?? 0) + 1, refs }));
  }, []);

  // 미니맵은 작은 사본으로 그린다(자료 칸이 쓰는 것과 같은 사본).
  const miniCtx = useMemo<RenderCtx>(() => ({ ...ctx, urlFor: (ref) => api.imageUrl(activity, ref, 320) }), [ctx, activity]);
  const miniStory = useMemo(() => (story === null ? null : withEndLogo(story, ctx)), [story, ctx]);
  // 종이는 작업 면의 위 여백(STAGE_PAD) 아래에서 시작한다.
  const view = { top: (scroll.top - STAGE_PAD) / zoom.zoom, height: scroll.height / zoom.zoom };
  const jumpTo = useCallback((imageY: number) => {
    const el = stage.current;
    if (el) el.scrollTop = imageY * zoom.zoom + STAGE_PAD - el.clientHeight / 2;
  }, [zoom.zoom]);

  // 처음 읽기에 실패했을 때만 편집 화면 대신 오류를 보여 준다. 그 뒤의 실패는 한 줄로 알린다.
  const fatal = assetError ?? (story === null ? error : null);

  return (
    <div className="editor">
      <header className="bar">
        <button type="button" className="icon-btn" aria-label="활동 목록" title="활동 목록" onClick={props.onBack}>
          <Icon name="back" size={20} />
        </button>
        <h1 className="bar-title" aria-label={activity} title={activity}>
          {date !== null && <span className="bar-date num">{date}</span>}
          <span className="bar-place">{place}</span>
        </h1>
        {!fatal && (
          <p className={`save-state${error ? ' is-error' : busy ? ' is-busy' : ''}`} role={error ? 'alert' : 'status'}>
            {error ?? (busy ? '저장하는 중' : '모두 저장됨')}
          </p>
        )}
        <div className="bar-actions">
          <button type="button" className="icon-btn" aria-label="되돌리기" title="되돌리기 (Ctrl+Z)" disabled={story === null} onClick={undo}>
            <Icon name="undo" />
          </button>
          <button type="button" className="icon-btn" aria-label="다시 하기" title="다시 하기 (Ctrl+Y)" disabled={story === null} onClick={redo}>
            <Icon name="redo" />
          </button>
          <button
            ref={saveButton}
            type="button"
            className="btn btn-go"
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
          <button type="button" className="btn btn-ghost" onClick={props.onBack}>활동 목록으로</button>
        </div>
      ) : (
        <div className="editor-body">
          <nav className="tool-rail" aria-label="도구">
            <button type="button" className="rail-btn" aria-pressed={assetsOpen} onClick={() => setAssetsOpen((v) => !v)}>
              <Icon name="image" size={20} />
              <span>자료</span>
            </button>
            <button type="button" className="rail-btn" disabled={story === null} onClick={() => setWriteKey((n) => n + 1)}>
              <Icon name="type" size={20} />
              <span>글</span>
            </button>
            <span className="rail-gap" />
            <button type="button" className="rail-btn" onClick={props.onOpenSetup}>
              <Icon name="gear" size={20} />
              <span>설정</span>
            </button>
          </nav>
          {assetsOpen && (
            <aside className="assets col">
              {assets === null ? (
                <p className="pane-empty">사진을 읽는 중입니다.</p>
              ) : (
                <AssetPane activity={activity} assets={assets} used={used} onSelectionChange={setPending} clearKey={clearPick} onInsert={insertAtEnd} />
              )}
            </aside>
          )}
          <div className="stage-wrap">
            <main className="stage" ref={stage} data-slot="story" aria-label="이야기" onScroll={readScroll}>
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
                  writeKey={writeKey}
                  scale={zoom.zoom}
                  insertRequest={insertRequest}
                  onGeometry={onGeometry}
                />
              )}
            </main>
            {ready && <ZoomBar zoom={zoom.zoom} onIn={zoom.zoomIn} onOut={zoom.zoomOut} onFit={zoom.fit} />}
            {ready && miniStory !== null && total > 0 && (
              <Minimap story={miniStory} ctx={miniCtx} total={total} view={view} onJump={jumpTo} />
            )}
          </div>
          {/* 임시: 도구 띠(계획 Task 6)가 생기면 없앤다 */}
          {story !== null && live !== null && (
            <aside className="col col-settings" data-slot="settings" aria-label="블록 설정">
              <Inspector
                story={story}
                selected={live}
                members={members}
                run={run}
                onSelect={setSelected}
                onPreview={setPreview}
                assets={ctx.assets}
              />
            </aside>
          )}
        </div>
      )}
    </div>
  );
}
