import fs from 'node:fs/promises';
import http from 'node:http';
import type net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { readUserConfig, writeClub, writeUserConfig } from '../../src/core/config';
import { folderId } from '../../src/core/folders';
import { clubToolDir, userDir } from '../../src/core/paths';
import { buildApp } from '../../src/server/app';
import { makeClub } from '../helpers/fixtures';

type Club = Awaited<ReturnType<typeof makeClub>>;
const clubs: Club[] = [];
const apps: FastifyInstance[] = [];
const temps: string[] = [];
const DRIVE_PATH_MESSAGE = '이 PC의 드라이브 경로(예: D:\\동호회)만 쓸 수 있습니다';
const NOT_LISTED = '최근 목록에 없는 폴더입니다. 폴더를 다시 열어 주세요';
const NOT_FOUND = '폴더를 찾을 수 없습니다';

async function club(opts: Parameters<typeof makeClub>[0] = {}): Promise<Club> {
  const c = await makeClub(opts);
  clubs.push(c);
  return c;
}
async function newApp(opts?: Parameters<typeof buildApp>[0]): Promise<FastifyInstance> {
  const a = await buildApp(opts);
  apps.push(a);
  return a;
}
async function tmpDir(name: string): Promise<string> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), '폴더 열기 '));
  temps.push(root);
  const dir = path.join(root, name);
  await fs.mkdir(dir);
  return dir;
}
const open = (app: FastifyInstance, p: string) => app.inject({ method: 'POST', url: '/api/folders', payload: { path: p } });

beforeEach(async () => {
  await writeUserConfig({ recent: [] });
});
afterEach(async () => {
  await Promise.all(apps.splice(0).map((a) => a.close()));
  await Promise.all(clubs.splice(0).map((c) => c.cleanup()));
  await Promise.all(temps.splice(0).map((t) => fs.rm(t, { recursive: true, force: true })));
});

