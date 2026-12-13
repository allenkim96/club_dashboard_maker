import fs from 'node:fs/promises';
import http from 'node:http';
import sharp from 'sharp';
import path from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import type { VideoSheet } from '../../src/core/video';
import { TOOL_GONE, ToolClient } from '../../src/mcp/client';
import { OPEN_ONE, unknownFolderId } from '../../src/mcp/format';
import { UNEXPECTED } from '../../src/mcp/server';
import { makeClub } from '../helpers/fixtures';
import { connectMcp } from '../helpers/mcp';

type Ctx = Awaited<ReturnType<typeof connectMcp>>;
const open: Ctx[] = [];
afterEach(async () => {
  while (open.length) await open.pop()!.close();
});
async function up(opts?: Parameters<typeof connectMcp>[0]): Promise<Ctx> {
  const c = await connectMcp(opts);
  open.push(c);
  return c;
}

type Content = Array<{ type: string; text?: string; data?: string }>;
async function call(c: Ctx, name: string, args: Record<string, unknown> = {}) {
  const r = await c.client.callTool({ name, arguments: args });
  const content = r.content as Content;
  return {
    isError: r.isError === true,
    text: content.filter((x) => x.type === 'text').map((x) => x.text).join('\n'),
    images: content.filter((x) => x.type === 'image').map((x) => Buffer.from(x.data!, 'base64')),
  };
}

it('lists folders and opens the editor once', async () => {
  const c = await up();
  expect((await call(c, 'list_folders')).text).toContain(c.folder);
  const first = await call(c, 'open_folder', { id: c.folder });
  expect(first.text).toContain('편집 화면을 열었습니다');
  expect(c.opened).toHaveLength(1);
  expect(c.opened[0]!.endsWith('#/' + c.folder)).toBe(true);
  // 변경 알림(/events) 연결이 열려 있으면 다시 열지 않는다.
  const req = http.get(`${c.base}/api/activities/${c.folder}/events`);
  await new Promise<void>((resolve) => req.on('response', (res) => { res.once('data', () => resolve()); }));
  try {
    const again = await call(c, 'open_folder', { id: c.folder });
    expect(again.text).toContain('편집 화면이 이미 열려 있습니다');
    expect(c.opened).toHaveLength(1);
  } finally {
    req.destroy();
  }
});

it('lists assets with numbers and members', async () => {
  const c = await up();
  const { text } = await call(c, 'list_assets', { folder: c.folder });
  expect(text).toContain('1. [사진] 티샷 사진/IMG 0001.JPG');
  expect(text).toContain('[영상] 스윙 영상.mp4');
  expect(text).toContain('회원:');
  // 사진은 크기를 적고, 크기를 모르는 영상(0×0)은 크기를 뺀다.
  expect(text).toMatch(/\[사진\] 티샷 사진\/IMG 0001\.JPG · [^\n]+ · 4000×3000(\n| ·)/);
  const video = text.split('\n').find((l) => l.includes('[영상] 스윙 영상.mp4'))!;
  expect(video).toMatch(/^\d+\. \[영상\] 스윙 영상\.mp4 · \d{4}-\d\d-\d\d \d\d:\d\d$/);
  expect(text).not.toContain('0×0');
});

it('looks at photos by number', async () => {
  const c = await up();
  await call(c, 'list_assets', { folder: c.folder });
  const r = await call(c, 'look_at_photos', { folder: c.folder, items: [1, 2] });
  expect(r.images).toHaveLength(1);
  const meta = await sharp(r.images[0]).metadata();
  expect([meta.width, meta.height]).toEqual([768, 384]);
  expect(r.text).toContain('1 = 티샷 사진/IMG 0001.JPG');
});

it('numbers need a listing first', async () => {
  const c = await up();
  const r = await call(c, 'look_at_photo', { folder: c.folder, item: 1 });
  expect(r.isError).toBe(true);
  expect(r.text).toBe('먼저 list_assets로 자료 목록을 읽어 주세요');
  await call(c, 'list_assets', { folder: c.folder });
  expect((await call(c, 'look_at_photo', { folder: c.folder, item: 99 })).text).toBe('99번 자료가 목록에 없습니다');
});

it('looks at one photo at most 1024 on the long edge', async () => {
  const c = await up();
  const r = await call(c, 'look_at_photo', { folder: c.folder, item: '티샷 사진/IMG 0001.JPG' });
  const meta = await sharp(r.images[0]).metadata();
  expect(Math.max(meta.width!, meta.height!)).toBeLessThanOrEqual(1024);
  expect(meta.width).toBe(1024);
});

it('looks at video frames and makes cuts', async () => {
  const c = await up();
  const look = await call(c, 'look_at_video', { folder: c.folder, item: '스윙 영상.mp4', frames: [0, 10, 20, 30] });
  expect(look.images).toHaveLength(1);
  expect(look.text).toContain('영상 길이 2.0초');
  const cuts = await call(c, 'make_cuts', { folder: c.folder, video: '스윙 영상.mp4', frames: [0, 10, 20, 30] });
  expect(cuts.isError).toBe(false);
  const json = JSON.parse(cuts.text.slice(cuts.text.indexOf('{'))) as { video: string; cuts: Array<{ path: string; t: number }> };
  expect(json.video).toBe('스윙 영상.mp4');
  expect(json.cuts).toHaveLength(4);
  for (const cut of json.cuts) expect(cut.path.startsWith('등록/_도구/컷')).toBe(true);
});

