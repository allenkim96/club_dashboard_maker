import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/server';
import type { TemplateSummary } from '../core/templateStore';
import { text, type AssetToolDeps } from './assetTools';

export type TemplateToolDeps = Pick<AssetToolDeps, 'tool' | 'guard'>;

/** 틀 한 줄: `id · 이름 (기본 틀): 뼈대`. */
export const templateLine = (t: TemplateSummary): string => `${t.id} · ${t.name}${t.builtIn ? ' (기본 틀)' : ''}: ${t.outline}`;

export function registerTemplateTools(server: McpServer, deps: TemplateToolDeps): void {
  server.registerTool('list_templates', {
    description: '쓸 수 있는 틀(기본 틀과 사용자가 저장한 틀)을 보여 줍니다: id, 이름, 뼈대 한 줄. 틀 id를 edit_story의 applyTemplate에 씁니다.',
    inputSchema: z.object({}),
  }, deps.guard(async () => {
    const all = await (await deps.tool()).get<TemplateSummary[]>('/api/templates');
    return text(all.map(templateLine).join('\n'));
  }));
}
