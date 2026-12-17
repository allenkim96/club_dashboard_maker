import { z } from 'zod';
import { groupPhotos, type PhotoInput } from './arrange';
import { effectiveKind, LAYOUT_FIT, LAYOUT_NAMES } from './layout';
import { faceCard, floatingOf, looksOf } from './looks';
import { fitNote, lineHeight, NO_NOTE, NOTE_MIN_W, NOTE_ONLY_PHOTOS, NOTE_SAME, NOTE_SIZE, notesBottom, noteTextProblem, refitNote } from './notes';
import { scaleEdges, WIDTH_BAD, WIDTH_RANGE, WIDTH_SAME } from './width';
import { expandTemplate, TemplateBlocksSchema, type TemplateBlock } from './templates';
import { bundleBottom, bundleBoxes, cleanZoom, fitBox, heightLimit, hits, isFree, orderAfter, placeBelow, readingOrder, repairBoxes, round4, safeAspect, sameBox, swapChangesOrder, tidyBoxes, turnedAspect, turnedBox } from './place';
import {
  docVersion, hintFits, LAYOUT_KINDS, type AssetRef, type BlankBlock, type Block, type Box, type GifBlock, type Label, type LayoutKind, type Note, type Overlay, type PhotoItem,
  type PhotosBlock, type SequenceBlock, type SequenceCut, type Story, type TextBlock,
} from './types';

/** 이미 만들어 둔 컷 파일과 그 시각. 명령은 파일을 만들거나 읽지 않는다. */
export type CutInput = { src: AssetRef; t: number };
/** 이미 만들어 둔 움짤 파일과 그 구간·크기(makeGif가 돌려준 것). */
export type GifInput = Omit<GifBlock, 'id' | 'type'>;
/** 사진 id → 돌리기 전 가로/세로(자료 목록의 값). 명령은 값마다 safeAspect를 지난 뒤에 쓴다. */
export type Aspects = Record<string, number>;

export type Command =
  /** layout을 주면 새로 만든 모든 묶음의 배치가 그것이다(없으면 'auto'). */
  | { type: 'insertPhotos'; at: number; photos: PhotoInput[]; layout?: LayoutKind }
  | { type: 'insertSequence'; at: number; video: AssetRef; cuts: CutInput[] }
  | { type: 'setSequenceCuts'; blockId: string; cuts: CutInput[] }
  | { type: 'insertGif'; at: number; gif: GifInput }
  /** 구간·속도를 바꿔 다시 만든 결과로 바꾼다. 영상(video)은 같아야 한다. */
  | { type: 'setGifRange'; blockId: string; gif: GifInput }
  /** layout을 주면 더한 뒤 그 묶음의 배치를 그것으로 바꾼다. 직접 놓은 묶음에는 줄 수 없다. */
  | { type: 'addPhotosToBlock'; blockId: string; photos: PhotoInput[]; layout?: LayoutKind }
  | { type: 'insertText'; at: number; text: string }
  | { type: 'updateText'; blockId: string; paragraphs: string[] }
  | { type: 'removeBlock'; blockId: string }
  | { type: 'moveBlock'; blockId: string; to: number }
  | { type: 'removePhoto'; blockId: string; itemId: string }
  | { type: 'setLayout'; blockId: string; layout: LayoutKind }
  | { type: 'setFocus'; blockId: string; itemId: string; focus: { x: number; y: number } }
  | { type: 'setTitle'; blockId: string; itemId?: string; title: Overlay | null }
  | { type: 'textToTitle'; blockId: string }
  | { type: 'titleToText'; blockId: string }
  | { type: 'addLabel'; blockId: string; itemId: string; label: Omit<Label, 'id'> }
  | { type: 'updateLabel'; blockId: string; itemId: string; labelId: string; patch: Partial<Omit<Label, 'id'>> }
  | { type: 'removeLabel'; blockId: string; itemId: string; labelId: string }
  | { type: 'addLogo' }
  | { type: 'setTitleText'; title: string }
  /**
   * 사진 하나의 자리와 크기(묶음 기준 px). 템플릿 묶음은 처음 손댈 때 aspects로 모든 사진의 자리를 얼린다.
   * labels: 그 사진 위 글자들의 새 자리(0~1). 사진을 줄일 때 글자가 밖으로 나가지 않게 화면이 함께 싣는다.
   */
  | { type: 'setItemBox'; blockId: string; itemId: string; box: Box; aspects?: Aspects; labels?: { id: string; x: number; y: number }[] }
  /** 직접 놓은 묶음의 칸을 위로, 왼쪽으로 당겨 빈틈을 없앤다. */
  | { type: 'tidyBlock'; blockId: string }
  /** to: 보이는 순서에서의 새 자리. 템플릿 묶음은 aspects가 필요하다. */
  | { type: 'reorderPhoto'; blockId: string; itemId: string; to: number; aspects?: Aspects }
  /** 한 묶음의 두 사진이 자리를 맞바꾼다. 템플릿 묶음은 aspects가 필요하다. */
  | { type: 'swapPhotos'; blockId: string; a: string; b: string; aspects?: Aspects }
  /**
   * 사진 하나를 다른 묶음의 끝으로(to.blockId), 또는 한 장짜리 새 묶음으로(to.at) 옮긴다. box는 따라가지 않는다.
   * at: 명령을 하기 전 블록 목록의 경계 번호(경계 i는 blocks[i]의 바로 앞, n은 맨 끝). aspect: 그 사진의 돌리기 전 비율.
   */
  | { type: 'movePhoto'; blockId: string; itemId: string; to: { blockId: string } | { at: number }; aspect: number }
  /** src만 새것으로. 자리·글자는 그대로, 보이는 부분은 가운데로, 확대·돌리기는 지운다. */
  | { type: 'replacePhoto'; blockId: string; itemId: string; src: AssetRef }
  /** 칸 안 확대(1~4). focus가 있으면 함께 바꾼다(포인터 자리를 붙잡고 확대할 때). */
  | { type: 'setZoom'; blockId: string; itemId: string; zoom: number; focus?: { x: number; y: number } }
  /** 시계 방향으로 90도. 보이는 부분도 함께 돈다. 직접 놓은 묶음은 들어갈 때만 칸이 폭과 높이를 맞바꾼다. */
  | { type: 'turnPhoto'; blockId: string; itemId: string }
  /** 블록을 깊게 복사해 바로 아래에 넣는다. 블록·사진·글자·컷의 id는 모두 새것이다. 로고 블록은 거절. */
  | { type: 'duplicateBlock'; blockId: string }
  /** 틀의 블록을 at 자리에 새 id로 펼쳐 넣는다(설계 6.3, templates.ts의 expandTemplate). members: 회원마다 자리에 들어갈 이름. */
  | { type: 'applyTemplate'; at: number; blocks: TemplateBlock[]; members: string[] }
  /** 빈 자리를 채운다: 사진 자리는 photos, 연속 컷 자리는 sequence(정확히 하나). 채운 블록은 자리의 id·제목(사진은 배치도)을 이어받는다. */
  | { type: 'fillBlank'; blockId: string; photos?: PhotoInput[]; sequence?: { video: AssetRef; cuts: CutInput[] } }
  /** 사진 묶음에 글 상자를 새 id로 끝에 더한다(글 상자 설계 7장). 받기 전에 fitNote로 다듬는다. */
  | { type: 'addNote'; blockId: string; note: Omit<Note, 'id'> }
  /**
   * 고칠 것만 바꾼다(box는 통째로). 그 뒤 addNote와 같이 검사하고 다듬는다: box가 있으면 h는 max(받은 h, 최소 높이, 글 높이),
   * 없으면(글·크기·색·정렬) 새 글 높이 + 지금의 남는 높이(refitNote). 다듬은 글 상자가 지금과 같으면 NOTE_SAME으로 거절한다.
   */
  | { type: 'updateNote'; blockId: string; noteId: string; patch: Partial<Omit<Note, 'id'>> }
  /** 글 상자를 뺀다. 마지막 글 상자면 notes를 지운다. */
  | { type: 'removeNote'; blockId: string; noteId: string }
  | { type: 'setWidth'; width: number };

