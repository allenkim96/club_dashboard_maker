import { MAX_PER_BLOCK } from './commands';
import { LAYOUT_NAMES } from './layout';
import type { LayoutKind, Overlay, Story } from './types';

/**
 * 작업 기록에 보이는 명령의 이름. 이름은 여기 한 곳에서만 만든다.
 * 새 명령의 이름은 LABELS에 한 줄을 더하면 된다. 표에 없는 명령은 '고침'이다.
 * 상태에 따라 달라지는 이름(지운 블록의 종류, 제목을 넣었는지 고쳤는지)은 명령을 적용하기 **전의** 문서로 정한다.
 */
export const FALLBACK_LABEL = '고침';
export const IMPORT_LABEL = '작업 파일 불러옴';

/** 명령 모양은 명령마다 다르고, 앞으로 생길 명령도 받는다: 필요한 칸만 조심해서 읽는다. */
type AnyCommand = { type: string } & Record<string, unknown>;
type Namer = string | ((cmd: AnyCommand, before: Story) => string);

const BLOCK_NAMES: Record<string, string> = {
  photos: '사진 묶음', text: '글', sequence: '연속 컷', gif: '움짤', logo: '로고', blank: '빈 자리',
};

const count = (v: unknown) => (Array.isArray(v) ? v.length : 0);

/** 마지막 글자에 받침이 있으면(ㄹ 받침은 빼고) '으로', 아니면 '로'. */
function ro(word: string): string {
  const code = (word.at(-1) ?? '').charCodeAt(0) - 0xac00;
  if (code < 0 || code > 11171) return '로';
  const jong = code % 28;
  return jong === 0 || jong === 8 ? '로' : '으로';
}

function blockOf(before: Story, id: unknown) {
  return before.blocks.find((b) => b.id === id);
}

/** setTitle: 대상(사진 한 장 또는 블록)에 제목이 있었는지, 새 제목이 비었는지로 넣음/고침/지움. */
function titleLabel(cmd: AnyCommand, before: Story): string {
  const title = cmd.title as Overlay | null | undefined;
  if (!title || typeof title.text !== 'string' || title.text.trim() === '') return '제목 지움';
  const block = blockOf(before, cmd.blockId);
  let had = false;
  if (block && (block.type === 'photos' || block.type === 'sequence' || block.type === 'blank')) {
    if (cmd.itemId === undefined) had = block.title !== undefined;
    else if (block.type === 'photos') had = block.items.find((it) => it.id === cmd.itemId)?.title !== undefined;
  }
  return had ? '제목 고침' : '제목 넣음';
}

const LABELS: Record<string, Namer> = {
  insertPhotos: (cmd) => `사진 ${count(cmd.photos)}장 넣음`,
  // 묶음에 자리가 모자라면 남은 사진은 같은 일에서 바로 뒤의 새 묶음이 된다: 그때는 '묶음에'라고 하지 않는다.
  addPhotosToBlock: (cmd, before) => {
    const block = blockOf(before, cmd.blockId);
    const room = block?.type === 'photos' ? Math.max(0, MAX_PER_BLOCK - block.items.length) : Infinity;
    const n = count(cmd.photos);
    return n > room ? `사진 ${n}장 더함` : `묶음에 사진 ${n}장 더함`;
  },
  insertSequence: '연속 컷 넣음',
  setSequenceCuts: '연속 컷 바꿈',
  insertGif: '움짤 넣음',
  setGifRange: '움짤 구간 바꿈',
  insertText: '글 넣음',
  updateText: '글 고침',
  removeBlock: (cmd, before) => {
    const name = BLOCK_NAMES[blockOf(before, cmd.blockId)?.type ?? ''];
    return name ? `${name} 지움` : FALLBACK_LABEL;
  },
  moveBlock: '순서 바꿈',
  removePhoto: '사진 뺌',
  setLayout: (cmd) => {
    const name = LAYOUT_NAMES[cmd.layout as LayoutKind];
    return name ? `${name}${ro(name)} 자리 다시 잡음` : FALLBACK_LABEL;
  },
  setFocus: '사진 보이는 부분 옮김',
  setTitle: titleLabel,
  textToTitle: '글을 제목으로 바꿈',
  titleToText: '제목을 글로 바꿈',
  addLabel: '사진 위 글자 넣음',
  updateLabel: '사진 위 글자 고침',
  removeLabel: '사진 위 글자 지움',
  addLogo: '로고 넣음',
  setTitleText: '활동 제목 고침',
  setItemBox: '사진 자리·크기 바꿈', // 자유 배치(뒤에 들어올 명령)
  tidyBlock: '빈틈 정리함',
  reorderPhoto: '사진 순서 바꿈',
  swapPhotos: '사진 자리 맞바꿈',
  replacePhoto: '사진 바꿈',
  setZoom: '사진 확대 바꿈',
  turnPhoto: '사진 돌림',
  duplicateBlock: (cmd, before) => {
    const type = blockOf(before, cmd.blockId)?.type;
    return type && type !== 'logo' ? `${BLOCK_NAMES[type]} 복제함` : FALLBACK_LABEL;
  },
  movePhoto: (cmd) => {
    const to = cmd.to as { blockId?: unknown } | undefined;
    return to && to.blockId !== undefined ? '사진을 다른 묶음으로 옮김' : '사진을 새 묶음으로 옮김';
  },
  applyTemplate: '틀로 시작함',
  // 사진 자리는 넣은 장수까지(넘친 사진도 같은 일에서 바로 아래 새 묶음이 된다), 연속 컷 자리는 그대로
  fillBlank: (cmd) => (cmd.photos !== undefined ? `빈 자리에 사진 ${count(cmd.photos)}장 넣음` : '빈 자리에 연속 컷 넣음'),
  addNote: '글 상자 넣음',
  updateNote: '글 상자 고침',
  removeNote: '글 상자 지움',
  setWidth: (cmd) => `폭을 ${cmd.width}px로 바꿈`,
};

export function commandLabel(before: Story, cmd: { type: string; [key: string]: unknown }): string {
  const namer = Object.hasOwn(LABELS, cmd.type) ? LABELS[cmd.type] : undefined;
  if (namer === undefined) return FALLBACK_LABEL;
  return typeof namer === 'string' ? namer : namer(cmd as AnyCommand, before);
}

const pad2 = (n: number) => String(n).padStart(2, '0');

/** '12월 12일 14:20 버전으로 되돌림'. 시각은 이 PC의 시간대로 쓴다. */
export function restoreLabel(at: Date): string {
  return `${at.getMonth() + 1}월 ${at.getDate()}일 ${pad2(at.getHours())}:${pad2(at.getMinutes())} 버전으로 되돌림`;
}
