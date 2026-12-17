import fs from 'node:fs/promises';
import type { FastifyInstance } from 'fastify';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { writeUserConfig } from '../../src/core/config';
import { memeLibraryDir } from '../../src/core/paths';
import { buildApp } from '../../src/server/app';
import { makeClub, openFolderId } from '../helpers/fixtures';

type Club = Awaited<ReturnType<typeof makeClub>>;
const clubs: Club[] = [];
const apps: FastifyInstance[] = [];

async function setup() {
  const c = await makeClub();
  clubs.push(c);
  const app = await buildApp();
  apps.push(app);
  const id = await openFolderId(c.roots.activityDir);
  return { app, id, club: c };
}
const png = (color: string) =>
  sharp({ create: { width: 40, height: 30, channels: 3, background: color } }).png().toBuffer();
const upload = (app: FastifyInstance, id: string, body: Buffer, name = '무한도전 좌절', headers: Record<string, string> = {}) =>
  app.inject({
    method: 'POST', url: `/api/activities/${id}/memes`, payload: body,
    headers: { 'content-type': 'image/png', 'x-meme-name': encodeURIComponent(name), ...headers },
  });

beforeEach(async () => {
  await writeUserConfig({ recent: [] });
  await fs.rm(memeLibraryDir(), { recursive: true, force: true });
});
afterEach(async () => {
  await Promise.all(apps.splice(0).map((a) => a.close()));
  await Promise.all(clubs.splice(0).map((c) => c.cleanup()));
});

