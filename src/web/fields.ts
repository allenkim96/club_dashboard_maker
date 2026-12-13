import { useEffect, useRef, useState } from 'react';
import type { Label, LayoutKind } from '../core/types';

export const LAYOUTS = [
  { id: 'auto', name: '자동' },
  { id: 'row', name: '한 줄' },
  { id: 'column', name: '쌓기' },
  { id: 'bigTop', name: '큰 사진+아래' },
  { id: 'grid', name: '격자' },
  { id: 'half', name: '절반' },
] as const satisfies readonly { id: LayoutKind; name: string }[];

export const TITLE_COLORS = [
  { value: 'auto', name: '자동' },
  { value: '#FFFFFF', name: '흰색' },
  { value: '#111111', name: '검정' },
  { value: '#F2792B', name: '주황' },
];
export const LABEL_COLORS = [
  { value: '#F2792B', name: '주황' },
  { value: '#FFFFFF', name: '흰색' },
  { value: '#111111', name: '검정' },
];
export const TITLE_SIZE = { min: 20, max: 80, initial: 34 };
export const LABEL_SIZE = { min: 20, max: 96 };
export const TILT = { min: -45, max: 45 };
/** 크기 세 단계(이미지 px). 그 밖의 값은 숫자 칸이나 글자의 손잡이로. */
export const SIZE_STEPS = [
  { name: '작게', value: 26 },
  { name: '보통', value: 34 },
  { name: '크게', value: 48 },
] as const;
/** 새 자유 글자: types.ts의 Label 주석에 적힌 기본값, 사진 가운데 */
export const NEW_LABEL: Omit<Label, 'id'> = { text: '글자', x: 0.5, y: 0.5, rotate: -12, color: '#F2792B', size: 34 };

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** 제목 앞에 '이름 : '을 붙인다. 이미 회원 이름으로 시작하면 그 앞말을 바꾼다. */
export function withMember(text: string, member: string, members: string[]): string {
  const names = [...members].filter((m) => m !== '').sort((a, b) => b.length - a.length).map(escapeRe);
  const rest = names.length > 0 ? text.replace(new RegExp(`^(?:${names.join('|')}) :(?: |$)`), '') : text;
  return `${member} : ${rest}`;
}

/** 입력 중인 글. 문서 값이 바뀌면 따라가고, 같은 글을 두 번 보내지 않는다. */
export function useDraft(value: string, onCommit: (text: string) => boolean | void): {
  draft: string;
  setDraft(v: string): void;
  commit(v: string): void;
  reset(): void;
} {
  const [draft, setDraft] = useState(value);
  const sent = useRef(value);
  useEffect(() => {
    setDraft(value);
    sent.current = value;
  }, [value]);
  const commit = (text: string) => {
    if (text === sent.current) return;
    if (onCommit(text) === false) {
      setDraft(value);
      return;
    }
    sent.current = text;
  };
  return { draft, setDraft, commit, reset: () => setDraft(value) };
}

export const clampSize = (v: number, range: { min: number; max: number }): number =>
  Math.min(range.max, Math.max(range.min, Math.round(v)));

type Box = { left: number; top: number; width: number; height: number };

/**
 * 도구 띠의 자리(작업 면의 내용 좌표): 고른 상자 위 8px, 가운데 맞춤. 위에 자리가 없으면 아래.
 * 아래에도 자리가 없으면(화면을 넘는 큰 블록) 보이는 부분의 위쪽 안에 얹는다. 좌우는 작업 면 안으로 당긴다.
 */
export function barPosition(
  box: Box,
  bar: { width: number; height: number },
  stage: { width: number; scrollTop: number; height: number; scrollLeft?: number },
): { left: number; top: number; below: boolean } {
  const GAP = 8;
  const edge = stage.scrollLeft ?? 0; // 옆으로 굴렸으면 보이는 부분 안으로
  const left = Math.max(edge + GAP, Math.min(edge + stage.width - bar.width - GAP, box.left + box.width / 2 - bar.width / 2));
  const above = box.top - bar.height - GAP;
  if (above >= stage.scrollTop + 4) return { left, top: above, below: false };
  const below = box.top + box.height + GAP;
  if (stage.height <= 0 || below + bar.height <= stage.scrollTop + stage.height - 4) return { left, top: below, below: true };
  return { left, top: Math.max(stage.scrollTop + GAP, box.top + GAP), below: false };
}
