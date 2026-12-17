import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type DragEvent, type MouseEvent, type PointerEvent } from 'react';
import type { PhotoInput } from '../core/arrange';
import { applyCommand, MAX_PER_BLOCK, type Aspects, type Command } from '../core/commands';
import type { AssetInfo } from '../core/library';
import { looksOf, pictureArea } from '../core/looks';
import { bundleBottom, bundleBoxes, bundleGeometry, cleanZoom, cropNudge, cropZoom, guidesOn, heightLimit, isFree, moveStep, readingOrder, sameBox, snapMove, stuckReason, swapChangesOrder, zoomOf, type Guides } from '../core/place';
import { pullEdges, resizeLead, resizeLimits, resizeStep, snapResize, type Handle } from '../core/place';
import { isMemeRow } from '../core/memeSpot';
import { bundleHeight, lineHeight, NOTE_DEFAULTS, NOTE_TEXT_MAX, notesBottom, noteSpot } from '../core/notes';
import type { AssetRef, Block, GifBlock, Label, Note, PhotoItem, PhotosBlock, SequenceBlock, Story, Turn } from '../core/types';
import { assetAspect, assetKey, StoryView, type RenderCtx } from '../render/StoryView';
import { DRAG_TYPE, VIDEO_DRAG_TYPE } from './AssetPane';
import { BlockHandles, EDGE, SCROLL_STEP, type PieceTag } from './BlockHandles';
import { aspectList, aspectsOf, orderStep } from './bundle';
import { CropLayer, type CropValue } from './CropLayer';
import { DropSlot, TextEntry } from './DropSlot';
import { Icon } from './Icon';
import { clampLabelCenter, LabelLayer } from './LabelLayer';
import { barPosition, TILT } from './fields';
import { MEME_DRAG_TYPE } from './MemePanel';
import { EASE_OUT, flyPhoto, reducedMotion, slideFrom } from './motion';
import { carriesOutside, outsideIsVideo, readOutside, type OutsideDrop } from './outsideDrop';
import { HANDLE_CURSOR, PhotoHandles } from './PhotoHandles';
import { blockersFor, FACE_CORNER_TITLE, ratioLocked } from './dragRules';
import { faceCard } from '../core/looks';
import { formatBytes, piecesOf, unsavedIn, type Piece } from './pieces';
import { Toolbar } from './Toolbar';
import { blankTakes, DRAG_PX, dragMaxY, dragZone, dropFor, nextPlace, sameDrop, SNAP_PX, swapMate, type Carried, type DropTarget, type MoveDrop, type MoveTarget } from './photoDrag';
import { noteFitted, noteMoved, noteNudged, noteResized, type NoteKey } from './noteDrag';

/** 고른 것: 블록, 그 사진, 사진 위의 글자, 또는 사진 묶음의 글 상자(noteId, 글 상자 설계 8장). */
export type Selection = { blockId: string; itemId?: string; labelId?: string; noteId?: string } | null;

/** 빈 자리를 채우는 단추와 놓을 곳의 글(설계 6.5): 필름 띠의 넣기, 자료 칸의 넣기, 끄는 동안 포인터 아래의 빈 자리. */
export const FILL_HERE = '이 자리에 넣기';
/** 빈 연속 컷 자리를 고른 동안 그 자리의 작은 띠가 알리는 글. */
export const PICK_VIDEO = '왼쪽에서 영상을 누르면 이 자리에 넣을 컷을 고릅니다';
export type Found = { block: Exclude<Block, { type: 'logo' }>; item?: PhotoItem; label?: Label; note?: Note };

/** 문서 안에서 고른 것을 찾는다. 블록·사진·글자·글 상자 중 하나라도 없으면 null. */
export function findSelection(story: Story, sel: Selection): Found | null {
  if (!sel) return null;
  const block = story.blocks.find((b) => b.id === sel.blockId);
  if (!block || block.type === 'logo') return null;
  if (sel.noteId !== undefined) {
    if (block.type !== 'photos' || sel.itemId !== undefined || sel.labelId !== undefined) return null;
    const note = block.notes?.find((n) => n.id === sel.noteId);
    return note ? { block, note } : null;
  }
  if (sel.itemId === undefined) return sel.labelId === undefined ? { block } : null;
  if (block.type !== 'photos') return null;
  const item = block.items.find((i) => i.id === sel.itemId);
  if (!item) return null;
  if (sel.labelId === undefined) return { block, item };
  const label = item.labels.find((l) => l.id === sel.labelId);
  return label ? { block, item, label } : null;
}

const sameSelection = (a: Selection, b: Selection) =>
  a === b || (a !== null && b !== null && a.blockId === b.blockId && a.itemId === b.itemId && a.labelId === b.labelId && a.noteId === b.noteId);

/** 아직 서버에 보내지 않은(또는 답을 기다리는) 명령을 문서에 얹어 본 모습. 안 되면 문서 그대로. */
export function withPreview(story: Story, cmd: Command | null | undefined): Story {
  if (!cmd) return story;
  try {
    return applyCommand(story, cmd, () => '__preview');
  } catch {
    return story;
  }
}

const EDGE_BAND = 0.18; // 사진 묶음의 위·아래 이만큼은 "묶음 사이에 넣기"로 본다
const SETTLE_MS = 260;
const SETTLE_FORGET_MS = 500; // 명령이 답한 뒤 이만큼 지나도 새 블록이 없으면(실패) 잊는다
const NEAR_PX = 14; // 화면 px: 블록 경계에서 이만큼 안을 가리키면 넣기 자리를 드러낸다
const NUDGE = 0.01;
const NUDGE_BIG = 0.05;
export const SAY_DELAY_MS = 40; // 알림 줄을 비운 뒤 다시 채우기까지
const NUDGE_PX_BIG = 10; // 사진을 키로 옮길 때 Shift와 함께면 걸음(이야기 px)
type PhotoKey = { move: [number, number] } | { edge: 'e' | 's'; by: number } | { ratio: number };
/** 글 상자의 모서리 손잡이 이름: 비율을 지키는 Shift가 없다 */
const NOTE_CORNER_TITLE = '끌어서 크기 바꾸기';
const STUCK_SAYS = { neighbour: '옆 사진에 닿아 멈췄습니다.', edge: '묶음 가장자리입니다.', min: '더 줄일 수 없습니다.' } as const;
const NUDGE_SETTLE_MS = 400; // 화살표를 이만큼 쉬면 한 번의 명령으로 보낸다
const ZOOM_STEP = 0.1; // 자르기의 `+` `−`와 띠의 축소·확대 단추 한 번
const WHEEL_IDLE_MS = 200; // 휠을 이만큼 쉬면 그림이 다시 부드럽게 움직인다(휠이 도는 동안은 바로 따라온다)
const TURN_MS = 200; // 돌리기: 그림이 도는 시간
const CROP_TITLE = '두 번 누르면 자르기';
const CENTRE = { x: 0.5, y: 0.5 };

/** 단추·입력 칸 따위에 초점이 있으면 Enter는 그쪽의 일이다. */
const isControl = (t: EventTarget | null) =>
  t instanceof Element && t.closest('button, a[href], input, select, textarea, [role="button"], [role="slider"], [role="menuitem"], [role="option"]') !== null;

/** 밀대에 초점이 있을 때 확대를 바꾸는 키와 그 폭(Home·End·`0`은 따로). */
const SLIDER_KEYS: Record<string, number> = {
  ArrowRight: ZOOM_STEP, ArrowUp: ZOOM_STEP, '+': ZOOM_STEP, '=': ZOOM_STEP,
  ArrowLeft: -ZOOM_STEP, ArrowDown: -ZOOM_STEP, '-': -ZOOM_STEP, _: -ZOOM_STEP,
  PageUp: 1, PageDown: -1,
};

const sameCrop = (a: CropValue, b: CropValue) => a.zoom === b.zoom && a.focus.x === b.focus.x && a.focus.y === b.focus.y;
/** 움짤 위·아래에서 종이가 갈라진 틈(화면 px, 배율과 상관없이). */
export const SPLIT_GAP = 28;
const SPLIT_MS = 280;
/** 띄운 배율 띠 위로 이만큼은 비워 둔다(⊕ 단추가 블록 아래로 13px 나온다). */
const FREE_MARGIN = 16;

type Box = { x: number; y: number; w: number; h: number };
/**
 * 잰 자리(이야기 px, .paper 기준). bundles는 묶음(.photos)의 왼쪽 위(글 상자 자리의 원점), notes는 글 상자의 그려진 칸
 * (h는 최소 높이와 그려진 높이 가운데 큰 것).
 */
type Geometry = {
  blocks: Record<string, Box>;
  items: Record<string, Box>;
  labels: Record<string, { w: number; h: number }>;
  bundles: Record<string, { x: number; y: number }>;
  notes: Record<string, Box>;
  total: number;
};
/** 화면의 종이 조각 하나(이미지 px): 저장되는 파일(number) 또는 저장되지 않는 움짤(number null). */
type Sheet = { key: string; kind: Piece['kind']; number: number | null; blockIds: string[]; box: Box };
/** 미니맵에 알리는 조각의 자리(이미지 px). */
export type PieceBox = Piece & { top: number; height: number };
/** 열린 입력 칸: 글 블록 넣기·고치기, 또는 글 상자(noteId가 없으면 새 글 상자, box는 묶음 안 이야기 px). */
type Entry = { kind: 'insert'; at: number } | { kind: 'edit'; blockId: string } | { kind: 'note'; blockId: string; noteId?: string; box: Box };
type LabelMove = Extract<Command, { type: 'updateLabel' }>;

/** 얼굴 카드 이름 자리(이야기 px) 안쪽의 점선 칸: 이름 자리 높이 84를 기준으로 옆 16, 위아래 12 안쪽, 글자 30(종이 배율 s를 따른다) */
function faceSlotStyle(at: Box, s: number): CSSProperties {
  const u = at.h / 84;
  return {
    left: (at.x + 16 * u) * s,
    top: (at.y + 12 * u) * s,
    width: Math.max(0, at.w - 32 * u) * s,
    height: Math.max(0, at.h - 24 * u) * s,
    fontSize: `${Math.max(11, 30 * u * s)}px`,
  };
}

/**
 * 묶음 안에서 끄는 사진(자유 배치 설계 7.3, 9.1)이나 글 상자(noteId, 글 상자 설계 8장) 가운데 화면에 그릴 것: 끄는 것, 묶음의 종이 위
 * 자리(이야기 px)와 높이, 안내선. 글 상자에는 맞바꿀 짝도 "밖"도 없다.
 */
type MoveView = {
  blockId: string; itemId?: string; noteId?: string; origin: { x: number; y: number }; height: number; guides: Guides;
  /** 맞바꿀 짝의 칸(묶음 안 이야기 px). 있으면 끄는 사진은 시작 자리로 돌아가 흐려지고 이 칸에 틀이 뜬다(설계 9.12) */
  mate: Box | null;
  /** 크기 손잡이로 끄는 중이면 그 손잡이(커서)와 지금 칸(묶음 안 이야기 px, 칸 아래에 크기를 적는다, 설계 9.3) */
  resize: { handle: Handle; box: Box } | null;
  /**
   * "밖"(설계 9.2)이면: 나간 순간의 묶음 높이(이야기 px, "밖"인 동안 그대로 둔다)와 포인터 아래의 놓을 곳(dropFor의 값, 없으면 null).
   * 끄는 사진은 시작 자리로 돌아가 흐려지고, 안내선도 짝도 없다.
   */
  out: { height: number; drop: MoveDrop | null } | null;
};
/**
 * 크기 손잡이로 끄는 것(설계 7.4, 9.3): 손잡이, 변의 한계 min(80, 시작 크기), 아래 끝의 한계 max(20000, 시작할 때 묶음 높이),
 * 그 사진의 글자들과 잰 크기(줄인 칸 밖으로 나가는 글자를 안으로 당겨 같은 명령에 싣는다).
 */
type ResizeDrag = { handle: Handle; min: { w: number; h: number }; maxBottom: number; labels: Label[]; sizes: Record<string, { w: number; h: number }> };
/**
 * 누른 사진 하나의 끌기: 옮기기(설계 9.1) 또는 크기 손잡이(resize, 설계 9.3). 값은 모두 이야기 px(묶음 안), down·last만 화면(client) px.
 * 계획(Task 14)의 이름과의 짝: x0·y0 → down(누른 화면 점; 이야기 px로는 p0), startHeight → maxY(= dragMaxY(시작 때 묶음 높이, h)로
 * 미리 셈한 값; 시작 때 칸들은 boxes), guides → 이 안에 두지 않고 화면에 그릴 MoveView.guides에 둔다.
 */
type PhotoDrag = {
  kind: 'photo';
  pointerId: number;
  blockId: string;
  itemId: string;
  /** 시작할 때 묶음의 사진 id와 칸(items 순서): 문서가 이것과 달라지면 끌기를 그만둔다 */
  ids: string[];
  boxes: Box[];
  start: Box;
  others: Box[];
  /** 끄는 사진이 부딪히는 칸(흰 테두리 사진은 빠진다: blockersFor). 묶음 높이는 others로 잰다 */
  blockers: Box[];
  /**
   * 시작할 때 글 상자들의 아래 끝(notesBottom, 없으면 0). 글 상자로 길어진 부분도 묶음 안이다(글 상자 설계 8장): 끌기 한도(maxY)와
   * 안·밖 판정, 붙잡는 높이, 안내선의 길이는 사진 칸의 아래 끝과 이것 가운데 큰 쪽을 쓴다
   */
  notes: number;
  /** 크기를 바꿀 때 늘 비율을 지킨다(동그라미 얼굴 카드) */
  locked: boolean;
  maxY: number;
  width: number;
  aspects: Aspects;
  origin: { x: number; y: number };
  down: { x: number; y: number };
  /** 누른 점(종이 위 이야기 px) */
  p0: { x: number; y: number };
  last: { x: number; y: number; alt: boolean; shift: boolean };
  /** 크기 손잡이로 끄는 것이면 그 값. 문턱이 없고(움직이는 대로 따라온다) 맞바꾸기가 없다 */
  resize: ResizeDrag | null;
  /** 지금까지 받아들인 자리 */
  current: Box;
  /** 얹어 둔 명령(시작 자리면 null). 맞바꿀 짝이 있으면 swapPhotos, 없으면 setItemBox */
  cmd: Command | null;
  /** 지금 미리 보기로 얹혀 있는 값: 짝이 있는 동안은 null(끄는 사진은 시작 자리에 있고 맞바꾸기는 놓은 뒤에 보인다) */
  shown: Command | null;
  /** 시작할 때 보이던 묶음, 그 사진들의 돌리기 전 비율(items 순서), 끄는 사진의 색인: 맞바꿀 짝을 가리는 데 쓴다 */
  block: PhotosBlock;
  ratios: number[];
  index: number;
  moved: boolean;
  /**
   * "밖"(설계 9.2)이면: 나간 순간의 묶음 높이, 포인터를 따라다니는 작은 사진(body에 얹은 요소), 포인터 아래의 놓을 곳. "밖"인 동안 current와 cmd는
   * 나가기 직전의 값으로 남는다(돌아오면 거기서 이어 간다). 놓으면 놓을 곳이 있을 때만 movePhoto 하나다.
   */
  out: { height: number; ghost: HTMLElement | null; drop: MoveDrop | null } | null;
  frame: number | null;
  stop(): void;
};
/**
 * 누른 글 상자 하나의 끌기(글 상자 설계 8장): 옮기기 또는 크기 손잡이(resize). 값은 모두 이야기 px(묶음 안), down·last만 화면(client) px.
 * 사진과 다른 글 상자는 막지 않고 맞춤선만 준다(others). 끄는 동안 사진은 움직이지 않는다. 듣기·붙잡기·그만두기는 사진 끌기와 같은 beginDrag다.
 */
type NoteDrag = {
  kind: 'note';
  pointerId: number;
  blockId: string;
  noteId: string;
  /** 시작할 때 보이던 글 상자(답을 기다리는 값까지 얹은 것): 칸을 다듬는 글·크기와 보낼 것이 없는지 견줄 칸. 문서가 이 칸과 달라지면 끌기를 그만둔다 */
  note: Note;
  /** 시작 칸: note.box에 그려진 높이(글이 길어 늘어났으면 그 높이)를 얹은 것 */
  start: Box;
  /** 맞춤선을 주는 칸: 사진 칸과 다른 글 상자 */
  others: Box[];
  /** 끄는 글 상자를 빼고 그려지는 묶음의 높이(사진 칸, 다른 글 상자): 안내선의 길이는 이것과 끄는 글 상자의 아래 끝 가운데 큰 쪽 */
  base: number;
  /** 높이의 한계: 그 글 상자의 한 줄 높이(lineHeight) */
  minH: number;
  /** 아래 끝의 한계: heightLimit(시작할 때 묶음 높이) */
  maxBottom: number;
  width: number;
  origin: { x: number; y: number };
  down: { x: number; y: number };
  p0: { x: number; y: number };
  last: { x: number; y: number; alt: boolean; shift: boolean };
  /** 크기 손잡이로 끄는 것이면 그 손잡이. 문턱이 없다 */
  resize: Handle | null;
  /** 얹어 둔 updateNote(보낼 것이 없으면 null). 글 상자에는 짝도 "밖"도 없어 미리 보기(shown)도 늘 이것이다 */
  cmd: Command | null;
  shown: Command | null;
  moved: boolean;
  frame: number | null;
  stop(): void;
};
/** 끄는 것 하나: 사진 또는 글 상자 */
type Drag = PhotoDrag | NoteDrag;
/** 안내선 하나의 화면 자리(종이 상자 안 px). key가 같으면 같은 선이다. */
type Line = { key: string; left: number; top: number; width: number; height: number };
const NO_GUIDES: Guides = { x: null, y: null };
const NO_LINES: { x: Line | null; y: Line | null } = { x: null, y: null };

/**
 * 안내선의 화면 자리(설계 9.4): 화면 1px. 세로 선은 묶음의 위에서 아래까지, 가로 선은 왼쪽에서 오른쪽까지.
 * 묶음의 오른쪽·아래 끝에 붙은 선은 묶음 안쪽 1px에 긋는다(종이 밖으로 나가지 않게).
 */
function guideLines(v: MoveView, width: number, s: number): { x: Line | null; y: Line | null } {
  const { origin: o, guides: g } = v;
  const x = g.x === null ? null : {
    key: `${v.blockId}/x${g.x}`,
    left: Math.min(Math.round((o.x + g.x) * s), Math.round((o.x + width) * s) - 1),
    top: Math.round(o.y * s),
    width: 1,
    height: Math.round(v.height * s),
  };
  const y = g.y === null ? null : {
    key: `${v.blockId}/y${g.y}`,
    left: Math.round(o.x * s),
    top: Math.min(Math.round((o.y + g.y) * s), Math.round((o.y + v.height) * s) - 1),
    width: Math.round(width * s),
    height: 1,
  };
  return { x, y };
}

const GHOST_W = 120; // 화면 px: 밖으로 끄는 작은 사진의 폭(설계 9.2)
const GHOST_MAX_H = 2 * GHOST_W; // 화면 px: 1:2보다 긴 세로 사진은 이 높이에서 멈추고 폭이 준다(아주 긴 칸이 화면을 덮지 않게)
const GHOST_AT = 14; // 화면 px: 작은 사진의 왼쪽 위는 포인터에서 이만큼 오른쪽 아래다(놓을 곳의 선과 글을 가리지 않는다)
const GHOST_MS = 160; // 작은 사진이 사진의 크기에서 줄어들며 붙는 시간, 그만두면 제자리로 돌아가는 시간(설계 9.10)
const MOVE_FLY_MS = 280; // 다른 묶음으로 옮긴 사진이 옛 자리에서 새 자리로 나는 시간(--t-slow, 설계 9.10)
// 작은 사진은 종이에서 들어 올린 인화지처럼 조금 기운다(app.css의 .drag-ghost rotate와 같은 값). 제자리의 사진에서 0으로 시작해 이 기울기로 가고,
// 돌아갈 때 다시 0으로
const GHOST_TILT = '-2deg';

/** 작은 사진의 왼쪽 위를 포인터(client px) 옆에 둔다. */
function placeGhost(ghost: HTMLElement, x: number, y: number) {
  ghost.style.left = `${x + GHOST_AT}px`;
  ghost.style.top = `${y + GHOST_AT}px`;
}

/**
 * 밖으로 끄는 작은 사진(설계 9.2): 끄는 사진의 칸(돌리기·확대·글자까지 종이에 그린 그대로)을 옮겨 그려 폭 GHOST_W로 줄이고, 화면 맨 위(body)에
 * 얹는다. 포인터는 지나간다(놓을 곳은 그 아래에서 찾는다). from(사진의 화면 자리)이 있으면 그 자리와 크기에서 GHOST_MS 동안 줄어들며 포인터에
 * 붙는다(설계 9.10). 움직임을 줄이면 자리는 움직이지 않고 나타나기만 한다.
 */
function makeGhost(figure: HTMLElement, cell: { w: number; h: number }, from: DOMRect | null, x: number, y: number): HTMLElement {
  const k = Math.min(GHOST_W / cell.w, GHOST_MAX_H / cell.h);
  const w = Math.round(cell.w * k);
  const h = Math.round(cell.h * k);
  const ghost = document.createElement('div');
  ghost.className = 'drag-ghost';
  ghost.setAttribute('aria-hidden', 'true');
  // story.css의 그림 규칙(.story figure …)이 그대로 듣도록 .story 안에 칸 크기(이야기 px)로 두고 통째로 줄인다
  const picture = document.createElement('div');
  picture.className = 'story drag-ghost-picture';
  Object.assign(picture.style, { width: `${cell.w}px`, height: `${cell.h}px`, transform: `scale(${k})` });
  const copy = figure.cloneNode(true) as HTMLElement;
  copy.className = figure.classList.contains('missing') ? 'missing' : '';
  copy.removeAttribute('title');
  copy.removeAttribute('tabindex');
  copy.removeAttribute('data-item-id'); // 종이의 사진을 찾는 곳들이 이 사본을 잡지 않게
  Object.assign(copy.style, { left: '0px', top: '0px' });
  picture.append(copy);
  ghost.append(picture);
  Object.assign(ghost.style, { width: `${w}px`, height: `${h}px` });
  placeGhost(ghost, x, y);
  document.body.append(ghost);
  if (typeof ghost.animate === 'function') {
    if (reducedMotion() || !from || from.width <= 0 || from.height <= 0) {
      ghost.animate([{ opacity: 0 }, { opacity: 1 }], { duration: reducedMotion() ? 80 : GHOST_MS, easing: 'ease-out' });
    } else {
      const dx = from.left - (x + GHOST_AT);
      const dy = from.top - (y + GHOST_AT);
      ghost.animate(
        [
          { transform: `translate(${dx}px, ${dy}px) scale(${from.width / w}, ${from.height / h})`, rotate: '0deg' },
          { transform: 'none', rotate: GHOST_TILT },
        ],
        { duration: GHOST_MS, easing: EASE_OUT },
      );
    }
  }
  return ghost;
}

