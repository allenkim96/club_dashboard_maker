import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { BATCH_LIMIT, BatchCommandSchema, runBatch } from '../core/batch';
import { indexAssets } from '../core/assetIndex';
import { RefusedError } from '../core/errors';
import { readTemplate } from '../core/templateStore';
import type { Template } from '../core/templates';
import { shootStory } from '../core/export';
import { thumbnail } from '../core/images';
import { listAssets } from '../core/library';
import { resolveAsset, type Roots } from '../core/paths';
import { contactSheet, previewPages, SHEET } from '../core/sheet';
import type { AssetRef } from '../core/types';
import { previewFrame } from '../core/video';
import type { StoryStore } from '../core/store';

export const BATCH_REQUEST = '고치기 요청이 올바르지 않습니다';
export const BATCH_COUNT = `한 번에 보낼 수 있는 명령은 1~${BATCH_LIMIT}개입니다`;

/** app.ts의 도우미를 넘겨받는다: 폴더 찾기, 폴더별 저장소, 폴더별 열린 편집 화면 수. */
export type ClaudeRouteDeps = {
  activityRoots(req: FastifyRequest): Promise<Roots>;
  storeFor(roots: Roots): StoryStore;
  watchers(roots: Roots): number;
  /** 자료 목록에 실린 영상인지 보고 실제 경로를 준다(영상 길과 같은 검사). */
  listedVideo(req: FastifyRequest, rel: string): Promise<{ roots: Roots; ref: AssetRef; abs: string }>;
  /** 영상 일을 한 줄로 세워 돌리고, 끝나기 전에 꺼지지 않도록 기억하며, 실패를 화면 문장으로 바꾼다. */
  videoWork<T>(req: FastifyRequest, abs: string, work: () => Promise<T>): Promise<T>;
};

export const SHEET_REQUEST = '모아 보기 요청이 올바르지 않습니다';
export const PREVIEW_REQUEST = '미리보기 요청이 올바르지 않습니다';
export const PREVIEW_RANGE = '블록 범위가 올바르지 않습니다';
export const PHOTO_UNREADABLE = '사진을 읽을 수 없습니다';
export const notListedPhoto = (p: string): string => `자료 목록에 없는 사진입니다: ${p}`;

const SheetBody = z.union([
  z.object({ photos: z.array(z.string()).min(1).max(SHEET.max) }),
  z.object({ video: z.string(), frames: z.array(z.number().int()).min(1).max(SHEET.max) }),
]);
const PreviewBody = z.object({ from: z.number().int().min(0).optional(), to: z.number().int().min(0).optional() });

// 명령은 개수를 먼저 세고 하나씩 검사해야 몇 번째가 틀렸는지 말할 수 있어서 unknown으로 받는다.
const BatchBody = z.object({
  label: z.string(),
  rev: z.number().int().min(0),
  continue: z.boolean(),
  commands: z.array(z.unknown()),
});

export function claudeRoutes(app: FastifyInstance, deps: ClaudeRouteDeps): void {
  app.post('/api/activities/:a/commands/batch', async (req) => {
    const roots = await deps.activityRoots(req);
    const parsed = BatchBody.safeParse(req.body);
    if (!parsed.success) throw new RefusedError(400, BATCH_REQUEST);
    const { commands, ...head } = parsed.data;
    if (commands.length < 1 || commands.length > BATCH_LIMIT) throw new RefusedError(400, BATCH_COUNT);
    const cmds = commands.map((raw, i) => {
      const r = BatchCommandSchema.safeParse(raw);
      if (r.success) return r.data;
      const where = r.error.issues[0]?.path.join('.') ?? '';
      throw new RefusedError(400, `${i + 1}번째 명령의 형식이 올바르지 않습니다${where ? ` (${where})` : ''}`);
    });
    const assets = indexAssets(await listAssets(roots.activityDir));
    // applyTemplate가 부른 틀만 읽는다. 없는 틀은 표에 넣지 않아 runBatch가 그 명령 번호로 거절한다.
    const templates = new Map<string, Template>();
    for (const c of cmds) {
      if (c.type !== 'applyTemplate' || templates.has(c.template)) continue;
      try {
        templates.set(c.template, await readTemplate(c.template));
      } catch (e) {
        if (!(e instanceof RefusedError && e.status === 404)) throw e;
      }
    }
    const { story, created } = await deps.storeFor(roots).applyBatch(head, (cur) => runBatch(cur, cmds, assets, randomUUID, templates));
    return { rev: story.rev, created };
  });

  app.post('/api/activities/:a/claude/undo', async (req) => {
    const story = await deps.storeFor(await deps.activityRoots(req)).undoClaude();
    return { rev: story.rev };
  });

  app.post('/api/activities/:a/contact-sheet', async (req, reply) => {
    const body = SheetBody.safeParse(req.body);
    if (!body.success) throw new RefusedError(400, SHEET_REQUEST);
    const roots = await deps.activityRoots(req);
    let images: Buffer[];
    if ('photos' in body.data) {
      // 목록에 있는 사진·컷만(별칭 경로 포함) 받는다.
      const listed = new Map<string, AssetRef>();
      for (const a of await listAssets(roots.activityDir)) {
        if (a.kind !== 'photo' && a.kind !== 'cut' && a.kind !== 'meme') continue;
        for (const r of [a.ref, ...a.aliases]) listed.set(r.path, a.ref);
      }
      const refs = body.data.photos.map((p) => {
        const ref = listed.get(p);
        if (!ref) throw new RefusedError(400, notListedPhoto(p));
        return ref;
      });
      images = await Promise.all(
        refs.map((ref) => thumbnail(resolveAsset(ref, roots), 1600).catch(() => {
          throw new RefusedError(400, PHOTO_UNREADABLE);
        })),
      );
    } else {
      const { abs } = await deps.listedVideo(req, body.data.video);
      const frames = body.data.frames;
      // 프레임 번호가 영상 길이를 벗어나면 previewFrame의 문장이 그대로 나간다(VideoError → 400).
      images = await deps.videoWork(req, abs, async () => {
        const out: Buffer[] = [];
        for (const i of frames) out.push(await previewFrame(abs, i));
        return out;
      });
    }
    return reply.type('image/jpeg').send(await contactSheet(images));
  });

  app.post('/api/activities/:a/preview', async (req) => {
    const body = PreviewBody.safeParse(req.body ?? {});
    if (!body.success) throw new RefusedError(400, PREVIEW_REQUEST);
    const roots = await deps.activityRoots(req);
    const story = await deps.storeFor(roots).load();
    const from = body.data.from ?? 0;
    const to = body.data.to ?? story.blocks.length - 1;
    if (story.blocks.length > 0 && (to < from || to >= story.blocks.length)) throw new RefusedError(400, PREVIEW_RANGE);
    const { shots, missing } = await shootStory({ ...story, blocks: story.blocks.slice(from, to + 1) }, roots);
    const { pages, truncated } = await previewPages(shots, story.width);
    return {
      pages: pages.map((p) => p.toString('base64')),
      missing: missing.map((m) => m.path.split('/').at(-1) ?? m.path),
      truncated,
    };
  });

  app.get('/api/activities/:a/watchers', async (req) => ({ count: deps.watchers(await deps.activityRoots(req)) }));
}
