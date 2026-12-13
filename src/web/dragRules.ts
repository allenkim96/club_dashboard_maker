import { floatingOf } from '../core/looks';
import type { Box, PhotosBlock } from '../core/types';

/**
 * 끄는 사진이 부딪히는 칸(4단계 설계 5.4, 9절): 흰 테두리 사진(떠 있는 칸)은 무엇과도 부딪히지 않고 남을 밀지도 않는다.
 * 그 밖의 사진은 떠 있지 않은 다른 칸과만 부딪힌다. boxes는 items 순서의 칸, index는 끄는 사진.
 * moveStep·snapMove·resizeStep·snapResize에 이것을 넘긴다(묶음 높이는 모든 칸으로 잰다).
 */
export function blockersFor(block: Pick<PhotosBlock, 'layout' | 'items'>, boxes: Box[], index: number): Box[] {
  const floating = floatingOf(block);
  if (floating[index]) return [];
  return boxes.filter((_, i) => i !== index && !floating[i]);
}

/** 동그라미 얼굴 카드: 동그라미와 이름 자리가 함께 커지도록 크기를 바꿀 때 늘 비율을 지킨다(모서리 손잡이만 있다). */
export const ratioLocked = (block: Pick<PhotosBlock, 'layout'>): boolean => block.layout === 'circles';

/** 동그라미 얼굴 카드의 모서리 손잡이 이름 */
export const FACE_CORNER_TITLE = '끌어서 크기 바꾸기. 동그라미와 이름 자리가 함께 커집니다';
