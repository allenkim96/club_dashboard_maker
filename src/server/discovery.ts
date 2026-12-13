import fs from 'node:fs/promises';
import path from 'node:path';
import { assertWritable, userDir } from '../core/paths';
import { renameWithRetry } from '../core/rename';

/** 이 PC 안에서만 듣는다. 4300이 쓰이는 중이면 4320까지 다음 번호를 쓴다. (main.ts가 다시 내보낸다.) */
export const LISTEN = { host: '127.0.0.1', port: 4300, lastPort: 4320 } as const;

export const APP_NAME = 'club-post-maker';
export const API_VERSION = 1;
export const OLD_TOOL = '이전 판의 도구가 켜져 있습니다. 도구 창에서 Ctrl+C로 끄고 다시 켜 주세요.';

export type ServerInfo = { port: number; pid: number; version: number };
export type Found = { kind: 'ours'; port: number; version: number } | { kind: 'old'; port: number } | null;

export function serverFilePath(): string {
  return path.join(userDir(), 'server.json');
}

/** 켜진 도구의 포트를 적어 둔다. 임시 파일에 쓴 뒤 바꿔 놓아, 읽는 쪽이 반쯤 쓴 파일을 보지 않게 한다. */
export async function writeServerFile(info: ServerInfo): Promise<void> {
  const file = serverFilePath();
  assertWritable(file, { clubRoot: userDir(), activityDir: userDir() });
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(info), 'utf8');
  try {
    await renameWithRetry(tmp, file);
  } catch (e) {
    await fs.rm(tmp, { force: true });
    throw e;
  }
}

/** 파일의 pid가 내 것일 때만 지운다. 다른 도구가 덮어쓴 기록은 건드리지 않는다. */
export async function removeServerFile(pid: number): Promise<void> {
  const file = serverFilePath();
  const info = await readServerFile();
  if (info?.pid === pid) await fs.rm(file, { force: true });
}

async function readServerFile(): Promise<ServerInfo | undefined> {
  try {
    const v = JSON.parse(await fs.readFile(serverFilePath(), 'utf8')) as Partial<ServerInfo>;
    if (Number.isInteger(v.port) && Number.isInteger(v.pid) && Number.isInteger(v.version)) return v as ServerInfo;
  } catch {
    // 없거나 깨진 기록은 없는 것과 같다.
  }
  return undefined;
}

async function probe(port: number, timeoutMs: number): Promise<Found> {
  const base = `http://127.0.0.1:${port}`;
  const get = (p: string) => fetch(base + p, { signal: AbortSignal.timeout(timeoutMs) });
  try {
    const hello = await get('/api/hello');
    if (hello.status === 200) {
      const body = (await hello.json()) as { app?: unknown; version?: unknown };
      return body.app === APP_NAME && typeof body.version === 'number' ? { kind: 'ours', port, version: body.version } : null;
    }
    if (hello.status === 404) {
      const folders = await get('/api/folders');
      if (folders.status === 200 && Array.isArray(await folders.json())) return { kind: 'old', port };
    }
  } catch {
    // 닫혔거나 느리거나 JSON이 아니면 없는 것이다.
  }
  return null;
}

/** ports를 주면 그것만 본다. 안 주면 server.json의 포트, 그다음 LISTEN.port..LISTEN.lastPort. */
export async function findRunningTool(opts?: { ports?: number[]; timeoutMs?: number }): Promise<Found> {
  let ports = opts?.ports;
  if (!ports) {
    const range = Array.from({ length: LISTEN.lastPort - LISTEN.port + 1 }, (_, i) => LISTEN.port + i);
    const recorded = (await readServerFile())?.port;
    ports = recorded !== undefined ? [recorded, ...range.filter((p) => p !== recorded)] : range;
  }
  const results = await Promise.all(ports.map((p) => probe(p, opts?.timeoutMs ?? 800)));
  const ours = results.filter((r): r is Extract<Found, { kind: 'ours' }> => r?.kind === 'ours').sort((a, b) => a.port - b.port);
  if (ours.length) return ours[0];
  return results.find((r) => r?.kind === 'old') ?? null;
}

export function startDecision(found: Found): { kind: 'start' } | { kind: 'open'; url: string } | { kind: 'refuse'; message: string } {
  if (!found) return { kind: 'start' };
  if (found.kind === 'ours' && found.version === API_VERSION) return { kind: 'open', url: `http://127.0.0.1:${found.port}` };
  return { kind: 'refuse', message: OLD_TOOL };
}
