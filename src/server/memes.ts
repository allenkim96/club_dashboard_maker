import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { RefusedError } from '../core/errors';
import { thumbnail } from '../core/images';
import { describeMeme, type AssetInfo } from '../core/library';
import {
  libraryFileGone, libraryMemePath, listLibrary, MEME_MAX_BYTES, MEME_TOO_BIG, placeFromLibrary, removeLibraryMeme, renameLibraryMeme, saveMeme,
} from '../core/memes';
import type { Roots } from '../core/paths';

const MEME_REQUEST = '짤 요청이 올바르지 않습니다';
const MEME_NOT_LISTED = '넣은 짤을 찾을 수 없습니다';
const NO_EDITOR = '열린 활동이 없어 최근 짤에만 넣었습니다';
const NO_ANSWER = '도구가 답하지 않았습니다. 최근 짤에는 넣었습니다';
/** 편집 화면이 못 넣었다면서 까닭을 적지 않았을 때. */
const NOT_PLACED = '도구가 짤을 넣지 못했습니다. 최근 짤에는 넣었습니다';
const placedIn = (activityDir: string) => `도구에 넣었습니다: ${path.basename(activityDir)}`;
const RenameBody = z.object({ name: z.string() });
const FromLibraryBody = z.object({ id: z.string().min(1) });
/** 편집 화면 이름: 화면이 페이지를 열 때 만드는 crypto.randomUUID(). */
const EditorId = z.string().regex(/^[A-Za-z0-9-]{1,64}$/);
const ActiveBody = z.object({ editor: EditorId });
const AckBody = z.object({ ticket: z.string().min(1).max(64), ok: z.boolean(), message: z.string().max(500).optional() });

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const r = schema.safeParse(value);
  if (!r.success) throw new RefusedError(400, MEME_REQUEST);
  return r.data;
}

const isDir = (p: string) => fs.stat(p).then((s) => s.isDirectory(), () => false);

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

/** 짤 올리기의 공통 부분: 이름 머리글(encodeURIComponent로 감싼 것)과 크기를 지켜 읽은 PNG 바이트. */
async function readMeme(req: FastifyRequest): Promise<{ name: string; png: Buffer }> {
  const header = req.headers['x-meme-name'];
  let name = '';
  try {
    name = typeof header === 'string' ? decodeURIComponent(header) : '';
  } catch {
    throw new RefusedError(400, MEME_REQUEST);
  }
  // 흐르는 본문은 Fastify의 bodyLimit이 지켜 주지 않는다: 머리글로 먼저 막고, 읽는 바이트도 센다.
  if (Number(req.headers['content-length']) > MEME_MAX_BYTES) throw new RefusedError(413, MEME_TOO_BIG);
  return { name, png: await readCapped(req.raw) };
}

type Answer = { placed: boolean; message: string };
/** 변경 알림(SSE) 연결 하나가 짤을 받을 편집 화면으로 올라올 때 주는 것. id는 ?editor= 값 그대로(맞지 않으면 올리지 않는다). */
export type EditorLink = { id: unknown; key: string; activityDir: string; send(data: unknown): void };
/**
 * connectedAt·activeAt은 시각 대신 하나씩 늘어나는 번호다: 같은 밀리초에 일어난 일도 앞뒤가 갈린다.
 * activeAt이 0이면 아직 쓰였다고 알린 적이 없는 화면이다(연결만으로는 쓴 것으로 치지 않는다).
 */
type Editor = { id: string; key: string; activityDir: string; send(data: unknown): void; connectedAt: number; activeAt: number };
/** 떠난 편집 화면의 마지막 activeAt을 기억해 두는 수(가장 오래된 것부터 잊는다). */
const REMEMBER_LEFT = 64;
/** join은 편집 화면을 올리고 빼는 함수를 돌려준다(연결이 끊길 때 부른다). closeAll은 서버가 닫힐 때 기다리는 표를 모두 끝낸다. */
export type MemeHub = { join(link: EditorLink): () => void; closeAll(): void };

export type MemeRouteDeps = {
  activityRoots(req: FastifyRequest): Promise<Roots>;
  /** 같은 활동인지 견주는 폴더 열쇠(app.ts의 저장소·변경 알림과 같은 것). */
  folderKey(roots: Roots): string;
  /** 확장이 보낸 짤을 편집 화면이 넣었다고 답하기를 기다리는 가장 긴 시간. */
  ackMs: number;
};

