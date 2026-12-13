import fs from 'node:fs/promises';
import { expect, it } from 'vitest';

/** README의 "Claude와 함께 쓰기" 절. */
async function claudeSection(): Promise<string> {
  const readme = (await fs.readFile(new URL('../../README.md', import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
  const start = readme.indexOf('## Claude와 함께 쓰기\n');
  expect(start).toBeGreaterThanOrEqual(0);
  const end = readme.indexOf('\n## ', start + 1);
  return readme.slice(start, end === -1 ? undefined : end);
}

it('the registration examples survive ordinary Windows paths', async () => {
  const section = await claudeSection();
  expect(section).toContain('`npm install`을 한 번 실행한 뒤');

  // 데스크톱 앱의 예는 그대로 붙여 넣어도 올바른 JSON이고, 경로는 `/`로 적는다.
  const json = /```json\n(.+?)\n```/s.exec(section)![1]!;
  const config = JSON.parse(json) as { mcpServers: Record<string, { command: string; args: string[] }> };
  const entry = config.mcpServers['club-post-maker']!;
  expect(entry.command).toBe('node');
  expect(entry.args).toHaveLength(1);
  expect(entry.args[0]).toMatch(/^[A-Z]:\/.+\/bin\/mcp\.mjs$/);
  expect(entry.args[0]).not.toContain('\\');
  // `\`를 보여 주는 곳은 JSON 안에서 두 번씩 적어야 한다고 말한다.
  expect(section).toContain('`\\`를 모두 두 번씩 적어야 합니다');

  // Claude Code 줄은 공백이 있는 경로도 한 인자로 넘기도록 따옴표로 감싼다.
  expect(section).toMatch(/\nclaude mcp add --scope user club-post-maker -- node "[A-Z]:\/[^"\\]+\/bin\/mcp\.mjs"\n/);
});