describe('meme routes', () => {
  test('upload saves a meme asset that the assets list and image route serve', async () => {
    const { app, id } = await setup();
    const res = await upload(app, id, await png('#ff0000'));
    expect(res.statusCode).toBe(200);
    const { asset, meme } = res.json();
    expect(asset.kind).toBe('meme');
    expect(asset.ref.path).toBe('등록/_도구/짤/무한도전 좌절.png');
    expect(meme.name).toBe('무한도전 좌절');
    const assets = (await app.inject({ url: `/api/activities/${id}/assets` })).json() as { ref: { path: string } }[];
    expect(assets.map((a) => a.ref.path)).toContain(asset.ref.path);
    const img = await app.inject({ url: `/api/activities/${id}/image?root=activity&path=${encodeURIComponent(asset.ref.path)}&size=320` });
    expect(img.statusCode).toBe(200);
    expect(img.headers['content-type']).toContain('image/');
  });

  test('a name that starts with a dot is placed as a visible meme, not a hidden file', async () => {
    const { app, id } = await setup();
    const res = await upload(app, id, await png('#ff00ff'), '.NET 짤');
    expect(res.statusCode).toBe(200);
    const { asset, meme } = res.json();
    expect(asset.kind).toBe('meme');
    expect(asset.ref.path).toBe('등록/_도구/짤/NET 짤.png');
    expect(meme.name).toBe('NET 짤');
  });

  test('the same picture twice gives the same ref and one library row', async () => {
    const { app, id } = await setup();
    const p = await png('#00ff00');
    const a = (await upload(app, id, p)).json();
    const b = (await upload(app, id, p)).json();
    expect(b.asset.ref).toEqual(a.asset.ref);
    expect((await app.inject({ url: '/api/memes' })).json()).toHaveLength(1);
  });

  test('a JPEG is 415 and an oversized Content-Length is 413', async () => {
    const { app, id } = await setup();
    const jpeg = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#000' } }).jpeg().toBuffer();
    const bad = await upload(app, id, jpeg);
    expect(bad.statusCode).toBe(415);
    expect(bad.json()).toEqual({ error: '그림으로 읽을 수 없습니다' });
    const big = await upload(app, id, await png('#111111'), '큼', { 'content-length': String(20 * 1024 * 1024 + 1) });
    expect(big.statusCode).toBe(413);
    expect(big.json()).toEqual({ error: '그림이 너무 큽니다(20 MB까지)' });
  });

  test('a stream bigger than the limit is cut off with 413 even without a Content-Length', async () => {
    const { app, id } = await setup();
    const { Readable } = await import('node:stream');
    const chunk = Buffer.alloc(1024 * 1024, 1);
    const res = await app.inject({
      method: 'POST', url: `/api/activities/${id}/memes`,
      payload: Readable.from((function* () { for (let i = 0; i < 22; i++) yield chunk; })()),
      headers: { 'content-type': 'image/png', 'transfer-encoding': 'chunked' },
    });
    expect(res.statusCode).toBe(413);
    expect(res.json()).toEqual({ error: '그림이 너무 큽니다(20 MB까지)' });
  });

  test('rename, bad name, missing id', async () => {
    const { app, id } = await setup();
    const { meme } = (await upload(app, id, await png('#0000ff'))).json();
    const ok = await app.inject({ method: 'PATCH', url: `/api/memes/${meme.id}`, payload: { name: '새 이름' } });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().name).toBe('새 이름');
    expect((await app.inject({ url: '/api/memes' })).json()[0].name).toBe('새 이름');
    expect((await app.inject({ method: 'PATCH', url: `/api/memes/${meme.id}`, payload: { name: '  ' } })).statusCode).toBe(400);
    const gone = await app.inject({ method: 'PATCH', url: '/api/memes/nope', payload: { name: 'x' } });
    expect(gone.statusCode).toBe(404);
    expect(gone.json()).toEqual({ error: '최근 짤 목록에 없는 짤입니다' });
  });

  test('image route serves a thumbnail; unknown id is 404', async () => {
    const { app, id } = await setup();
    const { meme } = (await upload(app, id, await png('#123456'))).json();
    const img = await app.inject({ url: `/api/memes/${meme.id}/image` });
    expect(img.statusCode).toBe(200);
    expect(img.headers['content-type']).toBe('image/jpeg');
    expect((await app.inject({ url: '/api/memes/nope/image' })).statusCode).toBe(404);
  });

  test('a library picture deleted by hand: image and from-library answer 404, not 500', async () => {
    const { app, id } = await setup();
    const { meme } = (await upload(app, id, await png('#13579b'))).json();
    await fs.rm(`${memeLibraryDir()}/${meme.id}.png`);
    const img = await app.inject({ url: `/api/memes/${meme.id}/image` });
    expect(img.statusCode).toBe(404);
    expect(img.json()).toEqual({ error: '최근 짤 목록에 없는 짤입니다' });
    const placed = await app.inject({ method: 'POST', url: `/api/activities/${id}/memes/from-library`, payload: { id: meme.id } });
    expect(placed.statusCode).toBe(404);
    expect(placed.json()).toEqual({ error: '최근 짤 목록에 없는 짤입니다' });
  });

  test('delete drops the library row but keeps the activity file', async () => {
    const { app, id, club } = await setup();
    const { meme, asset } = (await upload(app, id, await png('#abcdef'))).json();
    expect((await app.inject({ method: 'DELETE', url: `/api/memes/${meme.id}` })).statusCode).toBe(204);
    expect((await app.inject({ url: '/api/memes' })).json()).toEqual([]);
    await expect(fs.stat(`${club.roots.activityDir}/${asset.ref.path}`)).resolves.toBeTruthy();
    expect((await app.inject({ method: 'DELETE', url: `/api/memes/${meme.id}` })).statusCode).toBe(404);
  });

  test('from-library places the meme into another activity', async () => {
    const { app, id } = await setup();
    const other = await makeClub();
    clubs.push(other);
    const otherId = await openFolderId(other.roots.activityDir);
    const { meme } = (await upload(app, id, await png('#fedcba'))).json();
    const res = await app.inject({ method: 'POST', url: `/api/activities/${otherId}/memes/from-library`, payload: { id: meme.id } });
    expect(res.statusCode).toBe(200);
    expect(res.json().asset.kind).toBe('meme');
    await expect(fs.stat(`${other.roots.activityDir}/${res.json().asset.ref.path}`)).resolves.toBeTruthy();
    const bad = await app.inject({ method: 'POST', url: `/api/activities/${otherId}/memes/from-library`, payload: { id: 'nope' } });
    expect(bad.statusCode).toBe(404);
  });

  test('another web origin is refused', async () => {
    const { app, id } = await setup();
    const res = await upload(app, id, await png('#222222'), 'x', { origin: 'http://evil.test' });
    expect(res.statusCode).toBe(403);
    expect((await app.inject({ url: '/api/memes', headers: { origin: 'http://evil.test' } })).statusCode).toBe(403);
  });
});