describe('recent folders', () => {
  test('first run: the list is empty and config shows empty members', async () => {
    const app = await newApp();
    expect((await app.inject({ url: '/api/folders' })).json()).toEqual([]);
    const cfg = await app.inject({ url: '/api/config' });
    expect(cfg.statusCode).toBe(200);
    expect(cfg.json()).toEqual({ club: { members: [] } });
  });

  test('opening answers a Folder and puts it on top', async () => {
    const a = await tmpDir('아무 이름');
    const b = await tmpDir('두번째');
    const app = await newApp();
    const first = await open(app, a);
    expect(first.statusCode).toBe(200);
    expect(first.json()).toEqual({
      id: folderId(a), name: '아무 이름', path: path.resolve(a), openedAt: expect.any(Number), exists: true, hasStory: false,
    });
    expect(first.json().id).toMatch(/^[0-9a-f]{12}$/);
    await open(app, b);
    expect((await app.inject({ url: '/api/folders' })).json().map((f: { name: string }) => f.name)).toEqual(['두번째', '아무 이름']);
    const again = await open(app, a);
    expect(again.json().openedAt).toBeGreaterThanOrEqual(first.json().openedAt);
    expect((await app.inject({ url: '/api/folders' })).json().map((f: { name: string }) => f.name)).toEqual(['아무 이름', '두번째']);
  });

  test('the same folder with another case or a trailing separator is one entry with the same id', async () => {
    const a = await tmpDir('Same Folder');
    const app = await newApp();
    const ids = new Set<string>();
    for (const p of [a, `${a}${path.sep}`, ...(process.platform === 'win32' ? [a.toUpperCase()] : [])]) ids.add((await open(app, p)).json().id);
    expect(ids.size).toBe(1);
    expect((await app.inject({ url: '/api/folders' })).json()).toHaveLength(1);
  });

  test('the 21st folder pushes the oldest out', async () => {
    const root = await tmpDir('여럿');
    const app = await newApp();
    for (let i = 0; i < 21; i++) {
      const d = path.join(root, `폴더 ${i}`);
      await fs.mkdir(d);
      expect((await open(app, d)).statusCode).toBe(200);
    }
    const list = (await app.inject({ url: '/api/folders' })).json() as { name: string }[];
    expect(list).toHaveLength(20);
    expect(list[0]!.name).toBe('폴더 20');
    expect(list.map((f) => f.name)).not.toContain('폴더 0');
  });

  test('opening refuses non-drive paths and missing folders with the exact sentences, and a bad body', async () => {
    const a = await tmpDir('있음');
    const app = await newApp();
    for (const p of ['\\\\evil-host\\share', '//evil-host/share', '\\Windows', 'C:Windows', '상대/경로']) {
      const res = await open(app, p);
      expect(res.statusCode, p).toBe(400);
      expect(res.json(), p).toEqual({ error: DRIVE_PATH_MESSAGE });
    }
    const missing = await open(app, path.join(a, '없는 폴더'));
    expect(missing.statusCode).toBe(400);
    expect(missing.json()).toEqual({ error: NOT_FOUND });
    const file = path.join(a, '파일.txt');
    await fs.writeFile(file, 'x');
    expect((await open(app, file)).json()).toEqual({ error: NOT_FOUND });
    expect((await app.inject({ method: 'POST', url: '/api/folders', payload: { nope: 1 } })).statusCode).toBe(400);
    expect((await readUserConfig()).recent).toEqual([]);
  });

  test('deleting removes from the list only: 204, unknown id also 204, the files stay', async () => {
    const a = await tmpDir('남는 폴더');
    await fs.writeFile(path.join(a, '사진.jpg'), 'bytes');
    const app = await newApp();
    const f = (await open(app, a)).json();
    const del = await app.inject({ method: 'DELETE', url: `/api/folders/${f.id}` });
    expect(del.statusCode).toBe(204);
    expect(del.body).toBe('');
    expect((await app.inject({ method: 'DELETE', url: `/api/folders/${f.id}` })).statusCode).toBe(204);
    expect((await app.inject({ method: 'DELETE', url: '/api/folders/zzzz' })).statusCode).toBe(204);
    expect((await app.inject({ url: '/api/folders' })).json()).toEqual([]);
    expect(await fs.readFile(path.join(a, '사진.jpg'), 'utf8')).toBe('bytes');
  });

  test('DELETE accepts a JSON content type with an empty body', async () => {
    const a = await tmpDir('지울 폴더');
    const app = await newApp();
    const f = (await open(app, a)).json();
    const del = await app.inject({ method: 'DELETE', url: `/api/folders/${f.id}`, headers: { 'content-type': 'application/json' }, payload: '' });
    expect(del.statusCode).toBe(204);
    expect((await app.inject({ url: '/api/folders' })).json()).toEqual([]);
  });

  test('a vanished folder is listed with exists: false and its routes answer 404; a story marks hasStory', async () => {
    const a = await tmpDir('사라질 폴더');
    const b = await tmpDir('만드는 중');
    await fs.mkdir(path.join(b, '등록', '_도구'), { recursive: true });
    await fs.writeFile(path.join(b, '등록', '_도구', 'story.json'), '{}');
    const app = await newApp();
    const fa = (await open(app, a)).json();
    await open(app, b);
    await fs.rm(a, { recursive: true });
    const list = (await app.inject({ url: '/api/folders' })).json();
    expect(list.map((f: { name: string; exists: boolean; hasStory: boolean }) => [f.name, f.exists, f.hasStory])).toEqual([
      ['만드는 중', true, true], ['사라질 폴더', false, false],
    ]);
    const res = await app.inject({ url: `/api/activities/${fa.id}/assets` });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({ error: NOT_FOUND });
  });
});

