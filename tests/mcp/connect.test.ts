import { EventEmitter } from 'node:events';
import { expect, it, vi } from 'vitest';
import { OLD_TOOL, type Found } from '../../src/server/discovery';
import { LAUNCH_FAILED, REPO_ROOT, START_FAILED, ensureTool, launchTool, toolGetter, type LaunchDeps } from '../../src/mcp/connect';
import { ToolError } from '../../src/mcp/client';

const caught = (p: Promise<unknown>) => p.then(() => { throw new Error('resolved'); }, (e: unknown) => e as ToolError);
const ours = (port: number, version = 1): Found => ({ kind: 'ours', port, version });
const seq = (...r: Found[]) => {
  let i = 0;
  return vi.fn(async () => r[Math.min(i++, r.length - 1)]);
};

it('uses a running tool without launching', async () => {
  const launch = vi.fn();
  const client = await ensureTool({ find: seq(ours(4301)), launch });
  expect(launch).not.toHaveBeenCalled();
  expect(client.base).toBe('http://127.0.0.1:4301');
});

it('launches once and waits', async () => {
  const launch = vi.fn();
  const find = seq(null, null, ours(4302));
  const client = await ensureTool({ find, launch, pollMs: 1 });
  expect(launch).toHaveBeenCalledTimes(1);
  expect(launch).toHaveBeenCalledWith(REPO_ROOT);
  expect(client.base).toBe('http://127.0.0.1:4302');
});

it('refuses an old tool', async () => {
  const launch = vi.fn();
  for (const found of [{ kind: 'old', port: 4300 } as Found, ours(4300, 0)]) {
    const err = await caught(ensureTool({ find: seq(found), launch }));
    expect(err).toBeInstanceOf(ToolError);
    expect(err.message).toBe(OLD_TOOL);
  }
  expect(launch).not.toHaveBeenCalled();
});

it('gives up after the timeout', async () => {
  const launch = vi.fn();
  const err = await caught(ensureTool({ find: seq(null), launch, timeoutMs: 20, pollMs: 5 }));
  expect(err).toBeInstanceOf(ToolError);
  expect(err.message).toBe(START_FAILED);
  expect(launch).toHaveBeenCalledTimes(1);
});

it('a launch that cannot start logs instead of crashing', () => {
  // 진짜로 아무것도 실행하지 않는다: spawn은 가짜다.
  const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  try {
    for (const platform of ['win32', 'linux'] as const) {
      const child = Object.assign(new EventEmitter(), { unref: vi.fn() });
      const spawn = vi.fn(() => child);
      launchTool('/repo', { spawn: spawn as unknown as LaunchDeps['spawn'], platform });
      expect(spawn).toHaveBeenCalledTimes(1);
      expect(child.unref).toHaveBeenCalledTimes(1);
      // 듣는 쪽이 없으면 'error'는 잡히지 않은 예외가 되어 MCP 프로세스를 끝낸다.
      const failure = Object.assign(new Error('spawn cmd.exe ENOENT'), { code: 'ENOENT' });
      expect(() => child.emit('error', failure)).not.toThrow();
      expect(err).toHaveBeenLastCalledWith(LAUNCH_FAILED, 'spawn cmd.exe ENOENT');
    }
  } finally {
    err.mockRestore();
  }
});

it('launches through ComSpec on Windows', () => {
  vi.stubEnv('ComSpec', 'D:\\다른 곳\\cmd.exe');
  try {
    const spawn = vi.fn(() => Object.assign(new EventEmitter(), { unref: vi.fn() }));
    launchTool('/repo', { spawn: spawn as unknown as LaunchDeps['spawn'], platform: 'win32' });
    expect((spawn.mock.calls[0] as unknown[])[0]).toBe('D:\\다른 곳\\cmd.exe');
    vi.stubEnv('ComSpec', undefined);
    launchTool('/repo', { spawn: spawn as unknown as LaunchDeps['spawn'], platform: 'win32' });
    expect((spawn.mock.calls[1] as unknown[])[0]).toBe('cmd.exe');
  } finally {
    vi.unstubAllEnvs();
  }
});

it('re-resolves after the tool goes away', async () => {
  const find = seq(ours(4301));
  const getter = toolGetter({ find, launch: vi.fn() });
  const a = await getter.get();
  const b = await getter.get();
  expect(b).toBe(a);
  expect(find).toHaveBeenCalledTimes(1);
  getter.forget();
  await getter.get();
  expect(find).toHaveBeenCalledTimes(2);
});
