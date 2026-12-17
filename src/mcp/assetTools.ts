import sharp from 'sharp';
import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/server';
import { assetKey, storyRefs } from '../core/assetIndex';
import type { Folder } from '../core/folders';
import type { AssetInfo } from '../core/library';
import { framesAround } from '../core/motion';
import type { Story } from '../core/types';
import type { VideoSheet } from '../core/video';
import type { ToolClient } from './client';
import { assetLine, OPEN_ONE, resolveItem, unknownFolderId } from './format';

/** 도구 처리기가 돌려주는 글·이미지 묶음. */
export type ToolResult = { content: Array<{ type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string }>; isError?: boolean };
type Handler<A> = (args: A) => Promise<ToolResult>;

export type AssetToolDeps = {
  tool(): Promise<ToolClient>;
  openBrowser(url: string): void;
  /** 처리기를 감싸 ToolError를 isError 결과로 바꾼다. */
  guard<A>(fn: Handler<A>): Handler<A>;
};

export const text = (t: string): ToolResult => ({ content: [{ type: 'text', text: t }] });
const withImage = (t: string, jpeg: Buffer): ToolResult => ({
  content: [{ type: 'image', data: jpeg.toString('base64'), mimeType: 'image/jpeg' }, { type: 'text', text: t }],
});
const enc = encodeURIComponent;

const Item = z.union([z.number().int().min(1), z.string().min(1)]).describe('list_assets의 번호 또는 자료 경로');
export const FolderId = z.string().min(1).describe('폴더 id(list_folders나 open_folder가 알려 준다)');

