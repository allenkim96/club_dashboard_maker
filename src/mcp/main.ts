// 표준 출력은 MCP 프로토콜만 쓴다. 어떤 console.log도 프로토콜을 깨지 않게 맨 먼저 표준 오류로 돌린다.
// import 문은 위로 끌어올려져 먼저 실행되므로, 바꾼 뒤에 동적으로 불러온다.
console.log = console.error;
console.info = console.error;

const { StdioServerTransport } = await import('@modelcontextprotocol/server/stdio');
const { openBrowser } = await import('../server/browser');
const { toolGetter } = await import('./connect');
const { createMcpServer } = await import('./server');

// 시작할 때 도구를 찾거나 켜지 않는다. 첫 도구 부름 때 한다.
const t = toolGetter();
const server = createMcpServer({ tool: t.get, forget: t.forget, openBrowser });
await server.connect(new StdioServerTransport());

export {};
