import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { API_VERSION, OLD_TOOL, findRunningTool, type Found } from '../server/discovery';
import { ToolClient, ToolError } from './client';

/** src/mcp/connect.ts에서 두 단계 위. */
export const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url));
export const START_FAILED = '도구를 켜지 못했습니다. 저장소 폴더에서 npm start를 실행해 주세요.';

export type ConnectDeps = {
  find?: () => Promise<Found>;
  launch?: (repoRoot: string) => void;
  timeoutMs?: number;
  pollMs?: number;
};

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** 켜진 도구를 찾고, 없으면 한 번 켠 뒤 뜰 때까지 기다린다. 옛 판이면 켜지 않고 알린다. */
export async function ensureTool(deps: ConnectDeps = {}): Promise<ToolClient> {
  const find = deps.find ?? (() => findRunningTool());
  const launch = deps.launch ?? launchTool;
  const timeoutMs = deps.timeoutMs ?? 90_000; // 화면 빌드를 포함한다.
  const pollMs = deps.pollMs ?? 500;
  const decide = (found: Found): ToolClient | undefined => {
    if (!found) return undefined;
    if (found.kind === 'ours' && found.version === API_VERSION) return new ToolClient(`http://127.0.0.1:${found.port}`);
    throw new ToolError(OLD_TOOL);
  };
  const first = decide(await find());
  if (first) return first;
  launch(REPO_ROOT);
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await sleep(pollMs);
    const client = decide(await find());
    if (client) return client;
  }
  throw new ToolError(START_FAILED);
}

/** MCP가 끝나도 도구는 남아야 하므로 떼어서 실행한다. */
export function launchTool(repoRoot: string): void {
  const script = path.join(repoRoot, 'bin', 'start-tool.mjs');
  const env = { ...process.env, CLUB_POST_MAKER_NO_OPEN: '1' };
  if (process.platform === 'win32') {
    // cmd /s는 줄 전체를 감싼 바깥 따옴표 한 쌍을 벗긴다. 그래서 경로에 공백이 있어도 안쪽 따옴표가 남는다.
    const line = `"start "동호회 글 만들기" /min "${process.execPath}" "${script}""`;
    const child = spawn('cmd.exe', ['/d', '/s', '/c', line], {
      cwd: repoRoot, env, detached: true, stdio: 'ignore', windowsHide: true, windowsVerbatimArguments: true,
    });
    child.unref();
    return;
  }
  const child = spawn(process.execPath, [script], { cwd: repoRoot, env, detached: true, stdio: 'ignore' });
  child.unref();
}

/** 한 번 찾은 도구를 쓰다가, ToolError.gone이 나면 다음 부름에서 다시 찾는다. */
export function toolGetter(deps: ConnectDeps = {}): { get(): Promise<ToolClient>; forget(): void } {
  let cached: Promise<ToolClient> | undefined;
  return {
    get() {
      if (!cached) {
        const p = ensureTool(deps);
        cached = p;
        p.catch(() => {
          if (cached === p) cached = undefined; // 실패한 시도는 남기지 않는다.
        });
      }
      return cached;
    },
    forget() {
      cached = undefined;
    },
  };
}