/** 짤 길(편집 화면, 이 PC의 보관함, 확장 받기). 거절은 RefusedError라서 app.ts의 오류 처리기가 상태 번호와 문장으로 바꾼다. */
export async function memeRoutes(app: FastifyInstance, deps: MemeRouteDeps): Promise<MemeHub> {
  // ---------- 확장이 보낸 짤을 받을 편집 화면과 답을 기다리는 표 ----------
  const editors = new Map<string, Editor>();
  // 떠난 편집 화면의 { 활동 열쇠, activeAt }: EventSource의 다시 잇기는 옛 연결이 먼저 끊기므로, 같은 탭이 같은 활동으로 돌아오면 이 순위를 되찾는다.
  const left = new Map<string, { key: string; activeAt: number }>();
  const tickets = new Map<string, { editor: Editor; finish(answer: Answer): void }>();
  let clock = 0;

  const settle = (ticket: string, answer: Answer) => {
    const t = tickets.get(ticket);
    if (!t) return;
    tickets.delete(ticket);
    t.finish(answer);
  };

  /** 가장 최근에 알린(activeAt이 큰) 편집 화면. 같으면(아무도 알리지 않았을 때 등) 나중에 연결한 것. */
  const target = (): Editor | null => {
    let best: Editor | null = null;
    for (const e of editors.values()) {
      if (!best || e.activeAt > best.activeAt || (e.activeAt === best.activeAt && e.connectedAt > best.connectedAt)) best = e;
    }
    return best;
  };

  /** 그 편집 화면 하나에만 짤을 알리고, 답·ackMs·그 연결이 끊김·서버 닫힘 가운데 먼저 오는 것을 기다린다. */
  const deliver = (editor: Editor, asset: AssetInfo) => new Promise<Answer>((resolve) => {
    const ticket = randomUUID();
    const timer = setTimeout(() => settle(ticket, { placed: false, message: NO_ANSWER }), deps.ackMs);
    tickets.set(ticket, { editor, finish: (answer) => { clearTimeout(timer); resolve(answer); } });
    editor.send({ meme: { ticket, asset } });
  });

  const hub: MemeHub = {
    join(link) {
      const parsed = EditorId.safeParse(link.id);
      if (!parsed.success) return () => undefined;
      const id = parsed.data;
      const before = editors.get(id) ?? left.get(id);
      left.delete(id);
      const connectedAt = ++clock;
      // 붙는 것은 쓴 것이 아니다(뒤에서 열리거나 되살아난 탭이 짤을 가져가지 않게). 같은 탭이 같은 활동으로 다시 붙으면
      // (옛 연결이 아직 있든 이미 끊겼든) 그 탭의 마지막 순위를 그대로 쓴다. 다른 활동으로 붙으면 처음부터.
      const activeAt = before && before.key === link.key ? before.activeAt : 0;
      const editor: Editor = { id, key: link.key, activityDir: link.activityDir, send: link.send, connectedAt, activeAt };
      editors.set(id, editor);
      return () => {
        if (editors.get(id) === editor) {
          editors.delete(id);
          left.set(id, { key: editor.key, activeAt: editor.activeAt });
          for (const old of [...left.keys()].slice(0, Math.max(0, left.size - REMEMBER_LEFT))) left.delete(old);
        }
        for (const [ticket, t] of tickets) if (t.editor === editor) settle(ticket, { placed: false, message: NO_ANSWER });
      };
    },
    closeAll() {
      for (const ticket of [...tickets.keys()]) settle(ticket, { placed: false, message: NO_ANSWER });
      editors.clear();
      left.clear();
    },
  };

  // 그림 바이트를 그대로 받으려고 이 길에서만 모든 본문 형식을 흐르는 본문으로 받는다.
  await app.register(async (scope) => {
    scope.removeAllContentTypeParsers();
    scope.addContentTypeParser('*', (_req, payload, done) => done(null, payload));
    scope.post('/api/activities/:a/memes', async (req) => {
      const roots = await deps.activityRoots(req);
      const { name, png } = await readMeme(req);
      const { meme, rel } = await saveMeme(png, name, roots.activityDir);
      const asset = rel === null ? null : await describeMeme(roots.activityDir, rel);
      if (!asset) throw new RefusedError(503, MEME_NOT_LISTED);
      return { asset, meme };
    });

    // 확장이 보낸 짤: 가장 최근에 쓴 편집 화면의 활동에 놓고 그 화면 하나에 알린 뒤, 넣었는지 답을 기다려 확장에 전한다.
    scope.post('/api/memes/incoming', async (req): Promise<Answer> => {
      const { name, png } = await readMeme(req);
      const editor = target();
      // 그 편집 화면의 폴더가 그새 없어졌으면 다시 만들지 않는다.
      if (!editor || !(await isDir(editor.activityDir))) {
        await saveMeme(png, name, null);
        return { placed: false, message: NO_EDITOR };
      }
      const { rel } = await saveMeme(png, name, editor.activityDir);
      const asset = rel === null ? null : await describeMeme(editor.activityDir, rel);
      if (!asset) throw new RefusedError(503, MEME_NOT_LISTED);
      // 저장하는 사이 그 탭이 다시 붙었으면 새 연결로 보내고, 떠났으면 기다리지 않는다.
      const live = editors.get(editor.id);
      if (!live || live.key !== editor.key) return { placed: false, message: NO_ANSWER };
      return deliver(live, asset);
    });
  });

  // 편집 화면이 앞으로 오거나 쓰일 때 알린다. 모르는 편집 화면이나 다른 활동에 올라간 것은 넘긴다(여기서 새로 올리지 않는다).
  app.post('/api/activities/:a/active', async (req, reply) => {
    const { editor } = parse(ActiveBody, req.body);
    const roots = await deps.activityRoots(req);
    const e = editors.get(editor);
    if (e && e.key === deps.folderKey(roots)) e.activeAt = ++clock;
    return reply.code(204).send();
  });

  // 편집 화면의 답. 모르는 표, 이미 끝난 표, 표를 보낸 활동이 아닌 곳에서 온 답은 넘긴다.
  app.post('/api/activities/:a/memes/ack', async (req, reply) => {
    const { ticket, ok, message } = parse(AckBody, req.body);
    const roots = await deps.activityRoots(req);
    const t = tickets.get(ticket);
    if (t && t.editor.key === deps.folderKey(roots)) {
      settle(ticket, ok ? { placed: true, message: placedIn(t.editor.activityDir) } : { placed: false, message: message?.trim() || NOT_PLACED });
    }
    return reply.code(204).send();
  });

  app.get('/api/memes', async () => listLibrary());

  app.get('/api/memes/:id/image', async (req, reply) => {
    const abs = await libraryMemePath((req.params as { id: string }).id);
    const body = await libraryFileGone(() => thumbnail(abs, 320));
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

  return hub;
}
