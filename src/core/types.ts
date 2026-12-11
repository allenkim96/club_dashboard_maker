import { z } from 'zod';

export type AssetRef = { root: 'activity' | 'club'; path: string }; // 폴더 기준 상대 경로, '/' 구분
export type Overlay = { text: string; color: 'auto' | string; size: number }; // size 기본 34
export type Label = { id: string; text: string; x: number; y: number; rotate: number; color: string; size: number };
// x,y는 사진 안 0~1. 기본 color '#F2792B', size 34, rotate -12
export type PhotoItem = { id: string; src: AssetRef; focus: { x: number; y: number }; title?: Overlay; labels: Label[] };
export type LayoutKind = 'auto' | 'row' | 'column' | 'bigTop' | 'grid' | 'half';
export type TextBlock = { id: string; type: 'text'; paragraphs: string[] };
export type PhotosBlock = { id: string; type: 'photos'; items: PhotoItem[]; layout: LayoutKind; title?: Overlay };
export type LogoBlock = { id: string; type: 'logo' };
export type Block = TextBlock | PhotosBlock | LogoBlock;
export type Story = { version: 1; rev: number; title: string; width: number; blocks: Block[]; exports: string[] };

const AssetRefSchema = z.object({ root: z.enum(['activity', 'club']), path: z.string() });
const OverlaySchema = z.object({ text: z.string(), color: z.string(), size: z.number() });
const LabelSchema = z.object({
  id: z.string(), text: z.string(), x: z.number(), y: z.number(),
  rotate: z.number(), color: z.string(), size: z.number(),
});
const PhotoItemSchema = z.object({
  id: z.string(),
  src: AssetRefSchema,
  focus: z.object({ x: z.number(), y: z.number() }),
  title: OverlaySchema.optional(),
  labels: z.array(LabelSchema),
});
const BlockSchema = z.discriminatedUnion('type', [
  z.object({ id: z.string(), type: z.literal('text'), paragraphs: z.array(z.string()) }),
  z.object({
    id: z.string(),
    type: z.literal('photos'),
    items: z.array(PhotoItemSchema),
    layout: z.enum(['auto', 'row', 'column', 'bigTop', 'grid', 'half']),
    title: OverlaySchema.optional(),
  }),
  z.object({ id: z.string(), type: z.literal('logo') }),
]);

export const StorySchema: z.ZodType<Story> = z.object({
  version: z.literal(1),
  rev: z.number().int(),
  title: z.string(),
  width: z.number().positive(),
  blocks: z.array(BlockSchema),
  exports: z.array(z.string()),
});

export function emptyStory(title: string): Story {
  return { version: 1, rev: 0, title, width: 1200, blocks: [], exports: [] };
}
