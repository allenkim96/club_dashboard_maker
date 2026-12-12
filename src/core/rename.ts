import fs from 'node:fs/promises';

/** Windows에서 다른 프로그램(백신, 색인, 드라이브 동기화)이 방금 쓴 파일을 잠깐 잡고 있을 때 나는 오류. */
const BUSY_CODES = new Set(['EPERM', 'EBUSY', 'EACCES']);
const RETRIES = 5;

/** 이름을 바꾼다. 잠깐 잡혀 있어 실패하면 조금씩 더 기다리며 다섯 번까지 다시 한다. 다른 오류는 바로 던진다. */
export async function renameWithRetry(from: string, to: string): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try {
      await fs.rename(from, to);
      return;
    } catch (e) {
      if (attempt >= RETRIES || !BUSY_CODES.has((e as NodeJS.ErrnoException).code ?? '')) throw e;
      await new Promise((r) => setTimeout(r, 20 * (attempt + 1)));
    }
  }
}
