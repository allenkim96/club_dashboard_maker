import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll } from 'vitest';

// 테스트가 실제 홈 폴더를 건드리지 않도록 매번 새 임시 폴더(한글 + 공백)를 가리킨다.
// 이 파일은 테스트 파일마다 실행된다: 그 파일의 테스트가 모두 끝나면 폴더를 지운다.
const home = fs.mkdtempSync(path.join(os.tmpdir(), '동호회 홈 '));
process.env.CLUB_POST_MAKER_HOME = home;

afterAll(() => {
  fs.rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});
