import { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { registerAssetTools, type ToolResult } from './assetTools';
import { ToolError, type ToolClient } from './client';
import { draftPostPrompt, INSTRUCTIONS } from './guide';
import { registerStoryTools } from './storyTools';
import { registerTemplateTools } from './templateTools';

export type McpDeps = { tool(): Promise<ToolClient>; forget(): void; openBrowser(url: string): void };

export const UNEXPECTED = '예상하지 못한 오류가 났습니다. 다시 시도해 주세요.';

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
  registerStoryTools(server, { tool: deps.tool, guard });
  registerTemplateTools(server, { tool: deps.tool, guard });

  server.registerPrompt('draft_post', {
    title: '등록 초안 만들기',
    description: '활동 폴더의 사진·영상을 살펴보고 동호회 게시판 등록 초안을 만듭니다.',
    argsSchema: z.object({
      folder: z.string().describe('활동 폴더의 이름이나 경로'),
      note: z.string().optional().describe('덧붙일 말: 간 사람, 날씨, 분위기 등'),
    }),
  }, ({ folder, note }) => ({
    messages: [{ role: 'user', content: { type: 'text', text: draftPostPrompt(folder, note) } }],
  }));
  return server;
}