const AssetRefSchema = z.object({ root: z.enum(['activity', 'club']), path: z.string() });
const PhotoInputSchema = z.object({
  src: AssetRefSchema,
  takenAt: z.number().nullable(),
  aspect: z.number(),
});
const OverlaySchema = z.object({ text: z.string(), color: z.string(), size: z.number() });
const LabelBodyShape = {
  text: z.string(), x: z.number(), y: z.number(),
  rotate: z.number(), color: z.string(), size: z.number(),
};
const LayoutSchema = z.enum(LAYOUT_KINDS);
const CutInputSchema = z.object({ src: AssetRefSchema, t: z.number() });
const GifInputSchema = z.object({
  video: AssetRefSchema, from: z.number(), to: z.number(), speed: z.union([z.literal(1), z.literal(0.5)]),
  src: AssetRefSchema, width: z.number(), height: z.number(), bytes: z.number(),
});
const id = z.string();
const BoxSchema = z.object({ x: z.number(), y: z.number(), w: z.number(), h: z.number() });
const NoteBodyShape = {
  text: z.string(), box: BoxSchema, size: z.number(), color: z.string(), align: z.enum(['left', 'center']),
};

export const CommandSchema: z.ZodType<Command> = z.discriminatedUnion('type', [
  z.object({ type: z.literal('insertPhotos'), at: z.number(), photos: z.array(PhotoInputSchema), layout: LayoutSchema.optional() }),
  z.object({ type: z.literal('insertSequence'), at: z.number(), video: AssetRefSchema, cuts: z.array(CutInputSchema) }),
  z.object({ type: z.literal('setSequenceCuts'), blockId: id, cuts: z.array(CutInputSchema) }),
  z.object({ type: z.literal('insertGif'), at: z.number(), gif: GifInputSchema }),
  z.object({ type: z.literal('setGifRange'), blockId: id, gif: GifInputSchema }),
  z.object({ type: z.literal('addPhotosToBlock'), blockId: id, photos: z.array(PhotoInputSchema), layout: LayoutSchema.optional() }),
  z.object({ type: z.literal('insertText'), at: z.number(), text: z.string() }),
  z.object({ type: z.literal('updateText'), blockId: id, paragraphs: z.array(z.string()) }),
  z.object({ type: z.literal('removeBlock'), blockId: id }),
  z.object({ type: z.literal('moveBlock'), blockId: id, to: z.number() }),
  z.object({ type: z.literal('removePhoto'), blockId: id, itemId: id }),
  z.object({ type: z.literal('setLayout'), blockId: id, layout: LayoutSchema }),
  z.object({
    type: z.literal('setFocus'), blockId: id, itemId: id,
    focus: z.object({ x: z.number(), y: z.number() }),
  }),
  z.object({
    type: z.literal('setTitle'), blockId: id, itemId: id.optional(), title: OverlaySchema.nullable(),
  }),
  z.object({ type: z.literal('textToTitle'), blockId: id }),
  z.object({ type: z.literal('titleToText'), blockId: id }),
  z.object({ type: z.literal('addLabel'), blockId: id, itemId: id, label: z.object(LabelBodyShape) }),
  z.object({
    type: z.literal('updateLabel'), blockId: id, itemId: id, labelId: id,
    patch: z.object(LabelBodyShape).partial(),
  }),
  z.object({ type: z.literal('removeLabel'), blockId: id, itemId: id, labelId: id }),
  z.object({ type: z.literal('addLogo') }),
  z.object({ type: z.literal('setTitleText'), title: z.string() }),
  z.object({
    type: z.literal('setItemBox'), blockId: id, itemId: id, box: BoxSchema,
    aspects: z.record(z.string(), z.number()).optional(),
    labels: z.array(z.object({ id, x: z.number(), y: z.number() })).optional(),
  }),
  z.object({ type: z.literal('tidyBlock'), blockId: id }),
  z.object({
    type: z.literal('reorderPhoto'), blockId: id, itemId: id, to: z.number(),
    aspects: z.record(z.string(), z.number()).optional(),
  }),
  z.object({
    type: z.literal('swapPhotos'), blockId: id, a: id, b: id,
    aspects: z.record(z.string(), z.number()).optional(),
  }),
  z.object({
    type: z.literal('movePhoto'), blockId: id, itemId: id, aspect: z.number(),
    to: z.union([z.object({ blockId: id }).strict(), z.object({ at: z.number() }).strict()]),
  }),
  z.object({ type: z.literal('replacePhoto'), blockId: id, itemId: id, src: AssetRefSchema }),
  z.object({
    type: z.literal('setZoom'), blockId: id, itemId: id, zoom: z.number(),
    focus: z.object({ x: z.number(), y: z.number() }).optional(),
  }),
  z.object({ type: z.literal('turnPhoto'), blockId: id, itemId: id }),
  z.object({ type: z.literal('duplicateBlock'), blockId: id }),
  z.object({ type: z.literal('applyTemplate'), at: z.number(), blocks: TemplateBlocksSchema, members: z.array(z.string()) }),
  z.object({
    type: z.literal('fillBlank'), blockId: id, photos: z.array(PhotoInputSchema).optional(),
    sequence: z.object({ video: AssetRefSchema, cuts: z.array(CutInputSchema) }).optional(),
  }),
  z.object({ type: z.literal('addNote'), blockId: id, note: z.object(NoteBodyShape) }),
  z.object({ type: z.literal('updateNote'), blockId: id, noteId: id, patch: z.object(NoteBodyShape).partial() }),
  z.object({ type: z.literal('removeNote'), blockId: id, noteId: id }),
  z.object({ type: z.literal('setWidth'), width: z.number() }),
]);

/** 사용자에게 그대로 보여 주는 짧은 한국어 메시지를 담는다. */
export class CommandError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CommandError';
  }
}

