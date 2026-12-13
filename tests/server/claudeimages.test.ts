import fs from 'node:fs/promises';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import sharp from 'sharp';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { writeUserConfig } from '../../src/core/config';
import { OUT_OF_RANGE } from '../../src/core/video';
import { buildApp } from '../../src/server/app';
import { makeClub, openFolderId } from '../helpers/fixtures';
import { makeVideo } from '../helpers/video';

type Club = Awaited<ReturnType<typeof makeClub>>;
const PHOTO = '티샷 사진/IMG 0001.JPG';
const PHOTO2 = '티샷 사진/IMG 0002.JPG';
let c: Club;
let app: FastifyInstance;
let base: string;

beforeEach(async () => {
  await writeUserConfig({ recent: [] });
  c = await makeClub();
  await fs.mkdir(path.join(c.roots.activityDir, '티샷 사진'), { recursive: true });
  for (const [name, color] of [[PHOTO, '#2a8'], [PHOTO2, '#a42']] as const) {
    await sharp({ create: { width: 400, height: 300, channels: 3, background: color } }).jpeg().toFile(path.join(c.roots.activityDir, name));
  }
  app = await buildApp();
  base = `/api/activities/${await openFolderId(c.roots.activityDir)}`;
});
afterEach(async () => {
  await app.close();
  await c.cleanup();
});

const sheet = (payload: object) => app.inject({ method: 'POST', url: `${base}/contact-sheet`, payload });

it('returns a contact sheet of listed photos', async () => {
  const res = await sheet({ photos: [PHOTO, PHOTO2] });
  expect(res.statusCode).toBe(200);
  expect(res.headers['content-type']).toBe('image/jpeg');
  const meta = await sharp(res.rawPayload).metadata();
  expect([meta.width, meta.height]).toEqual([768, 384]);
});

it('refuses an unlisted photo', async () => {
  const res = await sheet({ photos: ['없는.jpg'] });
  expect(res.statusCode).toBe(400);
  expect(res.json()).toEqual({ error: '자료 목록에 없는 사진입니다: 없는.jpg' });
});

it('refuses a malformed sheet request', async () => {
  const res = await sheet({ photos: [] });
  expect(res.statusCode).toBe(400);
  expect(res.json()).toEqual({ error: '모아 보기 요청이 올바르지 않습니다' });
});

it('refuses an unlisted video', async () => {
  const res = await sheet({ video: '없는.mp4', frames: [0] });
  expect(res.statusCode).toBe(404);
});

it('previews the story at 800 wide', async () => {
  await app.inject({
    method: 'POST', url: `${base}/commands`,
    payload: { type: 'insertPhotos', at: 0, photos: [{ src: { root: 'activity', path: PHOTO }, takenAt: 1, aspect: 4 / 3 }] },
  });
  const res = await app.inject({ method: 'POST', url: `${base}/preview`, payload: {} });
  expect(res.statusCode).toBe(200);
  const body = res.json() as { pages: string[]; missing: string[]; truncated: boolean };
  expect(body.truncated).toBe(false);
  expect(body.missing).toEqual([]);
  expect((await sharp(Buffer.from(body.pages[0]!, 'base64')).metadata()).width).toBe(800);
}, 60_000);

it('refuses an out-of-range preview block range', async () => {
  const res = await app.inject({ method: 'POST', url: `${base}/preview`, payload: { from: 0, to: 5 } });
  expect(res.statusCode).toBe(200); // 빈 이야기는 범위를 보지 않는다
  await app.inject({ method: 'POST', url: `${base}/commands`, payload: { type: 'insertText', at: 0, text: '가' } });
  const bad = await app.inject({ method: 'POST', url: `${base}/preview`, payload: { from: 0, to: 5 } });
  expect(bad.statusCode).toBe(400);
  expect(bad.json()).toEqual({ error: '블록 범위가 올바르지 않습니다' });
}, 60_000);

it('returns a contact sheet of frames from a listed video', async () => {
  await makeVideo(c.roots.activityDir, { name: '스윙.mp4', width: 180, height: 320, frames: 30, draw: () => ({}) });
  const res = await sheet({ video: '스윙.mp4', frames: [0, 1] });
  expect(res.statusCode).toBe(200);
  expect(res.headers['content-type']).toBe('image/jpeg');
  const meta = await sharp(res.rawPayload).metadata();
  expect([meta.width, meta.height]).toEqual([768, 384]);
}, 60_000);

it('a frame past the end of a video is the video sentence', async () => {
  await makeVideo(c.roots.activityDir, { name: '스윙.mp4', width: 180, height: 320, frames: 30, draw: () => ({}) });
  const res = await sheet({ video: '스윙.mp4', frames: [0, 100000] });
  expect(res.statusCode).toBe(400);
  expect(res.json()).toEqual({ error: OUT_OF_RANGE });
}, 60_000);