/**
 * 작은 사진을 거둔다(이제 끄는 사진이 아니다: is-done). back(제자리의 사진)이 있으면 GHOST_MS 동안 그 자리와 크기로 돌아가고, 닿을 때 제자리의
 * 사진이 흐린 모습(40%)에서 다시 또렷해진다(그만두기, 설계 9.10). 없으면(놓아서 옮겼다, 묶음 안으로 돌아왔다) 짧게 흐려진다. 움직임을 줄이면
 * 80ms 동안 흐려지기만 한다. 움직임이 없거나 끝나지 않아도 남지 않는다.
 */
function dropGhost(ghost: HTMLElement, back: HTMLElement | null) {
  ghost.classList.add('is-done');
  if (typeof ghost.animate !== 'function') {
    ghost.remove();
    return;
  }
  const done = () => ghost.remove();
  const to = back?.getBoundingClientRect();
  let anim: Animation;
  if (back && to && to.width > 0 && to.height > 0 && !reducedMotion()) {
    const at = { left: parseFloat(ghost.style.left), top: parseFloat(ghost.style.top), width: parseFloat(ghost.style.width), height: parseFloat(ghost.style.height) };
    anim = ghost.animate(
      [
        { transform: 'none', rotate: GHOST_TILT },
        { transform: `translate(${to.left - at.left}px, ${to.top - at.top}px) scale(${to.width / at.width}, ${to.height / at.height})`, rotate: '0deg' },
      ],
      { duration: GHOST_MS, easing: EASE_OUT, fill: 'forwards' },
    );
    back.animate?.([{ opacity: 0.4 }, { opacity: 0.4, offset: 0.85 }, { opacity: 1 }], { duration: GHOST_MS, easing: 'linear' });
  } else {
    anim = ghost.animate([{ opacity: 1 }, { opacity: 0 }], { duration: reducedMotion() ? 80 : 120, easing: 'ease-out', fill: 'forwards' });
  }
  anim.onfinish = done;
  anim.oncancel = done;
  window.setTimeout(done, GHOST_MS + 200);
}

const NO_MEMBERS: string[] = [];
const EMPTY_GEO: Geometry = { blocks: {}, items: {}, labels: {}, bundles: {}, notes: {}, total: 0 };

/** 글을 빈 줄에서 문단으로 나눈다. 한 줄 바꿈은 문단 안에 남는다. */
export function splitParagraphs(text: string): string[] {
  return text.trim().split(/\r?\n[ \t]*\r?\n\s*/).map((p) => p.trim()).filter((p) => p !== '');
}

