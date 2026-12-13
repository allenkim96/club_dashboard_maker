import fs from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { writeUserConfig } from '../../src/core/config';
import { NOT_CLAUDE_STEP, STALE_STORY } from '../../src/core/store';
import { buildApp } from '../../src/server/app';
import { makeClub, openFolderId } from '../helpers/fixtures';

type Club = Awaited<ReturnType<typeof makeClub>>;
const PHOTO = '티샷 사진/IMG 0001.JPG';
let c: Club;
let app: FastifyInstance;
let base: string;

beforeEach(async () => {
  await writeUserConfig({ recent: [] });
  c = await makeClub();
  // 하위 폴더 + 한글·공백·대문자 확장자 자료
  await fs.mkdir(path.join(c.roots.activityDir, '티샷 사진'), { recursive: true });
  const { default: sharp } = await import('sharp');
  await sharp({ create: { width: 400, height: 300, channels: 3, background: '#2a8' } })
    .jpeg().toFile(path.join(c.roots.activityDir, PHOTO));
  app = await buildApp();
  base = `/api/activities/${await openFolderId(c.roots.activityDir)}`;
});
afterEach(async () => {
  await app.close();
  await c.cleanup();
});

const insertText = (text: string, at = 0) => ({ type: 'insertText', at, text });
const getRev = async () => (await app.inject({ url: `${base}/story` })).json().rev as number;
const batch = (payload: object) => app.inject({ method: 'POST', url: `${base}/commands/batch`, payload });

it('applies a batch and names the step', async () => {
  const rev = await getRev();
  const res = await batch({ label: '초안', rev, continue: false, commands: [insertText('가'), { type: 'updateText', blockId: '#1', paragraphs: ['나'] }] });
  expect(res.statusCode).toBe(200);
  const body = res.json();
  expect(body.rev).toBe(rev + 1);
  expect(body.created).toHaveLength(2);
  expect(body.created[0]).toHaveLength(1);
  expect(body.created[1]).toEqual([]);
  const story = (await app.inject({ url: `${base}/story` })).json();
  expect(story.blocks[0].paragraphs).toEqual(['나']);
  expect((await app.inject({ url: `${base}/history` })).json().undo[0].label).toBe('Claude: 초안');
});

it('fills a photo by its path', async () => {
  const rev = await getRev();
  const res = await batch({ label: '사진', rev, continue: false, commands: [{ type: 'insertPhotos', at: 0, photos: [PHOTO] }] });
  expect(res.statusCode).toBe(200);
  const story = (await app.inject({ url: `${base}/story` })).json();
  expect(JSON.stringify(story.blocks[0])).toContain('IMG 0001.JPG');
});

it('a stale rev is 409 with the sentence', async () => {
  const rev = await getRev();
  await app.inject({ method: 'POST', url: `${base}/commands`, payload: insertText('사람') });
  const res = await batch({ label: '초안', rev, continue: false, commands: [insertText('가')] });
  expect(res.statusCode).toBe(409);
  expect(res.json()).toEqual({ error: STALE_STORY });
});

it('reports which command failed', async () => {
  const rev = await getRev();
  const res = await batch({ label: '초안', rev, continue: false, commands: [insertText('가'), { type: 'removeBlock', blockId: 'nope' }] });
  expect(res.statusCode).toBe(400);
  expect(res.json().error.startsWith('2번째 명령: ')).toBe(true);
});

it('refuses a malformed command by index', async () => {
  const rev = await getRev();
  const res = await batch({ label: '초안', rev, continue: false, commands: [insertText('가'), { type: 'insertText' }] });
  expect(res.statusCode).toBe(400);
  expect(res.json()).toEqual({ error: '2번째 명령의 형식이 올바르지 않습니다 (at)' });
});

it('refuses a malformed outer shape', async () => {
  const res = await batch({ label: '초안', rev: -1, continue: false, commands: [insertText('가')] });
  expect(res.statusCode).toBe(400);
  expect(res.json()).toEqual({ error: '고치기 요청이 올바르지 않습니다' });
});