/** 한 묶음의 사진 수 한도(설계 5.2). 처음 넣을 때 자동으로 묶는 장수(arrange.ts의 MAX_PER_GROUP)와는 따로다. */
export const MAX_PER_BLOCK = 12;
/** tidyBlock이 동그라미 얼굴 묶음을 거절하는 문장(설계 5.4): 당겨 붙이면 칸 사이와 가운데 정렬이 없어진다. */
export const TIDY_CIRCLES = '동그라미 얼굴 묶음은 빈틈 정리를 하지 않습니다. 배치를 다시 고르세요';
/** fillBlank의 거절 문장(설계 6.3). */
export const NOT_BLANK = '빈 자리가 아닙니다';
export const WRONG_FILL = '사진 자리에는 사진을, 연속 컷 자리에는 영상을 넣으세요';
/** applyTemplate이 펼칠 블록이 없을 때. */
export const EMPTY_TEMPLATE = '틀에 블록이 없습니다';
/** 사진 칸이나 글 상자의 아래 끝이 heightLimit을 넘을 때(설계 7.4, 글 상자 설계 7장). */
export const TOO_TALL = '묶음이 너무 길어집니다. 사진을 다른 묶음으로 나누세요';

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const clampInt = (v: number, lo: number, hi: number) => clamp(Math.trunc(v), lo, hi);

function blockIndex(story: Story, blockId: string): number {
  const i = story.blocks.findIndex(b => b.id === blockId);
  if (i < 0) throw new CommandError('블록을 찾을 수 없습니다');
  return i;
}

function photosBlock(story: Story, blockId: string): PhotosBlock {
  const b = story.blocks[blockIndex(story, blockId)]!;
  if (b.type !== 'photos') throw new CommandError('사진 블록이 아닙니다');
  return b;
}

function sequenceBlock(story: Story, blockId: string): SequenceBlock {
  const b = story.blocks[blockIndex(story, blockId)]!;
  if (b.type !== 'sequence') throw new CommandError('연속 컷 블록이 아닙니다');
  return b;
}

function gifBlock(story: Story, blockId: string): GifBlock {
  const b = story.blocks[blockIndex(story, blockId)]!;
  if (b.type !== 'gif') throw new CommandError('움짤 블록이 아닙니다');
  return b;
}

/** 블록 제목을 얹을 수 있는 블록: 사진 묶음과 연속 컷. withBlank면 빈 자리도(setTitle만 받는다, 설계 6.3). */
function titledBlock(story: Story, blockId: string, withBlank = false): PhotosBlock | SequenceBlock | BlankBlock {
  const b = story.blocks[blockIndex(story, blockId)]!;
  if (b.type === 'photos' || b.type === 'sequence' || (withBlank && b.type === 'blank')) return b;
  throw new CommandError('사진 블록이 아닙니다');
}

function textBlock(story: Story, blockId: string): TextBlock {
  const b = story.blocks[blockIndex(story, blockId)]!;
  if (b.type !== 'text') throw new CommandError('글 블록이 아닙니다');
  return b;
}

function photoItem(story: Story, blockId: string, itemId: string): PhotoItem {
  const item = photosBlock(story, blockId).items.find(it => it.id === itemId);
  if (!item) throw new CommandError('사진을 찾을 수 없습니다');
  return item;
}

function findLabel(item: PhotoItem, labelId: string): Label {
  const label = item.labels.find(l => l.id === labelId);
  if (!label) throw new CommandError('라벨을 찾을 수 없습니다');
  return label;
}

/** 글 상자를 둘 블록: 사진 묶음만. 없는 블록은 다른 명령과 같은 문장이다. */
function noteBundle(story: Story, blockId: string): PhotosBlock {
  const b = story.blocks[blockIndex(story, blockId)]!;
  if (b.type !== 'photos') throw new CommandError(NOTE_ONLY_PHOTOS);
  return b;
}

function findNote(block: PhotosBlock, noteId: string): Note {
  const note = block.notes?.find(n => n.id === noteId);
  if (!note) throw new CommandError(NO_NOTE);
  return note;
}

/**
 * 받을 글 상자를 검사하고 다듬는다(글 상자 설계 7장): 글이 비었거나 길면 그 문장으로 거절, fitNote, 다듬은 아래 끝이
 * heightLimit(지금 묶음 높이)을 넘으면 TOO_TALL. 지금 묶음 높이는 글 상자들의 아래 끝과, 직접 놓은 묶음이면 사진 칸의 아래 끝
 * 가운데 큰 쪽이다(템플릿 묶음의 칸 높이는 비율 없이 모른다). block은 고치기 전의 묶음. 돌려주는 값은 글 상자의 필드만 가진다(id는 없다).
 */
function acceptNote(block: PhotosBlock, body: Omit<Note, 'id'>, width: number): Omit<Note, 'id'> {
  const problem = noteTextProblem(body.text);
  if (problem !== null) throw new CommandError(problem);
  const { text, box, size, color, align } = fitNote(body, width);
  const height = Math.max(notesBottom(block), isFree(block) ? bundleBottom(bundleBoxes(block, [], width)) : 0);
  if (box.y + box.h > heightLimit(height)) throw new CommandError(TOO_TALL);
  return { text, box, size, color, align };
}

/** 로고 블록이 있으면 항상 맨 끝이므로, 넣거나 옮길 수 있는 마지막 자리는 로고 앞이다. */
export function insertLimit(blocks: readonly Block[]): number {
  return blocks[blocks.length - 1]?.type === 'logo' ? blocks.length - 1 : blocks.length;
}

/**
 * movePhoto(설계 6.6)가 그 놓을 곳을 거절하는 까닭: 가는 묶음이 떠나는 묶음이다(same), 가는 블록이 없거나 사진 묶음이 아니다(notPhotos:
 * 명령은 photosBlock의 말로 거절한다), 가는 사진 묶음에 이미 MAX_PER_BLOCK장이 있다(full), 한 장뿐인 묶음의 사진을 제 묶음 바로 위·아래
 * 경계로 옮긴다(inPlace, 경계는 명령처럼 [0, 로고 앞]으로 자른 뒤에 견준다). 받아들이면 null. 순서는 명령이 거절하는 순서와 같다.
 * 떠나는 블록과 사진은 보지 않는다(명령은 그것을 먼저 거절한다). 화면의 놓을 곳(src/web/photoDrag.ts의 dropFor)도 이것으로 가린다:
 * 명령이 거절할 곳을 화면이 내놓지 않게, 규칙은 여기 하나다.
 */
export function moveRefusal(
  blocks: readonly Block[], blockId: string, to: { blockId: string } | { at: number },
): 'same' | 'notPhotos' | 'full' | 'inPlace' | null {
  if ('blockId' in to) {
    if (to.blockId === blockId) return 'same';
    const dest = blocks.find(b => b.id === to.blockId);
    if (dest?.type !== 'photos') return 'notPhotos';
    return dest.items.length >= MAX_PER_BLOCK ? 'full' : null;
  }
  const fromIndex = blocks.findIndex(b => b.id === blockId);
  const from = blocks[fromIndex];
  const at = clampInt(to.at, 0, insertLimit(blocks));
  return from?.type === 'photos' && from.items.length === 1 && (at === fromIndex || at === fromIndex + 1) ? 'inPlace' : null;
}

function toItem(p: PhotoInput, newId: () => string): PhotoItem {
  return { id: newId(), src: p.src, focus: { x: 0.5, y: 0.5 }, labels: [] };
}

function toBlocks(photos: PhotoInput[], newId: () => string, layout: LayoutKind = 'auto'): PhotosBlock[] {
  return groupPhotos(photos).map(group => {
    requireFit(layout, group.length);
    return { id: newId(), type: 'photos' as const, layout, items: group.map(p => toItem(p, newId)) };
  });
}

export const ADD_LAYOUT_FREE = '직접 놓은 묶음에는 배치를 함께 바꿀 수 없습니다';

