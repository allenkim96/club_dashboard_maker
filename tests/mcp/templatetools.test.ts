import { afterEach, expect, it } from 'vitest';
import { saveTemplate } from '../../src/core/templateStore';
import { connectMcp } from '../helpers/mcp';

type Ctx = Awaited<ReturnType<typeof connectMcp>>;
const open: Ctx[] = [];
afterEach(async () => {
  while (open.length) await open.pop()!.close();
});

it('list_templates lists id, name and outline per template', async () => {
  const c = await connectMcp();
  open.push(c);
  const saved = await saveTemplate('우리 모임', [{ type: 'text', paragraphs: [] }] as never, { replace: false });
  const list = (await (await fetch(`${c.base}/api/templates`)).json()) as Array<{ id: string; name: string; builtIn: boolean; outline: string }>;
  const r = await c.client.callTool({ name: 'list_templates', arguments: {} });
  expect(r.isError).not.toBe(true);
  const text = (r.content as Array<{ text: string }>).map((x) => x.text).join('\n');
  expect(text.split('\n')).toEqual(list.map((t) => `${t.id} · ${t.name}${t.builtIn ? ' (기본 틀)' : ''}: ${t.outline}`));
  expect(text).toContain('golf-round · ');
  expect(text).toContain('(기본 틀)');
  expect(text).toContain(saved.id);
});
