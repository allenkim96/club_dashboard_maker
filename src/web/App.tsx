import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { indexAssets, storyRefs } from '../core/assetIndex';
import type { AssetInfo } from '../core/library';
import type { Command } from '../core/commands';
import type { GifFile } from '../core/gifRules';
import { memeCommand, memeSpot } from '../core/memeSpot';
import type { AssetRef, Block, GifBlock, SequenceBlock, Story } from '../core/types';
import type { Template } from '../core/templates';
import type { CutFile } from '../core/video';
import { assetKey, type RenderCtx } from '../render/StoryView';
import { api, ApiError, explain, type ConfigView, type Folder, type IncomingMeme, type VersionInfo } from './api';
import { AssetPane, DRAG_TYPE } from './AssetPane';
import { ExportDialog } from './ExportDialog';
import { FilmStrip } from './FilmStrip';
import { HistoryMenu } from './HistoryMenu';
import { frameOfCut } from './filmstripRules';
import { Icon } from './Icon';
import { MemePanel } from './MemePanel';
import { clipboardImage, IMAGE_MAX_BYTES, IMAGE_TOO_BIG, IMAGE_UNREADABLE, toPng } from './memePaste';
import { StageMinimap } from './Minimap';
import { copyIntoFolder, LINK_ONLY_MESSAGE, refusalText, type OutsideDrop } from './outsideDrop';
import { piecesOf, saveLabel, unsavedIn } from './pieces';
import { Settings } from './Settings';
import { splitActivityName, Start } from './Start';
import { FILL_HERE, findSelection, isTextField, SPLIT_GAP, StoryPane, type PieceBox, type Selection } from './StoryPane';
import { shortAt } from './timeText';
import { useHistory } from './useHistory';
import { useStory, type StoryEvents } from './useStory';
import { useZoom } from './useZoom';
import { VersionPanel, VersionPreview, type Viewing } from './VersionPanel';
import { TemplatePicker } from './TemplatePicker';
import { TemplateSaveDialog } from './TemplateSave';
import { WorkExportDialog, WorkFileMenu, WorkImportDialog } from './WorkFiles';
import { ZoomBar } from './ZoomBar';

/** 연 폴더의 id(Folder.id)는 주소의 # 뒤에 둔다: 새로 고쳐도 그 자리에 머문다. */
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
 * 이 도구의 사진 끌기(DRAG_TYPE)가 아닌 것은 놓을 곳(자료 칸, 종이의 넣기 자리) 밖에서는 받지 않는다.
 * 놓을 곳은 밖의 파일을 받으면 이벤트를 멈추므로 여기까지 오지 않는다. 돌려준 함수로 푼다.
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

/** 주소의 폴더 id가 최근 목록에 없을 때(서버의 404 문장과 같다). */
export const NOT_ON_LIST = '최근 목록에 없는 폴더입니다. 폴더를 다시 열어 주세요';

/**
 * 시작 화면(사진 폴더 열기, 최근 연 폴더) → 편집 화면. 설정은 회원 이름뿐이고 머리줄이나 아이콘 띠에서 연다.
 * 첫 실행에도 묻는 것이 없다(약속: docs/superpowers/specs/2026-12-12-photo-folder-design.md 7절).
 */
