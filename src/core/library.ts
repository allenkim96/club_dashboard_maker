import fs from 'node:fs/promises';
import path from 'node:path';
import { contentHash, imageInfo, takenAtFromName } from './images';
import { cutsDir, gifsDir, memesDir, outputDir, toolDir } from './paths';
import type { AssetRef } from './types';

export type Activity = { name: string; dir: string; hasStory: boolean };
/**
 * aliases: 내용이 같아 목록에서 뺀 다른 파일들(없으면 빈 배열). 이야기가 그 경로를 가리켜도 이 사진으로 찾는다.
 * cut과 gif는 도구가 영상에서 만든 것(등록\_도구\컷, 등록\_도구\움짤), meme은 붙여 넣은 짤(등록\_도구\짤)이다. 고를 자료가 아니라 이야기가 쓰는 그림이다.
 */
export type AssetInfo = {
  ref: AssetRef; aliases: AssetRef[]; kind: 'photo' | 'video' | 'cut' | 'gif' | 'meme'; name: string; bytes: number;
  width: number; height: number; takenAt: number | null; topLuma: number | null;
};

export const PHOTO_EXT = new Set(['.jpg', '.jpeg', '.png', '.gif']);
export const VIDEO_EXT = new Set(['.mp4', '.mov']);
const TOOL_DIR_NAME = '_도구';
const MAX_DEPTH = 2; // 활동 폴더 아래 2단계까지
const CONCURRENCY = 6;

async function exists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

export async function listActivities(clubRoot: string): Promise<Activity[]> {
  const entries = await fs.readdir(clubRoot, { withFileTypes: true });
  const dirs = entries.filter((e) => e.isDirectory() && !e.name.startsWith('_')).map((e) => e.name);
  dirs.sort((a, b) => (a < b ? 1 : a > b ? -1 : 0));
  return Promise.all(dirs.map(async (name) => {
    const dir = path.join(clubRoot, name);
    return { name, dir, hasStory: await exists(path.join(toolDir(dir), 'story.json')) };
  }));
}

async function readExports(activityDir: string): Promise<Set<string>> {
  try {
    const story = JSON.parse(await fs.readFile(path.join(toolDir(activityDir), 'story.json'), 'utf8')) as { exports?: unknown };
    return new Set(Array.isArray(story.exports) ? story.exports.filter((n): n is string => typeof n === 'string') : []);
  } catch {
    return new Set();
  }
}

type Found = { abs: string; rel: string; name: string; depth: number; kind: 'photo' | 'video'; bytes: number; mtimeMs: number };
type Kept = Found & { aliases: Found[] };

async function walk(activityDir: string, dir: string, depth: number, skip: Set<string>, out: Found[]): Promise<void> {
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch (e) {
    if (depth === 0) throw e; // 활동 폴더 자체를 못 읽으면 알린다
    return; // 읽을 수 없는 하위 폴더는 건너뛴다
  }
  for (const e of entries) {
    const abs = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name === TOOL_DIR_NAME || depth >= MAX_DEPTH) continue;
      await walk(activityDir, abs, depth + 1, skip, out);
    } else if (e.isFile()) {
      const ext = path.extname(e.name).toLowerCase();
      const kind = PHOTO_EXT.has(ext) ? 'photo' : VIDEO_EXT.has(ext) ? 'video' : null;
      if (!kind || skip.has(abs)) continue;
      const st = await fs.stat(abs).catch(() => null);
      if (!st) continue;
      out.push({
        abs, name: e.name, depth, kind, bytes: st.size, mtimeMs: st.mtimeMs,
        rel: path.relative(activityDir, abs).split(path.sep).join('/'),
      });
    }
  }
}

const order = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** 남길 파일: 활동 폴더 바로 아래 → 짧은 파일 이름("사진 (1).jpg"보다 "사진.jpg") → 이름순 → 경로순. */
const byPreference = (a: Found, b: Found) =>
  (a.depth === 0 ? 0 : 1) - (b.depth === 0 ? 0 : 1) || a.name.length - b.name.length || order(a.name, b.name) || order(a.rel, b.rel);

/** 내용이 같은 파일은 하나만 남기고 나머지는 aliases로 기록한다. 바이트 수가 같은 파일끼리만 해시를 계산한다. */
async function dedupe(files: Found[]): Promise<Kept[]> {
  const bySize = new Map<string, Found[]>();
  for (const f of files) {
    const key = `${f.kind}:${f.bytes}`;
    bySize.set(key, [...(bySize.get(key) ?? []), f]);
  }
  const kept: Kept[] = [];
  for (const group of bySize.values()) {
    if (group.length === 1) {
      kept.push({ ...group[0]!, aliases: [] });
      continue;
    }
    const byHash = new Map<string, Found[]>();
    for (const f of group) {
      let h: string;
      try {
        h = await contentHash(f.abs, f.kind);
      } catch {
        h = `unreadable:${f.abs}`;
      }
      byHash.set(h, [...(byHash.get(h) ?? []), f]);
    }
    for (const same of byHash.values()) {
      const [first, ...rest] = [...same].sort(byPreference);
      kept.push({ ...first!, aliases: rest });
    }
  }
  return kept;
}