export function registerAssetTools(server: McpServer, deps: AssetToolDeps): void {
  // 번호로 자료를 가리킬 때 쓰려고 폴더별 마지막 자료 목록을 기억한다.
  const listings = new Map<string, AssetInfo[]>();
  const pathOf = (folder: string, item: number | string) => resolveItem(item, listings.get(folder));

  server.registerTool('list_folders', {
    description: '최근에 연 활동 폴더를 보여 줍니다. query가 있으면 이름이나 경로에 그 글이 든 폴더만 보입니다.',
    inputSchema: z.object({ query: z.string().optional() }),
  }, deps.guard(async ({ query }) => {
    const all = await (await deps.tool()).get<Folder[]>('/api/folders');
    const q = query?.toLowerCase();
    const shown = q ? all.filter((f) => f.name.toLowerCase().includes(q) || f.path.toLowerCase().includes(q)) : all;
    if (shown.length === 0) return text('폴더가 없습니다');
    return text(shown.map((f) => `${f.id} · ${f.name} · ${f.path}${f.exists ? '' : ' (없음)'}`).join('\n'));
  }));

  server.registerTool('browse_dirs', {
    description: '컴퓨터의 폴더를 둘러봅니다. path를 빼면 드라이브 목록이 나옵니다. 지금 경로, 위 폴더, 하위 폴더 이름을 알려 줍니다.',
    inputSchema: z.object({ path: z.string().optional() }),
  }, deps.guard(async ({ path }) => {
    const r = await (await deps.tool()).get<{ path: string; parent: string | null; dirs: string[] }>(`/api/dirs?path=${enc(path ?? '')}`);
    return text([`지금 경로: ${r.path || '(드라이브 목록)'}`, `위 폴더: ${r.parent === null ? '없음' : r.parent || '(드라이브 목록)'}`, `하위 폴더: ${r.dirs.join(', ') || '없음'}`].join('\n'));
  }));

  server.registerTool('open_folder', {
    description: '활동 폴더를 엽니다. path나 id 중 정확히 하나를 주세요. 편집 화면이 열려 있지 않으면 브라우저로 엽니다.',
    inputSchema: z.object({ path: z.string().optional(), id: z.string().optional() }),
  }, deps.guard(async ({ path, id }) => {
    if ((path === undefined) === (id === undefined)) return { ...text(OPEN_ONE), isError: true };
    const tool = await deps.tool();
    let wanted = path;
    if (id !== undefined) {
      const found = (await tool.get<Folder[]>('/api/folders')).find((f) => f.id === id);
      if (!found) return { ...text(unknownFolderId(id)), isError: true };
      wanted = found.path;
    }
    const folder = await tool.post<Folder>('/api/folders', { path: wanted });
    const { count } = await tool.get<{ count: number }>(`/api/activities/${folder.id}/watchers`);
    if (count === 0) deps.openBrowser(`${tool.base}/#/${folder.id}`);
    return text(`폴더를 열었습니다: ${folder.name} (id ${folder.id})\n${count === 0 ? '편집 화면을 열었습니다' : '편집 화면이 이미 열려 있습니다'}`);
  }));

  server.registerTool('list_assets', {
    description: '폴더의 사진·영상·컷·움짤·짤을 번호를 붙여 나열하고 회원 이름을 알려 줍니다. 다른 도구의 번호는 이 목록의 순번입니다.',
    inputSchema: z.object({ folder: FolderId }),
  }, deps.guard(async ({ folder }) => {
    const tool = await deps.tool();
    const base = `/api/activities/${enc(folder)}`;
    const assets = await tool.get<AssetInfo[]>(`${base}/assets`);
    const story = await tool.get<Story>(`${base}/story`);
    const { club } = await tool.get<{ club: { members: string[] } }>('/api/config');
    listings.set(folder, assets);
    // 이야기가 다른 이름(aliases)으로 가리켜도 같은 자료로 본다.
    const used = new Set(storyRefs(story).map(assetKey));
    const lines = assets.map((a, i) => assetLine(i + 1, a, [a.ref, ...a.aliases].some((r) => used.has(assetKey(r)))));
    lines.push(`회원: ${club.members.length ? club.members.join(', ') : '없음'}`);
    return text(lines.join('\n'));
  }));

  server.registerTool('look_at_photos', {
    description: '사진 1~12장을 한 장의 모아 보기 그림(칸 384px, 4열)으로 봅니다. 그림 속 칸 번호는 글의 `번호 = 경로`와 같습니다.',
    inputSchema: z.object({ folder: FolderId, items: z.array(Item).min(1).max(12) }),
  }, deps.guard(async ({ folder, items }) => {
    const photos = items.map((i) => pathOf(folder, i));
    const jpeg = await (await deps.tool()).image(`/api/activities/${enc(folder)}/contact-sheet`, { photos });
    return withImage(photos.map((p, i) => `${i + 1} = ${p}`).join('\n'), jpeg);
  }));

  server.registerTool('look_at_photo', {
    description: '사진 한 장을 크게(긴 변 1024px 이하) 봅니다.',
    inputSchema: z.object({ folder: FolderId, item: Item }),
  }, deps.guard(async ({ folder, item }) => {
    const p = pathOf(folder, item);
    const src = await (await deps.tool()).image(`/api/activities/${enc(folder)}/image?root=activity&path=${enc(p)}&size=1600`);
    const { data, info } = await sharp(src).resize({ width: 1024, height: 1024, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 80 }).toBuffer({ resolveWithObject: true });
    return withImage(`${p} · ${info.width}×${info.height}`, data);
  }));

  server.registerTool('look_at_video', {
    description: '영상의 프레임을 모아 보기 그림으로 봅니다. frames(1~12개, 30fps 프레임 번호)를 빼면 도구가 고른 움직임 후보 프레임과 그 앞뒤를 12장까지 보여 줍니다.',
    inputSchema: z.object({ folder: FolderId, item: Item, frames: z.array(z.number().int().min(0)).min(1).max(12).optional() }),
  }, deps.guard(async ({ folder, item, frames }) => {
    const p = pathOf(folder, item);
    const tool = await deps.tool();
    const base = `/api/activities/${enc(folder)}`;
    const sheet = await tool.get<VideoSheet>(`${base}/video/sheet?path=${enc(p)}`);
    const picked = frames ?? framesAround(sheet.candidates, sheet.frameCount, sheet.fps);
    const jpeg = await tool.image(`${base}/contact-sheet`, { video: p, frames: picked });
    const lines = [`영상 길이 ${sheet.duration.toFixed(1)}초(${sheet.frameCount}프레임)`];
    picked.forEach((f, i) => lines.push(`${i + 1} = 프레임 ${f} (${(f / sheet.fps).toFixed(2)}초${sheet.candidates.includes(f) ? ', 도구 후보' : ''})`));
    return withImage(lines.join('\n'), jpeg);
  }));

  server.registerTool('make_cuts', {
    description: '영상에서 고른 프레임 4~6개를 컷 사진으로 만듭니다. 돌려주는 video와 cuts를 edit_story에 그대로 넣으세요.',
    inputSchema: z.object({ folder: FolderId, video: Item, frames: z.array(z.number().int().min(0)).min(4).max(6) }),
  }, deps.guard(async ({ folder, video, frames }) => {
    const p = pathOf(folder, video);
    const made = await (await deps.tool()).post<Array<{ src: { path: string }; t: number }>>(`/api/activities/${enc(folder)}/video/cuts`, { path: p, frames });
    const out = { video: p, cuts: made.map((c) => ({ path: c.src.path, t: c.t })) };
    return text(`컷 ${made.length}개를 만들었습니다. edit_story에 그대로 넣으세요.\n${JSON.stringify(out, null, 2)}`);
  }));
}