export function App(): React.JSX.Element {
  const [config, setConfig] = useState<ConfigView | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [activity, setActivity] = useState<string | null>(readHash);
  // 연 폴더의 이름과 경로. 주소에 id만 있으면(새로 고침) 최근 목록에서 찾는다.
  const [opened, setOpened] = useState<Folder | null>(null);
  const [startNote, setStartNote] = useState<string | null>(null);

  const load = useCallback(() => {
    setLoadError(null);
    api.config().then(setConfig, (e: unknown) => setLoadError(explain(e, '도구를 다시 실행하세요')));
  }, []);

  useEffect(load, [load]);
  useEffect(refuseForeignDrops, []);

  useEffect(() => {
    const onHash = () => setActivity(readHash());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const known = opened !== null && opened.id === activity;
  useEffect(() => {
    if (activity === null || known) return;
    let alive = true;
    api.folders().then(
      (list) => {
        if (!alive) return;
        const found = list.find((f) => f.id === activity);
        if (found) {
          setOpened(found);
          return;
        }
        setStartNote(NOT_ON_LIST);
        writeHash(null);
      },
      (e: unknown) => alive && setLoadError(explain(e, '도구를 다시 실행하세요')),
    );
    return () => {
      alive = false;
    };
  }, [activity, known]);

  if (loadError) {
    return (
      <div className="center-note">
        <p className="error-line" role="alert">{loadError}</p>
        <button type="button" className="btn btn-ghost" onClick={load}>다시 시도</button>
      </div>
    );
  }
  if (!config) return <div className="center-note" aria-busy="true" />;

  if (settingsOpen) {
    return <Settings members={config.club.members} onSaved={(members) => setConfig({ club: { members } })} onClose={() => setSettingsOpen(false)} />;
  }

  if (activity === null) {
    return (
      <Start
        note={startNote}
        onOpened={(f) => {
          setStartNote(null);
          setOpened(f);
          writeHash(f.id);
        }}
        onOpenSettings={() => setSettingsOpen(true)}
      />
    );
  }
  if (!known) return <div className="center-note" aria-busy="true" />;

  return (
    <Editor
      key={activity}
      activity={activity}
      name={opened.name}
      path={opened.path}
      members={config.club.members}
      onBack={() => writeHash(null)}
      onOpenSetup={() => setSettingsOpen(true)}
    />
  );
}

const NO_MEMBERS: string[] = [];
/** 되돌리기·다시 하기 단추의 설명: 할 일을 알면 그 이름을 붙인다. */
const stepTitle = (verb: string, steps: { label: string }[] | undefined, key: string) =>
  steps?.[0] ? `${verb}: ${steps[0].label} (${key})` : `${verb} (${key})`;
/**
 * 필름 띠로 연 영상. before: 넣을 자리 바로 뒤 블록의 id(null이면 맨 끝). 띠가 열린 동안 이야기가 바뀌어도
 * 그 블록을 따라가고, 그 블록이 없어졌으면 맨 끝에 넣는다. replace: 컷이나 구간을 바꿀 블록(넣지 않고 바꾼다).
 * fill: 채울 빈 연속 컷 자리(설계 6.5). 넣지 않고 그 자리를 연속 컷으로 채운다(fillBlank).
 */
type Film = { video: AssetInfo; before: string | null; replace?: SequenceBlock | GifBlock; fill?: { blockId: string } };
const GIF_REMAKE_FAILED = '움짤을 만들지 못했습니다. 다시 시도하세요.';
/** 움짤 블록이 같은 파일(같은 영상, 구간, 속도)을 가리키는가 */
const sameGif = (a: GifBlock, b: GifBlock) =>
  assetKey(a.video) === assetKey(b.video) && assetKey(a.src) === assetKey(b.src) && a.from === b.from && a.to === b.to && a.speed === b.speed;
const STAGE_PAD = 32; // app.css의 .stage 위 여백과 같다
const MEME_PLACED = '짤을 넣었습니다';
const MEME_PENDING = '짤을 넣는 중입니다'; // 복사하는 중의 알림과 같은 말투
const MEME_NOT_READY = '이야기를 읽는 중입니다. 잠시 뒤 다시 해 보세요';
const MEME_FAILED = '짤을 넣지 못했습니다. 잠시 뒤 다시 해 보세요';
const MEME_FROZEN = '옛 버전을 보는 중이라 넣지 못했습니다. 최근 짤에는 넣었습니다';
/** 이 탭의 편집 화면 이름(짤 설계 9장): 페이지를 열 때 하나. 확장이 보낸 짤은 서버가 가장 최근에 쓴 이름 하나에만 보낸다. */
const EDITOR_ID = crypto.randomUUID();
/** 누르기·키로 "방금 썼다"를 알리는 가장 짧은 사이(ms) */
const ACTIVE_EVERY = 2000;
const inDialog = (t: EventTarget | null) => t instanceof Element && t.closest('dialog') !== null;

/** 짤 넣기(placeMeme)의 결과. 못 넣었으면 그 까닭(화면에 띄울 문장). */
export type MemePlaced = { ok: true } | { ok: false; message: string };
/** 짤을 넣을 곳: 고른 블록과 열린 넣기 자리(memeSpot의 두 값). 주지 않으면 지금 고른 것과 지금 열린 넣기 자리. */
export type MemeWhere = { blockId: string | null; slot: number | null };

/**
 * 편집 화면의 틀: 위에 머리줄(폴더 이름, 저장 상태, 되돌리기, 저장), 아래에 아이콘 띠 | 자료 칸 | 작업 면.
 * activity: 연 폴더의 id(서버 길에 쓴다). name·path: 그 폴더의 이름과 경로(없으면 id를 이름으로 쓴다).
 */
export function Editor(props: {
  activity: string;
  name?: string;
  path?: string;
  members?: string[];
  onBack(): void;
  /** 설정(회원 이름)을 연다. */
  onOpenSetup(): void;
}): React.JSX.Element {
  const { activity } = props;
  const folderName = props.name ?? activity;
  const members = props.members ?? NO_MEMBERS;
  const [assets, setAssets] = useState<AssetInfo[] | null>(null);
  const [assetError, setAssetError] = useState<string | null>(null);
  const flush = useRef<(() => Promise<void>) | null>(null);
  // 변경 알림은 탭마다 하나: useStory가 듣고, 이 화면에 온 짤과 연결이 열린 때는 아래 "확장이 보낸 짤"(inbox)에 넘긴다.
  const inbox = useRef<Omit<StoryEvents, 'editor'> | null>(null);
  const { story, run, undo, redo, jump, adopt, error, busy, latest, lastError } = useStory(activity, {
    before: () => flush.current?.(),
    events: { editor: EDITOR_ID, meme: (m) => inbox.current?.meme(m), open: () => inbox.current?.open?.() },
  });
  const history = useHistory(activity, story?.rev ?? null);
  const [assetsOpen, setAssetsOpen] = useState(true);
  const [writeKey, setWriteKey] = useState(0);
  const { date, place } = splitActivityName(folderName);
  const stage = useRef<HTMLElement>(null);
  const [stageWidth, setStageWidth] = useState(0);
  const [insertRequest, setInsertRequest] = useState<{ key: number; refs: AssetRef[] } | null>(null);
  const zoom = useZoom(activity, stageWidth, story?.width ?? 1200);
  const ready = story !== null && assets !== null;
  const [total, setTotal] = useState(0);
  const [pieceBoxes, setPieceBoxes] = useState<PieceBox[]>([]);
  const onGeometry = useCallback((g: { total: number; pieces: PieceBox[] }) => {
    setTotal(g.total);
    setPieceBoxes(g.pieces);
  }, []);

  // 작업 면의 폭: 처음 배율(폭에 맞추기)을 정하는 데 쓴다.
  useLayoutEffect(() => {
    const el = stage.current;
    if (!el) return;
    const read = () => {
      setStageWidth(el.clientWidth);
    };
    read();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ready]);
  const [selected, setSelected] = useState<Selection>(null);
  const [pending, setPending] = useState<AssetRef[]>([]);
  const [clearPick, setClearPick] = useState(0);
  const [exporting, setExporting] = useState(false);
  // 긴 이미지로 저장하면 버전이 남거나 딱지가 붙는다(문서의 rev는 그대로): 저장 창이 닫힐 때마다 버전 목록을 다시 읽게 한다.
  const [exportsClosed, setExportsClosed] = useState(0);
  const saveButton = useRef<HTMLButtonElement>(null);
  // 필름 띠: 연 영상, 넣을 자리(null이면 맨 끝), 컷을 바꿀 연속 컷 블록(있으면 넣지 않고 바꾼다).
  const [film, setFilm] = useState<Film | null>(null);
  // 이번 실행에서 펼쳐 본 영상의 길이(자료 칸의 0:12)
  const [videoSeconds, setVideoSeconds] = useState<ReadonlyMap<string, number>>(() => new Map());
  // 필름 띠가 넣은 블록: 문서가 그 블록을 담아 돌아오면 고른다(연속 컷이면 제목 판도 연다).
  const awaitBlock = useRef<{ before: Set<string>; type: Block['type'] } | null>(null);
  const [pickingTemplate, setPickingTemplate] = useState(false);
  // 막 넣은 연속 컷: 이 블록을 고른 동안 도구 띠의 `제목` 판을 연다. 다른 것을 고르면 잊는다.
  const [titleFor, setTitleFor] = useState<string | null>(null);
  // 필름 띠로 넣은 블록: 화면 밖에 생겼으면 그리로 굴린다.
  const [reveal, setReveal] = useState<string | null>(null);
  // 버전 기록 칸, 그 칸에서 고른 판(보는 동안은 고칠 수 없다), 작업 면 아래의 한 줄 알림.
  const [versionsOpen, setVersionsOpen] = useState(false);
  const [viewing, setViewing] = useState<Viewing | null>(null);
  const frozen = viewing !== null;
  // 되돌리기·불러오기 뒤의 알림. 그 일로 생긴 rev에 묶어 두어, 문서가 다시 바뀌면(그 Ctrl+Z 등) 바로 사라진다.
  const [notice, setNotice] = useState<{ text: string; rev: number } | null>(null);
  useEffect(() => {
    if (notice === null) return;
    const t = window.setTimeout(() => setNotice(null), 6000);
    return () => window.clearTimeout(t);
  }, [notice]);

  const pickVersion = useCallback((v: VersionInfo | null) => {
    if (v === null) {
      setViewing(null);
      return;
    }
    setSelected(null);
    setViewing({ info: v, story: null, error: null, restoring: false });
    const same = (cur: Viewing | null) => cur?.info.id === v.id;
    api.version(activity, v.id).then(
      (s: Story) => setViewing((cur) => (same(cur) ? { ...cur!, story: s } : cur)),
      (e: unknown) => setViewing((cur) => (same(cur) ? { ...cur!, error: explain(e, '다른 버전을 골라 보세요') } : cur)),
    );
  }, [activity]);

  const restoreVersion = useCallback(() => {
    if (viewing === null) return;
    const { info } = viewing;
    setViewing({ ...viewing, restoring: true, error: null });
    api.restoreVersion(activity, info.id).then(
      (s) => {
        adopt(s);
        setViewing(null);
        setNotice({ text: `${shortAt(info.at, new Date())} 버전으로 되돌렸습니다. Ctrl+Z로 취소할 수 있습니다.`, rev: s.rev });
      },
      (e: unknown) => setViewing((cur) => (cur?.info.id === info.id ? { ...cur, restoring: false, error: explain(e, '다시 해 보세요') } : cur)),
    );
  }, [activity, viewing, adopt]);

  // 작업 파일 대화 상자. 닫히면 초점을 메뉴 단추로 돌린다.
  const [workDialog, setWorkDialog] = useState<'export' | 'import' | 'template' | null>(null);
  const workButton = useRef<HTMLButtonElement>(null);
  const loadedWork = useCallback((s: Story) => {
    adopt(s);
    setSelected(null);
    setViewing(null);
    setNotice({ text: '작업 파일을 불러왔습니다. Ctrl+Z로 취소할 수 있습니다.', rev: s.rev });
  }, [adopt]);
  const closeWork = useCallback(() => {
    setWorkDialog(null);
    workButton.current?.focus();
  }, []);

  // 다른 판을 고르면 그 판의 처음부터 보여 준다.
  const viewingId = viewing?.info.id ?? null;
  useEffect(() => {
    if (viewingId !== null && stage.current) stage.current.scrollTop = 0;
  }, [viewingId]);

  const closeVersions = useCallback(() => {
    setVersionsOpen(false);
    setViewing(null);
  }, []);

  // 고른 것이 문서에서 사라지면(되돌리기, 지우기, 바깥 변경) 고른 것을 푼다. 함수로 푼다: 같은 그리기에서 편집 칸이 새로 고른 것(다른 묶음으로 옮긴 사진)은 두어야 한다.
  const live = story !== null && findSelection(story, selected) !== null ? selected : null;
  // 고른 빈 자리(설계 6.5): 사진 자리면 자료 칸의 넣기가 그 자리를 채우고, 연속 컷 자리면 자료 칸의 영상이 그 자리를 채울 필름 띠를 연다.
  const liveBlock = live !== null && live.itemId === undefined ? story?.blocks.find((b) => b.id === live.blockId) : undefined;
  const photoBlank = liveBlock?.type === 'blank' && liveBlock.want === 'photos' ? liveBlock.id : null;
  const sequenceBlank = liveBlock?.type === 'blank' && liveBlock.want === 'sequence' ? liveBlock.id : null;
  // 연속 컷 자리를 고르면 영상을 고를 자료 칸을 연다(닫혀 있었으면)
  useEffect(() => {
    if (sequenceBlank !== null) setAssetsOpen(true);
  }, [sequenceBlank]);
  useEffect(() => {
    if (story !== null && selected !== null && live === null) setSelected((cur) => (cur === selected ? null : cur));
  }, [story, selected, live]);
  useEffect(() => {
    if (titleFor !== null && live?.blockId !== titleFor) setTitleFor(null);
  }, [live, titleFor]);
  const placed = useCallback(() => setClearPick((n) => n + 1), []);

  // 사진 바꾸기(설계 9.7): 왼쪽에서 한 장 골라 둔 채 `바꾸기`를 누르면 바로, 아니면 "고르는 중"이 되어 다음에 누른 사진으로 바꾼다.
  const [replacing, setReplacing] = useState<{ blockId: string; itemId: string } | null>(null);
  const replaceWith = useCallback(async (target: { blockId: string; itemId: string }, src: AssetRef) => {
    // 키로 옮기던 값이 있으면 먼저 보낸다(바꾸기가 그 값을 덮거나 그 값이 새 사진에 얹히지 않게)
    // 먼저 보낸 값이 실패하면 바꾸지 않는다(오류는 이미 머리줄에 떴다): 기다림도 끝낸다
    try {
      await flush.current?.();
    } catch {
      setReplacing(null);
      return;
    }
    if (await run({ type: 'replacePhoto', ...target, src })) {
      setReplacing(null);
      placed();
    }
  }, [run, placed]);
  const startReplace = useCallback(() => {
    const target = live?.itemId !== undefined && live.labelId === undefined ? { blockId: live.blockId, itemId: live.itemId } : null;
    if (target === null) return;
    // 닫힌 자료 칸은 지금 고른 것이 아니다(칸이 닫혀도 마지막 값이 남아 있다)
    if (assetsOpen && pending.length === 1) {
      void replaceWith(target, pending[0]!);
      return;
    }
    setAssetsOpen(true);
    setReplacing(target);
  }, [live, assetsOpen, pending, replaceWith]);
  const pickReplacement = useCallback((src: AssetRef) => {
    if (replacing !== null) void replaceWith(replacing, src);
  }, [replacing, replaceWith]);
  // 고르는 중은 어느 길로든 끝난다: 고른 것이 바뀌거나 사라질 때(사진 지우기 포함), 문서가 바뀔 때(되돌리기·다른 창), 영상 띠를 열 때, 도구 띠와 자료 칸 밖을 누를 때
  const replacingRev = useRef<number | null>(null);
  useEffect(() => {
    if (replacing === null) {
      replacingRev.current = null;
      return;
    }
    replacingRev.current ??= story?.rev ?? null;
    if (live?.blockId !== replacing.blockId || live.itemId !== replacing.itemId || live.labelId !== undefined) setReplacing(null);
    else if (story !== null && story.rev !== replacingRev.current) setReplacing(null);
  }, [replacing, live, story]);
  useEffect(() => {
    if (film !== null) setReplacing(null);
  }, [film]);
  useEffect(() => {
    if (replacing === null) return;
    const onDown = (e: Event) => {
      if (e.target instanceof Element && e.target.closest('.assets, .toolbar-wrap')) return;
      setReplacing(null);
    };
    // Esc(설계 9.7): 초점이 자료 칸 같은 이야기 칸 밖에 있으면 이야기 칸의 키 처리는 물러나므로 여기서 끝낸다. 칸 안의 Esc는 그쪽이 차례대로 맡는다(받았으면 defaultPrevented).
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if (e.target instanceof Element && e.target.closest('.story-pane')) return;
      e.preventDefault();
      setReplacing(null);
    };
    document.addEventListener('pointerdown', onDown, true);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      document.removeEventListener('keydown', onKey);
    };
  }, [replacing]);

  useEffect(() => {
    const wait = awaitBlock.current;
    if (story === null || wait === null) return;
    const added = story.blocks.find((b) => b.type === wait.type && !wait.before.has(b.id));
    if (!added) return;
    awaitBlock.current = null;
    setSelected({ blockId: added.id });
    setReveal(added.id);
    if (added.type === 'sequence') setTitleFor(added.id);
  }, [story]);

  // 새로 뽑은 컷은 자료 목록을 다시 읽어야 종이에 그려진다: 목록을 먼저 받고 명령을 보낸다(목록이 실패해도 보낸다).
  const runWithFreshAssets = useCallback(
    (cmd: Command) => api.assets(activity).then(setAssets, () => undefined).then(() => run(cmd)),
    [run, activity],
  );

  // 필름 띠에서 만든 블록을 그 자리에 넣고 띠를 닫는다. 넣은 블록을 고른다.
  const insertFromFilm = useCallback((cmd: Command & { type: 'insertSequence' | 'insertGif' | 'insertPhotos' }) => {
    const wait = {
      before: new Set(story?.blocks.map((b) => b.id) ?? []),
      type: cmd.type === 'insertGif' ? 'gif' as const : cmd.type === 'insertPhotos' ? 'photos' as const : 'sequence' as const,
    };
    awaitBlock.current = wait;
    setFilm(null);
    void runWithFreshAssets(cmd).then((ok) => {
      // 실패하면 기다리지 않는다: 나중에 다른 까닭으로 생긴 블록을 고르지 않게.
      if (!ok && awaitBlock.current === wait) awaitBlock.current = null;
    });
  }, [story, runWithFreshAssets]);

  // 필름 띠의 컷으로 빈 연속 컷 자리를 채운다(id 그대로). 채운 자리를 고른 채 두고, 막 넣은 연속 컷처럼 제목 판을 연다.
  const fillFromFilm = useCallback((blockId: string, video: AssetRef, cuts: CutFile[]) => {
    setFilm(null);
    void runWithFreshAssets({ type: 'fillBlank', blockId, sequence: { video, cuts: cuts.map((c) => ({ src: c.src, t: c.t })) } }).then((ok) => {
      if (!ok) return;
      setSelected({ blockId });
      setTitleFor(blockId);
    });
  }, [runWithFreshAssets]);

  // 틀로 시작: 넣은 뒤 첫 빈 자리를 고르고 화면에 보이게 한다(필름 띠로 넣은 블록과 같은 길).
  const startFromTemplate = useCallback((t: Template, names: string[]) => {
    const wait = { before: new Set(story?.blocks.map((b) => b.id) ?? []), type: 'blank' as const };
    awaitBlock.current = wait;
    void run({ type: 'applyTemplate', at: 0, blocks: t.blocks, members: names }).then((ok) => {
      if (!ok && awaitBlock.current === wait) awaitBlock.current = null;
    });
  }, [story, run]);

  // 영상 칸을 누르면 맨 끝에(빈 연속 컷 자리를 고른 동안은 그 자리를 채울), 넣기 자리에 놓으면 그 자리에 넣을 띠를 연다. 컷 바꾸기는 그 블록의 영상과 컷으로 연다.
  const openVideoAtEnd = useCallback(
    (video: AssetInfo) => setFilm(sequenceBlank !== null ? { video, before: null, fill: { blockId: sequenceBlank } } : { video, before: null }),
    [sequenceBlank],
  );
  const fillVideo = useCallback((video: AssetInfo, blockId: string) => setFilm({ video, before: null, fill: { blockId } }), []);
  const openVideoAt = useCallback(
    (video: AssetInfo, at: number) => setFilm({ video, before: story?.blocks[at]?.id ?? null }),
    [story],
  );
  const changeCuts = useCallback((block: SequenceBlock, video: AssetInfo) => setFilm({ video, before: null, replace: block }), []);
  // 속도 바꾸기는 블록마다 하나씩만 돈다(도구 띠는 고르기를 풀면 사라지므로 여기서 센다). 도는 동안 그 블록의 구간·속도 단추는 꺼진다.
  const [remakingGifs, setRemakingGifs] = useState<ReadonlySet<string>>(() => new Set());
  const [gifErrors, setGifErrors] = useState<ReadonlyMap<string, string>>(() => new Map());
  const remaking = useRef(new Set<string>());
  const latestStory = useRef(story);
  latestStory.current = story;
  const changeGif = useCallback((block: GifBlock, video: AssetInfo) => {
    if (!remaking.current.has(block.id)) setFilm({ video, before: null, replace: block });
  }, []);

  // 움짤 구간 바꾸기, 속도 바꾸기: 같은 블록(id, 자리 그대로)의 파일만 바꾼다. 값은 서버가 만든 파일의 것을 그대로 쓴다.
  const replaceGif = useCallback((block: GifBlock, gif: GifFile) => {
    setFilm(null);
    void runWithFreshAssets({ type: 'setGifRange', blockId: block.id, gif: { video: block.video, ...gif } });
  }, [runWithFreshAssets]);
  const gifSpeed = useCallback((block: GifBlock, speed: 1 | 0.5) => {
    if (remaking.current.has(block.id)) return;
    remaking.current.add(block.id);
    setRemakingGifs(new Set(remaking.current));
    setGifErrors((m) => { const n = new Map(m); n.delete(block.id); return n; });
    void api.makeGif(activity, block.video, { from: block.from, to: block.to, speed })
      .then((gif) => {
        // 그사이 블록이 바뀌었으면(되돌리기, 다른 창) 늦게 끝난 결과로 새 값을 덮어쓰지 않는다.
        const now = latestStory.current?.blocks.find((b) => b.id === block.id);
        if (now?.type !== 'gif' || !sameGif(now, block)) return;
        return runWithFreshAssets({ type: 'setGifRange', blockId: block.id, gif: { video: block.video, ...gif } });
      })
      .catch((e: unknown) => {
        setGifErrors((m) => new Map(m).set(block.id, e instanceof ApiError ? e.message : GIF_REMAKE_FAILED));
      })
      .finally(() => {
        remaking.current.delete(block.id);
        setRemakingGifs(new Set(remaking.current));
      });
  }, [activity, runWithFreshAssets]);

  // 컷 바꾸기: 같은 블록(제목, id, 자리 그대로)의 컷만 바꾼다.
  const replaceCuts = useCallback((blockId: string, cuts: CutFile[]) => {
    setFilm(null);
    void runWithFreshAssets({ type: 'setSequenceCuts', blockId, cuts: cuts.map((c) => ({ src: c.src, t: c.t })) });
  }, [runWithFreshAssets]);

  // 브라우저 밖에서 끌어 온 파일: 먼저 폴더에 복사한다(놓은 차례대로). 복사하는 동안의 표시, 받지 못한 파일의 알림,
  // 이번에 들어온 자료(자료 칸의 "새 파일").
  const [copying, setCopying] = useState<{ done: number; total: number } | null>(null);
  const [dropNote, setDropNote] = useState<string | null>(null);
  const [fresh, setFresh] = useState<ReadonlySet<string>>(() => new Set());
  useEffect(() => {
    if (dropNote === null) return;
    const t = window.setTimeout(() => setDropNote(null), 9000);
    return () => window.clearTimeout(t);
  }, [dropNote]);
  const copyIn = useCallback(async (drop: OutsideDrop): Promise<AssetInfo[]> => {
    if (drop.linkOnly) {
      setDropNote(LINK_ONLY_MESSAGE);
      return [];
    }
    setDropNote(null);
    setCopying({ done: 0, total: drop.files.length });
    const { added, refused } = await copyIntoFolder(activity, drop.files, (done, total) => setCopying({ done, total }));
    setCopying(null);
    setDropNote(refusalText(refused));
    if (added.length > 0) {
      setFresh((prev) => new Set([...prev, ...added.map((a) => assetKey(a.ref))]));
      // 목록을 다시 읽는다. 읽지 못하면 받은 것만 더한다.
      await api.assets(activity).then(setAssets, () => setAssets((prev) => [
        ...(prev ?? []).filter((p) => !added.some((a) => assetKey(a.ref) === assetKey(p.ref))),
        ...added,
      ]));
    }
    return added;
  }, [activity]);
  const dropOnList = useCallback((drop: OutsideDrop) => void copyIn(drop), [copyIn]);
  const dropOnPaper = useCallback(
    (drop: OutsideDrop, place: (copied: AssetInfo[]) => void) => void copyIn(drop).then((copied) => copied.length > 0 && place(copied)),
    [copyIn],
  );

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
        (e: unknown) => alive && !loaded && setAssetError(explain(e, '폴더가 옮겨졌다면 새 자리에서 다시 여세요')),
      );
    };
    load();
    window.addEventListener('focus', load);
    return () => {
      alive = false;
      window.removeEventListener('focus', load);
    };
  }, [activity]);

  // Ctrl+Z 되돌리기, Ctrl+Y / Ctrl+Shift+Z 다시 하기. 글 입력 중에는 브라우저에 맡긴다. 옛 판을 보는 동안은 쉰다.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (frozen || !(e.ctrlKey || e.metaKey) || e.altKey || isTextField(e.target)) return;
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
  }, [undo, redo, frozen]);

  // ---------- 짤(짤 설계 6장, 8장) ----------
  // 짤 찾기의 마지막 검색어: 붙여넣은 짤의 이름이 된다(비면 서버가 `짤`). 자료 칸의 짤 찾기가 채운다.
  const [memeTerm, setMemeTerm] = useState('');
  // 바뀔 때마다 자료 칸의 최근 짤이 목록을 다시 받는다: 짤이 보관함에 들어오거나(붙여넣기) 맨 앞으로 올 때(최근 짤에서 넣기).
  const [memesKey, setMemesKey] = useState(0);
  const reloadMemes = useCallback(() => setMemesKey((n) => n + 1), []);
  // "지금 자리"의 두 값: 고른 블록과 이야기 칸이 알린 열린 넣기 자리. 짤을 넣는 그때의 값을 읽도록 ref에 둔다.
  const pickedNow = useRef<string | null>(null);
  pickedNow.current = live?.blockId ?? null;
  const openSlot = useRef<number | null>(null);
  const onOpenSlot = useCallback((index: number | null) => {
    openSlot.current = index;
  }, []);
  // 짤 하나를 지금 자리(또는 where)에 넣는다: 명령 하나, 되돌리기 한 번. 붙여넣기, 최근 짤, 확장이 부른다.
  // 하나씩 차례로 넣는다: 잇달아 온 짤이 방금 넣은 묶음에 더해진다.
  const memeLine = useRef<Promise<unknown>>(Promise.resolve());
  const placeMeme = useCallback((asset: AssetInfo, where?: MemeWhere): Promise<MemePlaced> => {
    const place = async (): Promise<MemePlaced> => {
      const key = assetKey(asset.ref);
      // 그림 비율과 작은 그림이 보이도록 자료 목록을 먼저 다시 받는다. 받지 못하면 이 짤만 더한다.
      await api.assets(activity).then(setAssets, () => setAssets((prev) => [...(prev ?? []).filter((a) => assetKey(a.ref) !== key), asset]));
      const before = latest();
      if (before === null) return { ok: false, message: MEME_NOT_READY };
      const { blockId, slot } = where ?? { blockId: pickedNow.current, slot: openSlot.current };
      const spot = memeSpot(before, blockId, slot);
      if (!(await run(memeCommand(spot, { src: asset.ref, takenAt: null, aspect: asset.width / asset.height })))) {
        return { ok: false, message: lastError() ?? MEME_FAILED };
      }
      const after = latest() ?? before;
      // 넣은(또는 더한) 묶음을 고른다: 새 묶음은 이 짤을 담고 전에 없던 블록이다.
      const known = new Set(before.blocks.map((b) => b.id));
      const placed = spot.kind === 'add'
        ? spot.blockId
        : after.blocks.find((b) => b.type === 'photos' && !known.has(b.id) && b.items.some((it) => assetKey(it.src) === key))?.id;
      if (placed !== undefined) {
        pickedNow.current = placed;
        setSelected({ blockId: placed });
        if (spot.kind === 'insert') setReveal(placed);
      }
      // 쓴 넣기 자리는 닫는다: 포인터가 그 자리에 머물러도 이어서 넣는 짤은 방금 넣은 묶음에 더해진다.
      if (where === undefined && slot !== null) openSlot.current = null;
      setNotice({ text: MEME_PLACED, rev: after.rev });
      return { ok: true };
    };
    const done = memeLine.current.then(place);
    memeLine.current = done.catch(() => undefined);
    return done;
  }, [activity, run, latest, lastError]);

  // Ctrl+V: 클립보드의 그림을 짤로 넣는다. 글을 넣는 칸(글 문단, 글 상자, 제목, 설정 칸 등)과 대화 상자에서는 그 칸에 맡긴다.
  // 그림이 없으면(글만 있으면) 아무것도 하지 않는다. 옛 판을 보는 동안은 쉰다.
  // 넣는 중인 붙여넣기의 수: 하나라도 남아 있는 동안 화면 아래에 "넣는 중"을 띄운다(잇달아 붙여 넣어도 깜박이지 않는다).
  const [memesPending, setMemesPending] = useState(0);
  const pasteMeme = useCallback(async (image: File) => {
    setDropNote(null);
    setMemesPending((n) => n + 1);
    try {
      const png = await toPng(image);
      if (png.size > IMAGE_MAX_BYTES) {
        setDropNote(IMAGE_TOO_BIG);
        return;
      }
      const { asset } = await api.addMeme(activity, png, memeTerm);
      reloadMemes();
      const placed = await placeMeme(asset);
      if (!placed.ok) setDropNote(placed.message);
    } catch (e) {
      // 서버가 거절한 까닭(그림이 너무 큽니다 등). 브라우저가 그림을 읽지 못했으면 서버와 같은 문장.
      setDropNote(e instanceof ApiError ? e.message : IMAGE_UNREADABLE);
    } finally {
      setMemesPending((n) => n - 1);
    }
  }, [activity, memeTerm, placeMeme, reloadMemes]);

  // 최근 짤에서 넣기(자료 칸의 "이 자리에 넣기", 종이에 끌어 놓기): 활동 폴더로 복사한 뒤(이미 있으면 그 파일) 넣는다.
  // 붙여넣기와 같은 "넣는 중" 알림과 실패 알림을 쓴다. where가 없으면 지금 자리.
  const placeFromLibrary = useCallback(async (id: string, where?: MemeWhere) => {
    setDropNote(null);
    setMemesPending((n) => n + 1);
    try {
      const { asset } = await api.memeFromLibrary(activity, id);
      reloadMemes();
      const placed = await placeMeme(asset, where);
      if (!placed.ok) setDropNote(placed.message);
    } catch (e) {
      setDropNote(e instanceof ApiError ? e.message : MEME_FAILED);
    } finally {
      setMemesPending((n) => n - 1);
    }
  }, [activity, placeMeme, reloadMemes]);
  const dropMeme = useCallback((id: string, where: MemeWhere) => void placeFromLibrary(id, where), [placeFromLibrary]);
  useEffect(() => {
    if (!ready || frozen) return;
    const onPaste = (e: ClipboardEvent) => {
      const at = document.activeElement;
      if (isTextField(at) || isTextField(e.target) || inDialog(at) || inDialog(e.target)) return;
      const image = clipboardImage(e.clipboardData);
      if (image === null) return;
      e.preventDefault();
      void pasteMeme(image);
    };
    document.addEventListener('paste', onPaste);
    return () => document.removeEventListener('paste', onPaste);
  }, [ready, frozen, pasteMeme]);

  // ---------- 확장이 보낸 짤(짤 설계 9장) ----------
  // 서버는 짤을 "가장 최근에 쓴 편집 화면" 하나에 보낸다. 창이 앞으로 올 때, 다시 보일 때, 이 화면을 누르거나 키를 칠 때(2초에 한 번까지) 알린다.
  // 변경 알림이 (다시) 열릴 때는 이 창에 초점이 있을 때만 알린다: 뒤에서 열린 탭이 짤을 가져가지 않게(서버도 연결만으로는 쓴 것으로 치지 않고,
  // 같은 활동으로 다시 이으면 이 탭의 마지막 순위를 그대로 쓴다). 알리기와 답하기는 실패해도 넘긴다.
  const lastActive = useRef(-Infinity);
  const markActive = useCallback((use: boolean) => {
    const now = Date.now();
    if (use && now - lastActive.current < ACTIVE_EVERY) return;
    lastActive.current = now;
    api.markActive(activity, EDITOR_ID).catch(() => undefined);
  }, [activity]);
  useEffect(() => {
    const onFocus = () => markActive(false);
    const onShown = () => {
      if (document.visibilityState === 'visible') markActive(false);
    };
    const onUse = () => markActive(true);
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onShown);
    document.addEventListener('pointerdown', onUse, true);
    document.addEventListener('keydown', onUse, true);
    return () => {
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onShown);
      document.removeEventListener('pointerdown', onUse, true);
      document.removeEventListener('keydown', onUse, true);
    };
  }, [markActive]);
  // 서버가 이미 활동 폴더와 최근 짤에 놓은 짤: 붙여넣기와 같은 길로 지금 자리에 넣고, 넣었는지 한 번만 답한다.
  const answered = useRef(new Set<string>());
  const receiveMeme = useCallback(async ({ ticket, asset }: IncomingMeme) => {
    if (answered.current.has(ticket)) return;
    answered.current.add(ticket);
    const answer = (result: MemePlaced) => void api.ackMeme(activity, ticket, result).catch(() => undefined);
    reloadMemes();
    if (frozen) {
      answer({ ok: false, message: MEME_FROZEN });
      return;
    }
    setDropNote(null);
    setMemesPending((n) => n + 1);
    try {
      const placed = await placeMeme(asset);
      if (!placed.ok) setDropNote(placed.message);
      answer(placed);
    } catch {
      setDropNote(MEME_FAILED);
      answer({ ok: false, message: MEME_FAILED });
    } finally {
      setMemesPending((n) => n - 1);
    }
  }, [activity, frozen, placeMeme, reloadMemes]);
  inbox.current = {
    meme: (m) => void receiveMeme(m),
    open: () => {
      if (document.hasFocus()) markActive(false);
    },
  };

  // 내용이 같은 복사본의 경로로도 사진을 찾는다(내보내기와 같은 표).
  const assetIndex = useMemo(() => indexAssets(assets ?? []), [assets]);

  // 문서에 목록에 없는 자료가 나타나면(Claude가 방금 만든 컷 등) 자료 목록을 다시 읽는다.
  // 같은 빠진 자료 때문에 되풀이해서 읽지 않는다. 실패하면 있던 목록을 그대로 둔다(창 초점 다시 읽기와 같다).
  const reloadedMissing = useRef('');
  useEffect(() => {
    reloadedMissing.current = '';
  }, [activity]);
  useEffect(() => {
    if (story === null || assets === null) return;
    const missing = storyRefs(story).map(assetKey).filter((k) => !assetIndex.has(k)).sort().join('\n');
    // 빠진 자료가 없어져도 기록을 지우지 않는다. 같은 자료가 다시 빠지면 창 초점 다시 읽기가 맡는다.
    if (missing === '' || missing === reloadedMissing.current) return;
    reloadedMissing.current = missing;
    // 문서가 또 바뀌어도 이 읽기를 버리지 않는다(빠진 자료는 이미 적어 두었으니 다시 읽지 않는다).
    api.assets(activity).then(setAssets, () => undefined);
  }, [story, assets, assetIndex, activity]);
  // 영상에서 뽑은 컷은 문서가 쓰는 그림이지 고를 자료가 아니다: 왼쪽 자료 칸에는 넘기지 않는다.
  const paneAssets = useMemo(() => assets?.filter((a) => a.kind === 'photo' || a.kind === 'video') ?? null, [assets]);

  // 이야기가 복사본을 가리켜도 목록에 남은 사진에 "사용됨"을 붙인다. 연속 컷과 움짤은 뽑은 영상에 붙인다.
  const used = useMemo(() => {
    const keys = new Set<string>();
    const mark = (ref: AssetRef) => {
      keys.add(assetKey(ref));
      const a = assetIndex.get(assetKey(ref));
      if (a) keys.add(assetKey(a.ref));
    };
    for (const b of story?.blocks ?? []) {
      if (b.type === 'photos') for (const it of b.items) mark(it.src);
      else if (b.type === 'sequence' || b.type === 'gif') mark(b.video);
    }
    return keys;
  }, [story, assetIndex]);

  const ctx = useMemo<RenderCtx>(() => ({
    assets: assetIndex,
    urlFor: (ref) => api.imageUrl(activity, ref, 1600),
    gifUrl: (ref) => api.gifUrl(activity, ref),
    logoUrl: null, // 동호회 로고는 뺐다(사용자 요청): 이미지 끝에 아무것도 붙지 않는다
  }), [assetIndex, activity]);

  // 자료 칸의 "묶음으로 넣기", "이야기 끝에 넣기": 종이가 받아 이야기 끝에 넣는다(사진이 날아가 앉는다). 무엇을 골랐든 이야기 끝이다.
  const insertAtEnd = useCallback((refs: AssetRef[]) => {
    setInsertRequest((prev) => ({ key: (prev?.key ?? 0) + 1, refs }));
  }, []);
  // 빈 사진 자리를 고른 동안(설계 6.5): 자료 칸의 고른 사진 단추만 "이 자리에 넣기"가 되어 그 자리를 채운다(시간 묶음 단추는 그대로 이야기 끝).
  const fillPicked = useMemo(() => (photoBlank === null ? null : {
    label: FILL_HERE,
    onFill: (refs: AssetRef[]) => setInsertRequest((prev) => ({ key: (prev?.key ?? 0) + 1, refs, blank: photoBlank })),
  }), [photoBlank]);

  // 미니맵은 작은 사본으로 그린다(자료 칸이 쓰는 것과 같은 사본).
  const miniCtx = useMemo<RenderCtx>(() => ({ ...ctx, urlFor: (ref) => api.imageUrl(activity, ref, 320) }), [ctx, activity]);
  // 저장될 파일 수: 움짤이 있으면 머리줄 단추가 `파일 3개로 저장`이 된다.
  const label = useMemo(() => (story === null ? '긴 이미지로 저장' : saveLabel(story.blocks, piecesOf(story.blocks, unsavedIn(ctx)))), [story, ctx]);
  const jumpTo = useCallback((imageY: number) => {
    const el = stage.current;
    if (el) el.scrollTop = imageY * zoom.zoom + STAGE_PAD - el.clientHeight / 2;
  }, [zoom.zoom]);

  // 처음 읽기에 실패했을 때만 편집 화면 대신 오류를 보여 준다. 그 뒤의 실패는 한 줄로 알린다.
  const fatal = assetError ?? (story === null ? error : null);

  return (
    <div className="editor">
      <header className="bar">
        <button type="button" className="icon-btn" aria-label="다른 폴더 열기" title="다른 폴더 열기" onClick={props.onBack}>
          <Icon name="back" size={20} />
        </button>
        <h1 className="bar-title" aria-label={folderName} title={props.path ?? folderName}>
          {date !== null && <span className="bar-date num">{date}</span>}
          <span className="bar-place">{place}</span>
        </h1>
        {!fatal && (
          <p className={`save-state${error ? ' is-error' : busy ? ' is-busy' : ''}`} role={error ? 'alert' : 'status'} title={error ?? undefined}>
            <span className="save-text">{error ?? (busy ? '저장하는 중' : '모두 저장됨')}</span>
          </p>
        )}
        {!fatal && (
          <button
            type="button"
            className="btn btn-ghost bar-versions"
            aria-pressed={versionsOpen}
            disabled={story === null}
            title="자동 저장과 따로 남긴 판을 보고 되돌립니다"
            onClick={() => (versionsOpen ? closeVersions() : setVersionsOpen(true))}
          >
            <Icon name="history" size={16} />
            버전 기록
          </button>
        )}
        <div className="bar-actions">
          <WorkFileMenu
            buttonRef={workButton}
            disabled={story === null || frozen}
            onExport={() => setWorkDialog('export')}
            onImport={() => setWorkDialog('import')}
            onSaveTemplate={() => setWorkDialog('template')}
          />
          <span className="bar-sep" aria-hidden="true" />
          <button type="button" className="icon-btn" aria-label="되돌리기" title={stepTitle('되돌리기', history.view?.undo, 'Ctrl+Z')} disabled={story === null || frozen || history.view?.undo.length === 0} onClick={undo}>
            <Icon name="undo" />
          </button>
          <button type="button" className="icon-btn" aria-label="다시 하기" title={stepTitle('다시 하기', history.view?.redo, 'Ctrl+Y')} disabled={story === null || frozen || history.view?.redo.length === 0} onClick={redo}>
            <Icon name="redo" />
          </button>
          <HistoryMenu history={history} disabled={story === null || frozen} onJump={jump} />
          <button
            ref={saveButton}
            type="button"
            className="btn btn-go"
            disabled={story === null || story.blocks.length === 0 || frozen}
            onClick={() => setExporting(true)}
          >
            {label}
          </button>
        </div>
      </header>
      {film !== null && story !== null && (() => {
        const { video, replace, fill } = film;
        // 넣는 순간의 자리: 띠를 연 뒤 이야기가 바뀌었어도 그 블록 앞. 그 블록이 없어졌으면 맨 끝.
        const at = () => {
          const i = film.before === null ? -1 : story.blocks.findIndex((b) => b.id === film.before);
          return i < 0 ? story.blocks.length : i;
        };
        const seq = replace?.type === 'sequence' ? replace : undefined;
        const gifBlock = replace?.type === 'gif' ? replace : undefined;
        return (
          <FilmStrip
            key={`${assetKey(video.ref)}/${replace?.id ?? fill?.blockId ?? ''}`}
            activity={activity}
            video={video}
            mode={gifBlock ? 'gif' : undefined}
            initialFrames={seq?.cuts.map((c) => frameOfCut(c.t))}
            initialRange={gifBlock ? { from: gifBlock.from, to: gifBlock.to, speed: gifBlock.speed } : undefined}
            lockMode={replace !== undefined || fill !== undefined}
            submitLabel={seq ? '컷 바꾸기' : gifBlock ? '구간 바꾸기' : fill ? FILL_HERE : undefined}
            onSheet={(sheet) => setVideoSeconds((m) => new Map(m).set(assetKey(video.ref), sheet.duration))}
            onSequence={(cuts) => (seq !== undefined
              ? replaceCuts(seq.id, cuts)
              : fill !== undefined
                ? fillFromFilm(fill.blockId, video.ref, cuts)
                : insertFromFilm({ type: 'insertSequence', at: at(), video: video.ref, cuts: cuts.map((c) => ({ src: c.src, t: c.t })) }))}
            onSinglePhoto={replace !== undefined || fill !== undefined ? undefined : (cut) => insertFromFilm({
              type: 'insertPhotos', at: at(), photos: [{ src: cut.src, takenAt: null, aspect: cut.width / cut.height }],
            })}
            onGif={(gif) => (gifBlock !== undefined
              ? replaceGif(gifBlock, gif)
              : insertFromFilm({ type: 'insertGif', at: at(), gif: { video: video.ref, ...gif } }))}
            onClose={() => setFilm(null)}
          />
        );
      })()}
      {pickingTemplate && (
        <TemplatePicker
          members={members}
          onStart={startFromTemplate}
          onClose={() => setPickingTemplate(false)}
          onError={setDropNote}
        />
      )}
      {workDialog === 'export' && <WorkExportDialog activity={activity} name={folderName} onClose={closeWork} />}
      {workDialog === 'template' && story !== null && (
        <TemplateSaveDialog
          activity={activity}
          gifs={story.blocks.filter((b) => b.type === 'gif').length}
          onSaved={(text) => setNotice({ text, rev: story.rev })}
          onClose={closeWork}
        />
      )}
      {workDialog === 'import' && <WorkImportDialog activity={activity} onLoaded={loadedWork} onClose={closeWork} />}
      {exporting && story && (
        <ExportDialog
          activity={activity}
          story={story}
          ctx={ctx}
          onClose={() => {
            setExporting(false);
            setExportsClosed((n) => n + 1);
            saveButton.current?.focus();
          }}
        />
      )}

      {fatal ? (
        <div className="editor-error">
          <p className="error-line" role="alert">{fatal}</p>
          <button type="button" className="btn btn-ghost" onClick={props.onBack}>다른 폴더 열기</button>
        </div>
      ) : (
        <div className="editor-body">
          <nav className="tool-rail" aria-label="도구" inert={frozen}>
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
            <aside className={`assets col${replacing !== null ? ' is-picking' : sequenceBlank !== null ? ' is-picking-video' : ''}`} inert={frozen}>
              {paneAssets === null ? (
                <p className="pane-empty">사진을 읽는 중입니다.</p>
              ) : (
                <AssetPane
                  activity={activity} assets={paneAssets} used={used} onSelectionChange={setPending} clearKey={clearPick} onInsert={insertAtEnd}
                  fillPicked={fillPicked}
                  onOpenVideo={replacing !== null ? undefined : openVideoAtEnd} videoSeconds={videoSeconds} onDropFiles={frozen ? undefined : dropOnList} fresh={fresh}
                  onPickOne={replacing !== null ? pickReplacement : null}
                  memes={<MemePanel reloadKey={memesKey} term={memeTerm} onSearch={setMemeTerm} onPlace={(id) => placeFromLibrary(id)} />}
                />
              )}
            </aside>
          )}
          <div className="stage-wrap">
            <main className="stage" ref={stage} data-slot="story" aria-label="이야기">
              {viewing !== null ? (
                <VersionPreview viewing={viewing} ctx={ctx} zoom={zoom.zoom} onRestore={restoreVersion} onBack={() => setViewing(null)} />
              ) : story === null || assets === null ? (
                <p className="pane-empty" aria-busy="true">이야기를 읽는 중입니다.</p>
              ) : (
                <StoryPane
                  story={story}
                  ctx={ctx}
                  selected={live}
                  onSelect={setSelected}
                  run={run}
                  flush={flush}
                  pendingAssets={pending}
                  onPlaced={placed}
                  members={members}
                  writeKey={writeKey}
                  scale={zoom.zoom}
                  insertRequest={insertRequest}
                  onGeometry={onGeometry}
                  onOpenVideo={openVideoAt}
                  onFillVideo={fillVideo}
                  onDropFiles={dropOnPaper}
                  onChangeCuts={changeCuts}
                  onChangeGif={changeGif}
                  onGifSpeed={gifSpeed}
                  remakingGifs={remakingGifs}
                  gifErrors={gifErrors}
                  openTitleFor={titleFor}
                  reveal={reveal}
                  replacing={replacing !== null}
                  onCancelReplace={() => setReplacing(null)}
                  onReplace={startReplace}
                  onStartTemplate={frozen ? undefined : () => setPickingTemplate(true)}
                  onOpenSlot={onOpenSlot}
                  onDropMeme={frozen ? undefined : dropMeme}
                />
              )}
            </main>
            {ready && <ZoomBar zoom={zoom.zoom} onIn={zoom.zoomIn} onOut={zoom.zoomOut} onFit={zoom.fit} />}
            {ready && story !== null && total > 0 && !versionsOpen && (
              <StageMinimap
                story={story} ctx={miniCtx} total={total} stage={stage} zoom={zoom.zoom} pad={STAGE_PAD} onJump={jumpTo}
                pieces={pieceBoxes} gap={SPLIT_GAP / zoom.zoom}
                onPickWidth={(width) => void run({ type: 'setWidth', width })}
              />
            )}
            {versionsOpen && story !== null && (
              <VersionPanel activity={activity} rev={story.rev} refresh={exportsClosed} selected={viewing?.info.id ?? null} onSelect={pickVersion} onClose={closeVersions} />
            )}
            {copying !== null ? (
              <p className="stage-notice float" role="status">
                {`파일을 폴더에 복사하는 중입니다${copying.total > 1 ? ` (${Math.min(copying.done + 1, copying.total)}/${copying.total})` : ''}`}
              </p>
            ) : memesPending > 0 ? (
              <p className="stage-notice float" role="status">{MEME_PENDING}</p>
            ) : dropNote !== null ? (
              <p className="stage-notice float is-error" role="alert">{dropNote}</p>
            ) : (
              notice && notice.rev === story?.rev && <p className="stage-notice float" role="status">{notice.text}</p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
