// MCP가 도구를 켤 때 실행하는 파일. 저장소 폴더 어디서 불려도 된다.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { register } from 'tsx/esm/api';

register();

const root = fileURLToPath(new URL('../', import.meta.url));
if (!fs.existsSync(new URL('../dist/web/index.html', import.meta.url))) {
  // 화면이 아직 빌드되지 않았다. 창에 진행이 보이도록 이어받는다.
  spawnSync(process.execPath, ['node_modules/vite/bin/vite.js', 'build'], { cwd: root, stdio: 'inherit' });
}

const { start } = await import('../src/server/main.ts');
await start();
