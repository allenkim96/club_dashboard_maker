import type { PhotoInput } from './arrange';
import { insertLimit, type Command } from './commands';
import type { Block, Story } from './types';

/** 짤 파일이 놓이는 활동 폴더 안 자리(Task 1). */
export const MEME_DIR_PREFIX = '등록/_도구/짤/';
/** 짤만 있는 한 줄에 놓을 수 있는 짤의 수. */
export const MEME_ROW_MAX = 3;

/**
 * 짤을 더 더할 수 있는 짤 묶음인가: 모두 짤 폴더의 사진이고, 손으로 옮긴 것(box)이 없고,
 * (한 장이고 '절반') 또는 (두 장이고 '한 줄')이다. 세 장이면 더할 자리가 없으므로 false.
 */
export function isMemeRow(block: Block): boolean {
  if (block.type !== 'photos') return false;
  const { items, layout } = block;
  if (items.length < 1 || items.length >= MEME_ROW_MAX) return false;
  if (!items.every(it => it.src.path.startsWith(MEME_DIR_PREFIX) && it.box === undefined)) return false;
  return (items.length === 1 && layout === 'half') || (items.length === 2 && layout === 'row');
}

export type MemeSpot = { kind: 'add'; blockId: string } | { kind: 'insert'; at: number };

/** 짤이 들어갈 지금 자리(설계 6장). 고른 블록이 이야기에 없으면 아무것도 고르지 않은 것으로 본다. */
export function memeSpot(story: Story, selectedBlockId: string | null, slot: number | null): MemeSpot {
  if (slot !== null) return { kind: 'insert', at: slot };
  const i = selectedBlockId === null ? -1 : story.blocks.findIndex(b => b.id === selectedBlockId);
  if (i < 0) return { kind: 'insert', at: insertLimit(story.blocks) };
  return isMemeRow(story.blocks[i]!) ? { kind: 'add', blockId: story.blocks[i]!.id } : { kind: 'insert', at: i + 1 };
}

export function memeCommand(spot: MemeSpot, photo: PhotoInput): Command {
  return spot.kind === 'add'
    ? { type: 'addPhotosToBlock', blockId: spot.blockId, photos: [photo], layout: 'row' }
    : { type: 'insertPhotos', at: spot.at, photos: [photo], layout: 'half' };
}
