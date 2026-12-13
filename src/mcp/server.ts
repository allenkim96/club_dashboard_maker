import { McpServer } from '@modelcontextprotocol/server';
import { registerAssetTools, type ToolResult } from './assetTools';
import { ToolError, type ToolClient } from './client';

export type McpDeps = { tool(): Promise<ToolClient>; forget(): void; openBrowser(url: string): void };

// Task 10이 채운다.
const INSTRUCTIONS = '';

export function createMcpServer(deps: McpDeps): McpServer {
  const server = new McpServer({ name: 'club-post-maker', version: '0.1.0' }, { instructions: INSTRUCTIONS });
  // ToolError와 번호 해석 오류는 Claude가 읽는 isError 결과가 된다. 도구가 사라졌으면 다음 부름에서 다시 찾는다.
  const guard = <A>(fn: (args: A) => Promise<ToolResult>) => async (args: A): Promise<ToolResult> => {
    try {
      return await fn(args);
    } catch (e) {
      if (e instanceof ToolError) {
        if (e.gone) deps.forget();
        return { content: [{ type: 'text', text: e.message }], isError: true };
      }
      if (e instanceof Error && /[가-힣]/.test(e.message)) return { content: [{ type: 'text', text: e.message }], isError: true };
      throw e;
    }
  };
  registerAssetTools(server, { tool: deps.tool, openBrowser: deps.openBrowser, guard });
  return server;
}
