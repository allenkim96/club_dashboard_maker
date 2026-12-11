import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { imageInfo, takenAtFromName } from './images';
import { outputDir, toolDir } from './paths';
import type { AssetRef } from './types';

export type Activity = { name: string; dir: string; hasStory: boolean };
export type AssetInfo = {
  ref: AssetRef; kind: 'photo' | 'video'; name: string; bytes: number;
  width: number; height: number; takenAt: number | null; topLuma: number | null;
};

const PHOTO_EXT = new Set(['.jpg', '.jpeg', '.png', '.gif']);
const VIDEO_EXT = new Set(['.mp4', '.mov']);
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

async function walk(activityDir: string, dir: string, depth: number, skip: Set<string>, out: Found[]): Promise<void> {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  for (const e of entries) {
    const abs = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name === TOOL_DIR_NAME || depth >= MAX_DEPTH) continue;
      await walk(activityDir, abs, depth + 1, skip, out);
    } else if (e.isFile()) {
      const ext = path.extname(e.name).toLowerCase();
      const kind = PHOTO_EXT.has(ext) ? 'photo' : VIDEO_EXT.has(ext) ? 'video' : null;
      if (!kind || skip.has(abs)) continue;
      const st = await fs.stat(abs);
      out.push({
        abs, name: e.name, depth, kind, bytes: st.size, mtimeMs: st.mtimeMs,
        rel: path.relative(activityDir, abs).split(path.sep).join('/'),
      });
    }
  }
}

async function hashFile(abs: string): Promise<string> {
  return crypto.createHash('sha1').update(await fs.readFile(abs)).digest('hex');
}

const byPreference = (a: Found, b: Found) =>
  (a.depth === 0 ? 0 : 1) - (b.depth === 0 ? 0 : 1) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0) || (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0);

/** 내용이 같은 파일은 하나만 남긴다. 바이트 수가 같은 파일끼리만 해시를 계산한다. */
async function dedupe(files: Found[]): Promise<Found[]> {
  const bySize = new Map<number, Found[]>();
  for (const f of files) bySize.set(f.bytes, [...(bySize.get(f.bytes) ?? []), f]);
  const kept: Found[] = [];
  for (const group of bySize.values()) {
    if (group.length === 1) {
      kept.push(group[0]!);
      continue;
    }
    const byHash = new Map<string, Found[]>();
    for (const f of group) {
      let h: string;
      try {
        h = await hashFile(f.abs);
      } catch {
        h = `unreadable:${f.abs}`;
      }
      byHash.set(h, [...(byHash.get(h) ?? []), f]);
    }
    for (const same of byHash.values()) kept.push([...same].sort(byPreference)[0]!);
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

async function describe(f: Found): Promise<AssetInfo | null> {
  const ref: AssetRef = { root: 'activity', path: f.rel };
  if (f.kind === 'video') {
    return {
      ref, kind: 'video', name: f.name, bytes: f.bytes, width: 0, height: 0, topLuma: null,
      takenAt: takenAtFromName(f.name) ?? Math.round(f.mtimeMs),
    };
  }
  try {
    const info = await imageInfo(f.abs);
    if (!info.width || !info.height) return null;
    return {
      ref, kind: 'photo', name: f.name, bytes: f.bytes, width: info.width, height: info.height,
      takenAt: info.takenAt, topLuma: info.topLuma,
    };
  } catch {
    return null;
  }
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
  return list;
}
