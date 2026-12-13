import Fastify from 'fastify';
import { afterEach, expect, it } from 'vitest';
import { buildApp } from '../../src/server/app';
import { TOOL_GONE, ToolClient, ToolError } from '../../src/mcp/client';

const caught = (p: Promise<unknown>) => p.then(() => { throw new Error('resolved'); }, (e: unknown) => e as ToolError);
const closers: Array<() => Promise<unknown>> = [];
afterEach(async () => {
  while (closers.length) await closers.pop()!();
});

async function up() {
  const app = await buildApp();
  await app.listen({ host: '127.0.0.1', port: 0 });
  closers.push(() => app.close());
  const port = (app.server.address() as { port: number }).port;
  return { app, base: `http://127.0.0.1:${port}` };
}

it('returns json', async () => {
  const { base } = await up();
  expect(await new ToolClient(base).get('/api/folders')).toEqual([]);
});

it('passes the server sentence through', async () => {
  const { base } = await up();
  const err = await caught(new ToolClient(base).post('/api/folders', { path: '상대/경로' }));
  expect(err).toBeInstanceOf(ToolError);
  expect(err.gone).toBe(false);
  expect(err.message).toMatch(/[가-힣]/);
});

it('reports a non-json failure by status', async () => {
  const fake = (async () => new Response('nope', { status: 502 })) as typeof fetch;
  const err = await caught(new ToolClient('http://127.0.0.1:1', fake).get('/x'));
  expect(err.message).toBe('도구가 502로 답했습니다');
  expect(err.gone).toBe(false);
});

it('marks a closed tool as gone', async () => {
  const { app, base } = await up();
  await app.close();
  const err = await caught(new ToolClient(base).get('/api/folders'));
  expect(err).toBeInstanceOf(ToolError);
  expect(err.message).toBe(TOOL_GONE);
  expect(err.gone).toBe(true);
});

it('posts without a body to a route', async () => {
  // 본문 없이 JSON 머리글만 보내면 Fastify가 400(FST_ERR_CTP_EMPTY_JSON_BODY)으로 거절한다.
  const app = Fastify();
  app.post('/ping', async (req) => ({ ok: true, type: req.headers['content-type'] ?? null }));
  await app.listen({ host: '127.0.0.1', port: 0 });
  closers.push(() => app.close());
  const base = `http://127.0.0.1:${(app.server.address() as { port: number }).port}`;
  expect(await new ToolClient(base).post('/ping')).toEqual({ ok: true, type: null });

  const calls: RequestInit[] = [];
  const fake = (async (_url: string, init?: RequestInit) => {
    calls.push(init ?? {});
    return Response.json({});
  }) as unknown as typeof fetch;
  const c = new ToolClient('http://127.0.0.1:9', fake);
  await c.post('/a');
  expect(calls[0]).toEqual({ method: 'POST' });
  await c.post('/b', { x: 1 });
  expect(calls[1]).toEqual({ method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"x":1}' });
});

it('reads image bytes with GET, or POST when a body is given', async () => {
  const calls: Array<{ url: string; method?: string; headers?: unknown; body?: unknown }> = [];
  const fake = (async (url: string, init?: RequestInit) => {
    calls.push({ url, method: init?.method, headers: init?.headers, body: init?.body });
    return new Response(new Uint8Array([1, 2, 3]), { status: 200 });
  }) as unknown as typeof fetch;
  const c = new ToolClient('http://127.0.0.1:9', fake);
  expect([...(await c.image('/a'))]).toEqual([1, 2, 3]);
  expect(calls[0].method ?? 'GET').toBe('GET');
  await c.image('/b', { paths: ['x'] });
  expect(calls[1].method).toBe('POST');
  expect(JSON.parse(calls[1].body as string)).toEqual({ paths: ['x'] });
  expect(JSON.stringify(calls[1].headers ?? {}).toLowerCase()).not.toContain('origin');
});
