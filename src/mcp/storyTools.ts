import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/server';
import { BATCH_LIMIT, BatchCommandSchema } from '../core/batch';
import { LAYOUT_NAMES } from '../core/layout';
import { NOTE_COLORS } from '../core/notes';
import { isFree } from '../core/place';
import { blankLine, blankSentence, placeholderSentence, type Blank, type Placeholder } from '../core/placeholders';
import { PREVIEW } from '../core/sheet';
import type { Block, Note, Overlay, Story } from '../core/types';
import { FolderId, text, type AssetToolDeps, type ToolResult } from './assetTools';

export type StoryToolDeps = Pick<AssetToolDeps, 'tool' | 'guard'>;

/** read_story의 둘째 줄: at과 블록 번호를 어떻게 세는지. */
export const AT_RULE = '블록 번호는 0부터다. at=n은 n번 블록 바로 앞, 블록 수와 같으면 맨 끝이다.';
/** 미리보기가 다 보이지 못했을 때. 장 수 한도나 바이트 한도에 걸리므로 실제로 보인 장 수를 쓴다. */
export const previewTruncated = (shown: number): string => `${shown}장까지만 보였습니다. 블록 범위를 골라 나머지를 보세요.`;
export const edited = (rev: number): string => `고쳤습니다. 새 판(rev) ${rev}`;
export const undone = (rev: number): string => `되돌렸습니다. 새 판(rev) ${rev}`;

/** 화면의 저장 창(ExportDialog)의 기본값과 같다. */
const SAVE = { format: 'png', maxHeight: 10000 } as const;

const KIND: Record<Block['type'], string> = { text: '글', photos: '사진 묶음', sequence: '연속 컷', gif: '움짤', logo: '로고', blank: '빈 자리' };
const enc = encodeURIComponent;
// 글은 줄바꿈과 앞뒤 공백이 보이게 따옴표로 감싼다.
const quote = (s: string) => JSON.stringify(s);
const titled = (label: string, t: Overlay | undefined) => (t ? ` · ${label}: ${quote(t.text)}` : '');

/** 글 상자 한 줄: Claude가 옮기고 고칠 수 있게 자리·크기(묶음 안 px)와 글씨를 함께 보인다. 색은 화면의 이름(검정·흰색·주황), 그 밖은 값. */
function noteLine(n: Note): string {
  const color = NOTE_COLORS.find((c) => c.value === n.color.toUpperCase())?.name ?? n.color;
  const { x, y, w, h } = n.box;
  return `  글 상자 ${n.id}: ${quote(n.text)} · 자리 ${x},${y} 크기 ${w}×${h} · 글자 ${n.size}px ${color} ${n.align === 'center' ? '가운데' : '왼쪽'}`;
}

/** 블록 하나를 read_story의 줄들로 쓴다. 첫 줄은 `[i] id 종류`. */
function blockLines(b: Block, i: number): string[] {
  const head = `[${i}] ${b.id} ${KIND[b.type]}`;
  switch (b.type) {
    case 'text':
      return [head, ...b.paragraphs.map((p) => `  문단: ${quote(p)}`)];
    case 'photos':
      return [
        `${head} · 배치 ${isFree(b) ? '직접 놓음' : b.layout}${titled('묶음 제목', b.title)}`,
        ...b.items.flatMap((it) => [
          `  사진 ${it.id}=${it.src.path}${titled('제목', it.title)}`,
          ...it.labels.map((l) => `    사진 위 글자 ${l.id}: ${quote(l.text)}`),
        ]),
        ...(b.notes ?? []).map(noteLine),
      ];
    case 'sequence':
      return [`${head} · 영상 ${b.video.path}${titled('제목', b.title)}`, ...b.cuts.map((c) => `  컷 ${c.src.path}@${c.t}`)];
    case 'gif':
      return [`${head} · 영상 ${b.video.path} · 프레임 ${b.from}~${b.to}`];
    case 'logo':
      return [head];
    case 'blank':
      return [`${head} · ${b.want === 'photos' ? `사진 · ${LAYOUT_NAMES[b.layout]}` : '연속 컷'} · 안내 ${quote(b.hint)}${titled('제목', b.title)}`];
  }
}