it('refuses zero or more than 200 commands', async () => {
  const rev = await getRev();
  const msg = { error: '한 번에 보낼 수 있는 명령은 1~200개입니다' };
  for (const n of [0, 201]) {
    const res = await batch({ label: '초안', rev, continue: false, commands: Array.from({ length: n }, () => insertText('가')) });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual(msg);
  }
});

it('claude undo refuses a human step', async () => {
  await batch({ label: '초안', rev: await getRev(), continue: false, commands: [insertText('가')] });
  await app.inject({ method: 'POST', url: `${base}/commands`, payload: insertText('사람', 1) });
  const res = await app.inject({ method: 'POST', url: `${base}/claude/undo` });
  expect(res.statusCode).toBe(409);
  expect(res.json()).toEqual({ error: NOT_CLAUDE_STEP });
});

it('claude undo reverts a claude step', async () => {
  const rev0 = await getRev();
  await batch({ label: '초안', rev: rev0, continue: false, commands: [insertText('가')] });
  const res = await app.inject({ method: 'POST', url: `${base}/claude/undo` });
  expect(res.statusCode).toBe(200);
  const story = (await app.inject({ url: `${base}/story` })).json();
  expect(res.json()).toEqual({ rev: story.rev });
  expect(story.blocks).toEqual([]);
});

it('counts editors watching a folder', async () => {
  await app.listen({ host: '127.0.0.1', port: 0 });
  const port = (app.server.address() as net.AddressInfo).port;
  const count = async () => (await app.inject({ url: `${base}/watchers` })).json().count as number;
  expect(await count()).toBe(0);
  const ctl = new AbortController();
  const res = await fetch(`http://127.0.0.1:${port}${base}/events`, { signal: ctl.signal });
  await res.body!.getReader().read(); // 첫 알림
  expect(await count()).toBe(1);
  ctl.abort();
  const deadline = Date.now() + 1000;
  while ((await count()) !== 0 && Date.now() < deadline) await new Promise((r) => setTimeout(r, 25));
  expect(await count()).toBe(0);
});

it('applyTemplate의 틀은 저장소에서 읽어 넘기고, 없는 틀은 그 명령 번호로 거절한다', async () => {
  const rev = await getRev();
  const bad = await batch({ label: '틀', rev, continue: false, commands: [insertText('가'), { type: 'applyTemplate', at: 0, template: 'nope', members: [] }] });
  expect(bad.statusCode).toBe(400);
  expect(bad.json().error).toContain('2번째 명령: 없는 틀입니다: nope');
  expect(await getRev()).toBe(rev);
  const ok = await batch({ label: '틀', rev, continue: false, commands: [{ type: 'applyTemplate', at: 0, template: 'golf-round', members: ['Theo', 'Teddy'] }] });
  expect(ok.statusCode).toBe(200);
  expect(ok.json().created[0].length).toBeGreaterThan(5);
  const story = (await app.inject({ url: `${base}/story` })).json();
  expect(story.blocks.some((b: { type: string }) => b.type === 'blank')).toBe(true);
  const blank = story.blocks.find((b: { type: string; want?: string }) => b.type === 'blank' && b.want === 'photos');
  const fill = await batch({ label: '채우기', rev: ok.json().rev, continue: false, commands: [{ type: 'fillBlank', blockId: blank.id, photos: [PHOTO] }] });
  expect(fill.statusCode).toBe(200);
});

it('빈 자리가 있는 이야기의 미리보기는 빈 자리를 빼고 그린다', async () => {
  const rev = await getRev();
  await batch({ label: '틀', rev, continue: false, commands: [
    { type: 'applyTemplate', at: 0, template: 'golf-round', members: [] },
  ] });
  const res = await app.inject({ method: 'POST', url: `${base}/preview`, payload: {} });
  expect(res.statusCode).toBe(200);
  expect(res.json().missing).toEqual([]);
}, 60_000);
