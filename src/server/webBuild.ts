import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { findRunningTool } from './discovery';

/** 화면을 빌드하지 못했을 때 도구 창에 남기는 문장. 화면 없이 서버를 띄우지 않는다. */
export const WEB_BUILD_FAILED = '화면을 만들지 못했습니다. 저장소 폴더에서 npm start로 오류를 확인해 주세요.';

/** 화면(dist/web)의 재료. 이 폴더 안의 파일이나 아래 파일 중 하나라도 빌드보다 새로우면 다시 만든다. */
const SOURCE_DIRS = ['src/web', 'src/render', 'src/core'];
const SOURCE_FILES = ['index.html', 'package.json'];
const isViteConfig = (name: string) => /^vite\.config\.[cm]?[jt]s$/.test(name);

/** dir 아래(하위 폴더 포함)에 than보다 늦게 고친 파일이 있는가. 폴더가 없으면 false. */
function anyNewer(dir: string, than: number): boolean {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return false;
  }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory() ? anyNewer(p, than) : e.isFile() && fs.statSync(p).mtimeMs > than) return true;
  }
  return false;
}

/** dist/web/index.html이 없거나, 화면의 재료 중 그보다 늦게 고친 것이 있으면 true. */
export function needsWebBuild(repoRoot: string): boolean {
  let built: number;
  try {
    built = fs.statSync(path.join(repoRoot, 'dist', 'web', 'index.html')).mtimeMs;
  } catch {
    return true;
  }
  const files = [...SOURCE_FILES, ...fs.readdirSync(repoRoot).filter(isViteConfig)].map((f) => path.join(repoRoot, f));
  if (files.some((f) => fs.existsSync(f) && fs.statSync(f).mtimeMs > built)) return true;
  return SOURCE_DIRS.some((d) => anyNewer(path.join(repoRoot, d), built));
}

/** 창에 진행이 보이도록 vite 빌드를 이어받아 돌린다. 끝난 상태 번호(실행하지 못하면 null). */
function runViteBuild(repoRoot: string): number | null {
  return spawnSync(process.execPath, [path.join('node_modules', 'vite', 'bin', 'vite.js'), 'build'], { cwd: repoRoot, stdio: 'inherit' }).status;
}

export type PrepareWebDeps = {
  /** 이 PC에 도구가 이미 켜져 있는가(옛 판 포함). */
  running?: () => Promise<boolean>;
  stale?: (repoRoot: string) => boolean;
  /** 빌드의 끝난 상태 번호. 0이면 성공. */
  build?: (repoRoot: string) => number | null;
};

/**
 * 도구를 켜기 전에 화면을 준비한다. 성공하면(또는 할 일이 없으면) true, 빌드에 실패하면 false.
 * 켜진 도구가 있으면 빌드하지 않는다. 열린 화면 아래에서 파일을 바꾸지 않기 위해서다. 그 도구는 start()가 열거나 거절한다.
 */
export async function prepareWeb(repoRoot: string, deps: PrepareWebDeps = {}): Promise<boolean> {
  const running = deps.running ?? (async () => (await findRunningTool()) !== null);
  const stale = deps.stale ?? needsWebBuild;
  const build = deps.build ?? runViteBuild;
  if (await running()) return true;
  if (!stale(repoRoot)) return true;
  return build(repoRoot) === 0;
}
