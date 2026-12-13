import fs from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { StorySchema, type Story } from './types';

/**
 * 버전 기록: 자동 저장(story.json)과 따로 `등록\_도구\버전\<id>.json`에 남기는 문서 사본.
 * id는 남긴 시각(UTC, 밀리초까지)이라 이름순이 곧 시간순이고, 주소 한 칸과 파일 이름으로 그대로 쓸 수 있다.
 * 이 폴더에서 이 모양의 이름만 도구의 버전으로 본다(목록에 싣고, 100개를 넘으면 지운다).
 */
export type VersionReason = 'auto' | 'restore' | 'import' | 'export' | 'claude';
export type Version = { id: string; at: string; reason: VersionReason; blocks: number; photos: number };
export type VersionFile = { at: string; reason: VersionReason; story: Story };

export const VERSION_KIND = 'club-post-maker/version';
const ID = /^\d{8}T\d{9}Z$/;
const FILE = /^(\d{8}T\d{9}Z)\.json$/;

const VersionFileSchema = z.object({
  kind: z.literal(VERSION_KIND),
  at: z.string(),
  reason: z.enum(['auto', 'restore', 'import', 'export', 'claude']),
  story: StorySchema,
});

export const isVersionId = (id: string) => ID.test(id);

const pad = (n: number, w = 2) => String(n).padStart(w, '0');

export function versionId(ms: number): string {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}${pad(d.getUTCMilliseconds(), 3)}Z`;
}

export function versionTime(id: string): number {
  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(\d{3})Z$/.exec(id);
  if (!m) return NaN;
  const [, y, mo, d, h, mi, s, ms] = m.map(Number) as number[];
  return Date.UTC(y!, mo! - 1, d!, h!, mi!, s!, ms!);
}

/** ms 시각의 id. 이미 있으면 1밀리초씩 늦춰 비어 있는 id를 고른다(이름순이 시간순으로 남는다). */
export function freeVersionId(ms: number, taken: Set<string>): string {
  let t = ms;
  while (taken.has(versionId(t))) t++;
  return versionId(t);
}

/** 폴더에 있는 버전 id(오래된 것부터). 폴더가 없으면 빈 목록. */
export async function versionIds(dir: string): Promise<string[]> {
  const names = await fs.readdir(dir).catch(() => [] as string[]);
  return names.map((n) => FILE.exec(n)?.[1]).filter((id): id is string => id !== undefined).sort();
}

/** 버전 파일을 읽는다. 없거나 깨졌으면 null. */
export async function readVersionFile(dir: string, id: string): Promise<VersionFile | null> {
  if (!isVersionId(id)) return null;
  try {
    const parsed = VersionFileSchema.safeParse(JSON.parse(await fs.readFile(path.join(dir, `${id}.json`), 'utf8')));
    return parsed.success ? { at: parsed.data.at, reason: parsed.data.reason, story: parsed.data.story } : null;
  } catch {
    return null;
  }
}

export function versionContent(at: string, reason: VersionReason, story: Story) {
  return { kind: VERSION_KIND, at, reason, story };
}

/** 블록 수(끝 로고 빼고)와 사진 수(사진 묶음의 사진 + 연속 컷의 컷). 버전과 작업 파일 목록에 쓴다. */
export function storyCounts(story: Story): { blocks: number; photos: number } {
  let blocks = 0;
  let photos = 0;
  for (const b of story.blocks) {
    if (b.type !== 'logo') blocks++;
    if (b.type === 'photos') photos += b.items.length;
    if (b.type === 'sequence') photos += b.cuts.length;
  }
  return { blocks, photos };
}

/** 키 순서와 상관없이 같은 값이면 같은 글자. */
function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (v !== null && typeof v === 'object') {
    const entries = Object.entries(v).filter(([, x]) => x !== undefined).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, x]) => `${JSON.stringify(k)}:${canonical(x)}`).join(',')}}`;
  }
  return JSON.stringify(v);
}

/** rev와 exports를 빼면 같은 문서인가. */
export function sameContent(a: Story, b: Story): boolean {
  const strip = (s: Story) => canonical({ ...s, rev: 0, exports: [] });
  return strip(a) === strip(b);
}
