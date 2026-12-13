import fs from 'node:fs/promises';
import path from 'node:path';
import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { buildApp } from '../../src/server/app';
import { ToolClient } from '../../src/mcp/client';
import { createMcpServer } from '../../src/mcp/server';
import { makeClub, openFolderId } from './fixtures';
import { makeVideo } from './video';

/** 임시 폴더, 4300번대가 아닌 임의 포트의 도구 서버, 그 둘에 이은 MCP 클라이언트. */
export async function connectMcp(opts: { forget?: () => void; client?: (base: string) => ToolClient } = {}) {
  const club = await makeClub({
    photos: [
      { name: 'a.jpg', width: 4000, height: 3000, color: '#33aa77', takenAt: new Date(2026, 4, 24, 10, 0, 0) },
      { name: 'b.jpg', width: 3000, height: 4000, color: '#aa7733', takenAt: new Date(2026, 4, 24, 10, 2, 0) },
    ],
  });
  const folderDir = club.roots.activityDir;
  // 하위 폴더, 한글·공백, 대문자 확장자가 섞인 자료 이름을 쓴다.
  await fs.mkdir(path.join(folderDir, '티샷 사진'));
  await fs.rename(path.join(folderDir, 'a.jpg'), path.join(folderDir, '티샷 사진', 'IMG 0001.JPG'));
  await fs.rename(path.join(folderDir, 'b.jpg'), path.join(folderDir, '티샷 사진', 'IMG 0002.JPG'));
  await makeVideo(folderDir, { name: '스윙 영상.mp4', width: 320, height: 180, frames: 60, draw: (i) => ({ shift: { dx: i * 5, dy: 0 } }) });

  const app = await buildApp();
  await app.listen({ host: '127.0.0.1', port: 0 });
  const base = `http://127.0.0.1:${(app.server.address() as { port: number }).port}`;
  const folder = await openFolderId(folderDir);
  const opened: string[] = [];
  const server = createMcpServer({ tool: async () => (opts.client ? opts.client(base) : new ToolClient(base)), forget: () => opts.forget?.(), openBrowser: (u) => { opened.push(u); } });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test', version: '0.0.0' });
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  return {
    client, app, base, folder, folderDir, opened,
    async close() {
      await client.close();
      await server.close();
      await app.close();
      await club.cleanup();
    },
  };
}
