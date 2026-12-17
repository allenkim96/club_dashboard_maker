import type { AssetInfo } from '../core/library';
import { ToolError } from './client';

export const NEED_LISTING = '먼저 list_assets로 자료 목록을 읽어 주세요';
export const OPEN_ONE = 'path와 id 중 정확히 하나만 주세요';
export const unknownFolderId = (id: string): string => `최근 목록에 없는 폴더 id입니다: ${id}`;
export const notInListing = (n: number): string => `${n}번 자료가 목록에 없습니다`;

const KIND: Record<AssetInfo['kind'], string> = { photo: '사진', video: '영상', cut: '컷', gif: '움짤', meme: '짤' };
const pad = (n: number) => String(n).padStart(2, '0');

/** 찍은 시각(밀리초)을 이 PC의 시각으로 `YYYY-MM-DD HH:mm`로 쓴다. */
export function takenText(takenAt: number | null): string {
  if (takenAt === null) return '시각 없음';
  const d = new Date(takenAt);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** 자료 한 줄: `1. [사진] 경로 · 시각 · 가로×세로 · 이야기에 씀`. 크기를 모르면(영상은 0×0) 크기를 뺀다. */
export function assetLine(n: number, a: AssetInfo, used: boolean): string {
  const size = a.width > 0 && a.height > 0 ? ` · ${a.width}×${a.height}` : '';
  return `${n}. [${KIND[a.kind]}] ${a.ref.path} · ${takenText(a.takenAt)}${size}${used ? ' · 이야기에 씀' : ''}`;
}

/** 번호(1부터)나 경로 문자열을 경로로 바꾼다. 번호는 마지막 자료 목록의 순번이다. */
export function resolveItem(item: number | string, listing: AssetInfo[] | undefined): string {
  if (typeof item === 'string') return item;
  if (!listing) throw new ToolError(NEED_LISTING);
  const a = listing[item - 1];
  if (!a) throw new ToolError(notInListing(item));
  return a.ref.path;
}
