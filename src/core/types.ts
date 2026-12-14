import { z } from 'zod';

export type AssetRef = { root: 'activity' | 'club'; path: string }; // 폴더 기준 상대 경로, '/' 구분
export type Overlay = { text: string; color: 'auto' | string; size: number }; // size 기본 34
export type Label = { id: string; text: string; x: number; y: number; rotate: number; color: string; size: number };
// x,y는 사진 안 0~1. 기본 color '#F2792B', size 34, rotate -12
/** 묶음 안의 사진 칸(묶음 폭 기준 px). */
export type Box = { x: number; y: number; w: number; h: number };
export type Turn = 90 | 180 | 270;
/** box는 사진을 직접 놓은 칸, zoom은 1~4배 확대, turn은 시계 방향으로 돌린 각도. 셋 다 없으면 템플릿이 자리를 정한다. */
export type PhotoItem = {
  id: string; src: AssetRef; focus: { x: number; y: number }; title?: Overlay; labels: Label[];
  box?: Box; zoom?: number; turn?: Turn;
};
/** 사진 묶음 배치 14종. 앞의 6종은 4단계 전부터, 뒤의 8종(NEW_LAYOUTS)은 4단계에서 늘었다. */
export const LAYOUT_KINDS = ['auto', 'row', 'column', 'bigTop', 'grid', 'half', 'bigSide', 'bigCenter', 'justified', 'masonry', 'grid3', 'inset', 'panorama', 'circles'] as const;
export type LayoutKind = (typeof LAYOUT_KINDS)[number];
export const NEW_LAYOUTS: ReadonlySet<LayoutKind> = new Set<LayoutKind>(LAYOUT_KINDS.slice(6));
export type TextBlock = { id: string; type: 'text'; paragraphs: string[] };
export type NoteAlign = 'left' | 'center';
/** 사진 묶음 안의 글 상자(여러 줄 설명). box는 묶음 폭 기준 px, size는 글자 크기(px). */
export type Note = { id: string; text: string; box: Box; size: number; color: string; align: NoteAlign };
export type PhotosBlock = { id: string; type: 'photos'; items: PhotoItem[]; layout: LayoutKind; title?: Overlay; notes?: Note[] };
/** 영상에서 뽑은 컷 하나. src는 '등록/_도구/컷/<이름>', t는 영상 안의 시각(초, 소수 셋째 자리). */
export type SequenceCut = { id: string; src: AssetRef; t: number };
/** 한 영상의 컷 4~6개를 시각 순서로 틈 없이 한 줄에 놓는다. */
export type SequenceBlock = { id: string; type: 'sequence'; video: AssetRef; cuts: SequenceCut[]; title?: Overlay };
/**
 * 영상 구간으로 만든 움짤 하나. 늘 혼자 한 행이고, 내보낼 때 그 위·아래에서 이미지를 나눈다.
 * from·to는 30fps 미리보기 기준 프레임 번호(둘 다 포함), speed 0.5는 느리게. src는 '등록/_도구/움짤/<이름>.gif',
 * width·height는 GIF 한 장의 크기(px), bytes는 파일 크기.
 */
export type GifBlock = {
  id: string; type: 'gif';
  video: AssetRef; from: number; to: number; speed: 1 | 0.5;
  src: AssetRef; width: number; height: number; bytes: number;
};
export type LogoBlock = { id: string; type: 'logo' };
/**
 * 빈 자리(설계 6.3): 틀이 남긴, 아직 채우지 않은 사진 묶음(want 'photos') 또는 연속 컷(want 'sequence')의 자리.
 * 채우면 같은 id의 사진 묶음·연속 컷 블록이 된다. hint는 HINT_MAX자까지의 안내(빈 글이면 화면이 배치 이름이나 "연속 컷"을 보인다).
 */
export type BlankBlock =
  | { id: string; type: 'blank'; want: 'photos'; layout: LayoutKind; hint: string; title?: Overlay }
  | { id: string; type: 'blank'; want: 'sequence'; hint: string; title?: Overlay };
export type Block = TextBlock | PhotosBlock | SequenceBlock | GifBlock | LogoBlock | BlankBlock;
export type Story = { version: 1 | 2 | 3 | 4; rev: number; title: string; width: number; blocks: Block[]; exports: string[] };

/** 빈 자리 안내(hint)의 글자 수 한도. */
export const HINT_MAX = 40;
/** 안내가 HINT_MAX자 안인가(글자는 코드 포인트로 센다). */
export const hintFits = (hint: string): boolean => [...hint].length <= HINT_MAX;