async function mapLimited<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    for (;;) {
      const i = next++;
      if (i >= items.length) return;
      results[i] = await fn(items[i]!);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

const refOf = (f: Found): AssetRef => ({ root: 'activity', path: f.rel });

async function describe(f: Kept): Promise<AssetInfo | null> {
  const ref = refOf(f);
  const aliases = f.aliases.map(refOf);
  if (f.kind === 'video') {
    return {
      ref, aliases, kind: 'video', name: f.name, bytes: f.bytes, width: 0, height: 0, topLuma: null,
      takenAt: takenAtFromName(f.name) ?? Math.round(f.mtimeMs),
    };
  }
  try {
    const info = await imageInfo(f.abs);
    if (!info.width || !info.height) return null;
    return {
      ref, aliases, kind: 'photo', name: f.name, bytes: f.bytes, width: info.width, height: info.height,
      takenAt: info.takenAt, topLuma: info.topLuma,
    };
  } catch {
    return null;
  }
}

/** 영상에서 뽑은 컷(cutsDir 바로 아래의 .jpg). 사진과 같은 방법으로 크기와 윗부분 밝기를 잰다. 찍은 시각은 없고 중복 묶기도 하지 않는다. */
async function listCuts(activityDir: string): Promise<AssetInfo[]> {
  const dir = cutsDir(activityDir);
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const names = entries
    .filter((e) => e.isFile() && !e.name.startsWith('.') && path.extname(e.name).toLowerCase() === '.jpg')
    .map((e) => e.name)
    .sort(order);
  const relDir = path.relative(path.resolve(activityDir), dir).split(path.sep).join('/');
  const described = await mapLimited(names, CONCURRENCY, async (name): Promise<AssetInfo | null> => {
    const abs = path.join(dir, name);
    try {
      const [st, info] = await Promise.all([fs.stat(abs), imageInfo(abs)]);
      if (!info.width || !info.height) return null;
      return {
        ref: { root: 'activity', path: `${relDir}/${name}` }, aliases: [], kind: 'cut', name, bytes: st.size,
        width: info.width, height: info.height, takenAt: null, topLuma: info.topLuma,
      };
    } catch {
      return null;
    }
  });
  return described.filter((a): a is AssetInfo => a !== null);
}

/** GIF 머리(6바이트 서명 + 화면 폭·높이)를 읽는다. GIF가 아니면 null. */
async function gifHeader(abs: string): Promise<{ width: number; height: number } | null> {
  const fh = await fs.open(abs, 'r');
  try {
    const head = Buffer.alloc(10);
    const { bytesRead } = await fh.read(head, 0, 10, 0);
    if (bytesRead < 10 || head.subarray(0, 4).toString('latin1') !== 'GIF8') return null;
    return { width: head.readUInt16LE(6), height: head.readUInt16LE(8) };
  } finally {
    await fh.close();
  }
}

/**
 * 영상으로 만든 움짤(gifsDir 바로 아래의 .gif). 내보내기가 복사하는 파일과 같은 것만 싣는다: '.'로 시작하는 임시 파일이나
 * GIF 서명이 없는 파일은 뺀다. 크기는 GIF 머리에서 읽는다(그림을 풀지 않는다).
 */
async function listGifs(activityDir: string): Promise<AssetInfo[]> {
  const dir = gifsDir(activityDir);
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const names = entries
    .filter((e) => e.isFile() && !e.name.startsWith('.') && !/[\\:]/.test(e.name) && path.extname(e.name).toLowerCase() === '.gif')
    .map((e) => e.name)
    .sort(order);
  const relDir = path.relative(path.resolve(activityDir), dir).split(path.sep).join('/');
  const described = await mapLimited(names, CONCURRENCY, async (name): Promise<AssetInfo | null> => {
    const abs = path.join(dir, name);
    try {
      const [st, head] = await Promise.all([fs.stat(abs), gifHeader(abs)]);
      if (!head || !head.width || !head.height) return null;
      return {
        ref: { root: 'activity', path: `${relDir}/${name}` }, aliases: [], kind: 'gif', name, bytes: st.size,
        width: head.width, height: head.height, takenAt: null, topLuma: null,
      };
    } catch {
      return null;
    }
  });
  return described.filter((a): a is AssetInfo => a !== null);
}

/**
 * rel(활동 폴더 기준, '/'로 나눈 경로)이 listAssets가 영상으로 싣는 파일(별칭 포함)이면 그 절대 경로, 아니면 null.
 * walk와 같은 규칙으로 본다: 영상 확장자, 활동 폴더 아래 MAX_DEPTH 단계 안, _도구 폴더 밖이고, 단계마다 폴더 목록에
 * 글자 그대로 같은 이름의 진짜 폴더와 파일이 있어야 한다(링크, '..', 절대 경로, Windows가 바꿔 읽는 이름은 아니다).
 */
export async function listedVideoPath(activityDir: string, rel: string): Promise<string | null> {
  const parts = rel.split('/');
  if (parts.length > MAX_DEPTH + 1 || parts.some((p) => p === '' || p === '.' || p === '..' || p.includes('\\'))) return null;
  if (!VIDEO_EXT.has(path.extname(parts.at(-1)!).toLowerCase())) return null;
  let current = activityDir;
  for (const [k, part] of parts.entries()) {
    const last = k === parts.length - 1;
    if (!last && part === TOOL_DIR_NAME) return null;
    let entries;
    try {
      entries = await fs.readdir(current, { withFileTypes: true });
    } catch {
      return null;
    }
    const entry = entries.find((e) => e.name === part);
    if (!entry || !(last ? entry.isFile() : entry.isDirectory())) return null;
    current = path.join(current, part);
  }
  return current;
}

/**
 * rel(폴더 기준 '/' 경로)의 파일 하나를 listAssets가 설명할 모양 그대로 설명한다. 같은 내용의 파일이 있어
 * 목록에서 그것의 별칭으로 빠지는 파일이면 목록에 실린 쪽(aliases에 이 파일이 든)을 설명한다. 목록에 없는 파일이면 null.
 * 폴더를 훑지만(파일마다 stat) 그림을 풀지 않으므로, 같은 종류·같은 크기의 파일이 있을 때만 내용을 비교한다.
 */
export async function describeListed(activityDir: string, rel: string): Promise<AssetInfo | null> {
  const out = outputDir(activityDir);
  const exported = new Set([...(await readExports(activityDir))].map((n) => path.join(out, n)));
  const found: Found[] = [];
  await walk(activityDir, activityDir, 0, exported, found);
  const target = found.find((f) => f.rel === rel);
  if (!target) return null;
  const group = found.filter((f) => f.kind === target.kind && f.bytes === target.bytes);
  const kept = (await dedupe(group)).find((k) => k.rel === rel || k.aliases.some((a) => a.rel === rel));
  return kept ? describe(kept) : null;
}

/** 짤(memesDir 바로 아래의 .png). 컷처럼 찍은 시각이 없고 중복 묶기도 하지 않는다. */
export async function listMemes(activityDir: string): Promise<AssetInfo[]> {
  const dir = memesDir(activityDir);
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const names = entries
    .filter((e) => e.isFile() && !e.name.startsWith('.') && path.extname(e.name).toLowerCase() === '.png')
    .map((e) => e.name)
    .sort(order);
  const relDir = path.relative(path.resolve(activityDir), dir).split(path.sep).join('/');
  const described = await mapLimited(names, CONCURRENCY, async (name): Promise<AssetInfo | null> => {
    const abs = path.join(dir, name);
    try {
      const [st, info] = await Promise.all([fs.stat(abs), imageInfo(abs)]);
      if (!info.width || !info.height) return null;
      return {
        ref: { root: 'activity', path: `${relDir}/${name}` }, aliases: [], kind: 'meme', name, bytes: st.size,
        width: info.width, height: info.height, takenAt: null, topLuma: info.topLuma,
      };
    } catch {
      return null;
    }
  });
  return described.filter((a): a is AssetInfo => a !== null);
}

/** rel(활동 폴더 기준 '/' 경로)이 짤이면 listAssets가 설명할 모양 그대로 설명한다. 아니거나 읽을 수 없으면 null. */
export async function describeMeme(activityDir: string, rel: string): Promise<AssetInfo | null> {
  return (await listMemes(activityDir)).find((a) => a.ref.path === rel) ?? null;
}

export async function listAssets(activityDir: string): Promise<AssetInfo[]> {
  const out = outputDir(activityDir);
  const exported = new Set([...(await readExports(activityDir))].map((n) => path.join(out, n)));
  const found: Found[] = [];
  await walk(activityDir, activityDir, 0, exported, found);
  const unique = await dedupe(found);
  const described = await mapLimited(unique, CONCURRENCY, describe);
  const list = described.filter((a): a is AssetInfo => a !== null);
  list.sort((a, b) => {
    if (a.takenAt === null || b.takenAt === null) {
      if (a.takenAt === b.takenAt) return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
      return a.takenAt === null ? 1 : -1;
    }
    return a.takenAt - b.takenAt || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
  });
  return [...list, ...(await listCuts(activityDir)), ...(await listGifs(activityDir)), ...(await listMemes(activityDir))];
}
