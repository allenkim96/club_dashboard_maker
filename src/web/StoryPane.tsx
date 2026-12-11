import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type DragEvent, type MouseEvent, type PointerEvent } from 'react';
import type { PhotoInput } from '../core/arrange';
import { applyCommand, type Command } from '../core/commands';
import type { AssetInfo } from '../core/library';
import type { AssetRef, Block, Label, PhotoItem, PhotosBlock, Story } from '../core/types';
import { assetKey, StoryView, type RenderCtx } from '../render/StoryView';
import { DRAG_TYPE } from './AssetPane';
import { DropSlot, TextEntry } from './DropSlot';
import { effectiveLayout, FocusDrag, itemAspect } from './FocusDrag';
import { clampLabelCenter, LabelLayer } from './LabelLayer';
import { YardRail } from './YardRail';

export type Selection = { blockId: string; itemId?: string; labelId?: string } | null;
export type Found = { block: Exclude<Block, { type: 'logo' }>; item?: PhotoItem; label?: Label };

/** 문서 안에서 고른 것을 찾는다. 블록·사진·글자 중 하나라도 없으면 null. */
export function findSelection(story: Story, sel: Selection): Found | null {
  if (!sel) return null;
  const block = story.blocks.find((b) => b.id === sel.blockId);
  if (!block || block.type === 'logo') return null;
  if (sel.itemId === undefined) return sel.labelId === undefined ? { block } : null;
  if (block.type !== 'photos') return null;
  const item = block.items.find((i) => i.id === sel.itemId);
  if (!item) return null;
  if (sel.labelId === undefined) return { block, item };
  const label = item.labels.find((l) => l.id === sel.labelId);
  return label ? { block, item, label } : null;
}

/** 아직 서버에 보내지 않은(또는 답을 기다리는) 명령을 문서에 얹어 본 모습. 안 되면 문서 그대로. */
export function withPreview(story: Story, cmd: Command | null | undefined): Story {
  if (!cmd) return story;
  try {
    return applyCommand(story, cmd, () => '__preview');
  } catch {
    return story;
  }
}

/** 내보내기처럼 로고 블록이 없으면 끝에 로고를 붙여 보여 준다. 문서에는 들어가지 않는다. */
const END_LOGO_ID = '__end-logo';
const EDGE_BAND = 0.18; // 사진 묶음의 위·아래 이만큼은 "묶음 사이에 넣기"로 본다
const SETTLE_MS = 180;
const SETTLE_FORGET_MS = 500; // 명령이 답한 뒤 이만큼 지나도 새 블록이 없으면(실패) 잊는다
const NEAR_PX = 14; // 화면 px: 블록 경계에서 이만큼 안을 가리키면 넣기 자리를 드러낸다
const NUDGE = 0.01;
const NUDGE_BIG = 0.05;
const NUDGE_SETTLE_MS = 400; // 화살표를 이만큼 쉬면 한 번의 명령으로 보낸다

type Box = { x: number; y: number; w: number; h: number };
type Geometry = { blocks: Record<string, Box>; items: Record<string, Box>; labels: Record<string, { w: number; h: number }>; total: number };
type DropTarget = { kind: 'slot'; index: number } | { kind: 'block'; blockId: string };
type Entry = { kind: 'insert'; at: number } | { kind: 'edit'; blockId: string };
type LabelMove = Extract<Command, { type: 'updateLabel' }>;

const EMPTY_GEO: Geometry = { blocks: {}, items: {}, labels: {}, total: 0 };

/** 글을 빈 줄에서 문단으로 나눈다. 한 줄 바꿈은 문단 안에 남는다. */
export function splitParagraphs(text: string): string[] {
  return text.trim().split(/\r?\n[ \t]*\r?\n\s*/).map((p) => p.trim()).filter((p) => p !== '');
}

export function toPhotoInputs(refs: AssetRef[], assets: Map<string, AssetInfo>): PhotoInput[] {
  const out: PhotoInput[] = [];
  for (const ref of refs) {
    const a = assets.get(assetKey(ref));
    if (!a || a.kind !== 'photo' || a.width <= 0 || a.height <= 0) continue;
    out.push({ src: a.ref, takenAt: a.takenAt, aspect: a.width / a.height });
  }
  return out;
}

