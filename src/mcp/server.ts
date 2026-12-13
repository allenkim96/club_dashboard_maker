import { McpServer } from '@modelcontextprotocol/server';
import { registerAssetTools, type ToolResult } from './assetTools';
import { ToolError, type ToolClient } from './client';

export type McpDeps = { tool(): Promise<ToolClient>; forget(): void; openBrowser(url: string): void };

export const UNEXPECTED = '예상하지 못한 오류가 났습니다. 다시 시도해 주세요.';

// Task 10이 채운다.
const INSTRUCTIONS = '';

export function createMcpServer(deps: McpDeps): McpServer {
  const server = new McpServer({ name: 'club-post-maker', version: '0.1.0' }, { instructions: INSTRUCTIONS });
  // ToolError(일부러 한 거절 포함)는 Claude가 읽는 isError 결과가 되고, 그 밖의 오류는 UNEXPECTED로 바뀐다. 도구가 사라졌으면 다음 부름에서 다시 찾는다.
  const guard = <A>(fn: (args: A) => Promise<ToolResult>) => async (args: A): Promise<ToolResult> => {
    try {
      return await fn(args);
    } catch (e) {
      if (e instanceof ToolError) {
        if (e.gone) deps.forget();
        return { content: [{ type: 'text', text: e.message }], isError: true };
      }
      // 표준 출력은 MCP 전용이므로 원인은 표준 오류로만 남긴다.
      console.error(e);
      return { content: [{ type: 'text', text: UNEXPECTED }], isError: true };
    }
  };
  registerAssetTools(server, { tool: deps.tool, openBrowser: deps.openBrowser, guard });
  return server;
}
