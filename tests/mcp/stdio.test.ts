import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { expect, it } from 'vitest';

const MCP_BIN = fileURLToPath(new URL('../../bin/mcp.mjs', import.meta.url));

// 도구 목록과 프롬프트 목록만 부른다. 도구를 부르면 4300~4320을 찾거나 진짜 도구를 켜므로 부르지 않는다.
it('stdio lists the tools and prints nothing else', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), '동호회 mcp '));
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [MCP_BIN],
    env: { ...(process.env as Record<string, string>), CLUB_POST_MAKER_HOME: home, CLUB_POST_MAKER_NO_OPEN: '1' },
    stderr: 'pipe',
  });
  const client = new Client({ name: 'stdio-test', version: '0.0.0' });
  try {
    await client.connect(transport);
    const tools = await client.listTools();
    expect(tools.tools.map((t) => t.name).sort()).toEqual([
      'browse_dirs', 'edit_story', 'list_assets', 'list_folders', 'list_templates', 'look_at_photo', 'look_at_photos',
      'look_at_video', 'make_cuts', 'open_folder', 'preview_story', 'read_story', 'save_image', 'undo',
    ]);
    const prompts = await client.listPrompts();
    expect(prompts.prompts.map((p) => p.name)).toEqual(['draft_post']);
  } finally {
    await client.close();
    fs.rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
  // 연결이 닫힌 뒤에는 자식 프로세스가 남아 있지 않아야 한다.
  const pid = transport.pid;
  if (pid) {
    await new Promise((r) => setTimeout(r, 300));
    expect(() => process.kill(pid, 0)).toThrow();
  }
}, 60_000);