function readRefs(e: DragEvent): AssetRef[] | null {
  const raw = e.dataTransfer?.getData(DRAG_TYPE);
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as unknown;
    return Array.isArray(v) ? (v as AssetRef[]) : null;
  } catch {
    return null;
  }
}

const carriesAssets = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes(DRAG_TYPE);

export function isTextField(t: EventTarget | null): boolean {
  if (!(t instanceof HTMLElement)) return false;
  return t.isContentEditable || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT'
    || (t.tagName === 'INPUT' && !['button', 'checkbox', 'radio', 'submit', 'reset'].includes((t as HTMLInputElement).type));
}

function measure(paper: HTMLElement): Geometry {
  const storyEl = paper.querySelector<HTMLElement>('.story');
  if (!storyEl) return EMPTY_GEO;
  const blocks: Record<string, Box> = {};
  const items: Record<string, Box> = {};
  const labels: Record<string, { w: number; h: number }> = {};
  // offset 값은 transform의 영향을 받지 않으므로 축소 전 이미지 px 그대로다(.paper가 기준 상자).
  for (const s of storyEl.querySelectorAll<HTMLElement>(':scope > section[data-block-id]')) {
    blocks[s.dataset.blockId!] = { x: 0, y: s.offsetTop, w: s.offsetWidth, h: s.offsetHeight };
    const photos = s.querySelector<HTMLElement>(':scope > .photos');
    if (!photos) continue;
    for (const f of photos.querySelectorAll<HTMLElement>(':scope > figure[data-item-id]')) {
      items[f.dataset.itemId!] = { x: photos.offsetLeft + f.offsetLeft, y: photos.offsetTop + f.offsetTop, w: f.offsetWidth, h: f.offsetHeight };
      for (const l of f.querySelectorAll<HTMLElement>(':scope > .label[data-label-id]')) {
        labels[l.dataset.labelId!] = { w: l.offsetWidth, h: l.offsetHeight };
      }
    }
  }
  return { blocks, items, labels, total: storyEl.offsetHeight };
}

const sameGeo = (a: Geometry, b: Geometry) => JSON.stringify(a) === JSON.stringify(b);

const reducedMotion = () => typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * 가운데 칸: 저장될 이미지 그대로의 이야기(story.width로 그려 칸 폭에 맞춰 통째로 줄인다),
 * 그 위에 겹친 편집 장치(넣기 자리, 고른 것 테두리, 입력 칸, 글자 손잡이, 보이는 부분 끌기), 왼쪽의 야드 눈금자.
 * 편집 장치는 이야기의 높이나 블록의 자리를 바꾸지 않는다.
 */
