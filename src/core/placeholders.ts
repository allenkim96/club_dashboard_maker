import { LAYOUT_NAMES } from './layout';
import type { BlankBlock, Story } from './types';

/** Claude가 초안에 남기는 안내 표시. 글 어디에 있든 아직 채우지 않은 안내로 본다. */
export const PLACEHOLDER_MARK = '✍';
/** 안내 글을 이만큼 넘으면 자르고 …를 붙인다. */
const TEXT_MAX = 30;

/** where: 사람이 찾아갈 자리("2번째 블록 제목"), text: 그 글(앞뒤 공백 없이, 길면 잘라서) */
export type Placeholder = { where: string; text: string };

const clip = (s: string) => {
  const t = s.trim();
  const chars = [...t];
  return chars.length > TEXT_MAX ? `${chars.slice(0, TEXT_MAX).join('')}…` : t;
};

/** 이야기에서 아직 채우지 않은 안내(✍)를 문서 순서로 찾는다. 번호는 1부터 센다. */
export function findPlaceholders(story: Story): Placeholder[] {
  const found: Placeholder[] = [];
  const check = (where: string, text: string | undefined) => {
    if (text !== undefined && text.includes(PLACEHOLDER_MARK)) found.push({ where, text: clip(text) });
  };
  check('이야기 제목', story.title);
  story.blocks.forEach((block, bi) => {
    const i = bi + 1;
    if (block.type === 'text') {
      for (const p of block.paragraphs) check(`${i}번째 블록 글`, p);
    } else if (block.type === 'photos') {
      check(`${i}번째 블록 제목`, block.title?.text);
      block.items.forEach((item, ji) => {
        const j = ji + 1;
        check(`${i}번째 블록 ${j}번째 사진 제목`, item.title?.text);
        for (const label of item.labels) check(`${i}번째 블록 ${j}번째 사진 위 글자`, label.text);
      });
      for (const note of block.notes ?? []) check(`${i}번째 블록 글 상자`, note.text);
    } else if (block.type === 'sequence' || block.type === 'blank') {
      check(`${i}번째 블록 제목`, block.title?.text); // 빈 자리는 제목만 본다(안내 hint는 ✍ 안내가 아니다)
    }
  });
  return found;
}

/** 저장 창과 MCP가 같은 문장을 쓴다. */
export function placeholderSentence(n: number): string {
  return `아직 채우지 않은 안내 ${n}곳이 있습니다`;
}

/** 안내가 빈 연속 컷 자리의 이름. */
const SEQUENCE_NAME = '연속 컷';

/**
 * 빈 자리를 부르는 이름(설계 6.6): 안내, 안내가 비었으면 배치 이름(사진 자리) 또는 "연속 컷".
 * 편집 화면의 점선 칸, 저장 창, MCP의 save_image가 이 이름을 같이 쓴다.
 */
export function blankName(block: BlankBlock): string {
  if (block.hint !== '') return block.hint;
  return block.want === 'photos' ? LAYOUT_NAMES[block.layout] : SEQUENCE_NAME;
}

/** where: 사람이 찾아갈 자리("3번째 블록"), hint: 그 빈 자리의 안내(빈 글일 수 있다), name: 그 자리를 부르는 이름(blankName). */
export type Blank = { where: string; hint: string; name: string };

/** 이야기에서 아직 채우지 않은 빈 자리(설계 6.7)를 문서 순서로 찾는다. 번호는 1부터 센다. */
export function findBlanks(story: Story): Blank[] {
  return story.blocks.flatMap((b, bi) => (b.type === 'blank' ? [{ where: `${bi + 1}번째 블록`, hint: b.hint, name: blankName(b) }] : []));
}

/** 저장할 때 빠지는 빈 자리 하나의 줄: `자리: 이름`. 저장 창과 MCP가 같은 줄을 쓴다(설계 6.7). */
export function blankLine(blank: Blank): string {
  return `${blank.where}: ${blank.name}`;
}

/** 저장할 때 빠지는 빈 자리의 알림. 저장 창과 MCP가 같은 문장을 쓴다. */
export function blankSentence(n: number): string {
  return `채우지 않은 자리 ${n}곳은 저장할 때 빠집니다`;
}
