// Claude가 stdio로 띄우는 MCP 시작 파일. 저장소 폴더 어디서 불려도 된다.
import { register } from 'tsx/esm/api';

register();

await import('../src/mcp/main.ts');
