import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, test } from 'vitest';
import { buildApp } from '../../src/server/app';
import { claudeSetup, MCP_NAME, TOOL_ROOT } from '../../src/server/claudeSetup';

const apps: FastifyInstance[] = [];
afterEach(async () => {
  await Promise.all(apps.splice(0).map((a) => a.close()));
});

describe('claude setup', () => {
  test('a Windows path with Hangul and spaces becomes a / path, quoted for Claude Code and valid JSON for the desktop app', () => {
    const s = claudeSetup('C:\\Users\\김 철수\\club post maker\\', 'C:\\Program Files\\nodejs\\node.exe');
    expect(s.mcpPath).toBe('C:/Users/김 철수/club post maker/bin/mcp.mjs');
    expect(s.nodePath).toBe('C:/Program Files/nodejs/node.exe');
    expect(s.claudeCode).toBe('claude mcp add --scope user club-post-maker -- node "C:/Users/김 철수/club post maker/bin/mcp.mjs"');
    expect(JSON.parse(s.desktopConfig)).toEqual({
      mcpServers: { 'club-post-maker': { command: 'node', args: ['C:/Users/김 철수/club post maker/bin/mcp.mjs'] } },
    });
    expect(s.desktopConfig).not.toContain('\\');
  });

  test('the name matches the README registration and the tool root holds the MCP launcher', () => {
    const readme = fs.readFileSync(path.join(TOOL_ROOT, 'README.md'), 'utf8');
    expect(readme).toContain(`claude mcp add --scope user ${MCP_NAME} -- node "`);
    expect(readme).toContain(`"${MCP_NAME}": { "command": "node"`);
    expect(fs.existsSync(path.join(TOOL_ROOT, 'bin', 'mcp.mjs'))).toBe(true);
  });

  test('GET /api/claude/setup gives this PC\'s registration lines', async () => {
    const app = await buildApp();
    apps.push(app);
    const res = await app.inject({ url: '/api/claude/setup' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual(claudeSetup(TOOL_ROOT, process.execPath));
    expect(fs.existsSync(res.json().mcpPath)).toBe(true);
  });
});
