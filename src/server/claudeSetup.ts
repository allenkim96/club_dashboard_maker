import { fileURLToPath } from 'node:url';

/** Claude에 등록하는 이름. README의 등록 예와 같다. */
export const MCP_NAME = 'club-post-maker';

/** 이 도구가 놓인 저장소 폴더(src/server의 두 단계 위). Claude가 켜는 bin/mcp.mjs가 여기 있다. */
export const TOOL_ROOT = fileURLToPath(new URL('../../', import.meta.url));

/** 설정 화면의 "Claude와 연결"이 보여 줄 것: 이 PC의 경로가 채워진 등록 내용. */
export type ClaudeSetup = {
  /** Claude가 실행할 파일. Windows에서도 `/`로 적는다(Node가 그대로 읽고, JSON에서 `\`를 두 번 적을 일이 없다). */
  mcpPath: string;
  /** 이 도구를 돌리는 node의 경로. Claude 데스크톱이 node를 찾지 못할 때 대신 적는다. */
  nodePath: string;
  /** claude_desktop_config.json에 넣을 내용. */
  desktopConfig: string;
  /** Claude Code에서 한 번 실행할 명령. 경로에 공백이 있어도 되도록 따옴표로 감싸고, 어느 폴더에서 켜도 쓰이게 user 범위로 등록한다(기본은 그 폴더에서만). */
  claudeCode: string;
};

const slashes = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '');

export function claudeSetup(toolRoot: string, nodePath: string): ClaudeSetup {
  const mcpPath = `${slashes(toolRoot)}/bin/mcp.mjs`;
  return {
    mcpPath,
    nodePath: slashes(nodePath),
    desktopConfig: JSON.stringify({ mcpServers: { [MCP_NAME]: { command: 'node', args: [mcpPath] } } }, null, 2),
    claudeCode: `claude mcp add --scope user ${MCP_NAME} -- node "${mcpPath}"`,
  };
}
