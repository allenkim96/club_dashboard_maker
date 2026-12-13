// MCP가 도구를 켤 때 실행하는 파일. 저장소 폴더 어디서 불려도 된다.
import { fileURLToPath } from 'node:url';
import { register } from 'tsx/esm/api';

register();

const root = fileURLToPath(new URL('../', import.meta.url));
// 켜진 도구가 없을 때만, 화면이 없거나 코드보다 낡았으면 다시 빌드한다(src/server/webBuild.ts).
const { prepareWeb, WEB_BUILD_FAILED } = await import('../src/server/webBuild.ts');
if (!(await prepareWeb(root))) {
  // 화면 없이 서버를 띄우지 않는다.
  console.error(WEB_BUILD_FAILED);
  process.exit(1);
}

const { start } = await import('../src/server/main.ts');
await start();
