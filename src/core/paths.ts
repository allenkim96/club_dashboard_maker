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

/** 붙여 넣거나 확장이 보낸 짤(PNG)이 모이는 곳. */
export function memesDir(activityDir: string): string {
  return path.join(toolDir(activityDir), '짤');
}

/** 버전 기록(자동 저장과 따로 남기는 문서 사본)이 모이는 곳. */
export function versionsDir(activityDir: string): string {
  return path.join(toolDir(activityDir), '버전');
}

export function outputDir(activityDir: string): string {
  return path.join(path.resolve(activityDir), '등록');
}

/** 사용자가 내보낸 작업 파일(.cpm.json)이 놓이는 곳. 도구는 이 폴더 바로 아래의 파일에만 쓴다. */
export function workFilesDir(activityDir: string): string {
  return path.join(outputDir(activityDir), '작업 파일');
}

/** 옛 동호회 폴더 안의 도구 폴더. 이제 쓰지 않는다: 옛 설정을 옮겨 올 때 읽기만 한다. */
export function clubToolDir(clubRoot: string): string {
  return path.join(path.resolve(clubRoot), '_등록도구');
}

export function userDir(): string {
  const home = process.env.CLUB_POST_MAKER_HOME;
  return home ? path.resolve(home) : path.join(os.homedir(), '.club-post-maker');
}

/** 이 PC의 최근 짤 보관함(그림과 목록.json). */
export function memeLibraryDir(): string {
  return path.join(userDir(), '짤');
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
  const always = [toolDir(roots.activityDir), userDir()];
  if (always.some((dir) => isInside(target, dir))) return;
  // 작업 파일 폴더는 그 바로 아래의 '.cpm.json' 파일만(하위 폴더나 다른 파일은 아니다). 남의 파일을 덮어쓰지 않는 검사는 workfiles.ts가 한다.
  // 이름은 경로로 바꾸지 않고 글자 그대로 본다. ':'는 NTFS의 다른 데이터 흐름(memo.docx:x.cpm.json)이므로 받지 않는다.
  const base = path.basename(target).toLowerCase();
  const isWorkFileName = base.endsWith('.cpm.json') && base.length > '.cpm.json'.length && !base.includes(':');
  if (isWorkFileName && norm(path.dirname(target)) === norm(workFilesDir(roots.activityDir))) return;

  if (story) {
    const out = outputDir(roots.activityDir);
    const listed = story.exports.some((name) => name === path.basename(name) && norm(path.join(out, name)) === norm(target));
    if (listed) return;
  }
  throw new PathError(`쓰기가 허용되지 않은 경로입니다: ${absPath}`);
}