export function storyText(story: Story): string {
  return [
    `판(rev) ${story.rev} / 폭 ${story.width}px / 제목: ${story.title}`,
    AT_RULE,
    `블록 ${story.blocks.length}개`,
    ...story.blocks.flatMap(blockLines),
  ].join('\n');
}

/** edit_story가 만든 블록 한 줄: `${i}번째 명령 → 블록 id (종류[: 사진 itemId=경로, …])`. */
function createdLine(index: number, id: string, story: Story): string {
  const b = story.blocks.find((x) => x.id === id);
  if (!b) return `${index}번째 명령 → 블록 ${id} (지금은 없음)`;
  const photos = b.type === 'photos' ? `: 사진 ${b.items.map((it) => `${it.id}=${it.src.path}`).join(', ')}` : '';
  return `${index}번째 명령 → 블록 ${id} (${KIND[b.type]}${photos})`;
}

type Prepared = { token: string; missing: string[]; missingGifs: string[]; placeholders: Placeholder[]; blanks: Blank[] };
type Committed = { files: string[]; stale: string[] };
type Preview = { pages: string[]; missing: string[]; truncated: boolean };

export function registerStoryTools(server: McpServer, deps: StoryToolDeps): void {
  const base = (folder: string) => `/api/activities/${enc(folder)}`;

  server.registerTool('read_story', {
    description: '지금 이야기를 글로 읽습니다: 판(rev), 제목, 블록 번호와 id, 종류, 문단, 사진 itemId와 경로, 배치, 제목, 사진 위 글자, 연속 컷. edit_story에 보낼 판(rev)을 여기서 얻습니다.',
    inputSchema: z.object({ folder: FolderId }),
  }, deps.guard(async ({ folder }) => text(storyText(await (await deps.tool()).get<Story>(`${base(folder)}/story`)))));

  server.registerTool('edit_story', {
    description: [
      `이야기를 고칩니다. 명령 1~${BATCH_LIMIT}개를 차례로 적용해 작업 기록 한 단계로 남깁니다. 하나라도 거절되면 아무것도 바뀌지 않고, 몇 번째 명령이 왜 거절됐는지 알려 줍니다.`,
      'at은 앞 명령까지 적용된 문서의 블록 번호입니다(0부터, 블록 수와 같으면 맨 끝).',
      '블록 id 자리에 "#n"을 쓰면 이 묶음의 n번째 명령이 만든 블록입니다(그 명령이 블록을 정확히 하나 만들었을 때만).',
      '사진·영상·컷은 폴더 기준 경로로 씁니다. 사진 하나(itemId)를 가리키는 명령은 답에서 itemId를 받은 뒤 다음 edit_story로 보내세요.',
      'applyTemplate(at, template 틀 id, members 참석자 이름 목록)은 list_templates의 틀로 뼈대를 깔고, fillBlank(blockId, photos·video·cuts)는 빈 자리를 사진이나 연속 컷으로 채웁니다.',
      '답: 새 판(rev)과 명령마다 새로 생긴 블록 id, 사진 묶음이면 사진의 itemId=경로.',
    ].join(' '),
    inputSchema: z.object({
      folder: FolderId,
      label: z.string().describe('작업 기록에 보일 짧은 이름(40자까지). 예: 초안 만듦, 단체 사진 크게'),
      rev: z.number().int().min(0).describe('read_story나 앞선 edit_story·undo가 알려 준 판(rev). 그사이 화면에서 고쳤으면 거절됩니다.'),
      continue: z.boolean().describe('사용자의 새 시킴을 처음 고칠 때 false, 같은 시킴을 마무리하며 다시 고칠 때 true(앞 단계에 합쳐져 되돌리기 한 번에 함께 돌아갑니다)'),
      commands: z.array(BatchCommandSchema).min(1).max(BATCH_LIMIT),
    }),
  }, deps.guard(async ({ folder, ...body }) => {
    const tool = await deps.tool();
    const { rev, created } = await tool.post<{ rev: number; created: string[][] }>(`${base(folder)}/commands/batch`, body);
    const lines = [edited(rev)];
    if (created.some((ids) => ids.length > 0)) {
      let story: Story;
      try {
        story = await tool.get<Story>(`${base(folder)}/story`);
      } catch {
        // 고침은 이미 적용됐다. 거절처럼 보이지 않게 새 판 줄만 돌려준다(블록 id는 read_story로 읽을 수 있다).
        return text(lines.join('\n'));
      }
      created.forEach((ids, k) => { for (const id of ids) lines.push(createdLine(k + 1, id, story)); });
    }
    return text(lines.join('\n'));
  }));

  server.registerTool('preview_story', {
    description: `지금 이야기를 저장할 때와 같은 그림으로 줄여 봅니다(폭 ${PREVIEW.width}px, 한 장 높이 ${PREVIEW.pageHeight}px 이하, ${PREVIEW.maxPages}장까지, 그림이 크면 더 적게). from·to(블록 번호, 0부터, 둘 다 포함)로 범위를 고를 수 있습니다.`,
    inputSchema: z.object({ folder: FolderId, from: z.number().int().min(0).optional(), to: z.number().int().min(0).optional() }),
  }, deps.guard(async ({ folder, from, to }) => {
    const r = await (await deps.tool()).post<Preview>(`${base(folder)}/preview`, { from, to });
    const lines = [`${r.pages.length}장`];
    if (r.missing.length > 0) lines.push(`회색 칸으로 남는 자료: ${r.missing.join(', ')}`);
    if (r.truncated) lines.push(previewTruncated(r.pages.length));
    const result: ToolResult = { content: r.pages.map((data) => ({ type: 'image' as const, data, mimeType: 'image/jpeg' })) };
    result.content.push({ type: 'text', text: lines.join('\n') });
    return result;
  }));

  server.registerTool('undo', {
    description: 'Claude가 한 가장 최근 단계(edit_story 한 번, 또는 continue로 합쳐진 여러 번)를 되돌립니다. 가장 최근 고침이 화면에서 한 것이면 거절합니다.',
    inputSchema: z.object({ folder: FolderId }),
  }, deps.guard(async ({ folder }) => {
    const { rev } = await (await deps.tool()).post<{ rev: number }>(`${base(folder)}/claude/undo`);
    return text(undone(rev));
  }));

  server.registerTool('save_image', {
    description: '이야기를 긴 이미지(PNG, 한 파일 높이 10000px까지)로 활동 폴더의 등록 폴더에 저장합니다. 화면의 저장과 같습니다. 사용자가 저장하라고 할 때만 부르세요. 저장한 파일 경로, 아직 채우지 않은 ✍ 안내, 채우지 않아 빠진 빈 자리를 알려 줍니다.',
    inputSchema: z.object({ folder: FolderId }),
  }, deps.guard(async ({ folder }) => {
    const tool = await deps.tool();
    const plan = await tool.post<Prepared>(`${base(folder)}/export/prepare`, {});
    const saved = await tool.post<Committed>(`${base(folder)}/export/commit`, { token: plan.token, ...SAVE });
    const lines = ['저장했습니다:', ...saved.files];
    if (saved.stale.length > 0) lines.push(`예전에 저장한 파일이 폴더에 남아 있습니다: ${saved.stale.join(', ')}. 올릴 때 섞이지 않게 하세요.`);
    if (plan.missing.length > 0) lines.push(`회색 칸으로 저장된 자료: ${plan.missing.join(', ')}`);
    if (plan.missingGifs.length > 0) lines.push(`읽지 못해 저장하지 않은 움짤: ${plan.missingGifs.join(', ')}`);
    if (plan.placeholders.length > 0) {
      lines.push(placeholderSentence(plan.placeholders.length), ...plan.placeholders.map((p) => `${p.where}: ${p.text}`));
    }
    if (plan.blanks.length > 0) lines.push(blankSentence(plan.blanks.length), ...plan.blanks.map(blankLine)); // 저장 창과 같은 줄
    return text(lines.join('\n'));
  }));
}
