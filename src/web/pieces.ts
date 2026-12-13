import type { Block } from '../core/types';
import { assetKey, type RenderCtx } from '../render/StoryView';

const MB = 1024 * 1024;

/** 1 MB 이상은 소수 한 자리 MB, 그 아래는 KB 정수. */
export function formatBytes(bytes: number): string {
  return bytes >= MB ? `${(bytes / MB).toFixed(1)}MB` : `${Math.max(1, Math.round(bytes / 1024))}KB`;
}

/**
 * 저장되는 파일 하나: 이어 붙인 이미지(블록 여럿) 또는 움짤 하나. number는 파일 이름의 번호이자 올릴 순서(1부터).
 * 화면의 흰 종이 한 장(또는 어두운 움짤 틀 하나)이 조각 하나다.
 */
export type Piece = { kind: 'image' | 'gif'; number: number; blockIds: string[] };

/**
 * 블록 목록 → 파일 조각 목록. 내보내기(export.ts의 splitParts)의 나눔 규칙과 같다:
 * 움짤 블록은 늘 끊는 자리이고, 빈 이미지 조각은 만들지 않는다.
 * unsaved(b)가 참인 블록은 아무것도 저장하지 않는다: 그런 움짤은 조각이 되지 않지만 끊는 자리는 남고(위·아래가 따로),
 * 그런 블록(그림 없는 로고)은 이미지에 들어가지 않는다.
 */
export function piecesOf(blocks: Block[], unsaved: (b: Block) => boolean = () => false): Piece[] {
  const pieces: Piece[] = [];
  let run: string[] = [];
  const endRun = () => {
    if (run.length > 0) pieces.push({ kind: 'image', number: pieces.length + 1, blockIds: run });
    run = [];
  };
  for (const b of blocks) {
    if (b.type !== 'gif') {
      if (!unsaved(b)) run.push(b.id);
      continue;
    }
    endRun();
    if (!unsaved(b)) pieces.push({ kind: 'gif', number: pieces.length + 1, blockIds: [b.id] });
  }
  endRun();
  return pieces;
}

/**
 * 저장되지 않는 블록: 동호회에 로고 그림이 없을 때의 로고 블록(그리지 않는다), 파일이 자료 목록에 없는 움짤(내보내기가 건너뛴다),
 * 빈 자리(저장할 때 빠진다, 설계 6.3). 자료 목록은 내보내기가 복사하는 움짤 파일과 같은 것만 싣는다(library.ts의 listGifs).
 */
export function unsavedIn(ctx: RenderCtx): (b: Block) => boolean {
  return (b) => b.type === 'blank' || (b.type === 'logo' && ctx.logoUrl === null) || (b.type === 'gif' && !ctx.assets.has(assetKey(b.src)));
}

/** 머리줄의 저장 단추와 저장 대화 상자의 이름: 움짤이 없으면 지금처럼, 있으면 저장될 파일 수. */
export function saveLabel(blocks: Block[], pieces: Piece[]): string {
  return blocks.some((b) => b.type === 'gif') ? `파일 ${pieces.length}개로 저장` : '긴 이미지로 저장';
}
