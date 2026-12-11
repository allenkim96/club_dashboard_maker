import os from 'node:os';
import path from 'node:path';
import type { AssetRef, Story } from './types';

export type Roots = { clubRoot: string; activityDir: string };

export class PathError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PathError';
  }
}

export function toolDir(activityDir: string): string {
  return path.join(path.resolve(activityDir), '등록', '_도구');
}

/** 영상에서 뽑은 원본 크기 컷이 모이는 곳. */
export function cutsDir(activityDir: string): string {
  return path.join(toolDir(activityDir), '컷');
}

/** 영상 구간으로 만든 움짤(GIF)이 모이는 곳. */
export function gifsDir(activityDir: string): string {
  return path.join(toolDir(activityDir), '움짤');
}

export function outputDir(activityDir: string): string {
  return path.join(path.resolve(activityDir), '등록');
}

export function clubToolDir(clubRoot: string): string {
  return path.join(path.resolve(clubRoot), '_등록도구');
}

export function userDir(): string {
  const home = process.env.CLUB_POST_MAKER_HOME;
  return home ? path.resolve(home) : path.join(os.homedir(), '.club-post-maker');
}

// Windows 경로는 대소문자를 구분하지 않는다.
function norm(p: string): string {
  const r = path.resolve(p);
  return process.platform === 'win32' ? r.toLowerCase() : r;
}

function isInside(child: string, parent: string): boolean {
  const rel = path.relative(norm(parent), norm(child));
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

export function resolveAsset(ref: AssetRef, roots: Roots): string {
  const base = ref.root === 'activity' ? roots.activityDir : roots.clubRoot;
  if (path.isAbsolute(ref.path) || /^[a-zA-Z]:/.test(ref.path) || ref.path.startsWith('/') || ref.path.startsWith('\\')) {
    throw new PathError(`절대 경로는 사용할 수 없습니다: ${ref.path}`);
  }
  const abs = path.resolve(base, ref.path);
  if (!isInside(abs, base)) throw new PathError(`폴더 밖을 가리키는 경로입니다: ${ref.path}`);
  return abs;
}

export function assertWritable(absPath: string, roots: Roots, story?: Story): void {
  const target = path.resolve(absPath);
  const always = [toolDir(roots.activityDir), clubToolDir(roots.clubRoot), userDir()];
  if (always.some((dir) => isInside(target, dir))) return;

  if (story) {
    const out = outputDir(roots.activityDir);
    const listed = story.exports.some((name) => name === path.basename(name) && norm(path.join(out, name)) === norm(target));
    if (listed) return;
  }
  throw new PathError(`쓰기가 허용되지 않은 경로입니다: ${absPath}`);
}