export function toPhotoInputs(refs: AssetRef[], assets: Map<string, AssetInfo>): PhotoInput[] {
  const out: PhotoInput[] = [];
  for (const ref of refs) {
    const a = assets.get(assetKey(ref));
    if (!a || (a.kind !== 'photo' && a.kind !== 'meme') || a.width <= 0 || a.height <= 0) continue;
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

/** 목록의 사진·영상이거나 브라우저 밖의 파일(놓을 곳은 둘 다 받는다). */
const carriesAssets = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes(DRAG_TYPE) || carriesOutside(e);
const carriesVideo = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes(VIDEO_DRAG_TYPE) || outsideIsVideo(e);
const carriedBy = (e: DragEvent): Carried => (carriesVideo(e) ? 'video' : 'photos');
/** 자료 칸의 최근 짤(값은 보관함 id). 사진 끌기나 밖의 파일과 따로 받는다: 편집 화면이 활동 폴더로 복사한 뒤 짤 자리 규칙으로 넣는다. */
const carriesMeme = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes(MEME_DRAG_TYPE);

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
  const bundles: Record<string, { x: number; y: number }> = {};
  const notes: Record<string, Box> = {};
  // offset 값은 transform의 영향을 받지 않으므로 축소 전 이미지 px 그대로다(.paper가 기준 상자).
  for (const s of storyEl.querySelectorAll<HTMLElement>(':scope > section[data-block-id]')) {
    blocks[s.dataset.blockId!] = { x: s.offsetLeft, y: s.offsetTop, w: s.offsetWidth, h: s.offsetHeight };
    const photos = s.querySelector<HTMLElement>(':scope > .photos');
    if (!photos) continue;
    const at = photosOffset(photos);
    bundles[s.dataset.blockId!] = at;
    for (const f of photos.querySelectorAll<HTMLElement>(':scope > figure[data-item-id]')) {
      items[f.dataset.itemId!] = itemOffset(photos, f);
      for (const l of f.querySelectorAll<HTMLElement>(':scope > .label[data-label-id]')) {
        labels[l.dataset.labelId!] = { w: l.offsetWidth, h: l.offsetHeight };
      }
    }
    // 글 상자는 grid 칸 안에 margin으로 놓인다(StoryView): 자리와 폭은 그 style, 높이는 그려진 높이(글이 길면 늘어난다)
    for (const n of photos.querySelectorAll<HTMLElement>(':scope > .note[data-note-id]')) {
      const px = (v: string) => parseFloat(v) || 0;
      notes[n.dataset.noteId!] = {
        x: at.x + px(n.style.marginLeft),
        y: at.y + px(n.style.marginTop),
        w: px(n.style.width),
        h: Math.max(px(n.style.minHeight), n.offsetHeight),
      };
    }
  }
  return { blocks, items, labels, bundles, notes, total: storyEl.offsetHeight };
}

/**
 * 묶음(.photos)의 자리(이야기 px, .paper 기준): offset 값이라 transform의 영향을 받지 않는다. 다만 블록이 움직이는 중(미끄러지기·나타나기의
 * transform)이면 그 블록(section, .photos의 부모)이 .photos의 offsetParent가 된다: 그때는 .photos의 자리가 블록 기준이므로 블록의 자리를 더한다.
 */
function photosOffset(photos: HTMLElement): { x: number; y: number } {
  const section = photos.parentElement;
  const at = section && photos.offsetParent === section ? { x: section.offsetLeft, y: section.offsetTop } : { x: 0, y: 0 };
  return { x: at.x + photos.offsetLeft, y: at.y + photos.offsetTop };
}

/** 사진 칸의 자리(이야기 px, .paper 기준). 묶음의 자리는 photosOffset으로 잰다. */
function itemOffset(photos: HTMLElement, f: HTMLElement): Box {
  const at = photosOffset(photos);
  return { x: at.x + f.offsetLeft, y: at.y + f.offsetTop, w: f.offsetWidth, h: f.offsetHeight };
}

const sameGeo = (a: Geometry, b: Geometry) => JSON.stringify(a) === JSON.stringify(b);

/** 블록들을 모두 덮는 상자(잰 것만). 하나도 없으면 null. */
function unionOf(geo: Geometry, ids: string[]): Box | null {
  const boxes = ids.map((id) => geo.blocks[id]).filter((b): b is Box => b !== undefined);
  if (boxes.length === 0) return null;
  const x = Math.min(...boxes.map((b) => b.x));
  const y = Math.min(...boxes.map((b) => b.y));
  return { x, y, w: Math.max(...boxes.map((b) => b.x + b.w)) - x, h: Math.max(...boxes.map((b) => b.y + b.h)) - y };
}

/**
 * 작업 면의 종이: 저장될 이미지 그대로의 이야기(story.width로 그려 scale만큼 통째로 줄인다),
 * 그 위에 겹친 편집 장치(넣기 자리, 고른 것 테두리, 입력 칸, 글자 손잡이, 자르기 층), 왼쪽 바깥의 블록 손잡이.
 * 편집 장치는 이야기의 높이나 블록의 자리를 바꾸지 않는다.
 */
export function StoryPane(props: {
  story: Story;
  ctx: RenderCtx;
  selected: Selection;
  onSelect(s: Selection): void;
  run(cmd: Command): Promise<unknown>;
  /** 왼쪽에서 고른 사진. 있으면 넣기 자리마다 "고른 사진 N장 넣기"가 생긴다. */
  pendingAssets?: AssetRef[];
  /** 고른 사진을 넣었을 때(끌어 놓기나 "고른 사진 N장 넣기") */
  onPlaced?(): void;
  /** 밖에서 끄는 중인 값. 답이 올 때까지 종이에 얹어 보여 준다. */
  preview?: Command | null;
  /** 도구 띠의 회원 이름 딱지 */
  members?: string[];
  /** 바뀔 때마다 고른 블록 아래(없으면 맨 끝)에 글 쓰기 칸을 연다 */
  writeKey?: number;
  /** 종이를 보여 주는 배율(0.25~1). 저장되는 이미지와는 상관없다. 없으면 1. */
  scale?: number;
  /** key가 바뀔 때마다 이 사진들을 이야기 끝에 넣는다(자료 칸의 "이야기 끝에 넣기"). blank가 있으면 그 빈 사진 자리를 채운다(설계 6.5). */
  insertRequest?: { key: number; refs: AssetRef[]; blank?: string } | null;
  /** 잰 높이와 블록의 자리, 파일 조각의 자리(이미지 px)가 바뀔 때마다 알린다(미니맵). */
  onGeometry?(g: { total: number; blockTops: number[]; pieces: PieceBox[] }): void;
  /** 영상 칸을 넣기 자리(at번째 블록 앞)에 놓았을 때: 그 자리에 넣을 필름 띠를 연다. */
  onOpenVideo?(video: AssetInfo, at: number): void;
  /** 영상을 빈 연속 컷 자리에 놓았을 때: 그 자리를 채울 필름 띠를 연다(설계 6.5). */
  onFillVideo?(video: AssetInfo, blockId: string): void;
  /**
   * 브라우저 밖의 파일을 놓았을 때: 편집 화면이 먼저 연 폴더에 복사하고, 받은 자료로 place를 부른다.
   * place는 목록의 사진·영상을 그 자리에 놓았을 때와 같은 일을 한다.
   */
  onDropFiles?(drop: OutsideDrop, place: (copied: AssetInfo[]) => void): void;
  /** 연속 컷 블록의 `컷 바꾸기` */
  onChangeCuts?(block: SequenceBlock, video: AssetInfo): void;
  /** 움짤 블록의 `구간 바꾸기` */
  onChangeGif?(block: GifBlock, video: AssetInfo): void;
  /** 움짤 블록의 속도 단추: 같은 구간으로 다시 만들어 바꾼다 */
  onGifSpeed?(block: GifBlock, speed: 1 | 0.5): void;
  /** 속도를 바꿔 다시 만드는 중인 움짤 블록(id) */
  remakingGifs?: ReadonlySet<string>;
  /** 다시 만들지 못한 움짤 블록(id)과 그 문장 */
  gifErrors?: ReadonlyMap<string, string>;
  /** 이 블록을 고른 채 도구 띠가 열리면 `제목` 판도 연다 */
  openTitleFor?: string | null;
  /** 바뀔 때마다 이 블록이 화면 밖이면 그리로 굴린다(필름 띠에서 넣은 블록) */
  reveal?: string | null;
  /** 이 칸이 살아 있는 동안 current에 flushPending을 넣고 떠날 때 null로 둔다(되돌리기 전에 기다리는 값을 보낸다). */
  flush?: { current: (() => Promise<void>) | null };
  /** 바꿀 사진을 왼쪽 자료 칸에서 고르는 중이다(설계 9.7). 없으면 고르는 중이 아니다. Esc의 차례는 이 칸의 키 듣기가 정한다. */
  replacing?: boolean;
  /** 고르는 중에 Esc를 눌렀다: 기다림만 그만둔다 */
  onCancelReplace?(): void;
  /** 도구 띠의 `바꾸기` */
  onReplace?(): void;
  /** 빈 이야기의 `틀로 시작하기` */
  onStartTemplate?(): void;
  /** 넣기 단추가 드러난 사이 자리(index번째 블록 앞, insertPhotos의 at)가 바뀔 때마다 알린다. 없으면 null(짤의 "지금 자리"). */
  onOpenSlot?(index: number | null): void;
  /**
   * 최근 짤(MEME_DRAG_TYPE, 값은 보관함 id)을 놓았을 때: 사이 자리면 slot(insertPhotos의 at), 짤만 든 한 줄 묶음이면 blockId(그 줄에 더한다).
   * 없으면 짤 끌기를 받지 않는다.
   */
  onDropMeme?(id: string, where: { blockId: string | null; slot: number | null }): void;
}): React.JSX.Element {
  const { story, ctx, run, onSelect } = props;
  const root = useRef<HTMLDivElement>(null);
  const paper = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  const [geo, setGeo] = useState<Geometry>(EMPTY_GEO);
  const [drop, setDrop] = useState<DropTarget | null>(null);
  /** 종이 위로 끌고 있는 것의 종류(drop이 있는 동안만 뜻이 있다): 그것을 받는 빈 자리가 밝아진다(설계 6.5) */
  const [carried, setCarried] = useState<Carried | null>(null);
  const [entry, setEntry] = useState<Entry | null>(null);
  const [railTarget, setRailTarget] = useState<number | null>(null);
  const [near, setNear] = useState<number | null>(null);
  // 드러난 넣기 자리를 편집 화면에 알린다(짤이 들어갈 자리). 칸이 사라지면 없음으로 돌린다.
  const onOpenSlot = props.onOpenSlot;
  useEffect(() => {
    onOpenSlot?.(near);
    return () => onOpenSlot?.(null);
  }, [near, onOpenSlot]);
  const [dragPreview, setDragPreview] = useState<Command | null>(null);
  const [live, setLiveState] = useState(false); // 손으로 끄는 중: 종이의 글자와 사진이 늦지 않고 바로 따라온다
  /** live를 바로 읽는 값(글자·자르기 끌기가 살아 있는가): 늦게 시작한 값(commitAfterPending)이 지금 끄는 것의 미리 보기를 덮지 않게 */
  const liveNow = useRef(false);
  const setLive = useCallback((on: boolean) => {
    liveNow.current = on;
    setLiveState(on);
  }, []);
  const [cropping, setCropping] = useState<string | null>(null); // 자르는 사진의 itemId
  // 동그라미 얼굴 카드의 "이름 넣기"로 고른 사진(`블록 id/사진 id`): 도구 띠가 그 사진의 이름 판을 연다
  const [nameFor, setNameFor] = useState<string | null>(null);
  // 고른 것이 다른 것으로 바뀌면 거둔다(같은 사진을 나중에 다시 골라도 판이 저절로 열리지 않게). 고르기가 아직 오지 않은 동안은 둔다
  const selectedKey = props.selected?.itemId !== undefined ? `${props.selected.blockId}/${props.selected.itemId}` : null;
  const lastSelectedKey = useRef(selectedKey);
  useEffect(() => {
    const changed = lastSelectedKey.current !== selectedKey;
    lastSelectedKey.current = selectedKey;
    if (changed && nameFor !== null && selectedKey !== nameFor) setNameFor(null);
  }, [selectedKey, nameFor]);
  const [wheeling, setWheeling] = useState(false); // 자르기에서 휠이 도는 중: 그림이 바로 따라온다
  const focusSlider = useRef(false); // 키로 자르기에 들어왔다: 그려지면 초점을 밀대로
  const barFocus = useRef(false); // 초점이 도구 띠 안에 있다(나갈 때 초점을 `자르기`로 돌려줄지)
  const settle = useRef<{ before: Set<string>; also: string | null; items: Set<string> } | null>(null);
  /** 미리 보기로 얹어 두고 아직 보내지 않은 값 하나. holdPreview가 두고 flushPending이 보낸다. */
  const nudge = useRef<{ cmd: Command; timer: ReturnType<typeof setTimeout> } | null>(null);
  /** 키로 사진을 옮기는 한 묶음(0.4초 안의 키들)의 시작: 그때의 칸과 크기·아래 끝의 한계. 손잡이의 시작 값과 같은 규칙이다. */
  const keyBurst = useRef<{ blockId: string; itemId: string; start: Box; min: { w: number; h: number }; maxBottom: number } | null>(null);
  /** 읽어 주는 알림 줄의 글(설계 9.9) */
  const [announce, setAnnounce] = useState('');
  const lastStop = useRef<string | null>(null); // 지난 키가 막힌 까닭의 글(누르고 있는 키가 되풀이해 말하지 않게)
  const sayTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  /** 알림 줄을 비웠다가 다음 틈에 채운다: 같은 글이 다시 와도 읽어 주는 쪽이 새 알림으로 안다. */
  const say = useCallback((text: string) => {
    clearTimeout(sayTimer.current);
    setAnnounce('');
    sayTimer.current = setTimeout(() => setAnnounce(text), SAY_DELAY_MS);
  }, []);
  /** 묶음 안에서 끄는 사진이나 글 상자: 화면에 그릴 것(4px을 넘어 움직인 뒤에만)과 끌기의 값 */
  const [moving, setMoving] = useState<MoveView | null>(null);
  const photoDrag = useRef<Drag | null>(null);
  /** Alt를 누른 채 끌기를 마쳤으면 그 Alt를 뗄 때까지 Alt의 기본 동작(브라우저 메뉴로 초점)을 막는다. 거두는 함수. */
  const altGuard = useRef<(() => void) | null>(null);
  /** 그만둔 끌기 뒤의 click 하나를 삼키는 듣기를 거두는 함수 */
  const clickGuard = useRef<(() => void) | null>(null);
  /**
   * 다른 묶음·새 묶음으로 보낸 사진(sendMove): 답으로 온 문서에서 그 사진을 고르고, 옛 화면 자리(from)에서 새 자리로 날려 앉힌다.
   * picked는 보낸 뒤 고른 것(보낼 때의 것, 또는 그 사진), changed는 답을 기다리는 사이 다른 것으로 바뀌었는지다(그러면 답이 와도 고르지 않는다).
   */
  const moved = useRef<{ blockId: string; itemId: string; from: DOMRect | null; src: string; picked: Selection; changed: boolean } | null>(null);
  /**
   * 끌기의 듣기는 누를 때의 그리기에서 온 함수들을 끝까지 부른다. 그사이 문서가 바뀔 수 있는 값(놓을 곳, 보내기)은 늘 지금 그리기의 것을 쓴다:
   * 앞의 끌기가 보낸 값의 답으로 블록이 늘거나 줄어도 경계 번호가 어긋나지 않게.
   */
  const dragNow = useRef({ story, target: pointTarget, sendMove });
  dragNow.current = { story, target: pointTarget, sendMove };

  const scale = props.scale ?? 1;
  const scaleNow = useRef(scale);
  scaleNow.current = scale;

  // 끄는 중인 값은 문서 위에 얹어 그린다. 답이 오면 걷어 내므로 종이는 다시 문서 그대로다.
  const display = useMemo(() => withPreview(story, dragPreview ?? props.preview), [story, dragPreview, props.preview]);

  // 예전 문서에 남은 로고 블록(맨 끝)은 그리지 않고 고를 수도 없다(로고는 뺐다). 옮기거나 고를 수 있는 블록은 그 앞까지.
  const editable = useMemo(() => story.blocks.filter((b) => b.type !== 'logo'), [story]);
  const blockTops = editable.map((b) => geo.blocks[b.id]?.y ?? 0);
  const endY = geo.total;
  /** 경계 i(i번째 블록 앞)의 이미지 y: 사이에 틈(움짤 위·아래)이 있으면 틈의 가운데. */
  const boundaryY = (i: number) => {
    const next = i < editable.length ? blockTops[i]! : endY;
    const prev = i > 0 ? geo.blocks[editable[i - 1]!.id] : undefined;
    return prev ? (prev.y + prev.h + next) / 2 : next;
  };

  // ---------- 움짤이 있으면 종이가 조각(저장되는 파일 하나)으로 갈라진다 ----------
  const split = display.blocks.some((b) => b.type === 'gif');
  const unsaved = useMemo(() => unsavedIn(ctx), [ctx]);
  const pieces = useMemo(() => piecesOf(display.blocks, unsaved), [display, unsaved]);
  const sheets: Sheet[] = [];
  const gaps: { key: string; y: number }[] = [];
  if (split) {
    const firstOf = new Map(pieces.map((p) => [p.blockIds[0]!, p]));
    const placed = display.blocks.filter((b) => geo.blocks[b.id] !== undefined);
    for (const b of placed) {
      const p = firstOf.get(b.id);
      const ids = p?.blockIds ?? (b.type === 'gif' ? [b.id] : null);
      const box = ids && unionOf(geo, ids);
      if (!ids || !box) continue;
      // 이미지 조각은 종이 폭 전체, 움짤은 제 틀의 폭
      const kind = p?.kind ?? 'gif';
      sheets.push({ key: b.id, kind, number: p?.number ?? null, blockIds: ids, box: kind === 'image' ? { ...box, x: 0, w: story.width } : box });
    }
    placed.forEach((b, i) => {
      const next = placed[i + 1];
      if (!next || (b.type !== 'gif' && next.type !== 'gif')) return;
      const above = geo.blocks[b.id]!;
      gaps.push({ key: `${b.id}/${next.id}`, y: (above.y + above.h + geo.blocks[next.id]!.y) / 2 });
    });
  }
  const tags: PieceTag[] = sheets.map((sh) => {
    const block = sh.kind === 'gif' ? display.blocks.find((b): b is GifBlock => b.id === sh.blockIds[0] && b.type === 'gif') : undefined;
    return { key: sh.key, top: sh.box.y, kind: sh.kind, number: sh.number, size: block && sh.number !== null ? formatBytes(block.bytes) : undefined };
  });
  const pieceBoxes: PieceBox[] = sheets.flatMap((sh) => (sh.number === null ? [] : [{ kind: sh.kind, number: sh.number, blockIds: sh.blockIds, top: sh.box.y, height: sh.box.h }]));

  const found = findSelection(story, props.selected);
  const selected = found ? props.selected : null;
  const selectedIndex = selected ? editable.findIndex((b) => b.id === selected.blockId) : -1;

  // 고른 사진: 문서의 사진(끌기의 시작점)과 지금 보이는 사진(손잡이 자리, 얹어 둔 값까지)
  const docItem = found?.item;
  const docBlock = found?.block.type === 'photos' ? (found.block as PhotosBlock) : undefined;
  const shownItem = docItem ? findSelection(display, { blockId: selected!.blockId, itemId: docItem.id })?.item : undefined;
  const itemBox = docItem ? geo.items[docItem.id] : undefined;
  /** 고른 글 상자의 잰 칸(종이 위 이야기 px, 그려진 높이): 손잡이 자리 */
  const noteBox = found?.note ? geo.notes[found.note.id] : undefined;
  /** 사진을 그리는 자리: 얼굴 카드는 동그라미 정사각, 흰 테두리는 안쪽. 자르기 층과 자르기 셈이 이 자리를 쓴다. */
  const cropArea = docBlock && docItem && itemBox ? pictureArea(looksOf(docBlock)[docBlock.items.findIndex((i) => i.id === docItem.id)] ?? 'plain', itemBox, story.width) : undefined;
  /** 자르기 상태: 자르기로 들어간 사진이 (글자가 아니라) 사진째 골라져 있는 동안. */
  const cropOn = cropping !== null && docBlock !== undefined && docItem?.id === cropping && selected?.labelId === undefined;
  /** 자르기의 셈에 쓰는 값. 키·휠·띠가 늘 지금 값을 읽도록 ref에 둔다. */
  const cropState = useRef<{ blockId: string; itemId: string; doc: CropValue; shown: CropValue; w: number; h: number; aspect: number; turn?: Turn } | null>(null);
  cropState.current = cropOn && docBlock && docItem && cropArea
    ? {
        blockId: docBlock.id,
        itemId: docItem.id,
        doc: { zoom: zoomOf(docItem), focus: docItem.focus },
        shown: { zoom: zoomOf(shownItem ?? docItem), focus: (shownItem ?? docItem).focus },
        w: cropArea.w,
        h: cropArea.h,
        aspect: assetAspect(docItem.src, ctx.assets),
        turn: docItem.turn,
      }
    : null;

  /**
   * 블록이 작업 면의 빈 곳에서 보이지 않으면(조금이라도 잘리거나, 아래에 띄운 배율 띠에 블록이나 그 ⊕가 가리면) 그리로 굴린다:
   * 들어가면 빈 곳의 가운데, 길면 위에 맞춘다.
   */
  function bringIntoStage(blockId: string) {
    const section = paper.current?.querySelector<HTMLElement>(`section[data-block-id="${CSS.escape(blockId)}"]`);
    const stageEl = root.current?.closest<HTMLElement>('.stage');
    const stageBox = stageEl?.getBoundingClientRect();
    const box = section?.getBoundingClientRect();
    if (!stageEl || !stageBox || !box || box.height <= 0) return;
    const zoomBox = stageEl.parentElement?.querySelector<HTMLElement>(':scope > .zoom-bar')?.getBoundingClientRect();
    const covered = zoomBox && zoomBox.height > 0 && zoomBox.top < stageBox.bottom;
    const free = { top: stageBox.top, bottom: covered ? Math.min(stageBox.bottom, zoomBox.top - 8) : stageBox.bottom };
    if (box.top >= free.top && box.bottom + (covered ? FREE_MARGIN : 0) <= free.bottom) return;
    // 작업 면만 굴린다(scrollIntoView는 잘라 그리는 종이 틀까지 굴려 종이와 장치가 어긋난다).
    const height = free.bottom - free.top;
    const to = box.height > height ? box.top - free.top - 16 : box.top + box.height / 2 - (free.top + height / 2);
    stageEl.scrollTop += to;
  }

  // ---------- 높이 재기 ----------
  const remeasure = useCallback(() => {
    if (!paper.current) return;
    const next = measure(paper.current);
    setGeo((prev) => (sameGeo(prev, next) ? prev : next));
  }, []);

  // 틈의 크기는 배율에 따라 이미지 px로 바뀐다: 배율이 바뀌어도 다시 잰다.
  useLayoutEffect(remeasure, [display, ctx, remeasure, scale]);

  useEffect(() => {
    const storyEl = paper.current?.querySelector('.story');
    if (!storyEl || typeof ResizeObserver === 'undefined') return;
    // 그림이나 글꼴이 늦게 읽혀 높이가 바뀌면 다시 잰다.
    const ro = new ResizeObserver(remeasure);
    ro.observe(storyEl);
    return () => ro.disconnect();
  }, [remeasure]);

  // ---------- 잰 자리를 밖(미니맵)에 알린다 ----------
  const tellGeometry = useRef(props.onGeometry);
  tellGeometry.current = props.onGeometry;
  const topsKey = blockTops.join(',');
  const piecesKey = JSON.stringify(pieceBoxes);
  // 사진을 끄는 동안에는 알리지 않고 놓은 뒤(또는 그만둔 뒤) 한 번 알린다: 미니맵은 문서를 그리므로 끄는 동안의 미리 보기는 비치지 않는다
  // (자유 배치 설계 10절). 묶음이 자라는 프레임마다 바깥까지 다시 그리면 프레임마다 그리기가 세 번이 되고, 다음 포인터 값이 늘
  // 기다리고 있어 React가 끝없는 갱신으로 보고 멈춘다(블록 60개 이야기에서 본 "Maximum update depth exceeded").
  const geometryHeld = moving !== null;
  useEffect(() => {
    if (geometryHeld) return;
    tellGeometry.current?.({ total: geo.total, blockTops, pieces: pieceBoxes });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [geo.total, topsKey, piecesKey, geometryHeld]);

  /**
   * 갈라진 종이가 한 장으로 돌아갈 때: 잠깐 갈라진 모양(투명한 종이 틀, 투명한 이야기)으로 두고, 옛 이미지 조각마다 임시 종이를
   * 옛 자리에서 새 자리로 옮겨 틈을 닫는다. 끝나면 임시 종이를 치우고 한 장의 종이로 돌아간다.
   */
  // 지금 도는 다시 붙기의 끝맺음(임시 종이 치우기와 그 타이머). 다음 다시 붙기와 화면을 닫을 때 먼저 거둔다.
  const joining = useRef<{ timer: number; temps: HTMLElement[] } | null>(null);
  const dropJoining = () => {
    const j = joining.current;
    if (!j) return;
    window.clearTimeout(j.timer);
    j.temps.forEach((el) => el.remove());
    joining.current = null;
  };
  useEffect(() => dropJoining, []);

  function rejoin(images: { blockIds: string[]; box: Box }[]) {
    const box = root.current?.querySelector<HTMLElement>('.paper-box');
    const paperEl = paper.current;
    if (!box || !paperEl || typeof box.animate !== 'function') return;
    dropJoining(); // 앞선 다시 붙기가 아직 돌면 그 임시 종이를 치우고, 그 타이머가 이번 모양을 일찍 거두지 않게 한다
    const temps: HTMLElement[] = [];
    for (const sh of images) {
      const now = unionOf(geo, sh.blockIds);
      if (!now) continue;
      const el = document.createElement('div');
      el.className = 'paper-sheet is-image is-joining';
      el.setAttribute('aria-hidden', 'true');
      el.dataset.kind = 'image';
      el.dataset.blocks = sh.blockIds.join(' ');
      Object.assign(el.style, { left: '0px', width: `${story.width * scale}px`, top: `${now.y * scale}px`, height: `${now.h * scale}px` });
      box.prepend(el);
      el.animate(
        [{ top: `${sh.box.y * scale}px`, height: `${sh.box.h * scale}px` }, { top: `${now.y * scale}px`, height: `${now.h * scale}px` }],
        { duration: SPLIT_MS, easing: EASE_OUT },
      );
      temps.push(el);
    }
    if (temps.length < 2) {
      temps.forEach((el) => el.remove());
      return;
    }
    box.classList.add('is-split');
    paperEl.classList.add('pieces');
    const timer = window.setTimeout(() => {
      temps.forEach((el) => el.remove());
      joining.current = null;
      // 그 사이 다시 갈라졌으면(움짤을 되돌렸으면) React가 정한 모양을 그대로 둔다
      if (!lastSheets.current.split) {
        box.classList.remove('is-split');
        paperEl.classList.remove('pieces');
      }
    }, SPLIT_MS);
    joining.current = { timer, temps };
  }

  // ---------- 자리가 바뀐 블록과 사진은 옛 자리에서 새 자리로 미끄러진다(배치 바꾸기, 옮기기, 지우기) ----------
  const lastGeo = useRef<Geometry>(EMPTY_GEO);
  const lastScale = useRef(scale);
  // 지난번 자리의 이미지 조각들(마지막 움짤을 지우면 이것들이 다시 붙는 모습을 그린다)
  const lastSheets = useRef<{ split: boolean; images: { blockIds: string[]; box: Box }[] }>({ split: false, images: [] });
  useLayoutEffect(() => {
    const before = lastGeo.current;
    lastGeo.current = geo;
    const zoomed = lastScale.current !== scale;
    lastScale.current = scale;
    const was = lastSheets.current;
    lastSheets.current = { split, images: sheets.filter((sh) => sh.kind === 'image').map((sh) => ({ blockIds: sh.blockIds, box: sh.box })) };
    // 사진을 끄는 동안에는 미끄러지지 않는다: 사진과 묶음의 높이, 아래 블록이 바로 따라온다(자유 배치 설계 9.10)
    if (before === EMPTY_GEO || !paper.current || reducedMotion() || photoDrag.current?.moved) return;
    // 마지막 움짤을 지웠다: 종이는 한 장이 되지만, 그 전에 옛 조각들이 틈을 닫으며 다시 붙는다.
    if (!zoomed && was.split && !split) rejoin(was.images);
    // 종이 조각: 옛 블록 자리를 덮던 모양에서 지금 모양으로(움짤을 넣으면 갈라져 벌어지고, 지우면 다시 붙는다).
    // 배율을 바꾼 것은 움직이지 않는다(틈의 크기만 바뀌었다).
    if (!zoomed) {
      // 다시 붙기의 임시 종이(.is-joining)는 제 움직임이 있다: 여기서 또 움직이지 않는다.
      for (const el of root.current?.querySelectorAll<HTMLElement>('.paper-sheet:not(.is-joining)') ?? []) {
        const ids = (el.dataset.blocks ?? '').split(' ');
        const was = unionOf(before, ids);
        const now = unionOf(geo, ids);
        if (!now) continue;
        if (!was) {
          el.animate?.([{ opacity: 0, transform: 'scale(0.96)' }, { opacity: 1, transform: 'none' }], { duration: SPLIT_MS, easing: EASE_OUT });
          continue;
        }
        if (Math.abs(was.y - now.y) < 0.5 && Math.abs(was.h - now.h) < 0.5) continue;
        el.animate?.(
          [{ top: `${was.y * scale}px`, height: `${was.h * scale}px` }, { top: `${now.y * scale}px`, height: `${now.h * scale}px` }],
          { duration: SPLIT_MS, easing: EASE_OUT },
        );
      }
      // 새 움짤은 벌어진 틈 사이에서 0.96배부터 커지며 나타난다
      for (const section of paper.current.querySelectorAll<HTMLElement>('.story > section[data-block-type="gif"]')) {
        if (before.blocks[section.dataset.blockId!]) continue;
        section.animate?.([{ opacity: 0, transform: 'scale(0.96)' }, { opacity: 1, transform: 'none' }], { duration: SPLIT_MS, easing: EASE_OUT });
      }
    }
    for (const section of paper.current.querySelectorAll<HTMLElement>('.story > section[data-block-id]')) {
      const id = section.dataset.blockId!;
      const was = before.blocks[id];
      const now = geo.blocks[id];
      if (!was || !now) continue;
      slideFrom(section, 0, was.y - now.y, 1, 1, 240);
      for (const figure of section.querySelectorAll<HTMLElement>(':scope > .photos > figure[data-item-id]')) {
        const a = before.items[figure.dataset.itemId!];
        const b = geo.items[figure.dataset.itemId!];
        if (!a || !b || b.w <= 0 || b.h <= 0) continue;
        // 묶음이 함께 움직인 만큼은 빼고, 묶음 안에서 달라진 자리와 크기만
        slideFrom(figure, (a.x - was.x) - (b.x - now.x), (a.y - was.y) - (b.y - now.y), a.w / b.w, a.h / b.h);
      }
    }
  }, [geo]);

  // ---------- 사진을 넣었을 때: 자료 칸의 사진이 종이 위 제자리로 날아와 앉고, 새 묶음이 자리를 잡는다 ----------
  useLayoutEffect(() => {
    const pending = settle.current;
    if (!pending || !paper.current) return;
    const fresh = story.blocks.filter((b) => !pending.before.has(b.id) || b.id === pending.also);
    if (fresh.length === 0) return;
    // 새 블록의 자리를 재서 종이가 그만큼 자란 뒤에 한다(그 전에는 갈 곳이 아직 없다).
    if (!geo.blocks[fresh[0]!.id]) return;
    settle.current = null;
    // 종이 높이가 천천히 자라는 동안에는 끝까지 굴릴 수 없다: 이번만 바로 자라게 한다.
    const sheet = root.current?.querySelector<HTMLElement>('.paper-box');
    if (sheet) {
      sheet.style.transition = 'none';
      void sheet.offsetHeight;
      requestAnimationFrame(() => { sheet.style.transition = ''; });
    }
    // 새 묶음이 화면 밖(긴 이야기의 끝)에 생겼으면 먼저 그리로 간다: 날아가는 사진이 닿을 자리가 보여야 한다.
    bringIntoStage(fresh[0]!.id);
    if (reducedMotion()) return;
    let flights = 0;
    for (const b of fresh) {
      const el = paper.current.querySelector<HTMLElement>(`section[data-block-id="${CSS.escape(b.id)}"]`);
      if (!el) continue;
      const landing: { figure: HTMLElement; wait: number }[] = [];
      if (b.type === 'photos') {
        for (const it of b.items) {
          if (pending.items.has(it.id)) continue; // 이미 있던 사진
          const figure = el.querySelector<HTMLElement>(`figure[data-item-id="${CSS.escape(it.id)}"]`);
          const key = assetKey(ctx.assets.get(assetKey(it.src))?.ref ?? it.src);
          const tile = document.querySelector<HTMLElement>(`[data-asset-key="${CSS.escape(key)}"]`);
          const img = tile?.querySelector('img');
          if (!figure || !tile || !img) continue;
          const wait = flyPhoto(tile.getBoundingClientRect(), figure.getBoundingClientRect(), img.currentSrc || img.src, flights * 55);
          if (wait > 0) {
            flights++;
            landing.push({ figure, wait });
          }
        }
      }
      if (landing.length > 0) {
        // 날아온 사진이 닿을 때까지 제자리는 비워 두었다가, 닿는 순간 드러낸다.
        for (const { figure, wait } of landing) {
          figure.animate?.([{ opacity: 0 }, { opacity: 0, offset: 0.92 }, { opacity: 1 }], { duration: wait + 40, easing: 'linear' });
        }
        continue;
      }
      el.animate?.(
        [{ opacity: 0, transform: 'scale(0.96)' }, { opacity: 1, transform: 'none' }],
        { duration: SETTLE_MS, easing: EASE_OUT },
      );
    }
  }, [story, ctx.assets, geo]);

  // ---------- 다른 묶음으로 옮긴 사진(설계 9.10, 17절 9): 답으로 온 문서에서 그 사진이 든 묶음을 고르고, 옛 자리에서 새 자리로 날아와 앉는다 ----------
  // 위의 자리 잡기(새 묶음이면 그리로 굴린다) 뒤에 잰다. 자리 미끄러짐은 .photos가 넘치는 것을 자르므로 묶음 밖에서 오는 길을 그리지 못한다.
  // 답을 기다리는 사이(사진이 아직 떠나는 묶음에 있는 동안) 고른 것이 바뀌면 적어 둔다: 다른 것을 골랐거나 풀었으면 답이 와도 그대로 둔다.
  // 옮긴 사진 자신을 고른 것은 바뀐 것이 아니다(끌기는 고르지 않고, 놓은 뒤의 click이 그 사진을 고른다)
  useLayoutEffect(() => {
    const m = moved.current;
    if (!m || m.changed) return;
    const from = story.blocks.find((b) => b.id === m.blockId);
    if (from?.type !== 'photos' || !from.items.some((it) => it.id === m.itemId)) return; // 답이 왔다: 옛 고른 것은 앱이 푼다
    const sel = props.selected;
    if (sel?.blockId === m.blockId && sel.itemId === m.itemId) m.picked = sel;
    else if (!sameSelection(sel, m.picked)) m.changed = true;
  }, [props.selected, story]);
  useLayoutEffect(() => {
    const m = moved.current;
    if (!m || !paper.current) return;
    const block = story.blocks.find((b) => b.type === 'photos' && b.items.some((it) => it.id === m.itemId));
    // 아직 답이 오지 않았다(사진이 떠나는 묶음에 있다), 또는 새 묶음의 자리를 아직 재지 않았다
    if (!block || block.id === m.blockId || !geo.blocks[block.id]) return;
    moved.current = null;
    // 앱은 같은 그리기의 효과에서 새 문서에 없는 옛 고른 것을 풀지만, 함수로 풀어 이 고르기를 지우지 않는다(App.tsx의 "고른 것이 문서에서 사라지면")
    if (!m.changed) onSelect({ blockId: block.id, itemId: m.itemId });
    const section = paper.current.querySelector<HTMLElement>(`section[data-block-id="${CSS.escape(block.id)}"]`);
    const photos = section?.querySelector<HTMLElement>(':scope > .photos');
    const figure = photos?.querySelector<HTMLElement>(`:scope > figure[data-item-id="${CSS.escape(m.itemId)}"]`);
    if (!section || !photos || !figure || !m.from || reducedMotion()) return;
    // 닿을 자리는 배치(offset, 변형을 타지 않는다)로 잰다: 블록들은 막 미끄러지는 중일 수 있다(놓을 때 걷은 높이, 이 답으로 바뀐 높이,
    // 새 묶음의 나타나기). 그 변형이 실린 지금 화면 자리가 아니라, 움직임이 끝난 뒤 사진이 놓일 자리로 날아간다(measure와 같은 셈)
    const box = paper.current.getBoundingClientRect();
    const k = scaleNow.current > 0 ? scaleNow.current : 1;
    const at = itemOffset(photos, figure);
    const wait = flyPhoto(m.from, { left: box.left + at.x * k, top: box.top + at.y * k, width: at.w * k, height: at.h * k }, m.src, 0, MOVE_FLY_MS);
    // 날아온 사진이 닿을 때까지 제자리는 비워 두었다가, 닿는 순간 드러낸다(사진 넣기와 같다)
    if (wait > 0) figure.animate?.([{ opacity: 0 }, { opacity: 0, offset: 0.92 }, { opacity: 1 }], { duration: wait + 40, easing: 'linear' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [story, geo]);

  // ---------- 복제한 블록(설계 9.6): 답으로 온 문서에서 원본 바로 아래의 새 블록을 고른다 ----------
  // 보낼 때 고른 것이 그대로일 때만 고른다(그 사이 다른 것을 골랐으면 그대로 둔다). 묶음 띠의 `복제`만 이것을 지난다.
  const duplicated = useRef<{ blockId: string; before: Set<string>; picked: Selection } | null>(null);
  useLayoutEffect(() => {
    const d = duplicated.current;
    if (!d) return;
    const i = story.blocks.findIndex((b) => b.id === d.blockId);
    const copy = i >= 0 ? story.blocks[i + 1] : undefined;
    if (!copy || d.before.has(copy.id)) return; // 답이 아직 오지 않았다
    duplicated.current = null;
    if (sameSelection(props.selected, d.picked)) onSelect({ blockId: copy.id });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [story]);
  function sendFromBar(cmd: Command): Promise<unknown> {
    if (cmd.type !== 'duplicateBlock') return send(cmd);
    const mine = { blockId: cmd.blockId, before: new Set(story.blocks.map((b) => b.id)), picked: props.selected };
    duplicated.current = mine;
    return sendTracked(cmd, duplicated, mine);
  }

  /** cmd를 보내고, 실패하면(run이 false이거나 거절) 답을 기다리던 표시(slot의 mine)를 잊는다. */
  function sendTracked<T>(cmd: Command, slot: { current: T | null }, mine: T): Promise<unknown> {
    return send(cmd).then((ok) => {
      if (ok === false && slot.current === mine) slot.current = null;
      return ok;
    }, (e: unknown) => {
      if (slot.current === mine) slot.current = null;
      throw e;
    });
  }

  // ---------- 넣은 글 상자(글 상자 설계 8장): 답으로 온 문서에서 넣기 전에 없던 글 상자를 고른다 ----------
  // 복제와 같은 규칙: 보낼 때 고른 것이 그대로일 때만 고른다.
  const addedNote = useRef<{ blockId: string; before: Set<string>; picked: Selection } | null>(null);
  useLayoutEffect(() => {
    const a = addedNote.current;
    if (!a) return;
    const block = story.blocks.find((b) => b.id === a.blockId);
    const fresh = block?.type === 'photos' ? block.notes?.find((n) => !a.before.has(n.id)) : undefined;
    if (!fresh) return; // 답이 아직 오지 않았다
    addedNote.current = null;
    if (sameSelection(props.selected, a.picked)) onSelect({ blockId: a.blockId, noteId: fresh.id });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [story]);

  /**
   * 사진 하나를 다른 사진 묶음(to.kind 'block') 또는 경계의 새 묶음('slot')으로 보낸다: movePhoto 하나(설계 6.6). aspect는 돌리기 전 비율
   * (assetAspect). from(옛 화면 자리)은 답이 온 뒤 날아오는 사본의 출발점이다(돌린 사진은 날리지 않는다: 사본은 돌리지 않은 그림이다).
   * 새 묶음이면 사진 넣기처럼 settle 기록을 남겨 화면 밖이면 그리로 굴리고 자리를 잡게 한다. 거절되거나 문서가 오지 않으면 둘 다 잊는다.
   * 놓을 곳은 부르는 쪽이 dropFor로 이미 걸렀다(명령이 거절할 곳은 오지 않는다).
   */
  function sendMove(blockId: string, itemId: string, to: MoveTarget, from: DOMRect | null): Promise<boolean> {
    const block = story.blocks.find((b) => b.id === blockId);
    const item = block?.type === 'photos' ? block.items.find((it) => it.id === itemId) : undefined;
    if (!item) return Promise.resolve(false);
    const record: typeof settle.current = to.kind === 'slot'
      ? {
          before: new Set(story.blocks.map((b) => b.id)),
          also: null,
          items: new Set(story.blocks.flatMap((b) => (b.type === 'photos' ? b.items.map((i) => i.id) : []))),
        }
      : null;
    if (record) settle.current = record;
    const follow = { blockId, itemId, from: item.turn === undefined ? from : null, src: ctx.urlFor(item.src), picked: props.selected, changed: false };
    moved.current = follow;
    const forget = () => {
      if (moved.current === follow) moved.current = null;
      if (record && settle.current === record) settle.current = null;
    };
    return send({
      type: 'movePhoto', blockId, itemId,
      to: to.kind === 'block' ? { blockId: to.blockId } : { at: to.index },
      aspect: assetAspect(item.src, ctx.assets),
    }).then((ok) => {
      if (ok === false) forget();
      else setTimeout(forget, SETTLE_FORGET_MS);
      return ok !== false;
    });
  }

  // ---------- 밖(필름 띠)에서 넣은 블록: 자리를 잰 뒤 한 번 그리로 굴린다 ----------
  const revealed = useRef<string | null>(null);
  useLayoutEffect(() => {
    const id = props.reveal;
    if (!id || revealed.current === id || !geo.blocks[id]) return;
    revealed.current = id;
    bringIntoStage(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.reveal, geo]);

  // ---------- 명령 ----------
  const runRef = useRef(run);
  runRef.current = run;

  /** 보냈지만 답이 아직 오지 않은 값(모아 두었다 보낸 값과 끌기·단추로 보낸 값). 실패하면(run이 false) 거절된다. 뒤에 오는 것은 모두 이것을 기다린다. */
  const inflight = useRef<Promise<void> | null>(null);
  /** 가는 중인 자르기 명령이 남길 확대(답이 오면 문서의 확대가 된다). 그 뒤에 만드는 자르기 명령은 이것과 견준다. */
  const sentZoom = useRef<{ itemId: string; zoom: number } | null>(null);

  /**
   * start를 가는 중인 값 뒤에(없으면 바로) 보내고, 답이 올 때까지 이것을 가는 중인 값으로 둔다.
   * 앞의 것이 실패하면 ifFailed(주지 않으면 start)를 부른다. 줄이 비면 sentZoom도 잊는다.
   */
  const enqueue = useCallback((cmd: Command, start: () => Promise<void>, ifFailed: () => Promise<void> = start): Promise<void> => {
    if (cmd.type === 'setZoom') sentZoom.current = { itemId: cmd.itemId, zoom: cleanZoom(cmd.zoom) ?? 1 };
    const p: Promise<void> = inflight.current ? inflight.current.then(start, ifFailed) : start();
    p.catch(() => {}); // 기다리는 쪽이 없어도 처리 안 된 거절로 남지 않게
    const mine = p.finally(() => {
      if (inflight.current !== mine) return;
      inflight.current = null;
      sentZoom.current = null;
    });
    mine.catch(() => {});
    inflight.current = mine;
    return mine;
  }, []);

  /**
   * 기다리는 값이 있으면 바로 보내고 그 답을 기다린다. 이미 가는 중이면 그 답까지 기다린다. 없으면 바로 끝난다.
   * 보낸 값이 실패하면(run이 false) 거절된다: 부르는 쪽은 자기 명령을 보내지 않는다(오류 문장은 이미 떠 있다).
   */
  const flushPending = useCallback((): Promise<void> => {
    const n = nudge.current;
    if (n) {
      nudge.current = null;
      clearTimeout(n.timer);
      // 키로 옮긴 묶음(사진, 글 상자)은 보내는 이 순간(쉬었을 때, 되돌리기·다른 것 고르기로 먼저 나갈 때) 한 번만 알린다
      const box = n.cmd.type === 'setItemBox' ? n.cmd.box : n.cmd.type === 'updateNote' ? n.cmd.patch.box : undefined;
      if (box) say(`왼쪽에서 ${box.x}, 위에서 ${box.y}. 폭 ${box.w}, 높이 ${box.h}.`);
      // 이미 가는 값이 있으면 그 뒤에(앞의 것이 실패해도 이 값은 따로 보낸다). 없으면 바로. 끄는 중인 미리 보기는 덮어쓰지 않는다.
      return enqueue(n.cmd, async () => {
        const ok = await Promise.resolve(runRef.current(n.cmd));
        setDragPreview((d) => (d === n.cmd ? null : d));
        if (ok === false) throw new Error('flush failed');
      });
    }
    return inflight.current ?? Promise.resolve();
  }, [enqueue, say]);

  /** 미리 보기로 얹고 NUDGE_SETTLE_MS 뒤에 보낸다. 다시 부르면 값을 바꾸고 시간을 다시 잰다. */
  const holdPreview = useCallback((cmd: Command): void => {
    if (nudge.current) clearTimeout(nudge.current.timer);
    setDragPreview(cmd);
    nudge.current = { cmd, timer: setTimeout(() => void flushPending().catch(() => {}), NUDGE_SETTLE_MS) };
  }, [flushPending]);

  /** flushPending 뒤에 run(cmd). 도구 띠와 이 칸의 모든 명령이 이것으로 나간다. 먼저 보낸 값이 실패하면 보내지 않고 false. */
  const send = useCallback((cmd: Command): Promise<unknown> => {
    // 기다리는 값도 가는 중인 값도 없으면 한 틱도 늦추지 않고 바로 보낸다.
    if (!nudge.current && !inflight.current) return Promise.resolve(runRef.current(cmd));
    return flushPending().then(() => runRef.current(cmd), () => false);
  }, [flushPending]);

  /**
   * 끌기·단추로 보내는 값: 기다리는 값이 있으면 그것이 먼저 간다. 없으면 바로 보낸다. 답이 올 때까지 미리 보기로 얹어 두고,
   * 가는 중인 값으로 둔다(뒤의 키·휠 값이 이 답을 기다린다). 앞의 것이 실패하면 보내지 않고 미리 보기를 걷는다.
   */
  const commitAfterPending = useCallback((cmd: Command): void => {
    if (nudge.current) void flushPending().catch(() => {});
    const clear = () => setDragPreview((p) => (p === cmd ? null : p));
    void enqueue(
      cmd,
      async () => {
        // 늦게 시작해도 지금 살아 있는 끌기(사진·글자·자르기)의 미리 보기는 덮지 않는다(걷기와 같은 규칙: 남의 미리 보기는 그 주인이
        // 거둔다). 놓은 끌기는 이 값을 넣기 전에 끝났으므로(photoDrag가 비고 liveNow가 false) 자기 값은 바로 얹는다
        if (!liveNow.current && !photoDrag.current?.moved) setDragPreview(cmd);
        const ok = await Promise.resolve(runRef.current(cmd));
        clear();
        if (ok === false) throw new Error('commit failed');
      },
      async () => {
        clear();
        throw new Error('an earlier value failed');
      },
    ).catch(() => {});
  }, [enqueue, flushPending]);

  // 다른 것을 고르거나 칸이 닫히면 기다리던 값을 바로 보낸다.
  // (고른 사진이 바뀔 때도: 키로 옮기던 값이 다른 사진의 키에 덮이지 않게)
  useEffect(() => () => void flushPending().catch(() => {}), [selected?.blockId, selected?.itemId, selected?.labelId, selected?.noteId, flushPending]);

  useEffect(() => () => clearTimeout(sayTimer.current), []); // 위의 flush가 만든 알림 타이머까지 거둔다(선언 차례가 뒤라 나중에 정리된다)

  // 바깥(되돌리기, 다시 하기, 작업 내역)이 먼저 보내라고 부를 수 있게 건다.
  // 떠날 때 가는 중인 값이 있으면 슬롯은 그 답이 올 때까지 그것을 기다리게 둔다.
  const flushSlot = props.flush;
  useEffect(() => {
    if (!flushSlot) return;
    flushSlot.current = flushPending;
    return () => {
      if (flushSlot.current !== flushPending) return;
      const rest = inflight.current;
      if (!rest) {
        flushSlot.current = null;
        return;
      }
      const wait = () => rest;
      flushSlot.current = wait;
      const clear = () => {
        if (flushSlot.current === wait) flushSlot.current = null;
      };
      rest.then(clear, clear);
    };
  }, [flushSlot, flushPending]);

  // ---------- 자르기(설계 9.5): 칸은 그대로이고 안의 그림만 움직인다 ----------
  /** 지금 보이는 자르기 값: 모아 둔 값이 있으면 그것, 아니면 종이에 얹힌 값(보내고 답을 기다리는 값까지). */
  function cropNow(): CropValue {
    const c = cropState.current;
    if (!c) return { zoom: 1, focus: CENTRE };
    const held = nudge.current?.cmd;
    if (held && (held.type === 'setZoom' || held.type === 'setFocus') && held.blockId === c.blockId && held.itemId === c.itemId) {
      return { zoom: held.type === 'setZoom' ? (cleanZoom(held.zoom) ?? 1) : baseZoom(), focus: held.focus ?? c.doc.focus };
    }
    return c.shown;
  }

  /** 보낸 자르기 명령의 답이 모두 오면 문서가 가질 확대: 가는 중인 setZoom이 있으면 그 값, 없으면 문서의 값. */
  function baseZoom(): number {
    const c = cropState.current;
    if (!c) return 1;
    return sentZoom.current?.itemId === c.itemId ? sentZoom.current.zoom : c.doc.zoom;
  }

  /** 확대가 그대로면(baseZoom) setFocus, 바뀌었으면 setZoom에 focus를 함께. */
  function cropCmd(v: CropValue): Command | null {
    const c = cropState.current;
    if (!c) return null;
    return v.zoom === baseZoom()
      ? { type: 'setFocus', blockId: c.blockId, itemId: c.itemId, focus: v.focus }
      : { type: 'setZoom', blockId: c.blockId, itemId: c.itemId, zoom: v.zoom, focus: v.focus };
  }

  /** 휠·키의 값: 얹어 두고 0.4초 쉬면 명령 하나. 문서 그대로로 돌아왔으면(가는 값도 없으면) 모아 둔 것을 버린다. */
  function holdCrop(v: CropValue) {
    const c = cropState.current;
    const cmd = cropCmd(v);
    if (!c || !cmd) return;
    if (sameCrop(v, c.doc) && !inflight.current) {
      const n = nudge.current;
      if (n && (n.cmd.type === 'setZoom' || n.cmd.type === 'setFocus') && n.cmd.itemId === c.itemId) {
        clearTimeout(n.timer);
        nudge.current = null;
        setDragPreview((d) => (d === n.cmd ? null : d));
      }
      return;
    }
    holdPreview(cmd);
  }

  /** 칸의 가운데를 붙잡고 확대를 바꿔 모아 둔다(키). 끝에 닿아 그대로면 아무것도 하지 않는다. */
  function holdZoom(to: (zoom: number) => number) {
    const c = cropState.current;
    if (!c) return;
    const n = cropNow();
    const next = cleanZoom(to(n.zoom)) ?? 1;
    if (next === n.zoom) return;
    holdCrop({ zoom: next, focus: cropZoom(n.focus, n.zoom, next, { x: c.w / 2, y: c.h / 2 }, c.w, c.h, c.aspect, c.turn) });
  }

  const wheelIdle = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(wheelIdle.current), []);
  function cropWheel(v: CropValue) {
    setWheeling(true);
    clearTimeout(wheelIdle.current);
    wheelIdle.current = setTimeout(() => setWheeling(false), WHEEL_IDLE_MS);
    holdCrop(v);
  }

  /** 자르기로 들어간다. 고르지 않은 사진이면 고른다. 키로 들어오면 초점이 자르기 띠의 밀대로 간다. */
  function enterCrop(blockId: string, itemId: string, fromKeys = false) {
    if (selected?.blockId !== blockId || selected.itemId !== itemId || selected.labelId !== undefined) onSelect({ blockId, itemId });
    focusSlider.current = fromKeys;
    setCropping(itemId);
  }

  /** 밀대로 끄는 중의 시작 값(끄는 동안 이 값에서 셈한다). */
  const slider = useRef<CropValue | null>(null);

  /** 나가기(완료, Enter, Esc, 밖 누르기, 고른 것 바뀜): 모아 둔 값을 먼저 보낸다. 사진은 고른 채로 남는다. */
  const leaveCrop = useCallback(() => {
    void flushPending().catch(() => {});
    if (slider.current) {
      slider.current = null;
      setLive(false);
      setDragPreview(null);
    }
    setCropping(null);
  }, [flushPending]);

  /** 띠의 밀대(commit은 놓을 때)와 축소·확대 단추(누를 때마다 commit): 칸의 가운데를 붙잡는다. */
  function zoomTo(z: number, commit: boolean) {
    const c = cropState.current;
    if (!c) return;
    const target = cleanZoom(z) ?? 1;
    const at = (base: CropValue) => cropZoom(base.focus, base.zoom, target, { x: c.w / 2, y: c.h / 2 }, c.w, c.h, c.aspect, c.turn);
    if (!commit) {
      if (!slider.current) {
        slider.current = cropNow();
        if (nudge.current) void flushPending().catch(() => {});
      }
      setLive(true);
      setDragPreview(cropCmd({ zoom: target, focus: at(slider.current) }));
      return;
    }
    const sliding = slider.current !== null;
    const base = slider.current ?? cropNow();
    slider.current = null;
    if (sliding) setLive(false);
    if (target === base.zoom) {
      if (sliding) setDragPreview(null);
      return;
    }
    commitAfterPending(cropCmd({ zoom: target, focus: at(base) })!);
  }

  /** 처음으로: 1배, 가운데. 단추 한 번이 명령 하나다. `0` 키와 같은 명령(cropCmd)을 보낸다. */
  function resetCrop() {
    const home = { zoom: 1, focus: CENTRE };
    if (!cropState.current || sameCrop(cropNow(), home)) return;
    commitAfterPending(cropCmd(home)!);
  }

  /** 자르기 상태의 키(설계 9.8): 화살표는 보이는 부분을 1%(Shift 5%), `+` `−`는 0.1배, `0`은 처음으로. 모두 0.4초 모은다. */
  const cropKeys = cropOn
    ? {
        leave: leaveCrop,
        nudge(dx: number, dy: number) {
          const c = cropState.current;
          if (!c) return;
          const n = cropNow();
          holdCrop({ zoom: n.zoom, focus: cropNudge(n.focus, dx, dy, c.w, c.h, c.aspect, n.zoom, c.turn) });
        },
        zoomBy: (step: number) => holdZoom((z) => z + step),
        reset: () => holdCrop({ zoom: 1, focus: CENTRE }),
        /**
         * 밀대에 초점이 있을 때의 키: 브라우저가 한 칸(0.01)마다 값을 바꾸게 두지 않고 다른 자르기 키처럼 0.4초 모은다.
         * 화살표·`+` `−`는 0.1배, PageUp·PageDown은 1배, Home·End는 끝, `0`은 처음으로. 맡았으면 true.
         */
        slider(key: string): boolean {
          const step = SLIDER_KEYS[key];
          if (step !== undefined) holdZoom((z) => z + step);
          else if (key === 'Home') holdZoom(() => 1);
          else if (key === 'End') holdZoom(() => 4);
          else if (key === '0') holdCrop({ zoom: 1, focus: CENTRE });
          else return false;
          return true;
        },
      }
    : null;

  /**
   * known: 막 폴더에 복사해 아직 화면의 자료 목록(ctx.assets)에 없는 자료. 빈 자리(설계 6.5)에 놓으면 fillBlank: 그 자리가 그사이 사진 묶음이 되었으면
   * (채운 뒤 다시 넣기) 그 묶음에 더하고, 사진을 받지 않는 자리(연속 컷 자리)나 없어진 자리면 그 바로 아래(없으면 맨 끝)에 새 묶음으로 넣는다.
   */
  const placePhotos = useCallback((asked: DropTarget, refs: AssetRef[], known?: AssetInfo[]) => {
    const photos = toPhotoInputs(refs, known ? new Map(known.map((a) => [assetKey(a.ref), a])) : ctx.assets);
    if (photos.length === 0) return;
    let target = asked;
    if (asked.kind === 'blank') {
      const i = editable.findIndex((b) => b.id === asked.blockId);
      const spot = editable[i];
      if (spot?.type === 'photos') target = { kind: 'block', blockId: spot.id };
      else if (!spot || !blankTakes(spot, 'photos')) target = { kind: 'slot', index: i < 0 ? editable.length : i + 1 };
    }
    const record: typeof settle.current = {
      before: new Set(story.blocks.map((b) => b.id)),
      also: target.kind === 'slot' ? null : target.blockId, // 채운 자리는 id가 그대로다: 사진이 날아와 앉을 블록이다
      items: new Set(story.blocks.flatMap((b) => (b.type === 'photos' ? b.items.map((i) => i.id) : []))),
    };
    settle.current = record;
    props.onPlaced?.();
    void send(target.kind === 'slot'
      ? { type: 'insertPhotos', at: target.index, photos }
      : target.kind === 'blank'
        ? { type: 'fillBlank', blockId: target.blockId, photos }
        : { type: 'addPhotosToBlock', blockId: target.blockId, photos }).then(() => {
      // 실패하면 새 블록이 오지 않는다: 남겨 두면 다음의 다른 변경(되돌리기 등)이 움직인다.
      setTimeout(() => {
        if (settle.current === record) settle.current = null;
      }, SETTLE_FORGET_MS);
    });
  }, [ctx.assets, send, story.blocks, editable, props.onPlaced]);

  const commitEntry = useCallback((e: Entry, text: string) => {
    setEntry(null);
    if (e.kind === 'insert') {
      if (text.trim() !== '') void send({ type: 'insertText', at: e.at, text });
      return;
    }
    const block = story.blocks.find((b) => b.id === e.blockId);
    if (!block || block.type !== 'text') return;
    const paragraphs = splitParagraphs(text);
    if (paragraphs.length === 0) void send({ type: 'removeBlock', blockId: e.blockId });
    else if (paragraphs.join('\n\n') !== block.paragraphs.join('\n\n')) void send({ type: 'updateText', blockId: e.blockId, paragraphs });
  }, [send, story.blocks]);

  // ---------- 글 상자(글 상자 설계 8장): 넣기와 고치기는 그 자리의 입력 칸, 넣으면 명령 하나 ----------
  /** 사진 묶음 띠의 `글 상자`: 새 글 상자 자리(noteSpot)에 입력 칸을 연다. */
  function openNewNote(blockId: string) {
    const block = story.blocks.find((b) => b.id === blockId);
    if (block?.type !== 'photos') return;
    setEntry({ kind: 'note', blockId, box: noteSpot(block, aspectList(block, ctx.assets), story.width) });
  }

  /** 글 상자를 두 번 누르거나 `글 고치기`: 그 글 상자의 자리에 입력 칸을 연다. */
  function openNoteEdit(blockId: string, noteId: string) {
    const note = findSelection(story, { blockId, noteId })?.note;
    if (note) setEntry({ kind: 'note', blockId, noteId, box: note.box });
  }

  /**
   * 글 상자 입력 칸을 넣었다. h는 입력 칸이 잰 글 높이(contentHeight)가 더 크면 그것(코어가 어림과 견주어 다시 맞춘다).
   * 새 글 상자: 공백뿐이면 명령 없음, 아니면 addNote 하나(나머지는 NOTE_DEFAULTS)이고 답이 오면 그 글 상자를 고른다.
   * 고치기: 글이 같으면 명령 없음, 공백뿐이면 removeNote, 아니면 updateNote 하나(글과 칸).
   */
  function commitNote(e: Extract<Entry, { kind: 'note' }>, text: string, contentHeight: number) {
    setEntry(null);
    const block = story.blocks.find((b) => b.id === e.blockId);
    if (block?.type !== 'photos') return;
    const grown = (box: Box): Box => ({ ...box, h: Math.max(box.h, Math.ceil(contentHeight)) });
    if (e.noteId === undefined) {
      if (text.trim() === '') return;
      const mine = { blockId: block.id, before: new Set((block.notes ?? []).map((n) => n.id)), picked: props.selected };
      addedNote.current = mine;
      void sendTracked({ type: 'addNote', blockId: block.id, note: { text, box: grown(e.box), ...NOTE_DEFAULTS } }, addedNote, mine).catch(() => {});
      return;
    }
    const note = block.notes?.find((n) => n.id === e.noteId);
    if (!note) return;
    if (text.trim() === '') void send({ type: 'removeNote', blockId: block.id, noteId: note.id });
    else if (text !== note.text) void send({ type: 'updateNote', blockId: block.id, noteId: note.id, patch: { text, box: grown(note.box) } });
  }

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

  // ---------- 자료 칸의 "이야기 끝에 넣기", "묶음으로 넣기", 빈 사진 자리를 고른 동안의 "이 자리에 넣기" ----------
  const placeRef = useRef(placePhotos);
  placeRef.current = placePhotos;
  const seenInsert = useRef(props.insertRequest?.key);
  useEffect(() => {
    const req = props.insertRequest;
    if (!req || req.key === seenInsert.current) return;
    seenInsert.current = req.key;
    placeRef.current(req.blank !== undefined ? { kind: 'blank', blockId: req.blank } : { kind: 'slot', index: writeAt.current.count }, req.refs);
  }, [props.insertRequest]);

  // ---------- 키보드: 지우기, 옮기기, 글자 옮기기, 고른 것 풀기 ----------
  /** 화살표: 자리를 조금, [ ]: 기울기를 1도. 쉬면 모은 것을 한 번의 명령으로 보낸다. */
  function nudgeLabel(sel: NonNullable<Selection>, label: Label, dx: number, dy: number, turn = 0) {
    const held = nudge.current?.cmd;
    const prev = held?.type === 'updateLabel' && held.labelId === sel.labelId ? held.patch : null;
    const base = { x: prev?.x ?? label.x, y: prev?.y ?? label.y };
    const rotate = Math.min(TILT.max, Math.max(TILT.min, (prev?.rotate ?? label.rotate) + turn));
    // 끌기와 같이: 잰 글자 상자가 사진 안에 머무는 자리에서 멈춘다.
    const box = geo.items[sel.itemId!];
    const size = geo.labels[label.id] ?? { w: 0, h: 0 };
    const cmd: LabelMove = {
      type: 'updateLabel', blockId: sel.blockId, itemId: sel.itemId!, labelId: sel.labelId!,
      patch: {
        ...(rotate !== label.rotate ? { rotate } : {}),
        ...clampLabelCenter({ x: base.x + dx, y: base.y + dy }, size, rotate, { w: box?.w ?? 0, h: box?.h ?? 0 }),
      },
    };
    holdPreview(cmd);
  }

  /**
   * 고른 사진을 키로 옮기거나(move) 오른쪽·아래 가장자리를 바꾸거나(edge) 위 왼쪽을 두고 비율을 지키며 키운다(ratio). 걸음은 끌기와 같은
   * moveStep·resizeStep이고(맞춤은 없다), 한계(start, min, maxBottom)는 이 키 묶음을 시작할 때의 칸에서 정한다(손잡이와 같다).
   * 칸이 바뀌면 holdPreview로 모으고 알린다. 바뀌지 않으면 모으지 않고 까닭을 알린다.
   */
  function nudgePhoto(sel: NonNullable<Selection>, k: PhotoKey, repeat = false) {
    const itemId = sel.itemId;
    const shownBlock = display.blocks.find((b) => b.id === sel.blockId);
    const docBlk = story.blocks.find((b) => b.id === sel.blockId);
    if (!itemId || shownBlock?.type !== 'photos' || docBlk?.type !== 'photos') return;
    const index = shownBlock.items.findIndex((it) => it.id === itemId);
    if (index < 0) return;
    const boxes = bundleBoxes(shownBlock, aspectList(shownBlock, ctx.assets), story.width);
    const held = nudge.current?.cmd;
    const mine = held?.type === 'setItemBox' && held.blockId === sel.blockId && held.itemId === itemId ? held : null;
    // (다른 사진의 값이 기다리는 일은 없다: 고른 사진이 바뀌면 위의 효과가 먼저 보낸다)
    const cur = mine ? mine.box : boxes[index]!;
    let burst = keyBurst.current;
    if (!mine || burst?.blockId !== sel.blockId || burst.itemId !== itemId) {
      burst = { blockId: sel.blockId, itemId, start: cur, ...resizeLimits(cur, boxes) };
      keyBurst.current = burst;
    }
    const others = blockersFor(shownBlock, boxes, index);
    const width = story.width;
    const { start, min, maxBottom } = burst;
    let want: Box;
    let next: Box;
    if ('move' in k) {
      want = { ...cur, x: cur.x + k.move[0], y: cur.y + k.move[1] };
      next = moveStep(others, cur, want, width);
    } else if ('edge' in k && !ratioLocked(shownBlock)) {
      want = k.edge === 'e' ? { ...cur, w: cur.w + k.by } : { ...cur, h: cur.h + k.by };
      next = resizeStep(others, cur, k.edge, want, width, { min, maxBottom });
    } else {
      // 비율을 지키는 크기 바꾸기(동그라미 얼굴 카드는 변 키도 이것: 높이 키는 같은 비율의 폭으로 바꾼다)
      const ratio = start.w / start.h;
      const by = 'ratio' in k ? k.ratio : k.edge === 'e' ? k.by : Math.round(k.by * ratio);
      const w = cur.w + by;
      want = { ...cur, w, h: w / ratio };
      next = resizeStep(others, cur, 'se', want, width, { min, maxBottom, keepRatio: ratio, start });
    }
    if (sameBox(next, cur)) {
      const why = STUCK_SAYS[stuckReason(want, width, { min, maxBottom })];
      // 키를 누르고 있는 동안 같은 까닭은 한 번만 말한다
      if (!(repeat && lastStop.current === why)) say(why);
      lastStop.current = why;
      return;
    }
    lastStop.current = null;
    const docBox = bundleBoxes(docBlk, aspectList(docBlk, ctx.assets), width)[index]!;
    if (sameBox(next, docBox) && !inflight.current) {
      // 키 묶음이 처음 자리로 돌아왔다: 보낼 것이 없다(템플릿 묶음도: 얼려도 자리가 그대로면 명령이 거절한다)
      const n = nudge.current;
      if (n) {
        clearTimeout(n.timer);
        nudge.current = null;
        setDragPreview((d) => (d === n.cmd ? null : d));
      }
      keyBurst.current = null;
      return;
    }
    // 글자는 늘 문서의 자리에서 새 칸에 견준다(마우스 손잡이와 같다): 미리 보기가 이미 당겨 둔 자리와 견주면 섞인 키 묶음에서 당김이 사라진다
    const labels = docBlk.items[index]!.labels.flatMap((l) => {
      const at = clampLabelCenter({ x: l.x, y: l.y }, geo.labels[l.id] ?? { w: 0, h: 0 }, l.rotate, { w: next.w, h: next.h });
      return at.x === l.x && at.y === l.y ? [] : [{ id: l.id, ...at }];
    });
    holdPreview({
      type: 'setItemBox', blockId: sel.blockId, itemId, box: next,
      ...(isFree(docBlk) ? {} : { aspects: aspectsOf(docBlk, ctx.assets) }),
      ...(labels.length > 0 ? { labels } : {}),
    });
  }

  /**
   * 고른 글 상자를 키로 옮기거나(move) 오른쪽·아래 변을 바꾼다(edge, 글 상자 설계 8장). 걸음은 noteNudged, 모으는 방식은 사진 키와 같다
   * (holdPreview). 아래 끝의 한계는 문서의 묶음 높이로 정한다(코어가 같은 문서로 잰다). 칸이 그대로면(가장자리, 글 높이) 모으지 않고 까닭을
   * 알린다. 키 묶음이 처음 칸으로 돌아오면 모은 것을 버린다.
   */
  function nudgeNote(sel: NonNullable<Selection>, k: NoteKey, repeat = false) {
    const shownBlock = display.blocks.find((b) => b.id === sel.blockId);
    const docBlk = story.blocks.find((b) => b.id === sel.blockId);
    const shown = shownBlock?.type === 'photos' ? shownBlock.notes?.find((n) => n.id === sel.noteId) : undefined;
    const doc = docBlk?.type === 'photos' ? docBlk.notes?.find((n) => n.id === sel.noteId) : undefined;
    if (!shown || !doc || docBlk?.type !== 'photos') return;
    const held = nudge.current?.cmd;
    // 미리 보기가 아직 그려지지 않았어도 모아 둔 값에서 잇는다(사진 키와 같다)
    const cur = held?.type === 'updateNote' && held.blockId === sel.blockId && held.noteId === doc.id && held.patch.box ? held.patch.box : shown.box;
    const maxBottom = heightLimit(bundleHeight(docBlk, aspectList(docBlk, ctx.assets), story.width));
    const { box: next, stuck } = noteNudged(shown, cur, k, story.width, maxBottom);
    if (stuck) {
      const why = STUCK_SAYS[stuck];
      if (!(repeat && lastStop.current === why)) say(why);
      lastStop.current = why;
      return;
    }
    lastStop.current = null;
    if (sameBox(next, doc.box) && !inflight.current) {
      // 키 묶음이 처음 칸으로 돌아왔다: 보낼 것이 없다(빈 되돌리기 단계를 만들지 않는다)
      const n = nudge.current;
      if (n) {
        clearTimeout(n.timer);
        nudge.current = null;
        setDragPreview((d) => (d === n.cmd ? null : d));
      }
      return;
    }
    holdPreview({ type: 'updateNote', blockId: sel.blockId, noteId: doc.id, patch: { box: next } });
  }

  /** Alt+Shift+↑/↓(설계 9.8): 고른 사진을 그 방향의 다음 놓을 곳으로. 끌어 놓기와 같은 sendMove를 지나므로 고르기가 사진을 따라간다. 갈 곳이 없으면 아무 일도 없다. */
  function nextMove(blockId: string, itemId: string, dir: -1 | 1): void {
    const place = nextPlace(story, blockId, dir);
    if (!place) return;
    const figure = root.current?.querySelector<HTMLElement>(`figure[data-item-id="${itemId}"]`);
    // 알림은 명령이 받아들여진 뒤에만(거절됐으면 옮기지 않은 일을 말하지 않는다)
    void sendMove(blockId, itemId, place.target, figure?.getBoundingClientRect() ?? null).then((ok) => {
      if (ok && place.passedFull) say(`사진 ${MAX_PER_BLOCK}장이 다 찬 묶음을 지나 새 묶음으로 옮겼습니다.`);
    });
  }

  const keyState = useRef({ assets: ctx.assets, width: story.width, selected, found, selectedIndex, editable, run: send, onSelect, nudgeLabel, nudgePhoto, nudgeNote, crop: cropKeys, enterCrop, nextMove, replacing: props.replacing === true, cancelReplace: props.onCancelReplace });
  keyState.current = { assets: ctx.assets, width: story.width, selected, found, selectedIndex, editable, run: send, onSelect, nudgeLabel, nudgePhoto, nudgeNote, crop: cropKeys, enterCrop, nextMove, replacing: props.replacing === true, cancelReplace: props.onCancelReplace };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || isTextField(e.target)) return;
      // 자료 칸이나 설정 칸의 단추에 초점이 있으면 그쪽 일이다. 이야기 칸 안이거나 아무 데도 없을 때만.
      const active = document.activeElement;
      if (active && active !== document.body && !root.current?.contains(active)) return;
      const { selected: sel, found: f, selectedIndex: idx, editable: list, run: send, onSelect: select, nudgeLabel: move, nudgePhoto: movePhoto, nudgeNote: moveNote, crop, enterCrop: enter, nextMove: moveNext, replacing, cancelReplace } = keyState.current;
      if (e.key === 'Escape') {
        // 한 번에 한 단계, 설계 9.8의 차례: (열린 작은 판, 끌기는 앞에서 preventDefault로 받았다) → 바꿀 사진 고르는 중 → 자르기에서 나가기 → 고른 것 풀기
        if (replacing) {
          e.preventDefault();
          cancelReplace?.();
        } else if (crop) {
          e.preventDefault();
          crop.leave();
        } else if (sel) select(null);
        return;
      }
      if (!sel) return;
      // 사진 고르기 단추(Tab으로 간 것)의 Enter: 단추의 일이지만 여기서 맡는다. 고르지 않은 사진이면 고르고, 이미 고른 사진이면 자르기로 든다(설계 17절 11)
      const pick = e.key === 'Enter' && !e.altKey && !e.ctrlKey && !e.metaKey && e.target instanceof Element ? e.target.closest<HTMLElement>('.photo-pick') : null;
      if (pick) {
        e.preventDefault(); // 단추의 click이 한 번 더 고르지 않게
        const itemId = pick.dataset.itemId;
        if (crop) crop.leave();
        else if (itemId && sel.itemId === itemId && sel.labelId === undefined) enter(sel.blockId, itemId, true);
        else if (itemId) select({ blockId: sel.blockId, itemId });
        return;
      }
      if (e.key === 'Enter' && !e.altKey && !e.ctrlKey && !e.metaKey && !isControl(e.target)) {
        if (crop) {
          e.preventDefault();
          crop.leave();
          return;
        }
        if (sel.itemId && sel.labelId === undefined) {
          e.preventDefault();
          enter(sel.blockId, sel.itemId, true);
          return;
        }
      }
      if (e.key === 'Delete') {
        e.preventDefault();
        // 고른 글 상자만 지운다(묶음은 그대로, 글 상자 설계 8장)
        if (sel.noteId) void send({ type: 'removeNote', blockId: sel.blockId, noteId: sel.noteId });
        else if (sel.itemId && sel.labelId) void send({ type: 'removeLabel', blockId: sel.blockId, itemId: sel.itemId, labelId: sel.labelId });
        else if (sel.itemId) void send({ type: 'removePhoto', blockId: sel.blockId, itemId: sel.itemId });
        else void send({ type: 'removeBlock', blockId: sel.blockId });
        return;
      }
      // 글 상자를 고른 때 Alt+←/→와 Alt+Shift+↑/↓(사진의 순서·사진 옮기기)는 아무 일도 하지 않는다(글 상자 설계 8장). 블록 옮기기로도,
      // 브라우저의 뒤로·앞으로로도 가지 않게 막는다. Alt+↑/↓는 아래의 블록 옮기기로 간다
      if (sel.noteId !== undefined && e.altKey && !e.ctrlKey && !e.metaKey
        && (e.shiftKey ? e.key === 'ArrowUp' || e.key === 'ArrowDown' : e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
        e.preventDefault();
        return;
      }
      // Alt+Shift+↑/↓: 고른 사진을 그 방향의 다음 놓을 곳으로(밖으로 끌어 놓기와 같은 길). 사진을 고른 때만이다: 아니면 아래의 블록 옮기기로 간다
      if (e.altKey && e.shiftKey && !e.ctrlKey && !e.metaKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')
        && !crop && sel.itemId && sel.labelId === undefined && f?.block.type === 'photos') {
        e.preventDefault();
        moveNext(sel.blockId, sel.itemId, e.key === 'ArrowUp' ? -1 : 1);
        return;
      }
      if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
        e.preventDefault();
        const to = idx + (e.key === 'ArrowUp' ? -1 : 1);
        if (to >= 0 && to < list.length) void send({ type: 'moveBlock', blockId: sel.blockId, to });
        return;
      }
      // Alt+←/→: 고른 사진을 보이는 순서로 한 칸(◀ ▶와 같다). 브라우저의 뒤로·앞으로를 막는다. 옮길 수 없는 끝이어도 막는다(다만 아무 일도 없다)
      if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')
        && !crop && sel.itemId && sel.labelId === undefined && f?.block.type === 'photos') {
        e.preventDefault();
        const step = orderStep(f.block, keyState.current.assets, keyState.current.width, sel.itemId, e.key === 'ArrowLeft' ? -1 : 1);
        if (step.move) void send({ type: 'reorderPhoto', blockId: sel.blockId, itemId: sel.itemId, ...step.move });
        return;
      }
      const dir = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
      // 자르기: Ctrl과 함께인 키(종이 배율)와 Alt와 함께인 키(블록 옮기기)는 그대로 둔다
      if (crop && !e.altKey && !e.ctrlKey && !e.metaKey) {
        const zoomKey = e.key === '+' || e.key === '=' ? 1 : e.key === '-' || e.key === '_' ? -1 : 0;
        const step = e.shiftKey ? NUDGE_BIG : NUDGE;
        if (dir) crop.nudge(dir[0]! * step, dir[1]! * step);
        else if (zoomKey !== 0) crop.zoomBy(zoomKey * ZOOM_STEP);
        else if (e.key === '0') crop.reset();
        if (dir || zoomKey !== 0 || e.key === '0') {
          e.preventDefault();
          return;
        }
      }
      if (dir && f?.label && !e.altKey && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        const step = e.shiftKey ? NUDGE_BIG : NUDGE;
        move(sel, f.label, dir[0]! * step, dir[1]! * step);
        return;
      }
      if ((e.key === '[' || e.key === ']') && f?.label && !e.altKey && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        move(sel, f.label, 0, 0, e.key === ']' ? 1 : -1);
        return;
      }
      // 글 상자: 사진과 같이 화살표는 옮기고 Ctrl+화살표는 오른쪽·아래 변을 바꾼다(Shift면 10px). [ ]는 없다. 슬라이더·목록 위에서는 아니다
      if (sel.noteId !== undefined) {
        if (!dir || e.altKey || e.metaKey) return;
        if (e.target instanceof Element && e.target.closest('input, select, textarea, [role="slider"], [role="listbox"], [role="menu"]')) return;
        e.preventDefault();
        const big = e.shiftKey ? NUDGE_PX_BIG : 1;
        if (!e.ctrlKey) moveNote(sel, { move: [dir[0]! * big, dir[1]! * big] }, e.repeat);
        else if (dir[0] !== 0) moveNote(sel, { edge: 'e', by: dir[0]! * big }, e.repeat);
        else moveNote(sel, { edge: 's', by: dir[1]! * big }, e.repeat);
        return;
      }
      // 사진: 화살표는 옮기고, Ctrl+화살표는 오른쪽·아래 가장자리를, [ ]는 비율을 지키며 키운다(Shift면 10px). 자르는 동안과 슬라이더·목록 위에서는 아니다
      if (crop || !sel.itemId || sel.labelId !== undefined || f?.block.type !== 'photos' || e.altKey || e.metaKey) return;
      if (e.target instanceof Element && e.target.closest('input, select, textarea, [role="slider"], [role="listbox"], [role="menu"]')) return;
      const big = e.shiftKey || e.key === '{' || e.key === '}' ? NUDGE_PX_BIG : 1;
      if (dir) {
        e.preventDefault();
        if (!e.ctrlKey) movePhoto(sel, { move: [dir[0]! * big, dir[1]! * big] }, e.repeat);
        else if (dir[0] !== 0) movePhoto(sel, { edge: 'e', by: dir[0]! * big }, e.repeat);
        else movePhoto(sel, { edge: 's', by: dir[1]! * big }, e.repeat);
      } else if (!e.ctrlKey && (e.key === '[' || e.key === ']' || e.key === '{' || e.key === '}')) {
        e.preventDefault();
        movePhoto(sel, { ratio: (e.key === ']' || e.key === '}' ? 1 : -1) * big }, e.repeat);
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  // ---------- 묶음 안에서 사진 끌기(자유 배치 설계 7.3, 7.5, 9.1) ----------
  // 끌기의 듣기는 누를 때 window에 걸고, 값은 photoDrag(ref)에 둔다: 아래 함수들은 ref와 상태 바꾸기만 쓰므로 누를 때의 것이 끝까지 맞다.

  /** 화면의 점(client px) → 종이 위의 이야기 px */
  function storyPoint(clientX: number, clientY: number) {
    const r = paper.current?.getBoundingClientRect();
    const k = scaleNow.current > 0 ? scaleNow.current : 1;
    return { x: (clientX - (r?.left ?? 0)) / k, y: (clientY - (r?.top ?? 0)) / k };
  }

  /**
   * 포인터 걸음의 앞부분(사진·글 상자 끌기가 함께 쓴다): 마지막 포인터를 적는다. 옮기기는 4px 안쪽이 아직 누르기다(false). 크기 손잡이는
   * 문턱이 없다. 끌기가 되는 순간 모아 둔 값(화살표·휠)이 있으면 먼저 보낸다: 끄는 미리 보기가 그것을 덮어 가리지 않게.
   */
  function pastThreshold(d: Drag, clientX: number, clientY: number, alt: boolean, shift: boolean): boolean {
    d.last = { x: clientX, y: clientY, alt, shift };
    if (d.moved) return true;
    if (Math.hypot(clientX - d.down.x, clientY - d.down.y) <= (d.resize ? 0 : DRAG_PX)) return false;
    d.moved = true;
    if (nudge.current) void flushPending().catch(() => {});
    return true;
  }

  /** 끄는 것의 한 걸음: 사진 또는 글 상자. */
  function stepDrag(d: Drag, clientX: number, clientY: number, alt: boolean, shift: boolean) {
    if (d.kind === 'note') stepNoteDrag(d, clientX, clientY, alt, shift);
    else stepPhotoDrag(d, clientX, clientY, alt, shift);
  }

  /**
   * 포인터가 (clientX, clientY)에 있다: 바라는 자리 → 맞춤(Alt면 건너뛴다) → moveStep(크기 손잡이면 stepResize). 옮기기는 4px 안쪽이 아직
   * 누르기다. 크기 손잡이는 문턱이 없다.
   */
  function stepPhotoDrag(d: PhotoDrag, clientX: number, clientY: number, alt: boolean, shift: boolean) {
    if (!pastThreshold(d, clientX, clientY, alt, shift)) return;
    const p = storyPoint(clientX, clientY);
    const k = scaleNow.current > 0 ? scaleNow.current : 1;
    if (d.resize) {
      stepResize(d, d.resize, p, k, alt, shift);
      return;
    }
    const want = { ...d.start, x: d.start.x + p.x - d.p0.x, y: d.start.y + p.y - d.p0.y };
    const snapped = alt ? { box: want, guides: NO_GUIDES } : snapMove(d.blockers, want, d.width, SNAP_PX / k);
    const next = moveStep(d.blockers, d.current, snapped.box, d.width, { maxY: d.maxY });
    // 안·밖(설계 9.2): 재는 곳은 지금 그려진 묶음(.photos)의 화면 위 끝과, 안이면 이 걸음이 그릴 높이, 밖이면 나간 순간의 높이로 셈한 아래 끝이다
    // (틈을 벌리는 끌기에서 포인터는 이 걸음이 내린 사진 안에 있다: 한 프레임 늦게 그려진 높이로 재면 빠르게 끌 때 "밖"이 되어 버린다).
    // 글 상자로 길어진 부분도 묶음 안이다(글 상자 설계 8장)
    const inHeight = Math.max(bundleBottom([...d.others, next]), d.notes);
    const top = bundleTop(d, clientY, p.y, k);
    if (dragZone(d.out ? 'out' : 'in', clientY, top, top + (d.out ? d.out.height : inHeight) * k) === 'out') {
      // 나가면 미리 보기를 걷어 사진이 시작 자리로 돌아간다: 붙잡는 높이는 그때 그려지는 높이(이 걸음의 높이와 시작 높이 가운데 큰 것)다
      if (!d.out) leaveBundle(d, next, Math.max(inHeight, bundleBottom(d.boxes)), clientX, clientY);
      followOut(d, clientX, clientY);
      return;
    }
    if (d.out) {
      // 다시 안으로: 작은 사진을 거두고 나가기 직전의 자리(current)에서 이어 간다. 맞바꿀 짝도 다시 본다
      const ghost = d.out.ghost;
      d.out = null;
      if (ghost) dropGhost(ghost, null);
    }
    d.current = next;
    // 이웃에 막혀 멈춘 뒤 포인터만 이웃 칸 안으로 넘어가면 그 이웃이 맞바꿀 짝이다(보이는 순서가 달라질 때만). 짝이 있는 동안
    // 끄는 사진은 시작 자리로 돌아가고 안내선도 없다. 포인터가 짝을 벗어나면 d.current에서 이어 간다(설계 9.12)
    const at = { x: p.x - d.origin.x, y: p.y - d.origin.y };
    const found = swapMate(d.boxes, d.index, next, at);
    const mateIndex = found !== null && swapChangesOrder(d.block, d.ratios, d.width, d.itemId, d.ids[found]!) ? found : null;
    const was = d.cmd; // 같은 값이면 그 객체를 그대로 둔다: 포인터가 움직일 때마다 미리 보기를 다시 얹지 않게
    if (mateIndex !== null) {
      const b = d.ids[mateIndex]!;
      d.cmd = was?.type === 'swapPhotos' && was.b === b ? was : { type: 'swapPhotos', blockId: d.blockId, a: d.itemId, b, aspects: d.aspects };
    } else if (sameBox(next, d.start)) {
      d.cmd = null;
    } else {
      d.cmd = was?.type === 'setItemBox' && sameBox(was.box, next) ? was : { type: 'setItemBox', blockId: d.blockId, itemId: d.itemId, box: next, aspects: d.aspects };
    }
    const preview = mateIndex === null ? d.cmd : null;
    if (preview !== d.shown) {
      d.shown = preview;
      setDragPreview(preview);
    }
    const guides = mateIndex === null ? guidesOn(next, snapped.guides, d.width) : NO_GUIDES;
    const height = Math.max(bundleBottom(mateIndex === null ? [...d.others, next] : d.boxes), d.notes);
    const mate = mateIndex === null ? null : d.boxes[mateIndex]!;
    setMoving((v) => (v && !v.out && v.guides.x === guides.x && v.guides.y === guides.y && v.height === height && v.mate === mate
      ? v
      : { blockId: d.blockId, itemId: d.itemId, origin: d.origin, height, guides, mate, resize: null, out: null }));
  }

  /** 끄는 묶음(.photos)의 지금 화면 위 끝(client px). 잴 수 없으면 종이의 자리와 시작할 때의 묶음 자리로 셈한다. */
  function bundleTop(d: PhotoDrag, clientY: number, storyY: number, k: number): number {
    const el = paper.current?.querySelector<HTMLElement>(`section[data-block-id="${CSS.escape(d.blockId)}"] > .photos`);
    return el ? el.getBoundingClientRect().top : clientY + (d.origin.y - storyY) * k;
  }

  /** 끄는 사진의 종이 위 figure(문서가 그린 것) */
  function figureOf(d: PhotoDrag): HTMLElement | null {
    return paper.current?.querySelector<HTMLElement>(
      `section[data-block-id="${CSS.escape(d.blockId)}"] > .photos > figure[data-item-id="${CSS.escape(d.itemId)}"]`,
    ) ?? null;
  }

  /**
   * "안"에서 "밖"으로(설계 9.2): 이 걸음의 자리(last)를 나가기 직전의 자리로 두고, 그 높이를 "밖"인 동안 그대로 둔다. 끄는 사진은 얹어 둔
   * 미리 보기를 걷어 시작 자리로 돌아가고(흐려지는 것은 is-leaving), 지금 그려진 사진에서 작은 사진이 줄어들며 포인터에 붙는다.
   */
  function leaveBundle(d: PhotoDrag, last: Box, height: number, clientX: number, clientY: number) {
    d.current = last;
    const figure = figureOf(d);
    const from = figure?.getBoundingClientRect() ?? null;
    d.out = { height, drop: null, ghost: figure ? makeGhost(figure, { w: d.start.w, h: d.start.h }, from, clientX, clientY) : null };
    const shown = d.shown;
    d.shown = null;
    if (shown) setDragPreview((p) => (p === shown ? null : p));
  }

  /** "밖"의 한 걸음: 작은 사진이 포인터를 따라가고, 포인터 아래의 놓을 곳(명령이 받아들이는 것만, dropFor)이 바뀌면 표시를 바꾼다. */
  function followOut(d: PhotoDrag, clientX: number, clientY: number) {
    const out = d.out!;
    if (out.ghost) placeGhost(out.ghost, clientX, clientY);
    const now = dragNow.current;
    const drop = dropFor(now.story, { blockId: d.blockId, itemId: d.itemId }, now.target(clientX, clientY));
    out.drop = drop;
    const { height } = out;
    setMoving((v) => (v?.out && v.out.height === height && sameDrop(v.out.drop, drop)
      ? v
      : { blockId: d.blockId, itemId: d.itemId, origin: d.origin, height, guides: NO_GUIDES, mate: null, resize: null, out: { height, drop } }));
  }

  /**
   * 크기 손잡이의 한 걸음(설계 7.4, 7.5, 9.3): 시작 칸에서 손잡이의 가장자리만 간 거리(이야기 px)만큼 옮긴 칸 → 맞춤(Alt면 건너뛴다.
   * Shift로 비율을 지키면 이끄는 쪽만) → resizeStep. 줄인 칸 밖으로 나가는 글자는 clampLabelCenter로 당긴 자리를 같은 명령에 싣는다(미리 보기도).
   */
  function stepResize(d: PhotoDrag, r: ResizeDrag, p: { x: number; y: number }, k: number, alt: boolean, shift: boolean) {
    const want = pullEdges(d.start, r.handle, p.x - d.p0.x, p.y - d.p0.y);
    // Shift는 변 손잡이에서 아무 일도 하지 않는다. 동그라미 얼굴 카드는 Shift 없이도 비율을 지킨다(모서리 손잡이만 있다)
    const keepRatio = (shift || d.locked) && r.handle.length === 2 ? d.start.w / d.start.h : undefined;
    const lead = keepRatio === undefined ? undefined : resizeLead(d.start, r.handle, want);
    const snapped = alt ? { box: want, guides: NO_GUIDES } : snapResize(d.blockers, want, r.handle, d.width, SNAP_PX / k, r.min, lead);
    const next = resizeStep(d.blockers, d.current, r.handle, snapped.box, d.width, { min: r.min, maxBottom: r.maxBottom, keepRatio, start: d.start });
    d.current = next;
    const was = d.cmd; // 같은 칸이면 그 객체를 그대로 둔다: 포인터가 움직일 때마다 미리 보기를 다시 얹지 않게
    if (sameBox(next, d.start)) d.cmd = null;
    else if (was?.type !== 'setItemBox' || !sameBox(was.box, next)) {
      const labels = r.labels.flatMap((l) => {
        const at = clampLabelCenter({ x: l.x, y: l.y }, r.sizes[l.id] ?? { w: 0, h: 0 }, l.rotate, { w: next.w, h: next.h });
        return at.x === l.x && at.y === l.y ? [] : [{ id: l.id, ...at }];
      });
      d.cmd = { type: 'setItemBox', blockId: d.blockId, itemId: d.itemId, box: next, aspects: d.aspects, ...(labels.length > 0 ? { labels } : {}) };
    }
    if (d.cmd !== d.shown) {
      d.shown = d.cmd;
      setDragPreview(d.cmd);
    }
    const guides = guidesOn(next, snapped.guides, d.width);
    const height = Math.max(bundleBottom([...d.others, next]), d.notes);
    setMoving((v) => (v?.resize && v.guides.x === guides.x && v.guides.y === guides.y && v.height === height && sameBox(v.resize.box, next)
      ? v
      : { blockId: d.blockId, itemId: d.itemId, origin: d.origin, height, guides, mate: null, resize: { handle: r.handle, box: next }, out: null }));
  }

  /**
   * 글 상자 끌기의 한 걸음(글 상자 설계 8장): 시작 칸에서 포인터가 간 만큼(이야기 px) noteMoved(크기 손잡이면 noteResized). 맞춤은 사진 끌기와
   * 같은 거리이고 Alt면 없다. 칸은 코어처럼 다듬어(noteFitted: 글이 들어가는 높이, 위쪽 손잡이면 아래 변 고정) 얹는다: 미리 보기와 크기 글과
   * 보낼 값이 코어가 받을 칸이다. 시작 칸 그대로면(다듬어도 보이던 칸 그대로면) 보낼 것이 없다.
   */
  function stepNoteDrag(d: NoteDrag, clientX: number, clientY: number, alt: boolean, shift: boolean) {
    if (!pastThreshold(d, clientX, clientY, alt, shift)) return;
    const p = storyPoint(clientX, clientY);
    const k = scaleNow.current > 0 ? scaleNow.current : 1;
    const tol = alt ? 0 : SNAP_PX / k;
    const dx = p.x - d.p0.x;
    const dy = p.y - d.p0.y;
    const step = d.resize
      ? noteResized(d.start, d.resize, dx, dy, d.others, d.width, d.minH, d.maxBottom, tol)
      : noteMoved(d.start, dx, dy, d.others, d.width, d.maxBottom, tol);
    const next = noteFitted(d.note, step.box, d.resize, d.width);
    const was = d.cmd; // 같은 칸이면 그 객체를 그대로 둔다: 포인터가 움직일 때마다 미리 보기를 다시 얹지 않게
    if (sameBox(step.box, d.start) || sameBox(next, d.note.box)) d.cmd = null;
    else if (was?.type !== 'updateNote' || !was.patch.box || !sameBox(was.patch.box, next)) {
      d.cmd = { type: 'updateNote', blockId: d.blockId, noteId: d.noteId, patch: { box: next } };
    }
    if (d.cmd !== d.shown) {
      d.shown = d.cmd;
      setDragPreview(d.cmd);
    }
    const guides = guidesOn(next, step.guides, d.width);
    const height = Math.max(d.base, next.y + next.h);
    const same = (v: MoveView | null) => v !== null && v.noteId === d.noteId && v.guides.x === guides.x && v.guides.y === guides.y
      && v.height === height && (d.resize === null || (v.resize !== null && sameBox(v.resize.box, next)));
    setMoving((v) => (same(v)
      ? v
      : { blockId: d.blockId, noteId: d.noteId, origin: d.origin, height, guides, mate: null, resize: d.resize ? { handle: d.resize, box: next } : null, out: null }));
  }

  /** 작업 면의 위·아래 끝 가까이에 있으면 굴리며 따라간다(블록 손잡이와 같은 값). 끝에 닿아 더 굴러가지 않으면 멈춘다. */
  function scrollNearEdge(d: Drag) {
    if (d.frame !== null || typeof requestAnimationFrame !== 'function') return;
    const tick = () => {
      d.frame = null;
      const stage = root.current?.closest<HTMLElement>('.stage');
      if (photoDrag.current !== d || !stage) return;
      const r = stage.getBoundingClientRect();
      const step = d.last.y < r.top + EDGE ? -SCROLL_STEP : d.last.y > r.bottom - EDGE ? SCROLL_STEP : 0;
      if (step === 0) return;
      const before = stage.scrollTop;
      stage.scrollTop += step;
      if (stage.scrollTop === before) return;
      stepDrag(d, d.last.x, d.last.y, d.last.alt, d.last.shift);
      d.frame = requestAnimationFrame(tick);
    };
    d.frame = requestAnimationFrame(tick);
  }

  /** Alt를 뗄 때까지(또는 창을 떠날 때까지) Alt의 keydown·keyup을 막는다. */
  function guardAlt() {
    altGuard.current?.();
    const onKey = (k: KeyboardEvent) => {
      if (k.key !== 'Alt') return;
      k.preventDefault();
      if (k.type === 'keyup') stop();
    };
    const stop = () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('keyup', onKey, true);
      window.removeEventListener('blur', stop);
      if (altGuard.current === stop) altGuard.current = null;
    };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('keyup', onKey, true);
    window.addEventListener('blur', stop);
    altGuard.current = stop;
  }

  /**
   * 그만둔 끌기(아직 단추를 누르고 있을 수 있다)의 뒤에 오는 click 하나를 삼킨다: 붙잡기를 놓았으므로 그 click은 누른 곳과 뗀 곳을 함께 품은
   * 요소(묶음, 이야기)에 가서 고른 것을 바꾼다. 그 포인터의 pointerup 바로 뒤의 click만 삼키고, 다음에 누르면 그만둔다.
   */
  function swallowClick(pointerId: number) {
    clickGuard.current?.();
    let armed = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onUp = (ev: globalThis.PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      armed = true;
      timer = setTimeout(stop, 0); // click이 오지 않는 경우
    };
    const onClick = (ev: globalThis.MouseEvent) => {
      if (!armed) return;
      ev.stopPropagation();
      ev.preventDefault();
      stop();
    };
    const stop = () => {
      clearTimeout(timer);
      window.removeEventListener('pointerup', onUp, true);
      window.removeEventListener('click', onClick, true);
      window.removeEventListener('pointerdown', stop, true);
      if (clickGuard.current === stop) clickGuard.current = null;
    };
    window.addEventListener('pointerup', onUp, true);
    window.addEventListener('click', onClick, true);
    window.addEventListener('pointerdown', stop, true);
    clickGuard.current = stop;
  }

  /**
   * 끌기를 끝낸다. commit이면(놓기) 자리가 시작과 다를 때 명령 하나(사진은 setItemBox, 글 상자는 updateNote)를 보낸다: 답이 올 때까지 그 자리에
   * 얹어 두고, 거절되면 걷는다. 사진을 "밖"에서 놓으면 놓을 곳이 있을 때만 movePhoto 하나(설계 9.2): 작은 사진은 흐려지고, 답이 오면 옛 자리에서
   * 새 자리로 날아온다(sendMove). 놓을 곳이 없거나(종이 밖, 꽉 찬 묶음, 옮겨도 같은 곳) 그만두면(Esc, 포인터를 잃음, 창을 떠남, 문서가 바뀜)
   * 보내지 않고 얹어 둔 것을 걷고, 작은 사진은 제자리로 돌아간다. 그만두면 고른 것은 그대로다(뒤의 click을 삼킨다).
   */
  function endDrag(d: Drag, commit: boolean) {
    if (photoDrag.current !== d) return;
    photoDrag.current = null;
    d.stop();
    if (!d.moved) return;
    setMoving(null);
    if (d.last.alt) guardAlt();
    const out = d.kind === 'photo' ? d.out : null;
    if (d.kind === 'photo' && out) {
      d.out = null;
      const figure = figureOf(d);
      const to = commit && out.drop !== null && out.drop.kind !== 'full' ? out.drop : null;
      if (out.ghost) dropGhost(out.ghost, to ? null : figure);
      if (to) dragNow.current.sendMove(d.blockId, d.itemId, to, figure?.getBoundingClientRect() ?? null);
    } else if (commit && d.cmd) commitAfterPending(d.cmd);
    else setDragPreview((p) => (p === d.shown ? null : p));
    if (!commit) swallowClick(d.pointerId);
  }

  /**
   * 사진 하나의 끌기 값(옮기기와 크기 손잡이가 함께 쓴다). 보이는 묶음(답을 기다리는 값까지 얹은 것)에서 시작한다: 명령이 얼릴 칸과 같다
   * (bundleBoxes). 고칠 수 있는 사진 묶음의 사진이 아니면 null.
   */
  function prepareDrag(blockId: string, itemId: string, photosEl: HTMLElement, e: PointerEvent<Element>): PhotoDrag | null {
    if (!editable.some((b) => b.id === blockId)) return null;
    const shownBlock = display.blocks.find((b) => b.id === blockId);
    const docBlock = story.blocks.find((b) => b.id === blockId);
    if (shownBlock?.type !== 'photos' || docBlock?.type !== 'photos' || !docBlock.items.some((it) => it.id === itemId)) return null;
    const index = shownBlock.items.findIndex((it) => it.id === itemId);
    if (index < 0) return null;
    const boxes = bundleBoxes(shownBlock, aspectList(shownBlock, ctx.assets), story.width);
    const start = boxes[index]!;
    const notes = notesBottom(shownBlock);
    return {
      kind: 'photo',
      pointerId: e.pointerId,
      blockId,
      itemId,
      ids: shownBlock.items.map((it) => it.id),
      boxes,
      start,
      others: boxes.filter((_, i) => i !== index),
      blockers: blockersFor(shownBlock, boxes, index),
      notes,
      locked: ratioLocked(shownBlock),
      maxY: dragMaxY(Math.max(bundleBottom(boxes), notes), start.h),
      width: story.width,
      aspects: aspectsOf(docBlock, ctx.assets),
      origin: photosOffset(photosEl), // 블록이 미끄러지거나 자리를 잡는 중에 시작해도 종이 기준(measure와 같은 셈)
      down: { x: e.clientX, y: e.clientY },
      p0: storyPoint(e.clientX, e.clientY),
      last: { x: e.clientX, y: e.clientY, alt: e.altKey, shift: e.shiftKey },
      resize: null,
      current: start,
      cmd: null,
      shown: null,
      block: shownBlock,
      ratios: aspectList(shownBlock, ctx.assets),
      index,
      moved: false,
      out: null,
      frame: null,
      stop: () => {},
    };
  }

  /**
   * 글 상자 하나의 끌기 값(옮기기와 크기 손잡이가 함께 쓴다, 글 상자 설계 8장). 보이는 묶음(답을 기다리는 값까지 얹은 것)에서 시작하고, 칸의 높이는
   * 화면이 잰 그려진 높이다. 맞춤선은 사진 칸과 다른 글 상자. 고칠 수 있는 사진 묶음의 글 상자가 아니면 null.
   */
  function prepareNoteDrag(blockId: string, noteId: string, photosEl: HTMLElement, e: PointerEvent<Element>): NoteDrag | null {
    if (!editable.some((b) => b.id === blockId)) return null;
    const shownBlock = display.blocks.find((b) => b.id === blockId);
    const docBlock = story.blocks.find((b) => b.id === blockId);
    const note = shownBlock?.type === 'photos' ? shownBlock.notes?.find((n) => n.id === noteId) : undefined;
    if (shownBlock?.type !== 'photos' || !note || docBlock?.type !== 'photos' || !docBlock.notes?.some((n) => n.id === noteId)) return null;
    const aspects = aspectList(shownBlock, ctx.assets);
    const photos = bundleGeometry(shownBlock, aspects, story.width);
    const drawn = (n: Note): Box => ({ ...n.box, h: Math.max(n.box.h, geo.notes[n.id]?.h ?? 0) });
    const others = [...photos.rects, ...(shownBlock.notes ?? []).filter((n) => n.id !== noteId).map(drawn)];
    const start = drawn(note);
    return {
      kind: 'note',
      pointerId: e.pointerId,
      blockId,
      noteId,
      note,
      start,
      others,
      base: Math.max(photos.height, bundleBottom(others)),
      minH: lineHeight(note.size),
      maxBottom: heightLimit(bundleHeight(shownBlock, aspects, story.width)),
      width: story.width,
      origin: photosOffset(photosEl),
      down: { x: e.clientX, y: e.clientY },
      p0: storyPoint(e.clientX, e.clientY),
      last: { x: e.clientX, y: e.clientY, alt: e.altKey, shift: e.shiftKey },
      resize: null,
      cmd: null,
      shown: null,
      moved: false,
      frame: null,
      stop: () => {},
    };
  }

  /** 끌기를 건다: 누른 요소(el)가 포인터를 붙잡고 window가 듣는다. 놓기·그만두기는 endDrag가, 듣기와 붙잡기를 거두는 것은 d.stop이 한다. */
  function beginDrag(d: Drag, el: Element) {
    const { pointerId } = d;
    const onMove = (ev: globalThis.PointerEvent) => {
      if (ev.pointerId !== pointerId || photoDrag.current !== d) return;
      stepDrag(d, ev.clientX, ev.clientY, ev.altKey, ev.shiftKey);
      if (d.moved) scrollNearEdge(d);
    };
    const onUp = (ev: globalThis.PointerEvent) => {
      if (ev.pointerId !== pointerId || photoDrag.current !== d) return;
      stepDrag(d, ev.clientX, ev.clientY, ev.altKey, ev.shiftKey);
      endDrag(d, true);
    };
    const onLost = (ev: globalThis.PointerEvent) => {
      if (ev.pointerId === pointerId) endDrag(d, false);
    };
    const onBlur = () => endDrag(d, false);
    const onKey = (k: KeyboardEvent) => {
      // Esc는 끌기만 그만둔다(고른 것 풀기보다 먼저, 설계 9.8의 차례). 아직 누르기면 평소의 Esc다
      if (k.key === 'Escape' && k.type === 'keydown' && d.moved) {
        k.preventDefault();
        k.stopPropagation();
        endDrag(d, false);
        return;
      }
      // 사진의 크기 손잡이를 끄는 동안 Shift를 누르고 떼면 포인터가 그대로여도 그 자리에서 비율을 지키고 놓는다(글 상자는 Shift를 보지 않는다)
      if (k.key === 'Shift') {
        if (d.resize && d.moved) stepDrag(d, d.last.x, d.last.y, d.last.alt, k.type === 'keydown');
        return;
      }
      if (k.key !== 'Alt') return;
      // Windows의 Chrome에서 Alt를 떼면 초점이 브라우저 메뉴로 간다: 끄는 동안의 Alt는 맞춤 끄기로만 쓴다
      k.preventDefault();
      if (d.moved) stepDrag(d, d.last.x, d.last.y, k.type === 'keydown', d.last.shift);
    };
    try {
      el.setPointerCapture(pointerId);
    } catch {
      // 붙잡지 못해도(가짜 포인터 따위) window가 듣는다
    }
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onLost);
    window.addEventListener('lostpointercapture', onLost);
    window.addEventListener('blur', onBlur);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('keyup', onKey, true);
    d.stop = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onLost);
      window.removeEventListener('lostpointercapture', onLost);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('keyup', onKey, true);
      if (d.frame !== null) cancelAnimationFrame(d.frame);
      d.frame = null;
      try {
        if (el.hasPointerCapture?.(pointerId)) el.releasePointerCapture(pointerId);
      } catch {
        // 이미 놓였다
      }
    };
    altGuard.current?.(); // 지난 끌기의 Alt 막기는 이 끌기가 이어 맡는다
    photoDrag.current = d;
  }

  /**
   * 사진 묶음의 사진(고르지 않은 것도, 그 위의 글자를 눌러도)이나 글 상자를 누르면 끌기를 준비한다. 글 상자는 사진 위에 그려진다: 사진보다
   * 먼저 본다(글 상자 설계 8장). 고르기는 지금처럼 click(onPaperClick)이 한다.
   */
  function startPhotoDrag(e: PointerEvent<HTMLDivElement>) {
    if (e.button !== 0 || cropOn || photoDrag.current || !paper.current) return;
    const noteEl = (e.target as Element).closest?.('section[data-block-type="photos"] > .photos > .note[data-note-id]') as HTMLElement | null;
    if (noteEl) {
      const blockId = (noteEl.closest('section[data-block-id]') as HTMLElement | null)?.dataset.blockId;
      const d = blockId && noteEl.parentElement ? prepareNoteDrag(blockId, noteEl.dataset.noteId!, noteEl.parentElement, e) : null;
      if (d) beginDrag(d, noteEl);
      return;
    }
    const figure = (e.target as Element).closest?.('section[data-block-type="photos"] > .photos > figure[data-item-id]') as HTMLElement | null;
    const photosEl = figure?.parentElement;
    const blockId = (figure?.closest('section[data-block-id]') as HTMLElement | null)?.dataset.blockId;
    const itemId = figure?.dataset.itemId;
    if (!figure || !photosEl || !blockId || !itemId) return;
    const d = prepareDrag(blockId, itemId, photosEl, e);
    if (d) beginDrag(d, figure);
  }

  /**
   * 고른 사진(설계 9.3)이나 글 상자(글 상자 설계 8장)의 크기 손잡이를 누르면 크기 바꾸기를 건다. 옮기기와 같은 뼈대이고 문턱이 없다.
   * 자르는 동안에는 손잡이가 없다.
   */
  function startResize(handle: Handle, e: PointerEvent<Element>) {
    if (e.button !== 0) return;
    e.stopPropagation();
    const sel = selected;
    if (cropOn || photoDrag.current || !paper.current || !sel || (!sel.itemId && !sel.noteId)) return;
    const photosEl = paper.current.querySelector<HTMLElement>(`section[data-block-id="${CSS.escape(sel.blockId)}"] > .photos`);
    if (sel.noteId) {
      const n = photosEl ? prepareNoteDrag(sel.blockId, sel.noteId, photosEl, e) : null;
      if (!n) return;
      n.resize = handle;
      beginDrag(n, e.currentTarget);
      return;
    }
    const d = photosEl && sel.itemId ? prepareDrag(sel.blockId, sel.itemId, photosEl, e) : null;
    if (!d) return;
    d.resize = { handle, ...resizeLimits(d.start, d.boxes), labels: d.block.items[d.index]!.labels, sizes: geo.labels };
    beginDrag(d, e.currentTarget);
  }

  // 끄는 묶음(글 상자면 그 글 상자의 칸)이 문서에서 바뀌면(다른 창, 되돌리기, 지우기) 끌기를 그만둔다. 끄는 묶음과 상관없는 변경과,
  // 보낸 값의 답(시작할 때 이미 얹혀 보이던 칸)은 끌기를 그만두지 않는다.
  useLayoutEffect(() => {
    const d = photoDrag.current;
    if (!d) return;
    const block = story.blocks.find((b) => b.id === d.blockId);
    if (d.kind === 'note') {
      const note = block?.type === 'photos' ? block.notes?.find((n) => n.id === d.noteId) : undefined;
      if (note && sameBox(note.box, d.note.box)) return;
    } else if (block?.type === 'photos' && block.items.length === d.ids.length && block.items.every((it, i) => it.id === d.ids[i])) {
      const boxes = bundleBoxes(block, aspectList(block, ctx.assets), story.width);
      if (boxes.every((b, i) => sameBox(b, d.boxes[i]!))) return;
    }
    endDrag(d, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [story, ctx.assets]);

  // 칸이 닫히면(편집 화면을 떠남) 끌기와 Alt 막기, click 삼키기의 듣기, 밖으로 끄는 작은 사진을 모두 거둔다. 명령은 보내지 않는다.
  useEffect(() => () => {
    const d = photoDrag.current;
    photoDrag.current = null;
    d?.stop();
    if (d?.kind === 'photo') d.out?.ghost?.remove();
    altGuard.current?.();
    clickGuard.current?.();
  }, []);

  // 끄는 사진이나 글 상자는 is-live(바로 따라온다, 위에 그린다), 그 묶음은 data-dragging. 종이의 그림은 StoryView가 그리므로 거기에 단다.
  const movingKey = moving ? `${moving.blockId}/${moving.itemId ?? ''}/${moving.noteId ?? ''}` : '';
  useLayoutEffect(() => {
    if (!moving) return;
    const section = paper.current?.querySelector<HTMLElement>(`section[data-block-id="${CSS.escape(moving.blockId)}"]`);
    const live = section?.querySelector<HTMLElement>(moving.noteId !== undefined
      ? `:scope > .photos > .note[data-note-id="${CSS.escape(moving.noteId)}"]`
      : `:scope > .photos > figure[data-item-id="${CSS.escape(moving.itemId ?? '')}"]`);
    section?.setAttribute('data-dragging', '');
    live?.classList.add('is-live');
    return () => {
      section?.removeAttribute('data-dragging');
      live?.classList.remove('is-live');
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [movingKey]);

  // 맞바꿀 짝이 있는 동안(설계 9.12), 묶음 밖으로 끄는 동안(설계 9.2) 끄는 사진은 시작 자리로 돌아가 흐려진다(is-leaving, 불투명도 40%)
  const leavingKey = moving?.mate || moving?.out ? movingKey : '';
  useLayoutEffect(() => {
    if (!moving?.mate && !moving?.out) return;
    const figure = paper.current?.querySelector<HTMLElement>(
      `section[data-block-id="${CSS.escape(moving.blockId)}"] > .photos > figure[data-item-id="${CSS.escape(moving.itemId ?? '')}"]`,
    );
    figure?.classList.add('is-leaving');
    return () => figure?.classList.remove('is-leaving');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [leavingKey]);

  // "밖"인 동안(설계 9.2) 끄는 묶음은 나간 순간의 높이를 지킨다: 미리 보기를 걷어도 묶음이 줄지 않고 아래 블록이 움직이지 않는다.
  // .photos의 높이는 문서가 그리므로(StoryView) min-height로 받친다. 끝나면(놓기, 그만두기, 안으로 돌아오기, 칸 닫기) 걷는다.
  const heldBlock = moving?.out ? moving.blockId : null;
  const heldHeight = moving?.out ? moving.out.height : null;
  useLayoutEffect(() => {
    if (heldBlock === null || heldHeight === null) return;
    const photos = paper.current?.querySelector<HTMLElement>(`section[data-block-id="${CSS.escape(heldBlock)}"] > .photos`);
    if (!photos) return;
    photos.style.minHeight = `${heldHeight}px`;
    remeasure();
    return () => {
      photos.style.minHeight = '';
      remeasure();
    };
  }, [heldBlock, heldHeight, remeasure]);

  /**
   * 고른 빈 연속 컷 자리: 도구 띠 대신 작은 띠(BlankBar)가 영상 고르기를 알리고 복제·지우기를 주며, 칸은 영상을 기다린다(설계 6.5).
   * 그래서 고른 블록마다 띠는 하나다: 빈 사진 자리는 Toolbar의 "빈 사진 자리 도구"(배치·복제·제목·지우기), 빈 연속 컷 자리는 BlankBar,
   * 나머지는 Toolbar. 옮기기·빼기는 어느 블록이든 블록 손잡이와 키(Alt+↑/↓, Delete)로도 한다.
   */
  const seqBlank = found?.block.type === 'blank' && found.block.want === 'sequence' ? found.block : null;
  // 자료를 종이 위로 끄는 동안(설계 6.5) 그것을 받는 빈 자리는 점선이 밝아지고(is-fillable), 포인터 아래의 자리는 옅은 파랑이 깔린다(is-filling).
  // 고른 연속 컷 자리도 영상을 기다리는 동안 밝다(is-waiting). 빈 자리는 저장될 이미지에 없는 칸이라 StoryView는 끌기도 고르기도 모른다:
  // 그 칸에 표시만 달고, 모양은 app.css가 종이 위에서만 칠한다.
  const fillable = drop !== null ? carried : null;
  const filling = drop?.kind === 'blank' ? drop.blockId : null;
  const waiting = seqBlank?.id ?? null;
  useLayoutEffect(() => {
    const sections = paper.current?.querySelectorAll<HTMLElement>('section[data-block-type="blank"]') ?? [];
    for (const el of sections) {
      const block = display.blocks.find((b) => b.id === el.dataset.blockId);
      el.classList.toggle('is-fillable', fillable !== null && block !== undefined && blankTakes(block, fillable));
      el.classList.toggle('is-filling', el.dataset.blockId === filling);
      el.classList.toggle('is-waiting', el.dataset.blockId === waiting);
    }
  }, [fillable, filling, waiting, display]);

  // ---------- 끌어 놓기 ----------
  /** 종이 위의 어디에 놓이는지: 사진 묶음 가운데면 그 묶음, 가장자리나 글 블록이면 가까운 경계. */
  function targetAt(e: DragEvent): DropTarget {
    if (carriesMeme(e)) return memeTarget(targetAtPoint(e.target as Element, e.clientY, 'move'));
    return targetAtPoint(e.target as Element, e.clientY, carriedBy(e));
  }

  /**
   * 최근 짤의 놓을 곳: 빈 자리는 채우지 않고 글 블록처럼 가까운 경계다('move'). 짤은 짤만 든 한 줄 묶음(isMemeRow)에만 더해지므로
   * 다른 사진 묶음의 가운데는 그 묶음 바로 아래 경계로 본다(새 짤 묶음이 들어갈 곳이 밝아진다).
   */
  function memeTarget(t: DropTarget): DropTarget {
    if (t.kind === 'slot') return t;
    const i = editable.findIndex((b) => b.id === t.blockId);
    return i >= 0 && isMemeRow(editable[i]!) ? { kind: 'block', blockId: t.blockId } : { kind: 'slot', index: i < 0 ? editable.length : i + 1 };
  }

  /**
   * targetAt의 몸: 요소 el(포인터 아래) 위, 화면 높이 clientY의 놓을 곳. 자료 칸에서 끌어온 것(targetAt)과 밖으로 끄는 사진(pointTarget)이 함께 쓴다.
   * what: 끌어오는 것('video'면 사진 묶음 위에서도 경계다), 'move'는 이야기 안의 사진(밖으로 끄는 사진)이다.
   * 빈 자리(설계 6.5)는 그것을 받으면(blankTakes: 사진 자리는 사진, 연속 컷 자리는 영상) 칸 전체가 놓을 곳이다. 받지 않는 빈 자리와
   * 이야기 안의 사진에게는 글 블록처럼 가까운 경계다(이미 이야기에 있는 사진으로 빈 자리를 채우지는 않는다).
   */
  function targetAtPoint(el: Element | null, clientY: number, what: Carried | 'move'): DropTarget {
    const t = el;
    let section = t?.closest?.('section[data-block-id]') as HTMLElement | null;
    if (!section) {
      // 사진 위에 덮은 편집 장치(글자 손잡이, 자르기 층)는 그 묶음으로 본다.
      const overlay = (t?.closest?.('[data-overlay-block]') as HTMLElement | null)?.dataset.overlayBlock;
      if (overlay) section = paper.current?.querySelector<HTMLElement>(`section[data-block-id="${CSS.escape(overlay)}"]`) ?? null;
    }
    const index = section ? editable.findIndex((b) => b.id === section.dataset.blockId) : -1;
    if (!section || index < 0) return { kind: 'slot', index: slotAtY(clientY) };
    const rect = section.getBoundingClientRect();
    const rel = rect.height > 0 ? (clientY - rect.top) / rect.height : null;
    const block = editable[index]!;
    if (what !== 'move' && blankTakes(block, what)) return { kind: 'blank', blockId: block.id };
    // 영상은 묶음에 더할 수 없다: 사진 묶음 위에서도 가까운 경계(넣기 자리)로 본다.
    if (block.type === 'photos' && what !== 'video') {
      if (rel !== null && rel < EDGE_BAND) return { kind: 'slot', index };
      if (rel !== null && rel > 1 - EDGE_BAND) return { kind: 'slot', index: index + 1 };
      return { kind: 'block', blockId: section.dataset.blockId! };
    }
    return { kind: 'slot', index: rel !== null && rel > 0.5 ? index + 1 : index };
  }

  /**
   * 밖으로 끄는 사진(설계 9.2)의 포인터(client px) 아래 놓을 곳: 포인터 아래 요소(document.elementFromPoint, 작은 사진은 포인터가 지나간다)로
   * targetAtPoint를 부른다. 블록 사이의 넣기 자리 위면 그 경계다. 종이 밖(종이 상자 밖, 이 칸 밖)이면 놓을 곳이 없다(null).
   */
  function pointTarget(clientX: number, clientY: number): DropTarget | null {
    if (typeof document.elementFromPoint !== 'function') return null;
    const el = document.elementFromPoint(clientX, clientY);
    if (!el || !root.current?.contains(el)) return null;
    const slot = (el.closest('[data-slot-index]') as HTMLElement | null)?.dataset.slotIndex;
    if (slot !== undefined) return { kind: 'slot', index: Number(slot) };
    if (!el.closest('.paper-box')) return null;
    return targetAtPoint(el, clientY, 'move');
  }

  /**
   * 블록 위가 아닌 곳(움짤 위·아래의 틈, 종이 밖)의 넣기 자리: 가운데가 그 위에 있는 블록 수.
   * 틈에서는 그 틈의 경계, 곧 가까운 이미지 조각의 끝이나 처음이다. 잴 수 없으면 맨 끝.
   */
  function slotAtY(clientY: number): number {
    let at = 0;
    let measured = false;
    editable.forEach((b, i) => {
      const r = paper.current?.querySelector(`section[data-block-id="${CSS.escape(b.id)}"]`)?.getBoundingClientRect();
      if (!r || r.height <= 0) return;
      measured = true;
      if ((r.top + r.bottom) / 2 < clientY) at = i + 1;
    });
    return measured ? at : editable.length;
  }

  const sameTarget = (a: DropTarget | null, b: DropTarget) =>
    a !== null && a.kind === b.kind && (a.kind === 'slot' ? a.index === (b as { index: number }).index : a.blockId === (b as { blockId: string }).blockId);

  const takesMeme = (e: DragEvent) => props.onDropMeme !== undefined && carriesMeme(e);

  function over(e: DragEvent, target: DropTarget) {
    const meme = takesMeme(e);
    if (!meme && !carriesAssets(e)) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = 'copy';
    if (!sameTarget(drop, target)) setDrop(target);
    // 짤은 빈 자리를 채우지 않는다: 빈 자리가 밝아지지 않는다
    const what = meme ? null : carriedBy(e);
    if (what !== carried) setCarried(what);
  }

  function leave(e: DragEvent) {
    const next = e.relatedTarget as Node | null;
    if (next && (e.currentTarget as Node).contains(next)) return;
    setDrop(null);
    setCarried(null);
  }

  /** 영상 하나를 놓은 곳: 그 영상을 받는 빈 연속 컷 자리면 그 자리를 채울 필름 띠를, 아니면 그 자리(블록이면 그 바로 아래)에 넣을 띠를 연다. */
  function openVideoOn(target: DropTarget, video: AssetInfo) {
    if (target.kind === 'slot') {
      props.onOpenVideo?.(video, target.index);
      return;
    }
    const i = editable.findIndex((b) => b.id === target.blockId);
    const spot = editable[i];
    if (target.kind === 'blank' && spot && blankTakes(spot, 'video')) props.onFillVideo?.(video, spot.id);
    else props.onOpenVideo?.(video, i + 1);
  }

  // 밖에서 끌어 와 폴더에 복사한 자료를 놓는다: 사진은 목록의 사진처럼, 사진 없이 영상이면 목록의 영상처럼(그 자리의 필름 띠, 빈 연속 컷 자리면 채울 띠).
  // 복사가 끝난 때의 문서로 놓도록 그리기마다 새로 둔다.
  const placeCopied = useRef<(target: DropTarget, copied: AssetInfo[]) => void>(() => undefined);
  placeCopied.current = (target, copied) => {
    const photos = copied.filter((a) => a.kind === 'photo');
    if (photos.length > 0) {
      placePhotos(target, photos.map((a) => a.ref), photos);
      return;
    }
    const clip = copied.find((a) => a.kind === 'video');
    if (clip) openVideoOn(target, clip);
  };

  function dropOn(e: DragEvent, target: DropTarget) {
    e.preventDefault();
    e.stopPropagation();
    setDrop(null);
    setCarried(null);
    if (takesMeme(e)) {
      // 최근 짤: 편집 화면이 활동 폴더로 복사한 뒤 넣는다. 사이 자리는 그 자리에, 짤만 든 묶음은 그 줄에(memeTarget).
      const id = e.dataTransfer.getData(MEME_DRAG_TYPE);
      if (id) props.onDropMeme!(id, target.kind === 'slot' ? { blockId: null, slot: target.index } : { blockId: target.blockId, slot: null });
      return;
    }
    if (carriesOutside(e)) {
      // 브라우저 밖의 파일: 먼저 폴더에 복사하고(편집 화면이 한다), 받은 자료를 목록에서 끌어 온 것처럼 놓는다.
      props.onDropFiles?.(readOutside(e), (copied) => placeCopied.current(target, copied));
      return;
    }
    const refs = readRefs(e);
    if (!refs) return;
    if (carriesVideo(e)) {
      // 영상 하나: 놓은 자리에서 필름 띠를 연다(넣는 것은 띠에서 고른 뒤). 빈 연속 컷 자리면 그 자리를 채울 띠다.
      const video = refs.map((r) => ctx.assets.get(assetKey(r))).find((a) => a?.kind === 'video');
      if (video) openVideoOn(target, video);
      return;
    }
    placePhotos(target, refs);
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
      // 가리킨 블록(손잡이를 드러낸다)
      let over: number | null = null;
      for (let i = 0; i < editable.length; i++) if (blockTops[i]! * scale <= y) over = i;
      if (over !== hover) setHover(over);
      // 사진의 크기 손잡이를 가리키는 동안은 경계 위라도 넣기 자리를 드러내지 않는다(손잡이 옆에 단추가 뜨지 않게, 설계 9.3)
      const onHandle = (e.target as Element).closest?.('.photo-handle');
      for (let i = 0; i < editable.length && !onHandle; i++) {
        if (Math.abs(boundaryY(i) * scale - y) <= NEAR_PX) {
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
    // 글 상자는 사진 위에 그려진다: 사진보다 먼저 본다. 묶음의 빈 곳(.photos-base)은 지금처럼 묶음이다
    const noteId = (t.closest('.note[data-note-id]') as HTMLElement | null)?.dataset.noteId;
    if (noteId) {
      onSelect({ blockId, noteId });
      return;
    }
    const figure = t.closest('figure[data-item-id]') as HTMLElement | null;
    const labelEl = t.closest('.label[data-label-id]') as HTMLElement | null;
    if (figure && labelEl) onSelect({ blockId, itemId: figure.dataset.itemId!, labelId: labelEl.dataset.labelId! });
    else onSelect(figure ? { blockId, itemId: figure.dataset.itemId! } : { blockId });
  }

  function onPaperDoubleClick(e: MouseEvent) {
    const t = e.target as Element;
    // 글 상자를 두 번 누르면 그 자리에서 글 고치기(글 상자는 사진 위에 그려진다: 사진보다 먼저 본다)
    const noteEl = t.closest('section[data-block-type="photos"] > .photos > .note[data-note-id]') as HTMLElement | null;
    const noteBlock = (noteEl?.closest('section[data-block-id]') as HTMLElement | null)?.dataset.blockId;
    if (noteEl && noteBlock && editable.some((b) => b.id === noteBlock)) {
      openNoteEdit(noteBlock, noteEl.dataset.noteId!);
      return;
    }
    // 사진을 두 번 누르면 자르기(고르지 않은 사진도). 사진 위의 자유 글자는 글자의 일이다.
    const figure = t.closest('section[data-block-type="photos"] > .photos > figure[data-item-id]') as HTMLElement | null;
    const photosId = (figure?.closest('section[data-block-id]') as HTMLElement | null)?.dataset.blockId;
    if (figure && photosId && !t.closest('.label') && editable.some((b) => b.id === photosId)) {
      enterCrop(photosId, figure.dataset.itemId!);
      return;
    }
    const section = t.closest('section[data-block-type="text"]') as HTMLElement | null;
    const blockId = section?.dataset.blockId;
    if (blockId && editable.some((b) => b.id === blockId)) setEntry({ kind: 'edit', blockId });
  }

  // ---------- 그리기 ----------
  const s = scale;
  const paperW = story.width * s;
  const pendingCount = props.pendingAssets ? toPhotoInputs(props.pendingAssets, ctx.assets).length : 0;
  const outline = (b: Box | undefined) => b && { left: b.x * s, top: b.y * s, width: b.w * s, height: b.h * s };
  /** 고른 것의 잰 칸: 글 상자, 사진(그 위의 글자를 골라도 사진), 블록 */
  const selGeo = selected
    ? (selected.noteId ? geo.notes[selected.noteId] : selected.itemId ? geo.items[selected.itemId] : geo.blocks[selected.blockId])
    : undefined;
  const selBox = outline(selGeo);
  // 도구 띠는 종이가 갈라진 틈을 덮지 않는다: 고른 것 바로 위·아래에 틈이 있으면 그 틈까지 고른 것으로 보고 자리를 잡는다.
  const barBox = (() => {
    const b = selGeo;
    if (!b || gaps.length === 0) return selBox;
    const g = SPLIT_GAP / s;
    const above = gaps.some((x) => x.y < b.y && x.y > b.y - 1.5 * g);
    const below = gaps.some((x) => x.y > b.y + b.h && x.y < b.y + b.h + 1.5 * g);
    return outline({ ...b, y: b.y - (above ? g : 0), h: b.h + (above ? g : 0) + (below ? g : 0) });
  })();
  const dropBox = drop?.kind === 'block' ? outline(geo.blocks[drop.blockId]) : undefined;
  // 포인터 아래의 빈 자리(설계 6.5): 칸은 제 점선이 밝아지고(아래 효과), 이 틀은 그 위 가운데의 "이 자리에 넣기"만 단다
  const fillBox = drop?.kind === 'blank' ? outline(geo.blocks[drop.blockId]) : undefined;
  const mateBox = moving?.mate ? outline({ x: moving.origin.x + moving.mate.x, y: moving.origin.y + moving.mate.y, w: moving.mate.w, h: moving.mate.h }) : undefined;
  const lineAt = drop?.kind === 'slot' && drop.index < editable.length ? drop.index : railTarget;
  // 밖으로 끄는 사진의 놓을 곳(설계 9.2): 다른 묶음은 틀, 경계는 선(끝의 경계까지), 꽉 찬 묶음은 틀 없이 글만
  const outDrop = moving?.out?.drop ?? null;
  const moveBox = outDrop?.kind === 'block' ? outline(geo.blocks[outDrop.blockId]) : undefined;
  const fullBox = outDrop?.kind === 'full' ? outline(geo.blocks[outDrop.blockId]) : undefined;
  const moveLine = outDrop?.kind === 'slot' ? outDrop.index : null;
  const editBlock = entry?.kind === 'edit' ? story.blocks.find((b) => b.id === entry.blockId) : undefined;
  // 글 상자 입력 칸: 묶음의 잰 원점 위 그 칸, 저장될 글 상자의 글씨(새 글 상자는 NOTE_DEFAULTS). 고치는 글 상자가 사라졌으면 없다
  const noteEntry = (() => {
    if (entry?.kind !== 'note') return null;
    const at = geo.bundles[entry.blockId];
    const note = entry.noteId === undefined ? undefined : findSelection(story, { blockId: entry.blockId, noteId: entry.noteId })?.note;
    if (!at || (entry.noteId !== undefined && !note)) return null;
    return {
      entry,
      note,
      look: note ? { size: note.size, align: note.align, color: note.color } : NOTE_DEFAULTS,
      style: {
        left: `${(at.x + entry.box.x) * s}px`,
        top: `${(at.y + entry.box.y) * s}px`,
        width: `${entry.box.w * s}px`,
        minHeight: `${entry.box.h * s}px`,
      },
    };
  })();
  const isEmpty = editable.length === 0;

  // ---------- 도구 띠의 자리: 고른 것 위(자리가 없으면 아래), 작업 면 안 ----------
  const holder = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const [barAt, setBarAt] = useState<{ left: number; top: number; below: boolean } | null>(null);
  /** 자리를 한 번이라도 잡아 준 띠 요소(.toolbar-anchor). 새로 나타난 띠는 다른 요소다 */
  const placedBar = useRef<HTMLElement | null>(null);
  const anchor = barBox ? `${barBox.left},${barBox.top},${barBox.width},${barBox.height}` : '';
  const placeBar = useCallback(() => {
    const h = holder.current;
    const box = bar.current;
    const el = box?.querySelector<HTMLElement>('.toolbar');
    if (!h || !box || !el || anchor === '') return;
    const [left, top, width, height] = anchor.split(',').map(Number) as [number, number, number, number];
    const stage = h.closest<HTMLElement>('.stage');
    const hr = h.getBoundingClientRect();
    const sr = stage?.getBoundingClientRect();
    // 종이 기준 자리를 작업 면의 내용 좌표로 옮겨 계산하고, 다시 종이 기준으로 돌려준다.
    const dx = stage && sr ? hr.left - sr.left + stage.scrollLeft : 0;
    const dy = stage && sr ? hr.top - sr.top + stage.scrollTop : 0;
    const at = barPosition(
      { left: left + dx, top: top + dy, width, height },
      { width: el.offsetWidth, height: el.offsetHeight },
      { width: stage?.clientWidth || Infinity, scrollTop: stage?.scrollTop ?? 0, height: stage?.clientHeight ?? 0, scrollLeft: stage?.scrollLeft ?? 0 },
    );
    const next = { left: at.left - dx, top: at.top - dy, below: at.below };
    if (placedBar.current !== box) {
      // 새로 나타난 띠는 제 자리에서 6px 올라오며 나타난다(편집 화면 설계 6절). 숨겨 그린 자리(종이의 왼쪽 위나 지난 자리)는 위에서 재느라
      // 브라우저가 이미 셈했다: 그대로 두면 left·top의 움직임(180ms)이 띠를 종이 위로 끌고 와 그동안 고른 사진과 그 손잡이를 덮는다.
      // 첫 자리는 움직임 없이 놓고(셈하게 한 뒤 움직임을 되살린다), 고른 것이 바뀌어 옮길 때만 미끄러진다
      placedBar.current = box;
      box.style.transition = 'none';
      box.style.left = `${next.left}px`;
      box.style.top = `${next.top}px`;
      void box.offsetWidth;
      box.style.transition = '';
    }
    setBarAt((p) => (p && p.left === next.left && p.top === next.top && p.below === next.below ? p : next));
  }, [anchor]);
  // 굴리는 동안에는 띠가 늦게 따라오지 않게 자리 옮김의 움직임을 끈다.
  const scrollIdle = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const placeOnScroll = useCallback(() => {
    bar.current?.classList.add('is-scrolling');
    clearTimeout(scrollIdle.current);
    scrollIdle.current = setTimeout(() => bar.current?.classList.remove('is-scrolling'), 140);
    placeBar();
  }, [placeBar]);
  useEffect(() => () => clearTimeout(scrollIdle.current), []);
  const selKey = selected ? `${selected.blockId}/${selected.itemId ?? ''}/${selected.labelId ?? ''}/${selected.noteId ?? ''}` : '';
  // 끄는 도중에 고른 것이 바뀌면(Esc, 지우기, 되돌리기) 손잡이가 사라져 놓는 일이 오지 않는다: 얹어 둔 값을 걷는다.
  const seenSel = useRef(selKey);
  useLayoutEffect(() => {
    if (seenSel.current === selKey) return;
    seenSel.current = selKey;
    liveNow.current = false;
    setLiveState((was) => {
      if (was) setDragPreview(null);
      return false;
    });
  }, [selKey]);
  // 고른 것이 자르는 사진에서 바뀌면(다른 것을 누름, 글자를 고름, 풀림, 사진이 사라짐) 자르기에서 나간다.
  // 고르지 않은 사진을 두 번 눌렀을 때는 고른 것이 그 사진으로 바뀌어 온다: 그때는 그대로 둔다.
  useLayoutEffect(() => {
    if (cropping === null || (selected?.itemId === cropping && selected.labelId === undefined)) return;
    leaveCrop();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selKey]);

  // 고른 사진(자르기 밖)에 올리면 자르기로 드는 길을 알린다. 종이의 그림은 StoryView가 그리므로 그 figure에 단다.
  useLayoutEffect(() => {
    const id = selected?.labelId === undefined ? selected?.itemId : undefined;
    if (id === undefined || cropOn) return;
    const figure = Array.from(paper.current?.querySelectorAll<HTMLElement>('section[data-block-type="photos"] figure[data-item-id]') ?? [])
      .find((f) => f.dataset.itemId === id);
    if (!figure) return;
    figure.title = CROP_TITLE;
    return () => figure.removeAttribute('title');
  }, [selKey, cropOn, display]);

  // 돌리기: 돌린 사진의 그림이 옛 방향에서 200ms 동안 칸의 가운데를 돈다(템플릿 묶음의 자리 바뀜은 위의 미끄러짐이 맡는다).
  const lastTurns = useRef<Map<string, PhotoItem> | null>(null);
  useLayoutEffect(() => {
    const now = new Map<string, PhotoItem>();
    for (const b of story.blocks) if (b.type === 'photos') for (const it of b.items) now.set(it.id, it);
    const before = lastTurns.current;
    lastTurns.current = now;
    if (!before || !paper.current || reducedMotion()) return;
    for (const f of paper.current.querySelectorAll<HTMLElement>('section[data-block-type="photos"] figure[data-item-id]:not(.missing)')) {
      const was = before.get(f.dataset.itemId!);
      const it = now.get(f.dataset.itemId!);
      const picture = f.firstElementChild as HTMLElement | null; // img 또는 그것을 감싼 span.turn(제 가운데 = 칸의 가운데를 돈다)
      if (!was || !it || (was.turn ?? 0) === (it.turn ?? 0) || !picture || typeof picture.animate !== 'function') continue;
      const delta = ((it.turn ?? 0) - (was.turn ?? 0) + 360) % 360; // 돌리기는 90씩 더한다. 되돌리기는 거꾸로
      const zoom = zoomOf(it);
      // 돌리지 않은 확대 사진은 그림의 transform-origin이 보이는 점(focus)이다: 가운데를 돌도록 그 확대를 가운데 기준으로 다시 적는다.
      // rotate(0)에서는 원래의 scale(zoom)·origin과 똑같이 그려진다(translate의 %는 그림 자신의 크기 기준).
      const dx = Math.round((it.focus.x - 0.5) * 10000) / 100; // % 두 자리(0.3 − 0.5가 −0.19999…가 되지 않게)
      const dy = Math.round((it.focus.y - 0.5) * 10000) / 100;
      const spin = (deg: number): Keyframe => picture.tagName === 'IMG' && zoom !== 1
        ? { transformOrigin: '50% 50%', transform: `rotate(${deg}deg) translate(${dx}%, ${dy}%) scale(${zoom}) translate(${-dx}%, ${-dy}%)` }
        : { rotate: `${deg}deg` };
      picture.animate([spin(delta === 270 ? 90 : -delta), spin(0)], { duration: TURN_MS, easing: EASE_OUT });
    }
  }, [story]);

  // 띠의 자리는 띠의 폭으로 정한다: 사진 띠와 자르기 띠가 바뀌면 다시 잰다.
  // 띠가 새로 나타날 때(사진을 끄는 동안이나 입력 칸이 열린 동안 숨었다가)도 잰다: 그 첫 자리는 미끄러지지 않는다(placeBar). 아래 띠의 조건과 같다
  const barShown = selected !== null && entry === null && moving === null;
  useLayoutEffect(placeBar, [placeBar, selKey, s, cropOn, barShown]);

  // 안내선(설계 9.4, 9.10): 바로 나타나고, 사라지거나 다른 선으로 옮겨 가면 옛 선이 120ms(움직임을 줄이면 80ms) 동안 흐려진다.
  const lines = moving ? guideLines(moving, story.width, s) : NO_LINES;
  const lastLines = useRef(NO_LINES);
  useLayoutEffect(() => {
    const was = lastLines.current;
    lastLines.current = lines;
    const box = root.current?.querySelector<HTMLElement>('.paper-box');
    for (const old of [was.x, was.y]) {
      if (!old || old.key === lines.x?.key || old.key === lines.y?.key || !box || typeof box.animate !== 'function') continue;
      const ghost = document.createElement('i');
      ghost.className = 'guide-fade';
      ghost.setAttribute('aria-hidden', 'true');
      Object.assign(ghost.style, { left: `${old.left}px`, top: `${old.top}px`, width: `${old.width}px`, height: `${old.height}px` });
      box.append(ghost);
      const fade = ghost.animate([{ opacity: 1 }, { opacity: 0 }], { duration: reducedMotion() ? 80 : 120, easing: 'ease-out', fill: 'forwards' });
      fade.onfinish = () => ghost.remove();
      fade.oncancel = () => ghost.remove();
    }
  });

  // 키보드의 초점(설계 9.8): 키로 들어오면 밀대로. 나갈 때 초점이 띠에 있었으면(그 단추가 사라졌다) `자르기`로, 그 단추가 없으면 사진으로.
  const croppedLast = useRef<string | null>(null);
  useLayoutEffect(() => {
    const last = croppedLast.current;
    croppedLast.current = cropOn ? cropping : null;
    if (cropOn) {
      if (!focusSlider.current) return;
      focusSlider.current = false;
      bar.current?.querySelector<HTMLElement>('.crop-slider')?.focus();
      return;
    }
    if (last === null || !barFocus.current) return;
    const active = document.activeElement;
    if (active && active !== document.body && !bar.current?.contains(active)) return; // 초점이 이미 다른 곳으로 갔다
    const button = Array.from(bar.current?.querySelectorAll<HTMLButtonElement>('button') ?? []).find((b) => b.textContent === '자르기');
    if (button) {
      button.focus();
      return;
    }
    const figure = Array.from(paper.current?.querySelectorAll<HTMLElement>('figure[data-item-id]') ?? []).find((f) => f.dataset.itemId === last);
    if (!figure) return;
    figure.tabIndex = -1; // 사진은 차례(Tab)에 들지 않고 초점만 받는다
    figure.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cropOn]);
  useEffect(() => {
    const stage = holder.current?.closest('.stage');
    if (!stage || anchor === '') return;
    stage.addEventListener('scroll', placeOnScroll, { passive: true });
    window.addEventListener('resize', placeBar);
    return () => {
      stage.removeEventListener('scroll', placeOnScroll);
      window.removeEventListener('resize', placeBar);
    };
  }, [placeBar, placeOnScroll, anchor]);

  // 사진 고르기 단추의 차례(보이는 순서)와 자리
  const picks = useMemo(() => {
    if (!selected || !docBlock || entry !== null) return [];
    const rects = bundleGeometry(docBlock, aspectList(docBlock, ctx.assets), story.width).rects;
    return readingOrder(rects).flatMap((i) => {
      const id = docBlock.items[i]!.id;
      const at = geo.items[id];
      return at ? [{ id, at }] : [];
    });
  }, [selected, docBlock, entry, ctx.assets, story.width, geo.items]);

  // 고른 사진 위의 장치 자리
  const itemStyle = itemBox && { left: itemBox.x * s, top: itemBox.y * s, width: itemBox.w * s, height: itemBox.h * s };

  // 동그라미 얼굴 카드의 빈 이름 자리(편집 화면에만): 누르면 그 사진을 고르고 회원 이름부터 고르는 이름 판을 연다
  const faceSlots = useMemo(() => {
    if (entry !== null || cropOn) return [];
    return editable.flatMap((b) =>
      b.type === 'photos' && b.layout === 'circles'
        ? b.items.flatMap((it) => {
            const r = geo.items[it.id];
            return it.title || !r ? [] : [{ blockId: b.id, itemId: it.id, at: faceCard(r, story.width).name }];
          })
        : [],
    );
  }, [editable, geo.items, entry, cropOn, story.width]);

  return (
    <div className="story-pane" ref={root} onClick={() => onSelect(null)}>
      <div className="paper-holder" ref={holder} style={{ width: `${paperW}px` }} onPointerLeave={() => setHover(null)}>
        <p className="sr-only" aria-live="polite" data-announce>{announce}</p>
        <BlockHandles
          blockTops={blockTops}
          end={endY}
          scale={s}
          selectedIndex={selectedIndex >= 0 ? selectedIndex : null}
          hoverIndex={hover}
          onSelect={(i) => onSelect({ blockId: editable[i]!.id })}
          onMove={(from, to) => void send({ type: 'moveBlock', blockId: editable[from]!.id, to })}
          onDragTarget={setRailTarget}
          tags={split ? tags : undefined}
        />
        <div
          className={`paper-box${drop !== null ? ' is-dragging' : ''}${live || wheeling ? ' is-live' : ''}${moving ? ' is-moving' : ''}${moving?.resize ? ' is-resizing' : ''}${cropOn ? ' is-cropping' : ''}${split ? ' is-split' : ''}`}
          style={{
            width: `${paperW}px`,
            height: `${geo.total * s}px`,
            ...(moving?.resize ? { '--resize-cursor': HANDLE_CURSOR[moving.resize.handle] } as CSSProperties : {}),
          }}
          onDragOver={(e) => over(e, targetAt(e))}
          onDragLeave={leave}
          onDrop={(e) => dropOn(e, targetAt(e))}
          onPointerMove={onBoxPointerMove}
          onPointerLeave={() => setNear(null)}
        >
          {sheets.map((sh) => (
            <div
              key={sh.key}
              className={`paper-sheet is-${sh.kind}`}
              data-kind={sh.kind}
              data-blocks={sh.blockIds.join(' ')}
              style={{ left: `${sh.box.x * s}px`, top: `${sh.box.y * s}px`, width: `${sh.box.w * s}px`, height: `${sh.box.h * s}px` }}
              aria-hidden="true"
            />
          ))}
          <div className="paper-clip" onClick={onPaperClick} onDoubleClick={onPaperDoubleClick} onPointerDown={startPhotoDrag}>
            <div
              className={`paper${split ? ' pieces' : ''}`}
              ref={paper}
              style={{ width: `${story.width}px`, transform: `scale(${s})`, ...(split ? { '--split-gap': `${SPLIT_GAP / s}px` } as CSSProperties : {}) }}
            >
              <StoryView story={display} ctx={ctx} />
            </div>
          </div>
          {gaps.map((g) => (
            <div key={g.key} className="paper-gap" style={{ top: `${g.y * s}px` }} aria-hidden="true">
              <Icon name="scissors" size={14} />
              <span className="paper-gap-note">여기서 파일이 나뉩니다</span>
            </div>
          ))}

          {selBox && <div key={`${selected!.blockId}/${selected!.itemId ?? ''}/${selected!.noteId ?? ''}`} className="mark mark-selected" style={selBox} aria-hidden="true" />}
          {dropBox && (
            <div className="mark mark-drop" style={dropBox} aria-hidden="true">
              <span className="mark-note">이 묶음에 더하기</span>
            </div>
          )}
          {fillBox && (
            <div key={`fill-${filling}`} className="mark mark-fill" style={fillBox} aria-hidden="true">
              <span className="mark-note">{FILL_HERE}</span>
            </div>
          )}
          {mateBox && (
            <div className="mark mark-drop mark-swap" style={mateBox} aria-hidden="true">
              <span className="mark-note">자리 바꾸기</span>
            </div>
          )}
          {lineAt !== null && (
            <div className="mark-line" style={{ top: `${boundaryY(lineAt) * s}px` }} aria-hidden="true">
              <span className="mark-note">여기에 넣기</span>
            </div>
          )}
          {moveBox && (
            <div key={`move-${outDrop!.kind === 'block' ? outDrop!.blockId : ''}`} className="mark mark-drop" style={moveBox} aria-hidden="true">
              <span className="mark-note">이 묶음으로 옮기기</span>
            </div>
          )}
          {moveLine !== null && (
            <div key={`line-${moveLine}`} className="mark-line" style={{ top: `${boundaryY(moveLine) * s}px` }} aria-hidden="true">
              <span className="mark-note">여기에 새 묶음으로</span>
            </div>
          )}
          {fullBox && (
            <div className="mark mark-full" style={fullBox} aria-hidden="true">
              <span className="mark-note">{`사진 ${MAX_PER_BLOCK}장이 다 찼습니다`}</span>
            </div>
          )}

          {cropOn && docBlock && docItem && cropArea && (
            <CropLayer
              key={docItem.id}
              style={{ left: cropArea.x * s, top: cropArea.y * s, width: cropArea.w * s, height: cropArea.h * s }}
              blockId={docBlock.id}
              width={cropArea.w}
              height={cropArea.h}
              scale={s}
              aspect={assetAspect(docItem.src, ctx.assets)}
              turn={docItem.turn}
              now={cropNow}
              onPreview={(v) => {
                setLive(v !== null);
                // 그만두면 모아 둔 값(휠)이 있던 모습으로 돌아간다
                setDragPreview(v ? cropCmd(v) : (nudge.current?.cmd ?? null));
              }}
              onCommit={(v) => {
                setLive(false);
                commitAfterPending(cropCmd(v)!);
              }}
              onWheel={cropWheel}
            />
          )}
          {!cropOn && docBlock && docItem && shownItem && itemStyle && (
            <LabelLayer
              style={itemStyle}
              blockId={docBlock.id}
              labels={shownItem.labels}
              sizes={geo.labels}
              scale={s}
              selectedId={selected?.labelId}
              onSelect={(labelId) => onSelect({ blockId: docBlock.id, itemId: docItem.id, labelId })}
              onPreview={(labelId, patch) => {
                setLive(patch !== null);
                setDragPreview(patch && { type: 'updateLabel', blockId: docBlock.id, itemId: docItem.id, labelId, patch });
              }}
              onCommit={(labelId, patch) => {
                setLive(false);
                commitAfterPending({ type: 'updateLabel', blockId: docBlock.id, itemId: docItem.id, labelId, patch });
              }}
            />
          )}
          {/* 크기 손잡이: 사진째 고른 동안만(글자를 고르면 글자의 손잡이만, 자르는 동안에는 없다) */}
          {!cropOn && docBlock && docItem && itemBox && selected?.labelId === undefined && (
            <PhotoHandles
              key={docItem.id}
              rect={itemBox}
              scale={s}
              blockId={docBlock.id}
              active={moving?.resize?.handle}
              onStart={startResize}
              {...(ratioLocked(docBlock) ? { cornersOnly: true, cornerTitle: FACE_CORNER_TITLE } : {})}
            />
          )}
          {/* 고른 글 상자의 크기 손잡이(글 상자 설계 8장): 그려진 칸(잰 높이) 위에. 글을 고치는 동안에는 없다 */}
          {found?.note && noteBox && entry === null && (
            <PhotoHandles
              key={`note-${found.note.id}`}
              rect={noteBox}
              scale={s}
              blockId={found.block.id}
              active={moving?.resize?.handle}
              cornerTitle={NOTE_CORNER_TITLE}
              onStart={startResize}
            />
          )}
          {/* 사진 고르기 단추: 묶음이나 그 안의 사진을 골랐을 때만. Tab으로 가고(보이는 순서), 마우스는 지나간다(초점 테두리만 보인다) */}
          {picks.map(({ id, at }, n) => (
            <button
              key={id}
              type="button"
              className="photo-pick"
              data-item-id={id}
              aria-label={`사진 ${n + 1} / ${picks.length} 고르기`}
              style={{ left: at.x * s, top: at.y * s, width: at.w * s, height: at.h * s }}
              onClick={(e) => {
                e.stopPropagation(); // Space: 사진을 고른다(Enter는 key 듣기가 맡는다). 종이 밖 누르기로 고른 것이 풀리지 않게
                if (selected?.itemId !== id || selected.labelId !== undefined) onSelect({ blockId: selected!.blockId, itemId: id });
              }}
            />
          ))}
          {!moving && faceSlots.map(({ blockId, itemId, at }) => (
            <button
              key={itemId}
              type="button"
              className="face-slot"
              data-overlay-block={blockId}
              title="이 사진의 제목이 동그라미 아래 이름이 됩니다"
              style={faceSlotStyle(at, s)}
              onClick={(e) => {
                e.stopPropagation();
                onSelect({ blockId, itemId });
                setNameFor(`${blockId}/${itemId}`);
              }}
            >
              이름 넣기
            </button>
          ))}
          {moving?.resize && (
            <span
              className="resize-size num"
              style={{
                left: `${(moving.origin.x + moving.resize.box.x + moving.resize.box.w / 2) * s}px`,
                top: `${(moving.origin.y + moving.resize.box.y + moving.resize.box.h) * s}px`,
              }}
              aria-hidden="true"
            >
              {`${moving.resize.box.w} × ${moving.resize.box.h}`}
            </span>
          )}
          {lines.x && <i className="guide guide-x" style={{ left: lines.x.left, top: lines.x.top, height: lines.x.height }} aria-hidden="true" />}
          {lines.y && <i className="guide guide-y" style={{ left: lines.y.left, top: lines.y.top, width: lines.y.width }} aria-hidden="true" />}

          {editable.map((b, i) => (
            <DropSlot
              key={b.id}
              index={i}
              variant="between"
              top={boundaryY(i) * s}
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
              style={{ top: `${boundaryY(entry.at) * s}px` }}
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
          {noteEntry && (
            <TextEntry
              key={`note-${noteEntry.entry.blockId}/${noteEntry.entry.noteId ?? ''}`}
              initial={noteEntry.note?.text ?? ''}
              scale={s}
              label={noteEntry.note ? '글 고치기' : '넣을 글'}
              look={noteEntry.look}
              maxLength={NOTE_TEXT_MAX}
              style={noteEntry.style}
              onCommit={(text, height) => commitNote(noteEntry.entry, text, height)}
              onCancel={() => setEntry(null)}
            />
          )}
          {/* ⊕는 블록을 골랐을 때만: 사진이나 글 상자를 고르면 그 아래 변 손잡이를 덮지 않게(설계 9.3) */}
          {selected && selected.itemId === undefined && selected.noteId === undefined && selBox && entry === null && (
            <button
              type="button"
              className="add-below"
              style={{ top: `${(geo.blocks[selected.blockId]?.y ?? 0) * s + (geo.blocks[selected.blockId]?.h ?? 0) * s}px` }}
              aria-label="아래에 글 넣기"
              title="아래에 글 넣기"
              onClick={(e) => {
                e.stopPropagation();
                setEntry({ kind: 'insert', at: selectedIndex + 1 });
              }}
            >
              <Icon name="plus" size={16} />
            </button>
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
              onTemplate={props.onStartTemplate}
              active={drop?.kind === 'slot' && drop.index === editable.length}
              pendingCount={pendingCount}
              {...slotHandlers(editable.length)}
            />
          )}
        </div>
        {selected && entry === null && !moving && (
          <div
            className={`toolbar-anchor${barAt?.below ? ' is-below' : ''}`}
            ref={bar}
            style={barAt ? { left: `${barAt.left}px`, top: `${barAt.top}px` } : { left: 0, top: 0, visibility: 'hidden' }}
            onFocus={() => (barFocus.current = true)}
            onBlur={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) barFocus.current = false;
            }}
          >
            {seqBlank ? <BlankBar blockId={seqBlank.id} run={sendFromBar} /> : <Toolbar
              story={story}
              selected={selected}
              members={props.members ?? NO_MEMBERS}
              run={sendFromBar}
              onSelect={onSelect}
              assets={ctx.assets}
              urlFor={ctx.urlFor}
              onEditText={(blockId) => setEntry({ kind: 'edit', blockId })}
              onAddNote={openNewNote}
              onEditNote={openNoteEdit}
              onChangeCuts={props.onChangeCuts}
              onChangeGif={props.onChangeGif}
              onGifSpeed={props.onGifSpeed}
              remakingGifs={props.remakingGifs}
              gifErrors={props.gifErrors}
              openTitleFor={props.openTitleFor}
              openNameFor={nameFor}
              crop={cropOn ? { itemId: cropping!, zoom: cropState.current?.shown.zoom ?? zoomOf(shownItem ?? docItem!) } : null}
              onCrop={(itemId, fromKeys) => {
                if (itemId === null) leaveCrop();
                else enterCrop(selected.blockId, itemId, fromKeys);
              }}
              onZoom={zoomTo}
              onCropKey={(key) => cropKeys?.slider(key) ?? false}
              onResetCrop={resetCrop}
              onReplace={props.onReplace}
              replacing={props.replacing}
            />}
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * 고른 빈 연속 컷 자리의 작은 띠(설계 6.5): 왼쪽에서 영상을 누르면 이 자리를 채운다는 알림, 복제, 지우기. 옮기기는 블록 손잡이와 Alt+↑/↓다.
 * 도구 띠(Toolbar)는 빈 자리를 모른다. 빈 사진 자리의 띠(배치 고르기 판, 복제, 지우기)는 UI 세션의 도구 띠가 맡는다.
 */
function BlankBar(props: { blockId: string; run(cmd: Command): unknown }): React.JSX.Element {
  const { blockId, run } = props;
  return (
    <div className="toolbar-wrap" onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
      <div className="toolbar float blank-bar" role="toolbar" aria-label="연속 컷 자리 도구">
        <span className="bar-status bar-waiting" role="status">{PICK_VIDEO}</span>
        <span className="bar-sep" aria-hidden="true" />
        <button type="button" className="bar-btn" title="이 자리를 바로 아래에 하나 더 만듭니다" onClick={() => run({ type: 'duplicateBlock', blockId })}>
          <Icon name="copy" />
          복제
        </button>
        <span className="bar-sep" aria-hidden="true" />
        <button type="button" className="icon-btn is-danger" aria-label="빈 자리 지우기" title="빈 자리 지우기 (Delete)" onClick={() => run({ type: 'removeBlock', blockId })}>
          <Icon name="trash" />
        </button>
      </div>
    </div>
  );
}