export function StoryPane(props: {
  story: Story;
  ctx: RenderCtx;
  selected: Selection;
  onSelect(s: Selection): void;
  run(cmd: Command): Promise<void>;
  /** 왼쪽에서 고른 사진. 있으면 넣기 자리마다 "고른 사진 N장 넣기"가 생긴다. */
  pendingAssets?: AssetRef[];
  /** 고른 사진을 넣었을 때(끌어 놓기나 "고른 사진 N장 넣기") */
  onPlaced?(): void;
  /** 설정 칸에서 끄는 중인 값. 답이 올 때까지 종이에 얹어 보여 준다. */
  preview?: Command | null;
  /** 바뀔 때마다 고른 블록 아래(없으면 맨 끝)에 글 쓰기 칸을 연다 */
  writeKey?: number;
}): React.JSX.Element {
  const { story, ctx, run, onSelect } = props;
  const root = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const paper = useRef<HTMLDivElement>(null);
  const [frameWidth, setFrameWidth] = useState(0);
  const [geo, setGeo] = useState<Geometry>(EMPTY_GEO);
  const [drop, setDrop] = useState<DropTarget | null>(null);
  const [entry, setEntry] = useState<Entry | null>(null);
  const [railTarget, setRailTarget] = useState<number | null>(null);
  const [near, setNear] = useState<number | null>(null);
  const [dragPreview, setDragPreview] = useState<Command | null>(null);
  const settle = useRef<{ before: Set<string>; also: string | null } | null>(null);
  const nudge = useRef<{ cmd: LabelMove; timer: ReturnType<typeof setTimeout> } | null>(null);

  const scale = frameWidth > 0 ? Math.min(1, frameWidth / story.width) : 1;

  // 끄는 중인 값은 문서 위에 얹어 그린다. 답이 오면 걷어 내므로 종이는 다시 문서 그대로다.
  const display = useMemo(() => withPreview(story, dragPreview ?? props.preview), [story, dragPreview, props.preview]);

  // 로고 블록은 있으면 늘 맨 끝이다. 옮기거나 고를 수 있는 블록은 그 앞까지.
  const editable = useMemo(() => story.blocks.filter((b) => b.type !== 'logo'), [story]);
  const logoBlock: Block | undefined = story.blocks.find((b) => b.type === 'logo');
  const shown = useMemo<Story>(() => {
    if (ctx.logoUrl === null || display.blocks.some((b) => b.type === 'logo')) return display;
    return { ...display, blocks: [...display.blocks, { id: END_LOGO_ID, type: 'logo' }] };
  }, [display, ctx.logoUrl]);
  const logoId = logoBlock?.id ?? (shown !== display ? END_LOGO_ID : null);
  const logoTop = logoId !== null && ctx.logoUrl !== null ? (geo.blocks[logoId]?.y ?? null) : null;
  const blockTops = editable.map((b) => geo.blocks[b.id]?.y ?? 0);
  const endY = logoTop ?? geo.total;
  const boundaryY = (i: number) => (i < editable.length ? blockTops[i]! : endY);

  const found = findSelection(story, props.selected);
  const selected = found ? props.selected : null;
  const selectedIndex = selected ? editable.findIndex((b) => b.id === selected.blockId) : -1;

  // ---------- 폭과 높이 재기 ----------
  useLayoutEffect(() => {
    const el = frame.current;
    if (!el) return;
    const read = () => setFrameWidth(el.clientWidth);
    read();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const remeasure = useCallback(() => {
    if (!paper.current) return;
    const next = measure(paper.current);
    setGeo((prev) => (sameGeo(prev, next) ? prev : next));
  }, []);

  useLayoutEffect(remeasure, [shown, ctx, remeasure]);

  useEffect(() => {
    const storyEl = paper.current?.querySelector('.story');
    if (!storyEl || typeof ResizeObserver === 'undefined') return;
    // 로고 그림이나 글꼴이 늦게 읽혀 높이가 바뀌면 다시 잰다.
    const ro = new ResizeObserver(remeasure);
    ro.observe(storyEl);
    return () => ro.disconnect();
  }, [remeasure]);

  // ---------- 여러 장을 놓았을 때 묶음으로 자리 잡는 한 번의 움직임 ----------
  useLayoutEffect(() => {
    const pending = settle.current;
    if (!pending || !paper.current) return;
    const fresh = story.blocks.filter((b) => !pending.before.has(b.id) || b.id === pending.also);
    if (fresh.length === 0) return;
    settle.current = null;
    if (reducedMotion()) return;
    for (const b of fresh) {
      const el = paper.current.querySelector<HTMLElement>(`section[data-block-id="${CSS.escape(b.id)}"]`);
      el?.animate?.(
        [{ opacity: 0, transform: 'translateY(-24px)' }, { opacity: 1, transform: 'none' }],
        { duration: SETTLE_MS, easing: 'cubic-bezier(0.2, 0.7, 0.2, 1)' },
      );
    }
  }, [story]);

  // ---------- 명령 ----------
  const runRef = useRef(run);
  runRef.current = run;

  /** 끌기·화살표로 얹어 둔 값을 보내고, 답이 오면(성공이든 실패든) 걷어 낸다. */
  const commitPreview = useCallback((cmd: Command) => {
    setDragPreview(cmd);
    void runRef.current(cmd).then(() => setDragPreview((p) => (p === cmd ? null : p)));
  }, []);

  const flushNudge = useCallback(() => {
    const n = nudge.current;
    if (!n) return;
    nudge.current = null;
    clearTimeout(n.timer);
    commitPreview(n.cmd);
  }, [commitPreview]);

  // 다른 것을 고르거나 칸이 닫히면 기다리던 화살표 이동을 바로 보낸다.
  useEffect(() => flushNudge, [selected?.labelId, flushNudge]);

  const placePhotos = useCallback((target: DropTarget, refs: AssetRef[]) => {
    const photos = toPhotoInputs(refs, ctx.assets);
    if (photos.length === 0) return;
    let record: typeof settle.current = null;
    if (photos.length > 1 || target.kind === 'block') {
      record = { before: new Set(story.blocks.map((b) => b.id)), also: target.kind === 'block' ? target.blockId : null };
      settle.current = record;
    }
    props.onPlaced?.();
    void run(target.kind === 'slot'
      ? { type: 'insertPhotos', at: target.index, photos }
      : { type: 'addPhotosToBlock', blockId: target.blockId, photos }).then(() => {
      // 실패하면 새 블록이 오지 않는다: 남겨 두면 다음의 다른 변경(되돌리기 등)이 움직인다.
      if (record) setTimeout(() => {
        if (settle.current === record) settle.current = null;
      }, SETTLE_FORGET_MS);
    });
  }, [ctx.assets, run, story.blocks, props.onPlaced]);

  const commitEntry = useCallback((e: Entry, text: string) => {
    setEntry(null);
    if (e.kind === 'insert') {
      if (text.trim() !== '') void run({ type: 'insertText', at: e.at, text });
      return;
    }
    const block = story.blocks.find((b) => b.id === e.blockId);
    if (!block || block.type !== 'text') return;
    const paragraphs = splitParagraphs(text);
    if (paragraphs.length === 0) void run({ type: 'removeBlock', blockId: e.blockId });
    else if (paragraphs.join('\n\n') !== block.paragraphs.join('\n\n')) void run({ type: 'updateText', blockId: e.blockId, paragraphs });
  }, [run, story.blocks]);

  // ---------- 아이콘 띠의 '글': 고른 블록 아래, 없으면 맨 끝에 쓴다 ----------
  const writeAt = useRef({ selectedIndex, count: editable.length });
  writeAt.current = { selectedIndex, count: editable.length };
  const seenWrite = useRef(props.writeKey);
  useEffect(() => {
    if (props.writeKey === seenWrite.current) return;
    seenWrite.current = props.writeKey;
    const { selectedIndex: i, count } = writeAt.current;
    setEntry({ kind: 'insert', at: i >= 0 ? i + 1 : count });
  }, [props.writeKey]);

  // ---------- 키보드: 지우기, 옮기기, 글자 옮기기, 고른 것 풀기 ----------
  function nudgeLabel(sel: NonNullable<Selection>, label: Label, dx: number, dy: number) {
    const prev = nudge.current && nudge.current.cmd.labelId === sel.labelId ? nudge.current.cmd.patch : null;
    const base = { x: prev?.x ?? label.x, y: prev?.y ?? label.y };
    if (nudge.current) clearTimeout(nudge.current.timer);
    // 끌기와 같이: 잰 글자 상자가 사진 안에 머무는 자리에서 멈춘다.
    const box = geo.items[sel.itemId!];
    const size = geo.labels[label.id] ?? { w: 0, h: 0 };
    const cmd: LabelMove = {
      type: 'updateLabel', blockId: sel.blockId, itemId: sel.itemId!, labelId: sel.labelId!,
      patch: clampLabelCenter({ x: base.x + dx, y: base.y + dy }, size, label.rotate, { w: box?.w ?? 0, h: box?.h ?? 0 }),
    };
    setDragPreview(cmd);
    nudge.current = { cmd, timer: setTimeout(flushNudge, NUDGE_SETTLE_MS) };
  }

  const keyState = useRef({ selected, found, selectedIndex, editable, run, onSelect, nudgeLabel });
  keyState.current = { selected, found, selectedIndex, editable, run, onSelect, nudgeLabel };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || isTextField(e.target)) return;
      // 자료 칸이나 설정 칸의 단추에 초점이 있으면 그쪽 일이다. 이야기 칸 안이거나 아무 데도 없을 때만.
      const active = document.activeElement;
      if (active && active !== document.body && !root.current?.contains(active)) return;
      const { selected: sel, found: f, selectedIndex: idx, editable: list, run: send, onSelect: select, nudgeLabel: move } = keyState.current;
      if (e.key === 'Escape') {
        if (sel) select(null);
        return;
      }
      if (!sel) return;
      if (e.key === 'Delete') {
        e.preventDefault();
        if (sel.itemId && sel.labelId) void send({ type: 'removeLabel', blockId: sel.blockId, itemId: sel.itemId, labelId: sel.labelId });
        else if (sel.itemId) void send({ type: 'removePhoto', blockId: sel.blockId, itemId: sel.itemId });
        else void send({ type: 'removeBlock', blockId: sel.blockId });
        return;
      }
      if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
        e.preventDefault();
        const to = idx + (e.key === 'ArrowUp' ? -1 : 1);
        if (to >= 0 && to < list.length) void send({ type: 'moveBlock', blockId: sel.blockId, to });
        return;
      }
      const dir = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
      if (dir && f?.label && !e.altKey && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        const step = e.shiftKey ? NUDGE_BIG : NUDGE;
        move(sel, f.label, dir[0]! * step, dir[1]! * step);
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  // ---------- 끌어 놓기 ----------
  /** 종이 위의 어디에 놓이는지: 사진 묶음 가운데면 그 묶음, 가장자리나 글 블록이면 가까운 경계. */
  function targetAt(e: DragEvent): DropTarget {
    const t = e.target as Element;
    let section = t.closest?.('section[data-block-id]') as HTMLElement | null;
    if (!section) {
      // 사진 위에 덮은 편집 장치(글자 손잡이, 보이는 부분 끌기)는 그 묶음으로 본다.
      const overlay = (t.closest?.('[data-overlay-block]') as HTMLElement | null)?.dataset.overlayBlock;
      if (overlay) section = paper.current?.querySelector<HTMLElement>(`section[data-block-id="${CSS.escape(overlay)}"]`) ?? null;
    }
    const index = section ? editable.findIndex((b) => b.id === section.dataset.blockId) : -1;
    if (!section || index < 0) return { kind: 'slot', index: editable.length };
    const rect = section.getBoundingClientRect();
    const rel = rect.height > 0 ? (e.clientY - rect.top) / rect.height : null;
    if (editable[index]!.type === 'photos') {
      if (rel !== null && rel < EDGE_BAND) return { kind: 'slot', index };
      if (rel !== null && rel > 1 - EDGE_BAND) return { kind: 'slot', index: index + 1 };
      return { kind: 'block', blockId: section.dataset.blockId! };
    }
    return { kind: 'slot', index: rel !== null && rel > 0.5 ? index + 1 : index };
  }

  const sameTarget = (a: DropTarget | null, b: DropTarget) =>
    a !== null && a.kind === b.kind && (a.kind === 'slot' ? a.index === (b as { index: number }).index : a.blockId === (b as { blockId: string }).blockId);

  function over(e: DragEvent, target: DropTarget) {
    if (!carriesAssets(e)) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = 'copy';
    if (!sameTarget(drop, target)) setDrop(target);
  }

  function leave(e: DragEvent) {
    const next = e.relatedTarget as Node | null;
    if (next && (e.currentTarget as Node).contains(next)) return;
    setDrop(null);
  }

  function dropOn(e: DragEvent, target: DropTarget) {
    e.preventDefault();
    e.stopPropagation();
    setDrop(null);
    const refs = readRefs(e);
    if (refs) placePhotos(target, refs);
  }

  const slotHandlers = (index: number) => ({
    onDragOver: (e: DragEvent) => over(e, { kind: 'slot', index }),
    onDragLeave: leave,
    onDrop: (e: DragEvent) => dropOn(e, { kind: 'slot', index }),
    onWrite: () => setEntry({ kind: 'insert', at: index }),
    onPlace: () => {
      if (props.pendingAssets) placePhotos({ kind: 'slot', index }, props.pendingAssets);
    },
  });

  // ---------- 가리키기: 경계 가까이에서만 넣기 자리를 드러낸다 ----------
  function onBoxPointerMove(e: PointerEvent<HTMLDivElement>) {
    let hit: number | null = null;
    if (e.buttons === 0) {
      const y = e.clientY - e.currentTarget.getBoundingClientRect().top;
      for (let i = 0; i < editable.length; i++) {
        if (Math.abs(blockTops[i]! * scale - y) <= NEAR_PX) {
          hit = i;
          break;
        }
      }
    }
    if (hit !== near) setNear(hit);
  }

  // ---------- 누르기 ----------
  function onPaperClick(e: MouseEvent) {
    e.stopPropagation();
    const t = e.target as Element;
    const section = t.closest('section[data-block-id]') as HTMLElement | null;
    const blockId = section?.dataset.blockId;
    if (!blockId || !editable.some((b) => b.id === blockId)) {
      onSelect(null);
      return;
    }
    const figure = t.closest('figure[data-item-id]') as HTMLElement | null;
    const labelEl = t.closest('.label[data-label-id]') as HTMLElement | null;
    if (figure && labelEl) onSelect({ blockId, itemId: figure.dataset.itemId!, labelId: labelEl.dataset.labelId! });
    else onSelect(figure ? { blockId, itemId: figure.dataset.itemId! } : { blockId });
  }

  function onPaperDoubleClick(e: MouseEvent) {
    const section = (e.target as Element).closest('section[data-block-type="text"]') as HTMLElement | null;
    const blockId = section?.dataset.blockId;
    if (blockId && editable.some((b) => b.id === blockId)) setEntry({ kind: 'edit', blockId });
  }

  // ---------- 그리기 ----------
  const s = scale;
  const paperW = story.width * s;
  const pendingCount = props.pendingAssets ? toPhotoInputs(props.pendingAssets, ctx.assets).length : 0;
  const outline = (b: Box | undefined) => b && { left: b.x * s, top: b.y * s, width: b.w * s, height: b.h * s };
  const selBox = selected ? outline(selected.itemId ? geo.items[selected.itemId] : geo.blocks[selected.blockId]) : undefined;
  const dropBox = drop?.kind === 'block' ? outline(geo.blocks[drop.blockId]) : undefined;
  const lineAt = drop?.kind === 'slot' && drop.index < editable.length ? drop.index : railTarget;
  const editBlock = entry?.kind === 'edit' ? story.blocks.find((b) => b.id === entry.blockId) : undefined;
  const isEmpty = editable.length === 0;

  // 고른 사진 위의 장치: 문서의 사진(끌기의 시작점)과 지금 보이는 사진(손잡이 자리)
  const docItem = found?.item;
  const docBlock = found?.block.type === 'photos' ? (found.block as PhotosBlock) : undefined;
  const shownItem = docItem ? findSelection(display, { blockId: selected!.blockId, itemId: docItem.id })?.item : undefined;
  const itemBox = docItem ? geo.items[docItem.id] : undefined;
  const itemStyle = itemBox && { left: itemBox.x * s, top: itemBox.y * s, width: itemBox.w * s, height: itemBox.h * s };
  const showFocus = docBlock && docItem && itemBox && effectiveLayout(docBlock, ctx.assets) === 'grid';

  return (
    <div className="story-pane" ref={root} onClick={() => onSelect(null)}>
      <div className="story-stage">
        <div className="rail-col">
          <YardRail
            blockTops={blockTops}
            totalHeight={geo.total}
            scale={s}
            selectedIndex={selectedIndex >= 0 ? selectedIndex : null}
            logoTop={logoTop}
            onSelect={(i) => onSelect({ blockId: editable[i]!.id })}
            onMove={(from, to) => void run({ type: 'moveBlock', blockId: editable[from]!.id, to })}
            onDragTarget={setRailTarget}
          />
        </div>
        <div className="paper-col" ref={frame}>
          <div
            className={`paper-box${drop !== null ? ' is-dragging' : ''}`}
            style={{ width: `${paperW}px`, height: `${geo.total * s}px` }}
            onDragOver={(e) => over(e, targetAt(e))}
            onDragLeave={leave}
            onDrop={(e) => dropOn(e, targetAt(e))}
            onPointerMove={onBoxPointerMove}
            onPointerLeave={() => setNear(null)}
          >
            <div className="paper-clip" onClick={onPaperClick} onDoubleClick={onPaperDoubleClick}>
              <div className="paper" ref={paper} style={{ width: `${story.width}px`, transform: `scale(${s})` }}>
                <StoryView story={shown} ctx={ctx} />
              </div>
            </div>

            {selBox && <div className="mark mark-selected" style={selBox} aria-hidden="true" />}
            {dropBox && (
              <div className="mark mark-drop" style={dropBox} aria-hidden="true">
                <span className="mark-note">이 묶음에 더하기</span>
              </div>
            )}
            {lineAt !== null && (
              <div className="mark-line" style={{ top: `${boundaryY(lineAt) * s}px` }} aria-hidden="true">
                <span className="mark-note">여기에 넣기</span>
              </div>
            )}

            {showFocus && (
              <FocusDrag
                style={itemStyle!}
                blockId={docBlock.id}
                width={itemBox.w}
                height={itemBox.h}
                scale={s}
                aspect={itemAspect(docItem, ctx.assets)}
                focus={docItem.focus}
                onPreview={(focus) => setDragPreview(focus && { type: 'setFocus', blockId: docBlock.id, itemId: docItem.id, focus })}
                onCommit={(focus) => commitPreview({ type: 'setFocus', blockId: docBlock.id, itemId: docItem.id, focus })}
              />
            )}
            {docBlock && docItem && shownItem && itemStyle && (
              <LabelLayer
                style={itemStyle}
                blockId={docBlock.id}
                labels={shownItem.labels}
                sizes={geo.labels}
                scale={s}
                selectedId={selected?.labelId}
                onSelect={(labelId) => onSelect({ blockId: docBlock.id, itemId: docItem.id, labelId })}
                onPreview={(labelId, at) => setDragPreview(at && { type: 'updateLabel', blockId: docBlock.id, itemId: docItem.id, labelId, patch: at })}
                onCommit={(labelId, at) => commitPreview({ type: 'updateLabel', blockId: docBlock.id, itemId: docItem.id, labelId, patch: at })}
              />
            )}

            {editable.map((b, i) => (
              <DropSlot
                key={b.id}
                index={i}
                variant="between"
                top={blockTops[i]! * s}
                active={drop?.kind === 'slot' && drop.index === i}
                near={near === i}
                pendingCount={pendingCount}
                {...slotHandlers(i)}
              />
            ))}

            {entry?.kind === 'insert' && entry.at < editable.length && (
              <TextEntry
                key={`insert-${entry.at}`}
                initial=""
                scale={s}
                label="넣을 글"
                style={{ top: `${blockTops[entry.at]! * s}px` }}
                onCommit={(text) => commitEntry(entry, text)}
                onCancel={() => setEntry(null)}
              />
            )}
            {editBlock?.type === 'text' && entry?.kind === 'edit' && (
              <TextEntry
                key={`edit-${editBlock.id}`}
                initial={editBlock.paragraphs.join('\n\n')}
                scale={s}
                label="글 고치기"
                style={{
                  top: `${(geo.blocks[editBlock.id]?.y ?? 0) * s}px`,
                  minHeight: `${(geo.blocks[editBlock.id]?.h ?? 0) * s}px`,
                }}
                onCommit={(text) => commitEntry(entry, text)}
                onCancel={() => setEntry(null)}
              />
            )}
          </div>

          <div className="paper-end" style={{ width: `${paperW}px` }}>
            {entry?.kind === 'insert' && entry.at >= editable.length ? (
              <TextEntry
                key="insert-end"
                initial=""
                scale={s}
                label="넣을 글"
                style={{ position: 'relative' }}
                onCommit={(text) => commitEntry(entry, text)}
                onCancel={() => setEntry(null)}
              />
            ) : (
              <DropSlot
                index={editable.length}
                variant="end"
                empty={isEmpty}
                active={drop?.kind === 'slot' && drop.index === editable.length}
                pendingCount={pendingCount}
                {...slotHandlers(editable.length)}
              />
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
