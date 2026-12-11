import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// 테스트가 실제 홈 폴더를 건드리지 않도록 매번 새 임시 폴더(한글 + 공백)를 가리킨다.
process.env.CLUB_POST_MAKER_HOME = fs.mkdtempSync(path.join(os.tmpdir(), '동호회 홈 '));