it('without frames, look_at_video shows every tool candidate and frames around them', async () => {
  const c = await up();
  const sheet = (await (await fetch(`${c.base}/api/activities/${c.folder}/video/sheet?path=${encodeURIComponent('스윙 영상.mp4')}`)).json()) as VideoSheet;
  expect(sheet.candidates.length).toBeGreaterThan(0);
  const look = await call(c, 'look_at_video', { folder: c.folder, item: '스윙 영상.mp4' });
  expect(look.isError, look.text).toBe(false);
  expect(look.images).toHaveLength(1);
  const rows = look.text.split('\n').slice(1).map((l) => /^(\d+) = 프레임 (\d+) \((\d+\.\d\d)초(, 도구 후보)?\)$/.exec(l)!);
  expect(rows.length).toBeLessThanOrEqual(12);
  expect(rows.length).toBe(Math.min(12, sheet.frameCount));
  const shown = rows.map((m) => Number(m[2]));
  expect([...new Set(shown)].sort((a, b) => a - b)).toEqual(shown);
  for (const f of sheet.candidates) expect(look.text).toContain(`= 프레임 ${f} (${(f / sheet.fps).toFixed(2)}초, 도구 후보)`);
  // 후보가 아닌 프레임에는 표시가 없다.
  for (const m of rows) expect(m[4] !== undefined).toBe(sheet.candidates.includes(Number(m[2])));
});

it("a moved folder comes back as the server's sentence", async () => {
  const c = await up();
  await fs.rename(c.folderDir, c.folderDir + ' 옮김');
  try {
    const r = await call(c, 'list_assets', { folder: c.folder });
    expect(r.isError).toBe(true);
    // 같은 요청에 대한 서버의 답과 글자 그대로 같아야 한다.
    const direct = await fetch(`${c.base}/api/activities/${c.folder}/assets`);
    expect(direct.status).toBe(404);
    expect(r.text).toBe(((await direct.json()) as { error: string }).error);
    expect((await call(c, 'list_folders')).isError).toBe(false);
  } finally {
    await fs.rename(c.folderDir + ' 옮김', c.folderDir);
  }
});

it('rejects a plain error with the fixed sentence', async () => {
  const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const c = await up({
    client: (base) => new ToolClient(base, (url, init) => (String(url).includes('/image?') ? Promise.resolve(new Response('not an image')) : fetch(url, init))),
  });
  const r = await call(c, 'look_at_photo', { folder: c.folder, item: '티샷 사진/IMG 0001.JPG' });
  expect(r.isError).toBe(true);
  expect(r.text).toBe(UNEXPECTED);
  expect(spy).toHaveBeenCalled();
  spy.mockRestore();
});

it('keeps portrait photos portrait and does not enlarge small ones', async () => {
  const c = await up();
  const portrait = await call(c, 'look_at_photo', { folder: c.folder, item: '티샷 사진/IMG 0002.JPG' });
  const m = await sharp(portrait.images[0]).metadata();
  expect(Math.max(m.width!, m.height!)).toBeLessThanOrEqual(1024);
  expect(m.height!).toBeGreaterThan(m.width!);
  await sharp({ create: { width: 200, height: 150, channels: 3, background: '#888' } }).jpeg().toFile(path.join(c.folderDir, 'small.jpg'));
  await call(c, 'list_assets', { folder: c.folder });
  const small = await call(c, 'look_at_photo', { folder: c.folder, item: 'small.jpg' });
  const s = await sharp(small.images[0]).metadata();
  expect(s.width).toBeLessThanOrEqual(200);
  expect(s.height).toBeLessThanOrEqual(150);
});

it('keeps numbering separate per folder', async () => {
  const c = await up();
  const other = await makeClub({ photos: [{ name: 'only.jpg', width: 400, height: 300, color: '#123456' }] });
  try {
    const opened = await call(c, 'open_folder', { path: other.roots.activityDir });
    const idB = /id (\w+)\)/.exec(opened.text)![1]!;
    await call(c, 'list_assets', { folder: c.folder });
    await call(c, 'list_assets', { folder: idB });
    expect((await call(c, 'look_at_photo', { folder: c.folder, item: 1 })).text).toContain('티샷 사진/IMG 0001.JPG');
    expect((await call(c, 'look_at_photo', { folder: idB, item: 1 })).text).toContain('only.jpg');
  } finally {
    await other.cleanup();
  }
});

it('open_folder needs exactly one of path and id', async () => {
  const c = await up();
  for (const args of [{}, { path: c.folderDir, id: c.folder }]) {
    const r = await call(c, 'open_folder', args);
    expect(r.isError).toBe(true);
    expect(r.text).toBe(OPEN_ONE);
  }
  const unknown = await call(c, 'open_folder', { id: 'nope' });
  expect(unknown.isError).toBe(true);
  expect(unknown.text).toBe(unknownFolderId('nope'));
});

it('forgets the tool when it is gone', async () => {
  const forget = vi.fn();
  const c = await up({ forget });
  await c.app.close();
  const r = await call(c, 'list_assets', { folder: c.folder });
  expect(r.isError).toBe(true);
  expect(r.text).toBe(TOOL_GONE);
  expect(forget).toHaveBeenCalledTimes(1);
});