/** 넣을 때 함께 고르는 배치는 그 사진 수에 맞는 것이어야 한다(LAYOUT_FIT). */
function requireFit(layout: LayoutKind, n: number): void {
  const { min, max } = LAYOUT_FIT[layout];
  if (n < min || n > max) throw new CommandError(`'${LAYOUT_NAMES[layout]}' 배치는 사진 ${min}~${max}장에 맞습니다`);
}

/** 제목과 자유 글자의 글자 크기(px) 범위. */
const MIN_SIZE = 8;
const MAX_SIZE = 200;

function normalizeLabel(l: Label): void {
  l.x = clamp(l.x, 0, 1);
  l.y = clamp(l.y, 0, 1);
  l.rotate = clamp(l.rotate, -45, 45);
  l.size = clamp(l.size, MIN_SIZE, MAX_SIZE);
}

function applyOverlay(target: { title?: Overlay }, title: Overlay | null): void {
  if (title === null || title.text.trim() === '') delete target.title;
  else target.title = { ...title, size: clamp(title.size, MIN_SIZE, MAX_SIZE) };
}

/** 사진 없이 넣으면 빈 되돌리기 단계만 남는다. */
function requirePhotos(photos: PhotoInput[]): void {
  if (photos.length === 0) throw new CommandError('넣을 사진이 없습니다');
}

const MIN_CUTS = 4;
const MAX_CUTS = 6;

/**
 * 컷을 시각 순서로 만든다. reuse: 같은 파일(src)의 컷이 이미 있으면 그 id를 다시 쓴다(한 번씩).
 * 4~6개가 아니면 CommandError.
 */
function toCuts(cuts: CutInput[], newId: () => string, reuse: SequenceCut[] = []): SequenceCut[] {
  if (cuts.length < MIN_CUTS || cuts.length > MAX_CUTS) throw new CommandError('연속 컷은 4~6컷이어야 합니다.');
  const srcKey = (r: AssetRef) => `${r.root}:${r.path}`;
  const free = new Map<string, string[]>();
  for (const c of reuse) free.set(srcKey(c.src), [...(free.get(srcKey(c.src)) ?? []), c.id]);
  return [...cuts]
    .sort((a, b) => a.t - b.t)
    .map((c) => ({ id: free.get(srcKey(c.src))?.shift() ?? newId(), src: c.src, t: c.t }));
}

/** 움짤 파일은 활동 폴더의 등록/_도구/움짤 바로 아래에 있는 .gif다. */
const GIF_SRC = /^등록\/_도구\/움짤\/[^/\\:]+\.gif$/;
const isCount = (n: number) => Number.isInteger(n) && n > 0;

/** makeGif가 돌려준 모양인지 본다. 아니면 CommandError. 파일은 열어 보지 않는다. */
function toGif(gif: GifInput): GifInput {
  const { video, from, to, speed, src, width, height, bytes } = gif;
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || from >= to) throw new CommandError('움짤 구간이 올바르지 않습니다');
  if (speed !== 1 && speed !== 0.5) throw new CommandError('움짤 속도가 올바르지 않습니다');
  if (!isCount(width) || !isCount(height) || !isCount(bytes)) throw new CommandError('움짤 크기가 올바르지 않습니다');
  if (src.root !== 'activity' || !GIF_SRC.test(src.path)) throw new CommandError('움짤 파일이 올바르지 않습니다');
  return { video: { root: video.root, path: video.path }, from, to, speed, src: { root: src.root, path: src.path }, width, height, bytes };
}

const BUNDLE_CHANGED = '묶음의 사진이 바뀌었습니다. 다시 해 보세요';

const sameBoxes = (a: Box[], b: Box[]) => a.length === b.length && a.every((box, i) => sameBox(box, b[i]!));

/** aspects가 묶음의 사진과 짝이 맞는가: 모든 사진 id에 값이 있고, 묶음에 없는 사진의 값이 없다(그사이 사진을 더했거나 뺐으면 맞지 않는다). */
function pairsWith(aspects: Aspects, items: PhotoItem[]): boolean {
  const ids = new Set(items.map((it) => it.id));
  return items.every((it) => Object.hasOwn(aspects, it.id)) && Object.keys(aspects).every((k) => ids.has(k));
}

/**
 * 지금 칸들(items 순서). 직접 놓은 묶음: repairBoxes(문서의 칸). aspects는 보지 않는다.
 * 그 밖(템플릿·섞인 묶음): aspects가 모든 사진 id와 짝이 맞아야 하고(아니면 CommandError(BUNDLE_CHANGED)),
 * 칸은 place.ts의 bundleBoxes가 얼린다(화면의 끌기와 같은 한 벌). 이것이 "얼리기"다.
 */
function frozenBoxes(block: PhotosBlock, aspects: Aspects | undefined, width: number): Box[] {
  if (isFree(block)) return bundleBoxes(block, [], width);
  if (!aspects || !pairsWith(aspects, block.items)) throw new CommandError(BUNDLE_CHANGED);
  return bundleBoxes(block, block.items.map((it) => aspects[it.id]!), width);
}

/** 섞인 묶음이면 모든 box를 지우고, 직접 놓은 묶음이면 repairBoxes의 결과를 적는다(바른 칸이면 그대로다. 떠 있는 칸은 겹쳐도 그대로). */
function normalizeBundle(block: PhotosBlock, width: number): void {
  if (isFree(block)) {
    const boxes = repairBoxes(block.items.map((it) => it.box!), width, floatingOf(block));
    block.items.forEach((it, i) => { it.box = boxes[i]!; });
  } else {
    for (const it of block.items) delete it.box;
  }
}

/**
 * 명령으로는 만들어지지 않는 문서인가(밖에서 온 작업 파일을 검사한다). 고쳐 맞추지 않고 알리기만 한다:
 * 겹치는 id(블록, 사진·컷, 사진 위 글자), MAX_PER_BLOCK장보다 많거나 빈 사진 묶음, 0~1 밖의 보이는 부분·글자 자리,
 * ±45도 밖의 기울기, 글자 크기 범위 밖의 제목·글자, 4~6개가 아닌 컷, 맞지 않는 움짤, 빈 글 블록, 끝이 아닌 로고나 두 개의 로고, HINT_MAX자를 넘는 빈 자리 안내,
 * 일부 사진에만 box가 있는 묶음, repairBoxes가 바꾸는 칸들(겹침, 폭 밖, 소수, 0 크기. 떠 있는 칸의 겹침은 바르다).
 * 묶음 높이는 보지 않는다(얼린 템플릿은 20000을 넘을 수 있다).
 */
