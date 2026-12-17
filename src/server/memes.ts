import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { RefusedError } from '../core/errors';
import { thumbnail } from '../core/images';
import { describeMeme } from '../core/library';
import {
  libraryMemePath, listLibrary, MEME_MAX_BYTES, MEME_TOO_BIG, placeFromLibrary, removeLibraryMeme, renameLibraryMeme, saveMeme,
} from '../core/memes';
import type { Roots } from '../core/paths';

const MEME_REQUEST = '짤 요청이 올바르지 않습니다';
const MEME_NOT_LISTED = '넣은 짤을 찾을 수 없습니다';
const RenameBody = z.object({ name: z.string() });
const FromLibraryBody = z.object({ id: z.string().min(1) });

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const r = schema.safeParse(value);
  if (!r.success) throw new RefusedError(400, MEME_REQUEST);
  return r.data;
}

/** 요청 본문을 MEME_MAX_BYTES까지만 읽는다. 넘으면 읽기를 멈추고 413. */
async function readCapped(stream: AsyncIterable<Buffer | string>): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of stream) {
    const buf = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
    total += buf.length;
    if (total > MEME_MAX_BYTES) throw new RefusedError(413, MEME_TOO_BIG);
    chunks.push(buf);
  }
  return Buffer.concat(chunks);
}

export type MemeRouteDeps = { activityRoots(req: FastifyRequest): Promise<Roots> };

/** 짤 길(편집 화면과 이 PC의 보관함). 거절은 RefusedError라서 app.ts의 오류 처리기가 상태 번호와 문장으로 바꾼다. */
export async function memeRoutes(app: FastifyInstance, deps: MemeRouteDeps): Promise<void> {
  // 그림 바이트를 그대로 받으려고 이 길에서만 모든 본문 형식을 흐르는 본문으로 받는다.
  await app.register(async (scope) => {
    scope.removeAllContentTypeParsers();
    scope.addContentTypeParser('*', (_req, payload, done) => done(null, payload));
    scope.post('/api/activities/:a/memes', async (req) => {
      const roots = await deps.activityRoots(req);
      const header = req.headers['x-meme-name'];
      let name = '';
      try {
        name = typeof header === 'string' ? decodeURIComponent(header) : '';
      } catch {
        throw new RefusedError(400, MEME_REQUEST);
      }
      // 흐르는 본문은 Fastify의 bodyLimit이 지켜 주지 않는다: 머리글로 먼저 막고, 읽는 바이트도 센다.
      if (Number(req.headers['content-length']) > MEME_MAX_BYTES) throw new RefusedError(413, MEME_TOO_BIG);
      const png = await readCapped(req.raw);
      const { meme, rel } = await saveMeme(png, name, roots.activityDir);
      const asset = rel === null ? null : await describeMeme(roots.activityDir, rel);
      if (!asset) throw new RefusedError(503, MEME_NOT_LISTED);
      return { asset, meme };
    });
  });

  app.get('/api/memes', async () => listLibrary());

  app.get('/api/memes/:id/image', async (req, reply) => {
    const abs = await libraryMemePath((req.params as { id: string }).id);
    const body = await thumbnail(abs, 320);
    return reply.type('image/jpeg').header('Cache-Control', 'private, max-age=3600').send(body);
  });

  app.patch('/api/memes/:id', async (req) => {
    const { name } = parse(RenameBody, req.body);
    return renameLibraryMeme((req.params as { id: string }).id, name);
  });

  app.delete('/api/memes/:id', async (req, reply) => {
    await removeLibraryMeme((req.params as { id: string }).id);
    return reply.code(204).send();
  });

  app.post('/api/activities/:a/memes/from-library', async (req) => {
    const roots = await deps.activityRoots(req);
    const { id } = parse(FromLibraryBody, req.body);
    const { meme, rel } = await placeFromLibrary(id, roots.activityDir);
    const asset = await describeMeme(roots.activityDir, rel);
    if (!asset) throw new RefusedError(503, MEME_NOT_LISTED);
    return { asset, meme };
  });
}
