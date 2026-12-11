import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// 화면 소스는 src/web, 결과는 dist/web(서버가 이 폴더를 내보낸다).
// 개발 서버(npx vite)는 /api를 로컬 도구 서버로 넘긴다.
// changeOrigin: false — 브라우저가 보낸 Host(예: 127.0.0.1:5173)를 그대로 넘긴다. 도구 서버는 Origin이
// http://<Host>와 같아야 받아 주므로, 이렇게 두면 개발 서버의 포트가 바뀌어도 따로 설정할 것이 없다.
// Host를 바꿔 넘기는 다른 방식으로 띄우면 개발 서버 주소를 CLUB_POST_MAKER_DEV_ORIGINS에 적는다(README).
export default defineConfig({
  plugins: [react()],
  build: { outDir: 'dist/web', emptyOutDir: true },
  server: {
    host: '127.0.0.1',
    proxy: { '/api': { target: 'http://127.0.0.1:4300', changeOrigin: false } },
  },
});