export function storyFault(story: Story): string | null {
  const ids = { block: new Set<string>(), item: new Set<string>(), label: new Set<string>(), note: new Set<string>() };
  const fresh = (kind: keyof typeof ids, id: string) => {
    if (ids[kind].has(id)) return false;
    ids[kind].add(id);
    return true;
  };
  const inside = (v: number, lo: number, hi: number) => Number.isFinite(v) && v >= lo && v <= hi;
  const sizeOk = (t?: Overlay) => t === undefined || inside(t.size, MIN_SIZE, MAX_SIZE);
  for (const [i, b] of story.blocks.entries()) {
    if (!fresh('block', b.id)) return `블록 id가 겹칩니다: ${b.id}`;
    switch (b.type) {
      case 'photos':
        if (b.items.length < 1 || b.items.length > MAX_PER_BLOCK) return '사진 묶음의 사진 수';
        if (!sizeOk(b.title)) return '제목 크기';
        for (const it of b.items) {
          if (!fresh('item', it.id)) return `사진 id가 겹칩니다: ${it.id}`;
          if (!inside(it.focus.x, 0, 1) || !inside(it.focus.y, 0, 1)) return '보이는 부분';
          if (!sizeOk(it.title)) return '제목 크기';
          if (it.zoom !== undefined && cleanZoom(it.zoom) !== it.zoom) return '사진 확대';
          for (const l of it.labels) {
            if (!fresh('label', l.id)) return `글자 id가 겹칩니다: ${l.id}`;
            if (!inside(l.x, 0, 1) || !inside(l.y, 0, 1) || !inside(l.rotate, -45, 45) || !inside(l.size, MIN_SIZE, MAX_SIZE)) return '사진 위 글자';
          }
        }
        if (b.notes !== undefined) {
          if (b.notes.length === 0) return '글 상자';
          for (const n of b.notes) {
            if (!fresh('note', n.id)) return `글 상자 id가 겹칩니다: ${n.id}`;
            if (noteTextProblem(n.text) !== null) return '글 상자 글';
            if (!inside(n.size, NOTE_SIZE.min, NOTE_SIZE.max)) return '글 상자 크기';
            if (n.align !== 'left' && n.align !== 'center') return '글 상자 정렬';
            const { x, y, w, h } = n.box;
            if (![x, y, w, h].every(Number.isInteger)) return '글 상자 자리';
            if (w < NOTE_MIN_W || x < 0 || x + w > story.width || y < 0 || h < lineHeight(n.size)) return '글 상자 자리';
          }
        }
        if (b.items.some((it) => it.box !== undefined)) {
          if (!isFree(b)) return '사진 자리';
          const boxes = b.items.map((it) => it.box!);
          if (!sameBoxes(repairBoxes(boxes, story.width, floatingOf(b)), boxes)) return '사진 자리';
        }
        break;
      case 'sequence':
        if (b.cuts.length < MIN_CUTS || b.cuts.length > MAX_CUTS) return '컷 수';
        if (!sizeOk(b.title)) return '제목 크기';
        for (const c of b.cuts) if (!fresh('item', c.id)) return `컷 id가 겹칩니다: ${c.id}`;
        break;
      case 'gif':
        try {
          toGif(b);
        } catch {
          return '움짤';
        }
        break;
      case 'text':
        if (b.paragraphs.length === 0) return '빈 글';
        break;
      case 'logo':
        if (i !== story.blocks.length - 1) return '로고 자리';
        break;
      case 'blank':
        if (!hintFits(b.hint)) return '빈 자리 안내';
        if (!sizeOk(b.title)) return '제목 크기';
        break;
    }
  }
  return null;
}

/**
 * 직접 놓은 묶음 dest에 사진을 더할 때 placeBelow의 opts(설계 5.4): dest의 떠 있는 칸 표, 동그라미 얼굴 묶음이면 첫 사진 카드의 지름.
 * 사진을 dest.items에 넣기 전에 부른다.
 */
function belowOpts(dest: PhotosBlock, width: number): { floating: boolean[]; card?: number } {
  const floating = floatingOf(dest);
  if (dest.layout !== 'circles') return { floating };
  return { floating, card: faceCard(bundleBoxes(dest, [], width)[0]!, width).circle.w };
}

/** 사진 index를 boxes[index]에서 next로 옮겨도 되는가(겹침만): 떠 있는 사진은 늘 되고, 아니면 떠 있지 않은 다른 칸과 겹치지 않아야 한다. */
function clearOf(boxes: Box[], floating: readonly boolean[], index: number, next: Box): boolean {
  return floating[index] === true || !boxes.some((b, i) => i !== index && floating[i] !== true && hits(b, next));
}

function splitParagraphs(text: string): string[] {
  return text.trim().split(/\r?\n[ \t]*\r?\n\s*/).map(p => p.trim()).filter(p => p !== '');
}

/** 설계 6.10: 그 명령이 건드린 사진 묶음의 id들. 끝에 이 묶음들을 다듬는다. moveBlock·removeBlock과 다른 종류의 블록은 건드리지 않는다. */
function touchedBundles(before: Story, cmd: Command): string[] {
  switch (cmd.type) {
    case 'setItemBox': case 'setLayout': case 'addPhotosToBlock': case 'removePhoto': case 'setFocus': case 'setTitle':
    case 'addLabel': case 'updateLabel': case 'removeLabel': case 'titleToText': case 'tidyBlock': case 'reorderPhoto':
    case 'swapPhotos': case 'replacePhoto': case 'setZoom': case 'turnPhoto': case 'addNote': case 'updateNote': case 'removeNote':
      return [cmd.blockId];
    case 'movePhoto': // 떠나는 묶음과 가는 묶음 둘 다(새 묶음이나 지워진 묶음은 끝에서 건너뛴다)
      return 'blockId' in cmd.to ? [cmd.blockId, cmd.to.blockId] : [cmd.blockId];
    case 'textToTitle': {
      const i = before.blocks.findIndex(b => b.id === cmd.blockId);
      return i > 0 ? [before.blocks[i - 1]!.id] : [];
    }
    case 'insertPhotos': case 'insertSequence': case 'setSequenceCuts': case 'insertGif': case 'setGifRange':
    case 'insertText': case 'updateText': case 'removeBlock': case 'moveBlock': case 'addLogo': case 'setTitleText':
    case 'applyTemplate': case 'fillBlank': // fillBlank의 묶음은 새로 만든 템플릿 묶음이다(칸 없음)
      return []; // 그 묶음에 쓰지 않는 명령
    case 'setWidth':
      return []; // 새 폭으로 직접 놓은 묶음마다 명령 안에서 한 번 다듬는다(여기서 되풀이하지 않는다)
    case 'duplicateBlock':
      // 다듬을 것은 복사본이고(설계 6.10), 복사본은 명령 앞의 문서에 없어서 아래 끝의 되풀이가 직접 놓은 묶음이던 것으로 보지 않고
      // box를 지운다. 그래서 명령 안에서 복사본만 다듬고 여기서는 아무것도 돌려주지 않는다. 원본은 다듬지 않는다.
      return [];
    default: {
      const unreachable: never = cmd; // 새 명령은 여기서 다듬을지 정해야 한다
      return unreachable;
    }
  }
}

