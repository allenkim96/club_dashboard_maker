import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    setupFiles: ['tests/helpers/setup.ts'],
    include: ['tests/**/*.test.{ts,tsx}'],
    // 무거운 파일(ffmpeg, Chrome, sharp)은 저마다 CPU를 모두 쓴다. 파일을 동시에 넷까지만 돌린다:
    // 기본(코어 수 - 1 = 15)으로 돌리면 몇 초짜리 검사가 서로를 기다리다 5초 제한을 넘는다. 전체 시간은 거의 같다
    // (가장 긴 파일 export.test.ts가 끝을 정한다). 같은 PC에서 다른 작업 폴더의 검사가 함께 돌아도 견딘다.
    maxWorkers: 4,
  },
});
