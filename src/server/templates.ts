import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { RefusedError } from '../core/errors';
import type { Roots } from '../core/paths';
import type { StoryStore } from '../core/store';
import { deleteTemplate, listTemplates, readTemplate, renameTemplate, saveTemplate } from '../core/templateStore';
import { templateFromStory } from '../core/templates';

export const NOTHING_TO_SAVE = '틀로 저장할 블록이 없습니다';
export const TEMPLATE_REQUEST = '틀 요청이 올바르지 않습니다';

const SaveBody = z.object({ name: z.string(), keepText: z.boolean(), replace: z.boolean().optional() });
const RenameBody = z.object({ name: z.string() });

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const r = schema.safeParse(value);
  if (!r.success) throw new RefusedError(400, TEMPLATE_REQUEST);
  return r.data;
}

/** 틀 길(설계 8절). 거절은 RefusedError라서 app.ts의 오류 처리기가 상태 번호와 문장으로 바꾼다. */
export function templateRoutes(
  app: FastifyInstance,
  deps: { activityRoots(req: FastifyRequest): Promise<Roots>; storeFor(roots: Roots): StoryStore },
): void {
  app.get('/api/templates', async (req) => listTemplates((e) => req.log.error(e)));

  app.get('/api/templates/:id', async (req) => readTemplate((req.params as { id: string }).id));

  app.post('/api/activities/:a/templates', async (req) => {
    const roots = await deps.activityRoots(req);
    const body = parse(SaveBody, req.body);
    const story = await deps.storeFor(roots).load();
    const blocks = templateFromStory(story, { keepText: body.keepText });
    if (blocks.length === 0) throw new RefusedError(400, NOTHING_TO_SAVE);
    return saveTemplate(body.name, blocks, { replace: body.replace === true });
  });

  app.patch('/api/templates/:id', async (req) => {
    const body = parse(RenameBody, req.body);
    return renameTemplate((req.params as { id: string }).id, body.name);
  });

  app.delete('/api/templates/:id', async (req) => {
    await deleteTemplate((req.params as { id: string }).id);
    return { ok: true };
  });
}
