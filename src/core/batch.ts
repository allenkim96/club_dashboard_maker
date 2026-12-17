import { z } from 'zod';
import type { PhotoInput } from './arrange';
import { assetAspect, assetKey } from './assetIndex';
import { applyCommand, CommandError, type Aspects, type Command, type CutInput } from './commands';
import type { AssetInfo } from './library';
import { NOTE_DEFAULTS, NOTE_MIN_W, NOTE_SIZE, noteSpot } from './notes';
import { MISSING_ASPECT } from './place';
import type { Template } from './templates';
import { LAYOUT_KINDS, type AssetRef, type Block, type Story } from './types';

/** 한 묶음에 담을 수 있는 명령 수의 한도(호출하는 쪽이 지킨다). */
export const BATCH_LIMIT = 200;
/** Claude가 제목의 색·크기를 빼면 채우는 값. 화면의 textToTitle과 같다. */
export const TITLE_DEFAULTS = { color: 'auto', size: 34 } as const;
/** Claude가 사진 위 글자의 기울기·색·크기를 빼면 채우는 값. */
export const LABEL_DEFAULTS = { rotate: 0, color: '#FFFFFF', size: 34 } as const;

const id = z.string();
/** 블록 id 자리: 실제 id이거나 "#n"(n번째 명령이 만든 블록). */
const blockRef = id;
const path = z.string();
const CutPathSchema = z.object({ path, t: z.number() });
const LayoutSchema = z.enum(LAYOUT_KINDS);
const BoxSchema = z.object({ x: z.number(), y: z.number(), w: z.number(), h: z.number() });
const AlignSchema = z.enum(['left', 'center']);
const NoteShape = {
  text: z.string(), box: BoxSchema, size: z.number(), color: z.string(), align: AlignSchema,
};
const XY = z.object({ x: z.number(), y: z.number() });
const TitleSchema = z.object({ text: z.string(), color: z.string().optional(), size: z.number().optional() });
const LabelShape = {
  text: z.string(), x: z.number(), y: z.number(),
  rotate: z.number(), color: z.string(), size: z.number(),
};

/** Command와 같은 type·필드 이름. 자료는 경로, 사실 필드는 없고, 블록 자리에 "#n"을 쓸 수 있다. insertGif·setGifRange·addLogo는 없다. */
export const BatchCommandSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('insertPhotos'), at: z.number(), photos: z.array(path).min(1) }),
  z.object({ type: z.literal('insertSequence'), at: z.number(), video: path, cuts: z.array(CutPathSchema) }),
  z.object({ type: z.literal('setSequenceCuts'), blockId: blockRef, cuts: z.array(CutPathSchema) }),
  z.object({ type: z.literal('addPhotosToBlock'), blockId: blockRef, photos: z.array(path).min(1) }),
  z.object({ type: z.literal('insertText'), at: z.number(), text: z.string() }),
  z.object({ type: z.literal('updateText'), blockId: blockRef, paragraphs: z.array(z.string()) }),
  z.object({ type: z.literal('removeBlock'), blockId: blockRef }),
  z.object({ type: z.literal('moveBlock'), blockId: blockRef, to: z.number() }),
  z.object({ type: z.literal('removePhoto'), blockId: blockRef, itemId: id }),
  z.object({ type: z.literal('setLayout'), blockId: blockRef, layout: LayoutSchema }),
  z.object({ type: z.literal('setFocus'), blockId: blockRef, itemId: id, focus: XY }),
  z.object({ type: z.literal('setTitle'), blockId: blockRef, itemId: id.optional(), title: TitleSchema.nullable() }),
  z.object({ type: z.literal('textToTitle'), blockId: blockRef }),
  z.object({ type: z.literal('titleToText'), blockId: blockRef }),
  z.object({
    type: z.literal('addLabel'), blockId: blockRef, itemId: id,
    label: z.object({
      text: z.string(), x: z.number(), y: z.number(),
      rotate: z.number().optional(), color: z.string().optional(), size: z.number().optional(),
    }),
  }),
  z.object({
    type: z.literal('updateLabel'), blockId: blockRef, itemId: id, labelId: id,
    patch: z.object(LabelShape).partial(),
  }),
  z.object({ type: z.literal('removeLabel'), blockId: blockRef, itemId: id, labelId: id }),
  z.object({ type: z.literal('setTitleText'), title: z.string() }),
  z.object({
    type: z.literal('setItemBox'), blockId: blockRef, itemId: id, box: BoxSchema,
    labels: z.array(z.object({ id, x: z.number(), y: z.number() })).optional(),
  }),
  z.object({ type: z.literal('tidyBlock'), blockId: blockRef }),
  z.object({ type: z.literal('reorderPhoto'), blockId: blockRef, itemId: id, to: z.number() }),
  z.object({ type: z.literal('swapPhotos'), blockId: blockRef, a: id, b: id }),
  z.object({
    type: z.literal('movePhoto'), blockId: blockRef, itemId: id,
    to: z.union([z.object({ blockId: blockRef }).strict(), z.object({ at: z.number() }).strict()]),
  }),
  z.object({ type: z.literal('replacePhoto'), blockId: blockRef, itemId: id, src: path }),
  z.object({ type: z.literal('setZoom'), blockId: blockRef, itemId: id, zoom: z.number(), focus: XY.optional() }),
  z.object({ type: z.literal('turnPhoto'), blockId: blockRef, itemId: id }),
  z.object({ type: z.literal('duplicateBlock'), blockId: blockRef }),
  z.object({ type: z.literal('applyTemplate'), at: z.number(), template: id, members: z.array(z.string()) }),
  z.object({
    type: z.literal('addNote'), blockId: blockRef,
    note: z.object({
      text: z.string(), box: BoxSchema.optional(),
      size: z.number().optional(), color: z.string().optional(), align: AlignSchema.optional(),
    }),
  }),
  z.object({ type: z.literal('updateNote'), blockId: blockRef, noteId: id, patch: z.object(NoteShape).partial() }),
  z.object({ type: z.literal('removeNote'), blockId: blockRef, noteId: id }),
  z.object({ type: z.literal('setWidth'), width: z.number() }),
  z.object({
    type: z.literal('fillBlank'), blockId: blockRef,
    photos: z.array(path).min(1).optional(), video: path.optional(), cuts: z.array(CutPathSchema).optional(),
  }),
]);

