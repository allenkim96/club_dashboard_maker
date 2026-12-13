import type { AssetRef, Block, Box, LayoutKind, PhotoItem, PhotosBlock, Story } from '../../src/core/types';
import { docVersion } from '../../src/core/types';

export const B = (x: number, y: number, w: number, h: number): Box => ({ x, y, w, h });
export const ref = (p: string): AssetRef => ({ root: 'activity', path: p });

export function photoItem(id: string, over: Partial<PhotoItem> = {}): PhotoItem {
  return { id, src: ref(`${id}.jpg`), focus: { x: 0.5, y: 0.5 }, labels: [], ...over };
}

export function bundle(id: string, items: PhotoItem[], layout: LayoutKind = 'auto'): PhotosBlock {
  return { id, type: 'photos', items, layout };
}

/** 사진 id = 키, 키 순서대로 놓는다. */
export function freeBundle(id: string, boxes: Record<string, Box>, layout: LayoutKind = 'row'): PhotosBlock {
  return bundle(id, Object.entries(boxes).map(([k, box]) => photoItem(k, { box })), layout);
}

/** 배치 layout의 템플릿 묶음 'p': 사진 n장(id p1…pn), 칸 없음. */
export function layoutBundle(layout: LayoutKind, n: number): PhotosBlock {
  return bundle('p', Array.from({ length: n }, (_, i) => photoItem(`p${i + 1}`)), layout);
}

/** 배치 layout의 직접 놓은 묶음 'p': 사진 n장(id p1…pn)을 100×100 칸으로 위에서 아래로 쌓는다(서로 겹치지 않는다). */
export function freeLayoutBundle(layout: LayoutKind, n: number): PhotosBlock {
  return bundle('p', Array.from({ length: n }, (_, i) => photoItem(`p${i + 1}`, { box: B(0, i * 100, 100, 100) })), layout);
}

export function storyOf(...blocks: Block[]): Story {
  const s: Story = { version: 1, rev: 0, title: 't', width: 1200, blocks, exports: [] };
  return { ...s, version: docVersion(s) };
}

export function boxesOf(story: Story, blockId: string): Record<string, Box | undefined> {
  const b = story.blocks.find((x) => x.id === blockId);
  if (!b || b.type !== 'photos') throw new Error(`no photos block ${blockId}`);
  return Object.fromEntries(b.items.map((i) => [i.id, i.box]));
}

export const ids = () => { let n = 0; return () => `n${++n}`; };

/** mulberry32, 0 이상 1 미만 */
export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
