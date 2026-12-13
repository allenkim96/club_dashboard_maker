import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { BATCH_LIMIT, BatchCommandSchema, runBatch } from '../core/batch';
import { indexAssets } from '../core/assetIndex';
import { RefusedError } from '../core/errors';
import { listAssets } from '../core/library';
import type { Roots } from '../core/paths';
import type { StoryStore } from '../core/store';

export const BATCH_REQUEST = '고치기 요청이 올바르지 않습니다';
export const BATCH_COUNT = `한 번에 보낼 수 있는 명령은 1~${BATCH_LIMIT}개입니다`;

/** app.ts의 도우미를 넘겨받는다: 폴더 찾기, 폴더별 저장소, 폴더별 열린 편집 화면 수. */
export type ClaudeRouteDeps = {
  activityRoots(req: FastifyRequest): Promise<Roots>;
  storeFor(roots: Roots): StoryStore;
  watchers(roots: Roots): number;
};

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
    const { story, created } = await deps.storeFor(roots).applyBatch(head, (cur) => runBatch(cur, cmds, assets, randomUUID));
    return { rev: story.rev, created };
  });

  app.post('/api/activities/:a/claude/undo', async (req) => {
    const story = await deps.storeFor(await deps.activityRoots(req)).undoClaude();
    return { rev: story.rev };
  });

  app.get('/api/activities/:a/watchers', async (req) => ({ count: deps.watchers(await deps.activityRoots(req)) }));
}