const AssetRefSchema = z.object({ root: z.enum(['activity', 'club']), path: z.string() });
const OverlaySchema = z.object({ text: z.string(), color: z.string(), size: z.number() });
const LabelSchema = z.object({
  id: z.string(), text: z.string(), x: z.number(), y: z.number(),
  rotate: z.number(), color: z.string(), size: z.number(),
});
const BoxSchema = z.object({ x: z.number(), y: z.number(), w: z.number(), h: z.number() });
const NoteSchema = z.object({
  id: z.string(), text: z.string(), box: BoxSchema, size: z.number(), color: z.string(), align: z.enum(['left', 'center']),
});
const PhotoItemSchema = z.object({
  id: z.string(),
  src: AssetRefSchema,
  focus: z.object({ x: z.number(), y: z.number() }),
  title: OverlaySchema.optional(),
  labels: z.array(LabelSchema),
  box: BoxSchema.optional(),
  zoom: z.number().optional(),
  turn: z.union([z.literal(90), z.literal(180), z.literal(270)]).optional(),
});
const BlockSchema = z.discriminatedUnion('type', [
  z.object({ id: z.string(), type: z.literal('text'), paragraphs: z.array(z.string()) }),
  z.object({
    id: z.string(),
    type: z.literal('photos'),
    items: z.array(PhotoItemSchema),
    layout: z.enum(LAYOUT_KINDS),
    title: OverlaySchema.optional(),
    notes: z.array(NoteSchema).optional(),
  }),
  z.object({
    id: z.string(),
    type: z.literal('sequence'),
    video: AssetRefSchema,
    cuts: z.array(z.object({ id: z.string(), src: AssetRefSchema, t: z.number() })),
    title: OverlaySchema.optional(),
  }),
  z.object({
    id: z.string(),
    type: z.literal('gif'),
    video: AssetRefSchema,
    from: z.number(),
    to: z.number(),
    speed: z.union([z.literal(1), z.literal(0.5)]),
    src: AssetRefSchema,
    width: z.number(),
    height: z.number(),
    bytes: z.number(),
  }),
  z.object({ id: z.string(), type: z.literal('logo') }),
  // 안내 글자 수와 제목 크기는 결과 검사(storyFault)가 본다
  z.discriminatedUnion('want', [
    z.object({
      id: z.string(), type: z.literal('blank'), want: z.literal('photos'), layout: z.enum(LAYOUT_KINDS), hint: z.string(), title: OverlaySchema.optional(),
    }),
    z.object({ id: z.string(), type: z.literal('blank'), want: z.literal('sequence'), hint: z.string(), title: OverlaySchema.optional() }),
  ]),
]);

export const StorySchema: z.ZodType<Story> = z.object({
  version: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]),
  rev: z.number().int(),
  title: z.string(),
  width: z.number().positive(),
  blocks: z.array(BlockSchema),
  exports: z.array(z.string()),
});

/**
 * 문서 버전(설계 5.5): 어느 사진 묶음에든 글 상자가 있으면 4(맨 먼저 본다). 그 밖에는 빈 자리, 사진이 5장 이상인 묶음, 새 8종 배치(NEW_LAYOUTS)의 묶음 가운데 하나라도 있으면 3
 * (4단계 전의 도구는 열지 않는다. 새 8종 배치의 빈 자리도 빈 자리라서 3이다).
 * 그 밖에는 어느 사진 묶음의 어느 사진에든 box, zoom, turn 가운데 하나라도 있으면 2, 아니면 1
 */
export function docVersion(story: Story): 1 | 2 | 3 | 4 {
  if (story.blocks.some((b) => b.type === 'photos' && b.notes !== undefined && b.notes.length > 0)) return 4;
  if (story.blocks.some((b) => b.type === 'blank')) return 3;
  const photos = story.blocks.filter((b): b is PhotosBlock => b.type === 'photos');
  if (photos.some((b) => b.items.length >= 5 || NEW_LAYOUTS.has(b.layout))) return 3;
  const has = photos.some((b) => b.items.some((i) => i.box !== undefined || i.zoom !== undefined || i.turn !== undefined));
  return has ? 2 : 1;
}

export function emptyStory(title: string): Story {
  return { version: 1, rev: 0, title, width: 1200, blocks: [], exports: [] };
}
