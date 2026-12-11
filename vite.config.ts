import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// 화면 소스는 src/web, 결과는 dist/web(서버가 이 폴더를 내보낸다).
// 개발 서버(npx vite)는 /api를 로컬 도구 서버로 넘긴다.
export default defineConfig({
  plugins: [react()],
  build: { outDir: 'dist/web', emptyOutDir: true },
  server: {
    host: '127.0.0.1',
    proxy: { '/api': { target: 'http://127.0.0.1:4300' } },
  },
});
