import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { RECENT_MAX, readUserConfig, writeUserConfig, type RecentEntry } from './config';
import { toolDir } from './paths';

export { RECENT_MAX };

/** 화면에 보이는 최근 폴더 하나. 약속: docs/superpowers/specs/2026-12-12-photo-folder-design.md 6절. */
export type Folder = {
  id: string; name: string; path: string; openedAt: number; exists: boolean; hasStory: boolean;
};

/** 경로로 정해지는 값: sha1(path.resolve(경로), Windows는 소문자로)의 앞 12자. 같은 폴더는 늘 같은 id다. */
export function folderId(p: string): string {
  const r = path.resolve(p);
  return createHash('sha1').update(process.platform === 'win32' ? r.toLowerCase() : r).digest('hex').slice(0, 12);
}

async function describe(e: RecentEntry): Promise<Folder> {
  const resolved = path.resolve(e.path);
  const isDir = await fs.stat(resolved).then((s) => s.isDirectory(), () => false);
  const hasStory = isDir && (await fs.access(path.join(toolDir(resolved), 'story.json')).then(() => true, () => false));
  return { id: folderId(resolved), name: path.basename(resolved) || resolved, path: resolved, openedAt: e.openedAt, exists: isDir, hasStory };
}

// 목록을 고치는 일은 하나씩(읽고 고쳐 쓰는 사이에 다른 요청이 끼어들지 않게).
let queue: Promise<unknown> = Promise.resolve();
function serial<T>(work: () => Promise<T>): Promise<T> {
  const run = queue.then(work, work);
  queue = run.catch(() => undefined);
  return run;
}

/** 최근 연 폴더(최근 것이 먼저). */
export async function listFolders(): Promise<Folder[]> {
  return Promise.all((await readUserConfig()).recent.map(describe));
}

export async function findFolder(id: string): Promise<Folder | null> {
  const hit = (await readUserConfig()).recent.find((e) => folderId(e.path) === id);
  return hit ? describe(hit) : null;
}

/** 폴더를 연다: 목록에 넣거나 맨 위로 올리고 openedAt을 고친다. 20개를 넘으면 가장 오래된 것을 뺀다. 폴더가 있는지는 부른 쪽이 본다. */
export function openFolder(p: string, at: number = Date.now()): Promise<Folder> {
  return serial(async () => {
    const resolved = path.resolve(p);
    const id = folderId(resolved);
    const rest = (await readUserConfig()).recent.filter((e) => folderId(e.path) !== id);
    const entry = { path: resolved, openedAt: at };
    await writeUserConfig({ recent: [entry, ...rest].slice(0, RECENT_MAX) });
    return describe(entry);
  });
}

/** 목록에서만 뺀다. 폴더와 파일은 건드리지 않는다. 없는 id도 괜찮다. */
export function removeFolder(id: string): Promise<void> {
  return serial(async () => {
    const { recent } = await readUserConfig();
    const next = recent.filter((e) => folderId(e.path) !== id);
    if (next.length !== recent.length) await writeUserConfig({ recent: next });
  });
}