describe('folder routes', () => {
  test('any folder name works: photos directly in it and in subfolders show up in assets', async () => {
    const c = await club({
      photos: [
        { name: '바로.jpg', width: 40, height: 30, color: '#111111' },
      ],
    });
    const sub = path.join(c.roots.activityDir, '다른 날');
    await fs.mkdir(sub);
    await sharp({ create: { width: 30, height: 30, channels: 3, background: '#222222' } }).png().toFile(path.join(sub, '하위.png'));
    // 도구의 _도구 폴더에 있는 것은 목록에 나오지 않는다.
    await fs.mkdir(path.join(c.roots.activityDir, '등록', '_도구'), { recursive: true });
    await sharp({ create: { width: 30, height: 30, channels: 3, background: '#333333' } }).png().toFile(path.join(c.roots.activityDir, '등록', '_도구', '내부.png'));
    const app = await newApp();
    const f = (await open(app, c.roots.activityDir)).json();
    const res = await app.inject({ url: `/api/activities/${f.id}/assets` });
    expect(res.statusCode).toBe(200);
    expect((res.json() as { name: string }[]).map((a) => a.name).sort()).toEqual(['바로.jpg', '하위.png']);
    expect((await app.inject({ url: `/api/activities/${f.id}/story` })).json()).toMatchObject({ rev: 0, blocks: [] });
  });

  test('an id that is not in the list is 404 with the exact sentence, on every kind of route', async () => {
    const app = await newApp();
    for (const url of ['/api/activities/abcdef012345/story', '/api/activities/abcdef012345/assets', '/api/activities/../story', '/api/activities/%2E%2E/story']) {
      const res = await app.inject({ url });
      expect(res.statusCode, url).toBe(404);
    }
    const res = await app.inject({ url: '/api/activities/abcdef012345/story' });
    expect(res.json()).toEqual({ error: NOT_LISTED });
    const post = await app.inject({ method: 'POST', url: '/api/activities/abcdef012345/files', headers: { 'x-file-name': 'a.jpg' }, payload: Buffer.from('x') });
    expect(post.statusCode).toBe(404);
    expect(post.json()).toEqual({ error: NOT_LISTED });
  });

  test('the old routes are gone: PUT /api/config and GET /api/activities', async () => {
    const c = await club();
    const app = await newApp();
    expect((await app.inject({ method: 'PUT', url: '/api/config', payload: { clubRoot: c.roots.clubRoot } })).statusCode).toBe(404);
    expect((await app.inject({ url: '/api/activities' })).statusCode).toBe(404);
  });

  test('members are saved in the settings folder, not in any photo folder', async () => {
    const c = await club();
    const app = await newApp();
    const res = await app.inject({ method: 'PUT', url: '/api/club', payload: { members: [' 김철수 ', '', '이영희', '김철수'] } });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ members: ['김철수', '이영희'] });
    expect((await app.inject({ url: '/api/config' })).json()).toEqual({ club: { members: ['김철수', '이영희'] } });
    expect(JSON.parse(await fs.readFile(path.join(userDir(), 'club.json'), 'utf8'))).toEqual({ members: ['김철수', '이영희'] });
    expect(await fs.access(clubToolDir(c.roots.clubRoot)).then(() => true, () => false)).toBe(false);
    expect((await app.inject({ method: 'PUT', url: '/api/club', payload: { members: 'x' } })).statusCode).toBe(400);
  });

  test('the first config read migrates an old clubRoot setting, once', async () => {
    const c = await club();
    await fs.mkdir(clubToolDir(c.roots.clubRoot), { recursive: true });
    await fs.writeFile(path.join(clubToolDir(c.roots.clubRoot), 'club.json'), JSON.stringify({ members: ['옛 회원'] }));
    await fs.rm(path.join(userDir(), 'club.json'), { force: true });
    await fs.writeFile(path.join(userDir(), 'config.json'), JSON.stringify({ clubRoot: c.roots.clubRoot }));
    await fs.mkdir(path.join(c.roots.activityDir, '등록', '_도구'), { recursive: true });
    await fs.writeFile(path.join(c.roots.activityDir, '등록', '_도구', 'story.json'), '{}');
    const app = await newApp();
    expect((await app.inject({ url: '/api/config' })).json()).toEqual({ club: { members: ['옛 회원'] } });
    const list = (await app.inject({ url: '/api/folders' })).json();
    expect(list.map((f: { path: string; hasStory: boolean }) => [f.path, f.hasStory])).toEqual([[path.resolve(c.roots.activityDir), true]]);
    await writeClub({ members: [] });
  });
});

