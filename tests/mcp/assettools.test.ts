import fs from 'node:fs/promises';
import http from 'node:http';
import sharp from 'sharp';
import { afterEach, expect, it } from 'vitest';
import { connectMcp } from '../helpers/mcp';

type Ctx = Awaited<ReturnType<typeof connectMcp>>;
const open: Ctx[] = [];
afterEach(async () => {
  while (open.length) await open.pop()!.close();
});
async function up(): Promise<Ctx> {
  const c = await connectMcp();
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

it("a moved folder comes back as the server's sentence", async () => {
  const c = await up();
  await fs.rename(c.folderDir, c.folderDir + ' 옮김');
  try {
    const r = await call(c, 'list_assets', { folder: c.folder });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/[가-힣]/);
    expect((await call(c, 'list_folders')).isError).toBe(false);
  } finally {
    await fs.rename(c.folderDir + ' 옮김', c.folderDir);
  }
});