export type BatchCommand = z.infer<typeof BatchCommandSchema>;

/** index는 1부터. message는 `${index}번째 명령: ${reason}`. */
export class BatchError extends CommandError {
  readonly index: number;
  constructor(index: number, reason: string) {
    super(`${index}번째 명령: ${reason}`);
    this.name = 'BatchError';
    this.index = index;
  }
}

const REF = /^#(\d+)$/;

/**
 * Claude의 명령을 차례로 풀어 applyCommand에 넣는다. 파일은 읽지 않는다(자료 목록 assets만 본다).
 * created[i]: i번째 명령 뒤에 처음 나타난 블록 id들(문서 순서). 받은 story는 바꾸지 않는다.
 */
export function runBatch(
  story: Story, commands: BatchCommand[], assets: Map<string, AssetInfo>, newId: () => string,
  templates: ReadonlyMap<string, Template> = new Map(),
): { story: Story; created: string[][] } {
  const created: string[][] = [];
  let current = story;
  commands.forEach((cmd, k) => {
    const index = k + 1;
    const fail = (reason: string): never => { throw new BatchError(index, reason); };

    const block = (ref: string): string => {
      const m = REF.exec(ref);
      if (!m) return ref;
      const n = Number(m[1]);
      if (n < 1 || n >= index) return fail(`#${n}은(는) 이 묶음에서 앞에 있는 명령을 가리켜야 합니다`);
      const made = created[n - 1]!;
      if (made.length !== 1) return fail(`${n}번째 명령이 만든 블록이 ${made.length}개입니다. #${n} 대신 블록 id를 쓰세요(read_story로 확인).`);
      return made[0]!;
    };

    /** 목록에 있고 kinds 중 하나인 자료. 아니면 그 자리의 거절 문장으로 거절한다. */
    const asset = (p: string, kinds: AssetInfo['kind'][], notKind: string): AssetRef => {
      const ref: AssetRef = { root: 'activity', path: p };
      const a = assets.get(assetKey(ref));
      if (!a) return fail(`자료 목록에 없는 사진입니다: ${p}`);
      if (!kinds.includes(a.kind)) return fail(`${notKind}: ${p}`);
      return ref;
    };
    const photo = (p: string): AssetRef => asset(p, ['photo', 'cut', 'meme'], '사진이 아닌 자료입니다');
    const input = (p: string): PhotoInput => {
      const src = photo(p);
      return { src, takenAt: assets.get(assetKey(src))!.takenAt, aspect: assetAspect(src, assets) };
    };
    const cuts = (list: { path: string; t: number }[]): CutInput[] =>
      list.map((c) => ({ src: asset(c.path, ['cut'], 'make_cuts로 만든 컷이 아닙니다'), t: c.t }));

    /** 그 블록의 모든 사진의 돌리기 전 비율(현재 문서 기준). 사진 묶음이 아니면 없음. */
    const aspectsOf = (blockId: string): Aspects | undefined => {
      const b = current.blocks.find((x) => x.id === blockId);
      if (b?.type !== 'photos') return undefined;
      return Object.fromEntries(b.items.map((it) => [it.id, assetAspect(it.src, assets)]));
    };

    const cmdOf = (): Command => {
      switch (cmd.type) {
        case 'insertPhotos': return { type: 'insertPhotos', at: cmd.at, photos: cmd.photos.map(input) };
        case 'insertSequence':
          return { type: 'insertSequence', at: cmd.at, video: asset(cmd.video, ['video'], '영상이 아닌 자료입니다'), cuts: cuts(cmd.cuts) };
        case 'setSequenceCuts': return { type: 'setSequenceCuts', blockId: block(cmd.blockId), cuts: cuts(cmd.cuts) };
        case 'addPhotosToBlock': return { type: 'addPhotosToBlock', blockId: block(cmd.blockId), photos: cmd.photos.map(input) };
        case 'replacePhoto':
          return { type: 'replacePhoto', blockId: block(cmd.blockId), itemId: cmd.itemId, src: photo(cmd.src) };
        case 'setTitle': {
          const title = cmd.title === null ? null : { text: cmd.title.text, color: cmd.title.color ?? TITLE_DEFAULTS.color, size: cmd.title.size ?? TITLE_DEFAULTS.size };
          return { type: 'setTitle', blockId: block(cmd.blockId), ...(cmd.itemId === undefined ? {} : { itemId: cmd.itemId }), title };
        }
        case 'addLabel': {
          const l = cmd.label;
          return {
            type: 'addLabel', blockId: block(cmd.blockId), itemId: cmd.itemId,
            label: {
              text: l.text, x: l.x, y: l.y,
              rotate: l.rotate ?? LABEL_DEFAULTS.rotate, color: l.color ?? LABEL_DEFAULTS.color, size: l.size ?? LABEL_DEFAULTS.size,
            },
          };
        }
        case 'setItemBox': {
          const blockId = block(cmd.blockId);
          return { ...cmd, blockId, aspects: aspectsOf(blockId) };
        }
        case 'reorderPhoto': {
          const blockId = block(cmd.blockId);
          return { ...cmd, blockId, aspects: aspectsOf(blockId) };
        }
        case 'swapPhotos': {
          const blockId = block(cmd.blockId);
          return { ...cmd, blockId, aspects: aspectsOf(blockId) };
        }
        case 'movePhoto': {
          const blockId = block(cmd.blockId);
          const from = current.blocks.find((x) => x.id === blockId);
          const item = from?.type === 'photos' ? from.items.find((it) => it.id === cmd.itemId) : undefined;
          const to = 'blockId' in cmd.to ? { blockId: block(cmd.to.blockId) } : cmd.to;
          return { type: 'movePhoto', blockId, itemId: cmd.itemId, to, aspect: item ? assetAspect(item.src, assets) : MISSING_ASPECT };
        }
        case 'addNote': {
          const blockId = block(cmd.blockId);
          const n = cmd.note;
          // core(fitNote)처럼 범위로 자른 크기로 자리를 찾는다: 자르기 전 값이면 사진 아래 자리의 한 줄 높이가 너무 크다
          const size = Math.min(Math.max(Math.round(n.size ?? NOTE_DEFAULTS.size), NOTE_SIZE.min), NOTE_SIZE.max);
          const b = current.blocks.find((x) => x.id === blockId);
          // 사진 묶음이 아니면 core가 NOTE_ONLY_PHOTOS로 거절한다.
          const box = n.box ?? (b?.type === 'photos'
            ? noteSpot(b, b.items.map((it) => assetAspect(it.src, assets)), current.width, size)
            : { x: 0, y: 0, w: NOTE_MIN_W, h: 0 });
          return { type: 'addNote', blockId, note: { text: n.text, box, size, color: n.color ?? NOTE_DEFAULTS.color, align: n.align ?? NOTE_DEFAULTS.align } };
        }
        case 'applyTemplate': {
          const t = templates.get(cmd.template);
          if (!t) return fail(`없는 틀입니다: ${cmd.template}`);
          return { type: 'applyTemplate', at: cmd.at, blocks: t.blocks, members: cmd.members };
        }
        case 'fillBlank': {
          const blockId = block(cmd.blockId);
          if (cmd.video !== undefined) {
            const sequence = { video: asset(cmd.video, ['video'], '영상이 아닌 자료입니다'), cuts: cuts(cmd.cuts ?? []) };
            return { type: 'fillBlank', blockId, ...(cmd.photos === undefined ? {} : { photos: cmd.photos.map(input) }), sequence };
          }
          return { type: 'fillBlank', blockId, ...(cmd.photos === undefined ? {} : { photos: cmd.photos.map(input) }) };
        }
        case 'insertText': case 'updateText': case 'removeBlock': case 'moveBlock': case 'removePhoto': case 'setLayout':
        case 'setFocus': case 'textToTitle': case 'titleToText': case 'updateLabel': case 'removeLabel': case 'setTitleText':
        case 'tidyBlock': case 'setZoom': case 'turnPhoto': case 'duplicateBlock': case 'updateNote': case 'removeNote': case 'setWidth':
          return 'blockId' in cmd ? { ...cmd, blockId: block(cmd.blockId) } : cmd;
        default: {
          const unreachable: never = cmd; // 새 명령은 여기서 풀지 정해야 한다
          return unreachable;
        }
      }
    };

    const before = new Set(current.blocks.map((b: Block) => b.id));
    try {
      current = applyCommand(current, cmdOf(), newId);
    } catch (e) {
      if (e instanceof BatchError) throw e;
      if (e instanceof CommandError) throw new BatchError(index, e.message);
      throw e;
    }
    created.push(current.blocks.filter((b) => !before.has(b.id)).map((b) => b.id));
  });
  return { story: current, created };
}