describe('dropping a file in', () => {
  const post = (app: FastifyInstance, id: string, name: string | null, body: Buffer | string, extra: Record<string, string> = {}) =>
    app.inject({
      method: 'POST', url: `/api/activities/${id}/files`,
      headers: { ...(name === null ? {} : { 'x-file-name': encodeURIComponent(name) }), ...extra }, payload: body,
    });
  async function setup(opts: Parameters<typeof makeClub>[0] = {}) {
    const c = await club(opts);
    const app = await newApp();
    const f = (await open(app, c.roots.activityDir)).json() as { id: string };
    return { c, app, id: f.id };
  }
  const png = (color: string) => sharp({ create: { width: 64, height: 48, channels: 3, background: color } }).png().toBuffer();

  test('copies a photo as a new file and answers the asset as the list would describe it', async () => {
    const { c, app, id } = await setup();
    const bytes = await png('#ff0000');
    const res = await post(app, id, '새 사진.png', bytes, { 'content-type': 'image/png' });
    expect(res.statusCode).toBe(200);
    const { asset } = res.json();
    expect(asset).toMatchObject({
      ref: { root: 'activity', path: '새 사진.png' }, aliases: [], kind: 'photo', name: '새 사진.png', bytes: bytes.length, width: 64, height: 48,
    });
    expect((await fs.readFile(path.join(c.roots.activityDir, '새 사진.png'))).equals(bytes)).toBe(true);
    expect((await app.inject({ url: `/api/activities/${id}/assets` })).json()).toContainEqual(asset);
  });

  test('accepts any content type, or none', async () => {
    const { app, id } = await setup();
    const bytes = await png('#00ff00');
    for (const [i, type] of ['application/octet-stream', 'application/json', 'text/plain', undefined].entries()) {
      const res = await post(app, id, `t${i}.png`, bytes, type ? { 'content-type': type } : {});
      expect(res.statusCode, String(type)).toBe(200);
    }
  });

  test('a video is taken too, and described as a video', async () => {
    const { app, id } = await setup();
    const res = await post(app, id, 'VID_20260524_084500.MP4', Buffer.from('not really a video'));
    expect(res.statusCode).toBe(200);
    expect(res.json().asset).toMatchObject({ kind: 'video', name: 'VID_20260524_084500.mp4', bytes: 18 });
  });

  test('a clash gets (2) and (3); the first file is untouched', async () => {
    const { c, app, id } = await setup({ photos: [{ name: '같은.png', width: 40, height: 30, color: '#111111' }] });
    const before = await fs.readFile(path.join(c.roots.activityDir, '같은.png'));
    const one = await post(app, id, '같은.png', await png('#222222'));
    const two = await post(app, id, '같은.png', await png('#333333'));
    expect([one.json().asset.name, two.json().asset.name]).toEqual(['같은 (2).png', '같은 (3).png']);
    expect((await fs.readFile(path.join(c.roots.activityDir, '같은.png'))).equals(before)).toBe(true);
  });

  test('a file whose content equals an existing one is answered as the listed asset (with the new path as an alias)', async () => {
    const { c, app, id } = await setup();
    const bytes = await png('#abcdef');
    await fs.writeFile(path.join(c.roots.activityDir, 'a.png'), bytes);
    const res = await post(app, id, 'a.png', bytes);
    const listed = (await app.inject({ url: `/api/activities/${id}/assets` })).json();
    expect(listed).toHaveLength(1);
    expect(res.json().asset).toEqual(listed[0]);
    expect(listed[0].aliases).toEqual([{ root: 'activity', path: 'a (2).png' }]);
  });

  test('other extensions are 415 with the sentence; an empty body is 400', async () => {
    const { c, app, id } = await setup();
    for (const name of ['메모.txt', 'x.webp', 'noext', 'x.jpg.exe']) {
      const res = await post(app, id, name, Buffer.from('x'));
      expect(res.statusCode, name).toBe(415);
      expect(res.json()).toEqual({ error: '사진(jpg·jpeg·png·gif)과 영상(mp4·mov)만 넣을 수 있습니다' });
    }
    const noName = await post(app, id, null, Buffer.from('x'));
    expect(noName.statusCode).toBe(415);
    const empty = await post(app, id, 'a.jpg', '');
    expect(empty.statusCode).toBe(400);
    expect(empty.json()).toEqual({ error: '파일 내용이 비어 있습니다' });
    expect(await fs.readdir(c.roots.activityDir)).toEqual([]);
  });

  test('strange names write nothing outside the folder and nothing into a subfolder', async () => {
    const { c, app, id } = await setup();
    await fs.mkdir(path.join(c.roots.activityDir, '하위'));
    const outside = await fs.readdir(c.roots.clubRoot);
    for (const name of ['..\\..\\evil.png', '../evil.png', '하위/x.png', 'C:\\Windows\\x.png', 'a:b.png', '..png']) {
      const res = await post(app, id, name, await png('#123456'));
      expect(res.statusCode, name).toBe(200);
      expect(res.json().asset.ref.path, name).not.toMatch(/[\\/]/);
    }
    expect(await fs.readdir(path.join(c.roots.activityDir, '하위'))).toEqual([]);
    expect(await fs.readdir(c.roots.clubRoot)).toEqual(outside);
    // 헤더가 깨진 퍼센트 인코딩이면 400
    const bad = await app.inject({ method: 'POST', url: `/api/activities/${id}/files`, headers: { 'x-file-name': '%E0%A4%A' }, payload: Buffer.from('x') });
    expect(bad.statusCode).toBe(400);
  });

  test('a file that copied but cannot be read is removed before the 400, so a retry does not make (2)', async () => {
    const { c, app, id } = await setup();
    for (let i = 0; i < 2; i++) {
      const res = await post(app, id, '깨진.jpg', Buffer.from('this is not a jpeg'));
      expect(res.statusCode).toBe(400);
      expect(await fs.readdir(c.roots.activityDir)).toEqual([]);
    }
  });

  test('root: club in an image request cannot reach a sibling folder of the opened one', async () => {
    const { c, app, id } = await setup();
    const sibling = path.join(c.roots.clubRoot, '옆 폴더');
    await fs.mkdir(sibling);
    await sharp({ create: { width: 30, height: 30, channels: 3, background: '#445566' } }).jpeg().toFile(path.join(sibling, '비밀.jpg'));
    for (const rel of [`../옆 폴더/비밀.jpg`, `..\\옆 폴더\\비밀.jpg`, `../${path.basename(c.roots.clubRoot)}/옆 폴더/비밀.jpg`]) {
      const res = await app.inject({ url: `/api/activities/${id}/image?root=club&path=${encodeURIComponent(rel)}&size=320` });
      expect(res.statusCode, rel).toBe(400);
    }
  });

  test('other routes still refuse a binary body', async () => {
    const { app, id } = await setup();
    const res = await app.inject({ method: 'POST', url: `/api/activities/${id}/commands`, headers: { 'content-type': 'image/png' }, payload: await png('#000000') });
    expect(res.statusCode).toBe(415);
  });

  test('the host and origin guard covers the upload', async () => {
    const { c, app, id } = await setup();
    const evil = await post(app, id, 'a.png', await png('#000000'), { host: 'evil.example:4300' });
    expect(evil.statusCode).toBe(403);
    const origin = await post(app, id, 'a.png', await png('#000000'), { host: '127.0.0.1:4300', origin: 'https://evil.example' });
    expect(origin.statusCode).toBe(403);
    expect(await fs.readdir(c.roots.activityDir)).toEqual([]);
  });

  test('a body over the limit is 413 and leaves no file', async () => {
    const c = await club();
    const app = await newApp({ maxUploadBytes: 100 });
    const id = (await open(app, c.roots.activityDir)).json().id as string;
    const res = await post(app, id, 'big.mp4', Buffer.alloc(500, 1));
    expect(res.statusCode).toBe(413);
    expect(res.json()).toEqual({ error: expect.any(String) });
    expect(await fs.readdir(c.roots.activityDir)).toEqual([]);
  });

  test('a large file (64 MB) is written to disk while it is still arriving, not held back until the end', async () => {
    const c = await club();
    const app = await newApp();
    const id = (await open(app, c.roots.activityDir)).json().id as string;
    await app.listen({ host: '127.0.0.1', port: 0 });
    const port = (app.server.address() as net.AddressInfo).port;
    const target = path.join(c.roots.activityDir, '큰 영상.mp4');
    const chunk = Buffer.alloc(1024 * 1024, 7);
    const total = 64;
    const req = http.request({
      host: '127.0.0.1', port, method: 'POST', path: `/api/activities/${id}/files`,
      headers: { 'X-File-Name': encodeURIComponent('큰 영상.mp4'), 'Content-Length': String(total * chunk.length) },
    });
    const done = new Promise<{ status: number; body: string }>((resolve, reject) => {
      req.on('response', (res) => {
        let body = '';
        res.on('data', (d: Buffer) => { body += d.toString(); });
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body }));
      });
      req.on('error', reject);
    });
    const write = (buf: Buffer) => new Promise<void>((r) => { if (req.write(buf)) r(); else req.once('drain', () => r()); });
    let sizeMidway = -1;
    for (let i = 0; i < total; i++) {
      await write(chunk);
      if (i === total / 2) {
        // 아직 반이 남았는데 파일은 이미 디스크에 쓰이고 있어야 한다.
        for (let t = 0; t < 100 && sizeMidway <= 0; t++) {
          sizeMidway = (await fs.stat(target).catch(() => null))?.size ?? -1;
          if (sizeMidway <= 0) await new Promise((r) => setTimeout(r, 20));
        }
      }
    }
    req.end();
    const res = await done;
    expect(sizeMidway).toBeGreaterThan(0);
    expect(sizeMidway).toBeLessThan(total * chunk.length);
    expect(res.status).toBe(200);
    expect(JSON.parse(res.body).asset).toMatchObject({ kind: 'video', name: '큰 영상.mp4', bytes: total * chunk.length });
    expect((await fs.stat(target)).size).toBe(total * chunk.length);
  }, 60_000);
});
