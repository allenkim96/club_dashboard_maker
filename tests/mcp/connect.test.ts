import { expect, it, vi } from 'vitest';
import { OLD_TOOL, type Found } from '../../src/server/discovery';
import { REPO_ROOT, START_FAILED, ensureTool, toolGetter } from '../../src/mcp/connect';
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