export function applyCommand(story: Story, cmd: Command, newId: () => string): Story {
  const s = structuredClone(story);
  const blocks = s.blocks;

  switch (cmd.type) {
    case 'insertPhotos': {
      requirePhotos(cmd.photos);
      const at = clampInt(cmd.at, 0, insertLimit(blocks));
      blocks.splice(at, 0, ...toBlocks(cmd.photos, newId, cmd.layout));
      break;
    }
    case 'insertSequence': {
      const blockId = newId();
      const block: SequenceBlock = { id: blockId, type: 'sequence', video: cmd.video, cuts: toCuts(cmd.cuts, newId) };
      blocks.splice(clampInt(cmd.at, 0, insertLimit(blocks)), 0, block);
      break;
    }
    case 'setSequenceCuts': {
      const block = sequenceBlock(s, cmd.blockId);
      block.cuts = toCuts(cmd.cuts, newId, block.cuts);
      break;
    }
    case 'insertGif': {
      const block: GifBlock = { id: newId(), type: 'gif', ...toGif(cmd.gif) };
      blocks.splice(clampInt(cmd.at, 0, insertLimit(blocks)), 0, block);
      break;
    }
    case 'setGifRange': {
      const block = gifBlock(s, cmd.blockId);
      const next = toGif(cmd.gif);
      if (next.video.root !== block.video.root || next.video.path !== block.video.path) throw new CommandError('다른 영상의 움짤로는 바꿀 수 없습니다');
      Object.assign(block, next, { id: block.id, type: 'gif', video: block.video });
      break;
    }
    case 'addPhotosToBlock': {
      requirePhotos(cmd.photos);
      const i = blockIndex(s, cmd.blockId);
      const block = photosBlock(s, cmd.blockId);
      if (cmd.layout !== undefined && isFree(block)) throw new CommandError(ADD_LAYOUT_FREE);
      const room = Math.max(0, MAX_PER_BLOCK - block.items.length);
      const fill = cmd.photos.slice(0, room);
      const rest = cmd.photos.slice(room);
      const added = fill.map(p => toItem(p, newId));
      if (isFree(block)) {
        const boxes = placeBelow(block.items.map(it => it.box!), fill.map(p => safeAspect(p.aspect)), s.width, belowOpts(block, s.width));
        added.forEach((it, k) => { it.box = boxes[k]!; });
      }
      block.items.push(...added);
      if (cmd.layout !== undefined) {
        requireFit(cmd.layout, block.items.length);
        block.layout = cmd.layout;
      }
      blocks.splice(i + 1, 0, ...toBlocks(rest, newId));
      break;
    }
    case 'insertText': {
      const paragraphs = splitParagraphs(cmd.text);
      if (paragraphs.length === 0) break;
      const at = clampInt(cmd.at, 0, insertLimit(blocks));
      blocks.splice(at, 0, { id: newId(), type: 'text', paragraphs });
      break;
    }
    case 'updateText': {
      const i = blockIndex(s, cmd.blockId);
      const block = textBlock(s, cmd.blockId);
      const paragraphs = cmd.paragraphs.filter(p => p.trim() !== '');
      if (paragraphs.length === 0) blocks.splice(i, 1);
      else block.paragraphs = paragraphs;
      break;
    }
    case 'removeBlock':
      blocks.splice(blockIndex(s, cmd.blockId), 1);
      break;
    case 'moveBlock': {
      const i = blockIndex(s, cmd.blockId);
      const [block] = blocks.splice(i, 1);
      if (block!.type === 'logo') throw new CommandError('로고 블록은 옮길 수 없습니다');
      blocks.splice(clampInt(cmd.to, 0, insertLimit(blocks)), 0, block!);
      break;
    }
    case 'removePhoto': {
      const i = blockIndex(s, cmd.blockId);
      const block = photosBlock(s, cmd.blockId);
      photoItem(s, cmd.blockId, cmd.itemId);
      block.items = block.items.filter(it => it.id !== cmd.itemId);
      if (block.items.length === 0) blocks.splice(i, 1);
      break;
    }
    case 'setLayout': {
      const spot = blocks[blockIndex(s, cmd.blockId)]!;
      if (spot.type === 'blank' && spot.want === 'photos') { // 빈 사진 자리는 배치만 바꾼다(설계 6.3)
        spot.layout = cmd.layout;
        break;
      }
      const block = photosBlock(s, cmd.blockId);
      if (isFree(block)) {
        // 사용자가 끌어서 바꾼 순서를 템플릿이 그대로 따른다: 보이는 순서(떠 있는 칸은 겹친 그 자리)로 다시 늘어놓는다
        const floating = floatingOf(block);
        const boxes = repairBoxes(block.items.map(it => it.box!), s.width, floating);
        let order = readingOrder(boxes);
        if (cmd.layout === 'inset') {
          // 속 사진을 다시 고를 때: 떠 있는 사진(작은 사진)은 items 차례 그대로 바탕 뒤에 둔다. 속 사진 템플릿은
          // items[1]을 오른쪽, items[2]를 왼쪽에 놓으므로 보이는 차례로 늘어놓으면 손대지 않은 두 사진이 맞바뀐다.
          const all = block.items.map((_, i) => i);
          const ground = all.filter(i => !floating[i]);
          order = [...readingOrder(ground.map(i => boxes[i]!)).map(k => ground[k]!), ...all.filter(i => floating[i])];
        }
        block.items = order.map(i => block.items[i]!);
      }
      for (const it of block.items) delete it.box;
      block.layout = cmd.layout;
      break;
    }
    case 'setFocus':
      photoItem(s, cmd.blockId, cmd.itemId).focus = {
        x: clamp(cmd.focus.x, 0, 1),
        y: clamp(cmd.focus.y, 0, 1),
      };
      break;
    case 'setTitle': {
      // 연속 컷은 블록 제목만 있다: itemId가 있으면 photoItem이 '사진 블록이 아닙니다'로 거절한다.
      const target = cmd.itemId === undefined
        ? titledBlock(s, cmd.blockId, true)
        : photoItem(s, cmd.blockId, cmd.itemId);
      applyOverlay(target, cmd.title);
      break;
    }
    case 'textToTitle': {
      const i = blockIndex(s, cmd.blockId);
      const text = textBlock(s, cmd.blockId);
      const prev = blocks[i - 1];
      if (!prev || (prev.type !== 'photos' && prev.type !== 'sequence')) throw new CommandError('바로 앞에 사진 블록이 없습니다');
      if (prev.title) throw new CommandError('앞 사진 블록에 이미 제목이 있습니다');
      const first = text.paragraphs[0];
      if (first === undefined || first.trim() === '') throw new CommandError('제목으로 옮길 글이 없습니다');
      prev.title = { text: first, color: 'auto', size: 34 };
      text.paragraphs = text.paragraphs.slice(1);
      if (text.paragraphs.length === 0) blocks.splice(i, 1);
      break;
    }
    case 'titleToText': {
      const i = blockIndex(s, cmd.blockId);
      const block = titledBlock(s, cmd.blockId);
      if (!block.title) throw new CommandError('내릴 제목이 없습니다');
      const next = blocks[i + 1];
      if (next?.type === 'text') next.paragraphs.unshift(block.title.text);
      else blocks.splice(i + 1, 0, { id: newId(), type: 'text', paragraphs: [block.title.text] });
      delete block.title;
      break;
    }
    case 'addLabel': {
      const label: Label = { ...cmd.label, id: newId() };
      normalizeLabel(label);
      photoItem(s, cmd.blockId, cmd.itemId).labels.push(label);
      break;
    }
    case 'updateLabel': {
      const label = findLabel(photoItem(s, cmd.blockId, cmd.itemId), cmd.labelId);
      Object.assign(label, cmd.patch, { id: label.id });
      normalizeLabel(label);
      break;
    }
    case 'removeLabel': {
      const item = photoItem(s, cmd.blockId, cmd.itemId);
      findLabel(item, cmd.labelId);
      item.labels = item.labels.filter(l => l.id !== cmd.labelId);
      break;
    }
    case 'addLogo':
      if (!blocks.some(b => b.type === 'logo')) blocks.push({ id: newId(), type: 'logo' });
      break;
    case 'setTitleText':
      s.title = cmd.title;
      break;
    case 'setItemBox': {
      // 설계 6.2: 찾기 → 지금 칸들(얼리기) → 받은 칸 고치기 → 검사 셋 → 모든 사진에 칸 적기와 글자
      const block = photosBlock(s, cmd.blockId);
      const item = photoItem(s, cmd.blockId, cmd.itemId);
      const index = block.items.indexOf(item);
      const boxes = frozenBoxes(block, cmd.aspects, s.width);
      const floating = floatingOf(block);
      const now = boxes[index]!;
      const next = fitBox(cmd.box, now, s.width);
      if (sameBox(next, now)) throw new CommandError('사진의 자리가 그대로입니다');
      if (!clearOf(boxes, floating, index, next)) throw new CommandError('다른 사진과 겹쳐서 그 자리에 놓을 수 없습니다');
      const height = bundleBottom(boxes);
      if (next.y + next.h > heightLimit(height)) throw new CommandError(TOO_TALL);
      // 처음 얼릴 때는 실제로 그려진 배치를 적는다(설계 5.4): 얼린 순간 꾸밈이 생기거나 사라지지 않는다. auto는 그대로 auto
      if (!isFree(block) && block.layout !== 'auto') block.layout = effectiveKind(block.layout, block.items.length);
      block.items.forEach((it, i) => { it.box = i === index ? next : boxes[i]!; });
      for (const want of cmd.labels ?? []) {
        const label = item.labels.find((l) => l.id === want.id);
        if (!label) continue; // 이 사진에 없는 글자는 건너뛴다
        label.x = clamp(want.x, 0, 1);
        label.y = clamp(want.y, 0, 1);
      }
      break;
    }
    case 'tidyBlock': {
      const block = photosBlock(s, cmd.blockId);
      if (block.layout === 'circles') throw new CommandError(TIDY_CIRCLES);
      if (!isFree(block)) throw new CommandError('정리할 빈틈이 없습니다');
      const floating = floatingOf(block);
      const boxes = repairBoxes(block.items.map((it) => it.box!), s.width, floating);
      const tidy = tidyBoxes(boxes, s.width, floating);
      if (sameBoxes(tidy, boxes)) throw new CommandError('정리할 빈틈이 없습니다');
      block.items.forEach((it, i) => { it.box = tidy[i]!; });
      break;
    }
    case 'reorderPhoto': {
      const block = photosBlock(s, cmd.blockId);
      photoItem(s, cmd.blockId, cmd.itemId);
      if (block.items.length < 2) throw new CommandError('순서를 바꿀 사진이 하나뿐입니다');
      const boxes = frozenBoxes(block, cmd.aspects, s.width);
      const aspects = block.items.map((it) => safeAspect(cmd.aspects?.[it.id]));
      const order = orderAfter(block, aspects, s.width, cmd.itemId, cmd.to);
      if (!order) throw new CommandError('사진의 순서가 그대로입니다');
      const byId = new Map(block.items.map((it) => [it.id, it]));
      if (isFree(block)) {
        // 칸은 그대로 두고 사진이 칸을 옮겨 앉는다: 보이는 순서의 k번째 칸을 새 순서의 k번째 사진에게
        const slots = readingOrder(boxes).map((i) => boxes[i]!);
        order.forEach((id, k) => { byId.get(id)!.box = slots[k]!; });
      }
      block.items = order.map((id) => byId.get(id)!);
      break;
    }
    case 'swapPhotos': {
      if (cmd.a === cmd.b) throw new CommandError('같은 사진입니다');
      const block = photosBlock(s, cmd.blockId);
      const first = photoItem(s, cmd.blockId, cmd.a);
      const second = photoItem(s, cmd.blockId, cmd.b);
      const boxes = frozenBoxes(block, cmd.aspects, s.width);
      const i = block.items.indexOf(first);
      const j = block.items.indexOf(second);
      if (isFree(block)) {
        // 칸은 그대로 두고 두 사진이 칸을 맞바꾸며 items 안의 자리도 맞바꾼다(설계 5.4): 꾸밈은 items의 자리를 따르므로
        // 속 사진의 바탕 칸으로 간 사진이 바탕(items[0])이 된다. 겹침이 없는 묶음에서는 items 순서가 보이지 않는다.
        first.box = boxes[j]!;
        second.box = boxes[i]!;
        const items = block.items.slice();
        [items[i], items[j]] = [items[j]!, items[i]!];
        block.items = items;
      } else {
        const aspects = block.items.map((it) => safeAspect(cmd.aspects?.[it.id]));
        if (!swapChangesOrder(block, aspects, s.width, cmd.a, cmd.b)) throw new CommandError('사진의 순서가 그대로입니다');
        const items = block.items.slice();
        [items[i], items[j]] = [items[j]!, items[i]!];
        block.items = items;
      }
      break;
    }
    case 'movePhoto': {
      const from = photosBlock(s, cmd.blockId);
      const fromIndex = blockIndex(s, cmd.blockId);
      const item = photoItem(s, cmd.blockId, cmd.itemId);
      const refusal = moveRefusal(blocks, cmd.blockId, cmd.to);
      if ('blockId' in cmd.to) {
        if (refusal === 'same') throw new CommandError('같은 묶음입니다');
        const dest = photosBlock(s, cmd.to.blockId); // notPhotos: 블록이 없거나 사진 블록이 아니라는 말로 거절한다
        if (refusal === 'full') throw new CommandError(`한 묶음에는 사진을 ${MAX_PER_BLOCK}장까지 넣을 수 있습니다`);
        delete item.box;
        if (isFree(dest)) {
          item.box = placeBelow(dest.items.map(it => it.box!), [turnedAspect(safeAspect(cmd.aspect), item.turn)], s.width, belowOpts(dest, s.width))[0]!;
        }
        from.items = from.items.filter(it => it.id !== cmd.itemId);
        if (from.items.length === 0) blocks.splice(fromIndex, 1);
        dest.items.push(item);
      } else {
        const at = clampInt(cmd.to.at, 0, insertLimit(blocks));
        const emptied = from.items.length === 1;
        if (refusal === 'inPlace') throw new CommandError('사진이 이미 그 자리에 있습니다');
        delete item.box;
        from.items = from.items.filter(it => it.id !== cmd.itemId);
        let target = at;
        if (emptied) {
          blocks.splice(fromIndex, 1);
          if (fromIndex < at) target = at - 1;
        }
        blocks.splice(target, 0, { id: newId(), type: 'photos', layout: 'auto', items: [item] });
      }
      break;
    }
    case 'replacePhoto': {
      const item = photoItem(s, cmd.blockId, cmd.itemId);
      if (item.src.root === cmd.src.root && item.src.path === cmd.src.path) throw new CommandError('같은 사진입니다');
      item.src = { root: cmd.src.root, path: cmd.src.path };
      item.focus = { x: 0.5, y: 0.5 };
      delete item.zoom;
      delete item.turn;
      break;
    }
    case 'setZoom': {
      const item = photoItem(s, cmd.blockId, cmd.itemId);
      const zoom = cleanZoom(cmd.zoom);
      if (zoom === undefined) delete item.zoom;
      else item.zoom = zoom;
      if (cmd.focus) item.focus = { x: clamp(cmd.focus.x, 0, 1), y: clamp(cmd.focus.y, 0, 1) };
      break;
    }
    case 'duplicateBlock': {
      const i = blockIndex(s, cmd.blockId);
      const original = blocks[i]!;
      if (original.type === 'logo') throw new CommandError('로고 블록은 복제할 수 없습니다');
      const copy = structuredClone(original);
      copy.id = newId();
      if (copy.type === 'photos') {
        for (const it of copy.items) {
          it.id = newId();
          for (const l of it.labels) l.id = newId();
        }
        for (const n of copy.notes ?? []) n.id = newId();
        normalizeBundle(copy, s.width);
      } else if (copy.type === 'sequence') {
        for (const c of copy.cuts) c.id = newId();
      }
      blocks.splice(i + 1, 0, copy);
      break;
    }
    case 'applyTemplate': {
      const added = expandTemplate(cmd.blocks, cmd.members, newId);
      if (added.length === 0) throw new CommandError(EMPTY_TEMPLATE);
      for (const b of added) if (b.type === 'blank') applyOverlay(b, b.title ?? null); // 제목 크기는 setTitle과 같은 범위로
      blocks.splice(clampInt(cmd.at, 0, insertLimit(blocks)), 0, ...added);
      break;
    }
    case 'fillBlank': {
      const i = blockIndex(s, cmd.blockId);
      const spot = blocks[i]!;
      if (spot.type !== 'blank') throw new CommandError(NOT_BLANK);
      const title = spot.title === undefined ? {} : { title: spot.title };
      if (spot.want === 'photos' && cmd.photos && !cmd.sequence) {
        // 앞의 MAX_PER_BLOCK장은 자리의 묶음으로, 나머지는 바로 아래 새 묶음으로(자동 묶기)
        requirePhotos(cmd.photos);
        const items = cmd.photos.slice(0, MAX_PER_BLOCK).map((p) => toItem(p, newId));
        blocks.splice(i, 1, { id: spot.id, type: 'photos', layout: spot.layout, items, ...title }, ...toBlocks(cmd.photos.slice(MAX_PER_BLOCK), newId));
      } else if (spot.want === 'sequence' && cmd.sequence && !cmd.photos) {
        blocks[i] = { id: spot.id, type: 'sequence', video: cmd.sequence.video, cuts: toCuts(cmd.sequence.cuts, newId), ...title };
      } else {
        throw new CommandError(WRONG_FILL);
      }
      break;
    }
    case 'turnPhoto': {
      const block = photosBlock(s, cmd.blockId);
      const item = photoItem(s, cmd.blockId, cmd.itemId);
      const turn = ((item.turn ?? 0) + 90) % 360;
      if (turn === 0) delete item.turn;
      else item.turn = turn as 90 | 180 | 270;
      item.focus = { x: round4(1 - item.focus.y), y: round4(item.focus.x) };
      const index = block.items.indexOf(item);
      // 얼굴 카드는 칸을 그대로 두고 동그라미 정사각 안에서 그림만 돈다(설계 5.4): 폭과 높이를 맞바꾸면 지름이 줄어든다
      if (isFree(block) && looksOf(block)[index] !== 'circle') {
        // 칸도 가운데를 붙잡고 맞바꾼다. 들어가지 않으면 칸은 그대로 두고 그림만 돈다(설계 6.9). 겹침은 setItemBox와 같은 규칙(설계 5.4)
        const floating = floatingOf(block);
        const boxes = repairBoxes(block.items.map((it) => it.box!), s.width, floating);
        const next = turnedBox(boxes[index]!);
        const height = bundleBottom(boxes);
        const fits = next.x >= 0 && next.x + next.w <= s.width && next.y >= 0
          && clearOf(boxes, floating, index, next)
          && next.y + next.h <= heightLimit(height);
        if (fits) item.box = next;
      }
      break;
    }
    case 'addNote': {
      const block = noteBundle(s, cmd.blockId);
      const body = acceptNote(block, cmd.note, s.width);
      block.notes = [...(block.notes ?? []), { id: newId(), ...body }];
      break;
    }
    case 'updateNote': {
      const block = noteBundle(s, cmd.blockId);
      const old = findNote(block, cmd.noteId);
      // box가 없는 고치기(글·크기·색·정렬)는 남는 높이를 지켜 h를 다시 맞춘다: 크기를 바꿨다 되돌리면 h도 돌아온다(글 상자 설계 7장)
      const body = cmd.patch.box ? { ...old, ...cmd.patch } : refitNote(old, { ...old, ...cmd.patch }, s.width);
      const note: Note = { id: old.id, ...acceptNote(block, body, s.width) };
      // 다듬은 글 상자가 지금과 같으면 빈 되돌리기 단계가 생긴다(화면은 보내지 않지만 Claude는 보낼 수 있다)
      const same = note.text === old.text && note.size === old.size && note.color === old.color && note.align === old.align && sameBox(note.box, old.box);
      if (same) throw new CommandError(NOTE_SAME);
      block.notes = block.notes!.map(n => (n === old ? note : n));
      break;
    }
    case 'removeNote': {
      const block = noteBundle(s, cmd.blockId);
      findNote(block, cmd.noteId);
      const rest = block.notes!.filter(n => n.id !== cmd.noteId);
      if (rest.length === 0) delete block.notes;
      else block.notes = rest;
      break;
    }
    case 'setWidth': {
      const width = cmd.width;
      if (!Number.isInteger(width) || width < WIDTH_RANGE.min || width > WIDTH_RANGE.max) throw new CommandError(WIDTH_BAD);
      if (width === s.width) throw new CommandError(WIDTH_SAME);
      const k = width / s.width;
      for (const b of blocks) {
        if (b.type !== 'photos') continue;
        if (isFree(b)) {
          for (const it of b.items) it.box = scaleEdges(it.box!, k);
          normalizeBundle(b, width);
        }
        // 글 상자는 변을 k배 하고, h는 새 폭의 글 높이에 남는 높이의 k배를 더한다(부록 A2): 폭을 줄였다 되돌려도 h가 불어나지 않는다
        if (b.notes) b.notes = b.notes.map(n => ({ id: n.id, ...refitNote(n, { ...n, box: scaleEdges(n.box, k) }, width, k) }));
      }
      s.width = width;
      break;
    }
  }
  // 묶음을 직접 놓은 묶음으로 바꿀 수 있는 것은 setItemBox뿐이다. 그 밖의 명령은 명령 앞에 직접 놓은 묶음이던 것만 다듬고,
  // 섞인 묶음은 (사진 하나를 뺐더니 남은 사진이 모두 box를 가지게 된 경우까지) 남은 box를 모두 지운다.
  for (const id of touchedBundles(story, cmd)) {
    const b = blocks.find(x => x.id === id);
    if (b?.type !== 'photos') continue;
    const before = story.blocks.find(x => x.id === id);
    const wasFree = before?.type === 'photos' && isFree(before);
    if (cmd.type === 'setItemBox' || wasFree) normalizeBundle(b, s.width);
    else for (const it of b.items) delete it.box;
  }
  s.version = docVersion(s);
  return s;
}
