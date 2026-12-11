import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FastifyInstance } from 'fastify';
import { pruneVideoCache } from '../core/video';
import { buildApp } from './app';

/** 이 PC 안에서만 듣는다. 4300이 쓰이는 중이면 4320까지 다음 번호를 쓴다. */
export const LISTEN = { host: '127.0.0.1', port: 4300, lastPort: 4320 } as const;

export async function listenOnFreePort(app: FastifyInstance, host: string, first: number, last: number): Promise<number> {
  for (let port = first; port <= last; port++) {
    try {
      await app.listen({ host, port });
      return port;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EADDRINUSE' || port === last) throw e;
    }
  }
  throw new Error('사용할 수 있는 포트가 없습니다');
}

function openBrowser(url: string): void {
  const [cmd, args]: [string, string[]] = process.platform === 'win32'
    ? ['rundll32', ['url.dll,FileProtocolHandler', url]]
    : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  const child = spawn(cmd, args, { detached: true, stdio: 'ignore' });
  child.on('error', () => undefined);
  child.unref();
}

export async function start(): Promise<void> {
  const webRoot = fileURLToPath(new URL('../../dist/web', import.meta.url));
  // 오래 쓰지 않은 영상 캐시를 지운다. 실패해도, 오래 걸려도 시작은 기다리지 않는다.
  void pruneVideoCache().catch(() => undefined);
  const app = await buildApp({ webRoot: fs.existsSync(path.join(webRoot, 'index.html')) ? webRoot : undefined });
  const port = await listenOnFreePort(app, LISTEN.host, LISTEN.port, LISTEN.lastPort);
  const url = `http://${LISTEN.host}:${port}`;
  console.log(`동호회 글 만들기가 준비되었습니다: ${url}`);
  console.log('끝내려면 이 창에서 Ctrl+C를 누르세요.');
  if (process.env.CLUB_POST_MAKER_NO_OPEN !== '1') openBrowser(url);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  start().catch((e) => {
    console.error('시작하지 못했습니다:', e instanceof Error ? e.message : e);
    process.exit(1);
  });
}
