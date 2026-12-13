import fs from 'node:fs/promises';
import Fastify from 'fastify';
import { afterEach, expect, test } from 'vitest';
import { buildApp } from '../../src/server/app';
import {
  APP_NAME, API_VERSION, OLD_TOOL, findRunningTool, removeServerFile, serverFilePath, startDecision, writeServerFile,
} from '../../src/server/discovery';

const closers: Array<() => Promise<unknown>> = [];
afterEach(async () => {
  while (closers.length) await closers.pop()!();
  await fs.rm(serverFilePath(), { force: true });
});

async function listening(app: { listen(o: { host: string; port: number }): Promise<string>; server: { address(): unknown }; close(): Promise<unknown> }): Promise<number> {
  await app.listen({ host: '127.0.0.1', port: 0 });
  closers.push(() => app.close());
  return (app.server.address() as { port: number }).port;
}

test('hello names the app and version', async () => {
  const app = await buildApp();
  try {
    const res = await app.inject({ method: 'GET', url: '/api/hello' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ app: APP_NAME, version: API_VERSION });
    expect(res.json()).toEqual({ app: 'club-post-maker', version: 1 });
  } finally {
    await app.close();
  }
});

test('writes and removes server.json for its own pid only', async () => {
  await writeServerFile({ port: 1, pid: 111, version: 1 });
  expect(JSON.parse(await fs.readFile(serverFilePath(), 'utf8'))).toEqual({ port: 1, pid: 111, version: 1 });
  await removeServerFile(222);
  await expect(fs.stat(serverFilePath())).resolves.toBeTruthy();
  await removeServerFile(111);
  await expect(fs.stat(serverFilePath())).rejects.toThrow();
  await removeServerFile(111); // 이미 없어도 조용하다
});

test('finds our tool on the given ports', async () => {
  const p = await listening(await buildApp());
  expect(await findRunningTool({ ports: [p] })).toEqual({ kind: 'ours', port: p, version: 1 });
});

test('recognizes an older tool', async () => {
  const bare = Fastify();
  bare.get('/api/folders', async () => []);
  const p = await listening(bare);
  expect(await findRunningTool({ ports: [p] })).toEqual({ kind: 'old', port: p });
});

test('finds nothing on a closed port', async () => {
  const bare = Fastify();
  const p = await listening(bare);
  await bare.close();
  expect(await findRunningTool({ ports: [p] })).toBeNull();
});

test('decides how to start', () => {
  expect(startDecision(null)).toEqual({ kind: 'start' });
  expect(startDecision({ kind: 'ours', port: 4301, version: 1 })).toEqual({ kind: 'open', url: 'http://127.0.0.1:4301' });
  expect(startDecision({ kind: 'ours', port: 4301, version: 2 })).toEqual({ kind: 'refuse', message: OLD_TOOL });
  expect(startDecision({ kind: 'old', port: 4300 })).toEqual({ kind: 'refuse', message: OLD_TOOL });
});
