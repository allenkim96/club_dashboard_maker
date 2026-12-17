import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { afterEach, expect, it } from 'vitest';
import { LAYOUT_FIT, LAYOUT_NAMES, pickLayout } from '../../src/core/layout';
import { LAYOUT_KINDS } from '../../src/core/types';
import { blankSentence, placeholderSentence } from '../../src/core/placeholders';
import { NOT_CLAUDE_STEP, NOTHING_TO_UNDO, STALE_STORY } from '../../src/core/store';
import type { Story } from '../../src/core/types';
import { ToolClient } from '../../src/mcp/client';
import { draftPostPrompt, INSTRUCTIONS } from '../../src/mcp/guide';
import { AT_RULE, edited, previewTruncated } from '../../src/mcp/storyTools';
import { connectMcp } from '../helpers/mcp';

type Ctx = Awaited<ReturnType<typeof connectMcp>>;
const open: Ctx[] = [];
afterEach(async () => {
  while (open.length) await open.pop()!.close();
});
async function up(opts?: Parameters<typeof connectMcp>[0]): Promise<Ctx> {
  const c = await connectMcp(opts);
  open.push(c);
  return c;
}

type Content = Array<{ type: string; text?: string; data?: string }>;
async function call(c: Ctx, name: string, args: Record<string, unknown> = {}) {
  const r = await c.client.callTool({ name, arguments: args });
  const content = r.content as Content;
  return {
    isError: r.isError === true,
    text: content.filter((x) => x.type === 'text').map((x) => x.text).join('\n'),
    images: content.filter((x) => x.type === 'image').map((x) => Buffer.from(x.data!, 'base64')),
  };
}

const P1 = '티샷 사진/IMG 0001.JPG';
const P2 = '티샷 사진/IMG 0002.JPG';

const api = (c: Ctx, rest: string) => `${c.base}/api/activities/${c.folder}${rest}`;
const getStory = async (c: Ctx) => (await (await fetch(api(c, '/story'))).json()) as Story;
/** 화면에서 한 고침(사람의 명령). */
const human = (c: Ctx, cmd: object) =>
  fetch(api(c, '/commands'), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(cmd) });
const revIn = (text: string) => Number(/새 판\(rev\) (\d+)/.exec(text)![1]);
/** edit_story 답에서 n번째 명령이 만든 블록 id. */
const blockIn = (text: string, n: number) => new RegExp(`(?:^|\\n)${n}번째 명령 → 블록 (\\S+) `).exec(text)![1]!;
async function readRev(c: Ctx): Promise<number> {
  return Number(/^판\(rev\) (\d+) \//.exec((await call(c, 'read_story', { folder: c.folder })).text)![1]);
}

/** 글 + 사진 묶음 + 그 묶음의 안내 제목. */
const draft = (c: Ctx, rev: number) => ({
  folder: c.folder, label: '초안 만듦', rev, continue: false,
  commands: [
    { type: 'insertText', at: 0, text: '베르힐 영종에서 모였다.' },
    { type: 'insertPhotos', at: 1, photos: [P1, P2] },
    { type: 'setTitle', blockId: '#2', title: { text: '✍ 제목' } },
  ],
});

it('drafts, refines as one step and undoes it', async () => {
  const c = await up();
  const before = await getStory(c);
  const rev = await readRev(c);
  expect(rev).toBe(before.rev);

  const first = await call(c, 'edit_story', draft(c, rev));
  expect(first.isError).toBe(false);
  expect(first.text.split('\n')[0]).toBe(`고쳤습니다. 새 판(rev) ${rev + 1}`);
  expect(first.text).toContain('사진 ');
  expect(first.text).toMatch(/\n1번째 명령 → 블록 \S+ \(글\)/);
  expect(first.text).toMatch(/\n2번째 명령 → 블록 \S+ \(사진 묶음: 사진 \S+=티샷 사진\/IMG 0001\.JPG, \S+=티샷 사진\/IMG 0002\.JPG\)/);
  expect(first.text).not.toContain('3번째 명령'); // 블록을 만들지 않은 명령은 줄이 없다

  const second = await call(c, 'edit_story', {
    folder: c.folder, label: '첫 문단 다듬음', rev: rev + 1, continue: true,
    commands: [{ type: 'updateText', blockId: blockIn(first.text, 1), paragraphs: ['비 오다 갠 베르힐 영종.'] }],
  });
  expect(second.isError).toBe(false);
  expect(second.text).toBe(`고쳤습니다. 새 판(rev) ${rev + 2}`);
  expect((await getStory(c)).blocks[0]).toMatchObject({ type: 'text', paragraphs: ['비 오다 갠 베르힐 영종.'] });

  // 같은 시킴의 두 번은 작업 기록 한 줄이다.
  const history = (await (await fetch(api(c, '/history'))).json()) as { undo: Array<{ label: string }> };
  expect(history.undo.map((s) => s.label)).toEqual(['Claude: 첫 문단 다듬음']);

  const undone = await call(c, 'undo', { folder: c.folder });
  expect(undone.isError).toBe(false);
  expect(undone.text).toBe(`되돌렸습니다. 새 판(rev) ${rev + 3}`);
  const after = await getStory(c);
  expect(after.rev).toBe(rev + 3);
  expect({ ...after, rev: 0 }).toEqual({ ...before, rev: 0 });
});

it('an applied edit is not reported as failed when the follow-up read fails', async () => {
  let applied = false;
  const c = await up({
    client: (base) => new ToolClient(base, (url, init) => {
      const u = String(url);
      if (u.endsWith('/commands/batch')) applied = true;
      // 고친 뒤 이야기를 다시 읽는 GET만 실패시킨다.
      else if (applied && u.endsWith('/story') && (init?.method ?? 'GET') === 'GET') return Promise.resolve(new Response('boom', { status: 500 }));
      return fetch(url, init);
    }),
  });
  const rev = await readRev(c);
  const r = await call(c, 'edit_story', draft(c, rev));
  expect(r.isError, r.text).toBe(false);
  expect(r.text).toBe(edited(rev + 1));
  // 고침은 실제로 적용됐다.
  const story = await getStory(c);
  expect(story.rev).toBe(rev + 1);
  expect(story.blocks).toHaveLength(2);
});

it('reads the story as text', async () => {
  const c = await up();
  const empty = (await call(c, 'read_story', { folder: c.folder })).text.split('\n');
  const title = (await getStory(c)).title;
  expect(empty[0]).toBe(`판(rev) ${await readRev(c)} / 폭 ${(await getStory(c)).width}px / 제목: ${title}`);
  expect(empty[1]).toBe(AT_RULE);

  const first = await call(c, 'edit_story', draft(c, await readRev(c)));
  const photos = blockIn(first.text, 2);
  const item = /사진 (\S+)=티샷 사진\/IMG 0001\.JPG/.exec(first.text)![1]!;
  await call(c, 'edit_story', {
    folder: c.folder, label: '조 이름', rev: revIn(first.text), continue: true,
    commands: [
      { type: 'setTitle', blockId: photos, itemId: item, title: { text: '티샷' } },
      { type: 'addLabel', blockId: photos, itemId: item, label: { text: '1조: Allen', x: 0.5, y: 0.9 } },
    ],
  });
  const r = await call(c, 'read_story', { folder: c.folder });
  expect(r.isError).toBe(false);
  const lines = r.text.split('\n');
  expect(lines[0]).toBe(`판(rev) ${revIn(first.text) + 1} / 폭 ${(await getStory(c)).width}px / 제목: ${title}`);
  expect(lines[1]).toBe(AT_RULE);
  expect(r.text).toMatch(/\n\[0\] \S+ 글\n {2}문단: "베르힐 영종에서 모였다\."/);
  expect(r.text).toContain(`[1] ${photos} 사진 묶음 · 배치 auto · 묶음 제목: "✍ 제목"`);
  expect(r.text).toMatch(new RegExp(`\\n {2}사진 ${item}=티샷 사진/IMG 0001\\.JPG · 제목: "티샷"\\n {4}사진 위 글자 \\S+: "1조: Allen"`));
  expect(r.text).toMatch(/\n {2}사진 \S+=티샷 사진\/IMG 0002\.JPG(\n|$)/);

  // 자유 배치는 배치 이름 대신 "직접 놓음"
  await call(c, 'edit_story', {
    folder: c.folder, label: '자리', rev: await readRev(c), continue: false,
    commands: [{ type: 'setItemBox', blockId: photos, itemId: item, box: { x: 0, y: 0, w: 600, h: 450 } }],
  });
  expect((await call(c, 'read_story', { folder: c.folder })).text).toContain(`[1] ${photos} 사진 묶음 · 배치 직접 놓음`);
});

it('a human edit in between makes edit_story ask for a re-read', async () => {
  const c = await up();
  const first = await call(c, 'edit_story', draft(c, await readRev(c)));
  expect(first.isError).toBe(false);
  expect((await human(c, { type: 'insertText', at: 0, text: '사람이 쓴 글' })).status).toBe(200);
  const again = await call(c, 'edit_story', {
    folder: c.folder, label: '다듬음', rev: revIn(first.text), continue: true,
    commands: [{ type: 'insertText', at: 0, text: 'Claude가 쓴 글' }],
  });
  expect(again.isError).toBe(true);
  expect(again.text).toBe(STALE_STORY);
  // 아무것도 쓰지 않았다: 사람의 글은 남고 Claude의 글은 없다.
  const story = JSON.stringify(await getStory(c));
  expect(story).toContain('사람이 쓴 글');
  expect(story).not.toContain('Claude가 쓴 글');
});

it('undo refuses the human step', async () => {
  const c = await up();
  const none = await call(c, 'undo', { folder: c.folder });
  expect(none.isError).toBe(true);
  expect(none.text).toBe(NOTHING_TO_UNDO);
  await call(c, 'edit_story', draft(c, await readRev(c)));
  await human(c, { type: 'insertText', at: 0, text: '사람이 쓴 글' });
  const r = await call(c, 'undo', { folder: c.folder });
  expect(r.isError).toBe(true);
  expect(r.text).toBe(NOT_CLAUDE_STEP);
  expect(JSON.stringify(await getStory(c))).toContain('사람이 쓴 글');
});

it('previews at 800 wide', async () => {
  const c = await up();
  await call(c, 'edit_story', draft(c, await readRev(c)));
  const r = await call(c, 'preview_story', { folder: c.folder });
  expect(r.isError).toBe(false);
  expect(r.images.length).toBeGreaterThan(0);
  expect(r.text.split('\n')[0]).toBe(`${r.images.length}장`);
  for (const img of r.images) {
    const meta = await sharp(img).metadata();
    expect(meta.width).toBe(800);
    expect(meta.height).toBeLessThanOrEqual(1568);
  }
});

it('preview says what is missing and where it stopped', async () => {
  const bodies: unknown[] = [];
  const page = (await sharp({ create: { width: 800, height: 100, channels: 3, background: '#888888' } }).jpeg().toBuffer()).toString('base64');
  const c = await up({
    client: (base) => new ToolClient(base, (url, init) => {
      if (!String(url).endsWith('/preview')) return fetch(url, init);
      bodies.push(JSON.parse(String(init?.body)));
      return Promise.resolve(Response.json({ pages: [page, page], missing: ['IMG 0001.JPG', 'IMG 0002.JPG'], truncated: true }));
    }),
  });
  const r = await call(c, 'preview_story', { folder: c.folder, from: 2, to: 5 });
  expect(r.isError).toBe(false);
  expect(bodies).toEqual([{ from: 2, to: 5 }]);
  expect(r.images).toHaveLength(2);
  // 장 수 한도(8)가 아니라 실제로 보인 장 수를 말한다(바이트 한도에서 일찍 멈출 수 있다).
  expect(r.text).toBe(['2장', '회색 칸으로 남는 자료: IMG 0001.JPG, IMG 0002.JPG', previewTruncated(2)].join('\n'));
  expect(previewTruncated(2)).toBe('2장까지만 보였습니다. 블록 범위를 골라 나머지를 보세요.');
  expect(previewTruncated(8)).toBe('8장까지만 보였습니다. 블록 범위를 골라 나머지를 보세요.');
});

it('saves and lists placeholders', async () => {
  const c = await up();
  const first = await call(c, 'edit_story', draft(c, await readRev(c)));
  const r = await call(c, 'save_image', { folder: c.folder });
  expect(r.isError).toBe(false);
  expect(r.text).toContain('등록');
  expect(r.text).toContain(placeholderSentence(1));
  expect(r.text).toContain('\n2번째 블록 제목: ✍ 제목');
  // 저장한 파일 경로는 실제로 있는 PNG다.
  const saved = r.text.split('\n').filter((l) => l.endsWith('.png'));
  expect(saved.length).toBeGreaterThan(0);
  for (const f of saved) {
    expect(path.dirname(f)).toBe(path.join(c.folderDir, '등록'));
    await expect(fs.stat(f)).resolves.toBeTruthy();
  }
  // 저장은 판을 바꾸지 않으므로 저장 전에 받은 판으로 계속 고칠 수 있다(설계 8.4).
  const after = await call(c, 'edit_story', {
    folder: c.folder, label: '다듬음', rev: revIn(first.text), continue: true,
    commands: [{ type: 'insertText', at: 0, text: '저장 뒤' }],
  });
  expect(after.isError, after.text).toBe(false);
});

it('offers the draft_post prompt', async () => {
  const c = await up();
  const { prompts } = await c.client.listPrompts();
  const p = prompts.find((x) => x.name === 'draft_post');
  expect(p?.title).toBe('등록 초안 만들기');
  expect(p?.arguments?.map((a) => [a.name, a.required === true])).toEqual([['folder', true], ['note', false]]);

  const textOf = async (args: Record<string, string>) => {
    const got = await c.client.getPrompt({ name: 'draft_post', arguments: args });
    expect(got.messages).toHaveLength(1);
    expect(got.messages[0]!.role).toBe('user');
    return (got.messages[0]!.content as { type: string; text: string }).text;
  };
  const plain = await textOf({ folder: 'x' });
  expect(plain).toBe(draftPostPrompt('x'));
  expect(plain).toContain('x');
  expect(plain).toContain('list_assets');
  const noted = await textOf({ folder: '20260524 베르힐 영종 CC', note: '4명 갔고 비 오다 갰어' });
  expect(noted).toBe(draftPostPrompt('20260524 베르힐 영종 CC', '4명 갔고 비 오다 갰어'));
  expect(noted).toContain('20260524 베르힐 영종 CC');
  expect(noted).toContain('4명 갔고 비 오다 갰어');
  expect(plain).not.toContain('4명');
});

it('only the four looking tools return images', async () => {
  const c = await up();
  const { tools } = await c.client.listTools();
  const withImages = new Set<string>();
  const called: string[] = [];
  const longest: number[] = [];
  const run = async (name: string, args: Record<string, unknown>) => {
    const r = await call(c, name, args);
    expect(r.isError, `${name}: ${r.text}`).toBe(false);
    called.push(name);
    if (r.images.length > 0) withImages.add(name);
    for (const img of r.images) {
      const m = await sharp(img).metadata();
      longest.push(Math.max(m.width!, m.height!));
    }
    return r;
  };

  await run('list_folders', {});
  // 드라이브 목록(사용자의 실제 드라이브)을 읽지 않도록 임시 폴더를 준다.
  await run('browse_dirs', { path: path.dirname(c.folderDir) });
  await run('open_folder', { id: c.folder });
  await run('list_assets', { folder: c.folder });
  await run('look_at_photos', { folder: c.folder, items: [1, 2] });
  await run('look_at_photo', { folder: c.folder, item: 1 });
  await run('look_at_video', { folder: c.folder, item: '스윙 영상.mp4', frames: [0, 10, 20, 30] });
  const cuts = await run('make_cuts', { folder: c.folder, video: '스윙 영상.mp4', frames: [0, 10, 20, 30] });
  const seq = JSON.parse(cuts.text.slice(cuts.text.indexOf('{'))) as { video: string; cuts: Array<{ path: string; t: number }> };
  const before = await getStory(c);
  await run('edit_story', {
    ...draft(c, before.rev),
    commands: [
      ...draft(c, before.rev).commands,
      { type: 'insertSequence', at: 2, video: seq.video, cuts: seq.cuts },
      { type: 'setTitle', blockId: '#4', title: { text: '✍ 이름 : 한 줄 평을 적어 주세요' } },
    ],
  });
  const read = await run('read_story', { folder: c.folder });
  expect(read.text).toContain('연속 컷 · 영상 스윙 영상.mp4 · 제목: "✍ 이름 : 한 줄 평을 적어 주세요"');
  expect(read.text).toContain(`\n  컷 ${seq.cuts[0]!.path}@${seq.cuts[0]!.t}`);
  await run('list_templates', {});
  await run('preview_story', { folder: c.folder });
  await run('save_image', { folder: c.folder });
  await run('undo', { folder: c.folder });

  expect([...called].sort()).toEqual(tools.map((t) => t.name).sort());
  expect(called).toHaveLength(14);
  expect([...withImages].sort()).toEqual(['look_at_photo', 'look_at_photos', 'look_at_video', 'preview_story']);
  expect(Math.max(...longest)).toBeLessThanOrEqual(1568);
  // 열네 도구를 모두 부른다: Chrome(미리 보기·저장)과 ffmpeg(컷)이 함께 돌아 5초 기본 제한을 넘는다.
}, 60_000);

it('the instructions carry the fixed lines', async () => {
  const c = await up();
  const got = c.client.getInstructions();
  expect(got).toBe(INSTRUCTIONS);
  const fixed = [
    '연속 컷 제목에는 안내만 둔다: ✍ 이름 : 한 줄 평을 적어 주세요',
    '사용자에게서 새로 시킴을 받아 처음 고칠 때는 continue: false, 같은 시킴을 마무리하며 다시 고칠 때는 continue: true로 보낸다.',
    'edit_story에는 read_story나 앞선 edit_story가 알려 준 판(rev)을 함께 보낸다. 판이 달라 거절되면 read_story로 다시 읽고, 사람이 고친 것을 살려서 다시 보낸다.',
    '사용자가 준 말과 사진에서 본 것만 쓴다. 사실을 지어내지 않는다.',
    '회원 한 줄 평은 쓰지 않는다. 사용자가 시킬 때만 쓴다.',
    '꾸밈 글자(기울인 주황 글자: rotate -12, color #F2792B)는 사용자가 시킬 때만 쓴다.',
  ];
  for (const line of fixed) expect(got).toContain(line);
  // 설계 9절의 마디를 모두 담는다.
  for (const part of ['순서', '고르기', '놓기', '글', '연속 컷', '사진 위 글자', '하지 않는 것', '거절받았을 때']) {
    expect(got).toContain(`## ${part}\n`);
  }
  expect(INSTRUCTIONS.length).toBeLessThanOrEqual(4000);
});

it('the instructions do not stack a second draft and match the auto layout', () => {
  const step5 = INSTRUCTIONS.split('\n').find((l) => l.startsWith('5. '))!;
  expect(step5).toContain('블록이 없으면 초안 전체를 한 번의 edit_story(continue: false)로 넣는다');
  expect(step5).toContain('블록이 이미 있으면 새 초안을 위에 쌓지 말고, 있는 것을 고치거나 사용자에게 묻는다');
  // 다듬기는 시킨 것만 고친다: 초안을 넣는 5단계로 돌아가지 않는다.
  const polish = INSTRUCTIONS.split('\n').find((l) => l.startsWith('다듬어 달라는 말'))!;
  expect(polish).toContain('시킨 것만 고친 뒤(그 시킴의 첫 edit_story는 continue: false) 6~8을 한다');
  expect(polish).not.toContain('5~8');
  expect(draftPostPrompt('x')).toContain(step5);
  expect(INSTRUCTIONS).toContain('"시각 없음"인 자료는 파일 이름 순서나 사진에 보이는 장면으로');
  // 안내의 배치 줄은 배치 auto(pickLayout)가 실제로 고르는 것과 같다.
  const L = 4 / 3;
  const P = 3 / 4;
  expect(INSTRUCTIONS).toContain('  - 가로가 섞인 3장: 큰 사진 1장 + 아래 2장(가로 사진이 위로 간다)');
  expect([pickLayout([P, L, P]), pickLayout([L, L, L])]).toEqual(['bigTop', 'bigTop']);
  expect(INSTRUCTIONS).toContain('  - 세로 3~4장: 가로 한 줄');
  expect([pickLayout([P, P, P]), pickLayout([P, P, P, P])]).toEqual(['row', 'row']);
  expect(INSTRUCTIONS).toContain('  - 세로 2장: 좌우로');
  expect(pickLayout([P, P])).toBe('row');
});

const golf = async (c: Ctx) => call(c, 'edit_story', {
  folder: c.folder, label: '틀', rev: await readRev(c), continue: false,
  commands: [{ type: 'applyTemplate', at: 0, template: 'golf-round', members: ['Theo'] }],
});

it('read_story shows a blank place in one line', async () => {
  const c = await up();
  const r = await golf(c);
  expect(r.isError, r.text).toBe(false);
  const read = (await call(c, 'read_story', { folder: c.folder })).text;
  expect(read).toMatch(/\n\[\d+\] \S+ 빈 자리 · (사진 · .+|연속 컷) · 안내 "/);
});

it('save_image reports blanks that are left out', async () => {
  const c = await up();
  await golf(c);
  const story = await getStory(c);
  const blanks = story.blocks.filter((b) => b.type === 'blank');
  expect(blanks.length).toBeGreaterThan(0);
  const r = await call(c, 'save_image', { folder: c.folder });
  expect(r.isError, r.text).toBe(false);
  expect(r.text).toContain(blankSentence(blanks.length));
  for (const b of blanks) if (b.type === 'blank') expect(r.text).toContain(`: ${b.hint}`);
});

it('save_image names a blank with an empty hint the way the screen does (설계 6.6, 6.7)', async () => {
  const c = await up();
  // 사용자 틀의 사진 자리처럼 안내가 빈 자리. 저장할 글이 하나는 있어야 저장된다.
  const res = await human(c, {
    type: 'applyTemplate', at: 0, members: [],
    blocks: [
      { type: 'text', paragraphs: ['저장될 글'] },
      { type: 'blank', want: 'photos', layout: 'grid3', hint: '' },
      { type: 'blank', want: 'sequence', hint: '' },
    ],
  });
  expect(res.status).toBe(200);
  const r = await call(c, 'save_image', { folder: c.folder });
  expect(r.isError, r.text).toBe(false);
  const lines = r.text.split('\n');
  expect(lines.slice(lines.indexOf(blankSentence(2)))).toEqual([blankSentence(2), '2번째 블록: 3열 격자', '3번째 블록: 연속 컷']);
  expect(lines.filter((l) => l.endsWith(': '))).toEqual([]);
}, 60_000);

it('the guide has the template flow and all layouts with fits', () => {
  for (const k of LAYOUT_KINDS) if (k !== 'auto') {
    expect(INSTRUCTIONS).toContain(`${k} ${LAYOUT_NAMES[k]}(${LAYOUT_FIT[k].min === LAYOUT_FIT[k].max ? LAYOUT_FIT[k].min : `${LAYOUT_FIT[k].min}~${LAYOUT_FIT[k].max}`}장)`);
  }
  for (const w of ['list_templates', 'applyTemplate', 'fillBlank', '12장까지', '사진으로 얼굴을 짐작해 정하지 않는다']) expect(INSTRUCTIONS).toContain(w);
});

it('read_story lists text boxes after the photo lines and the guide mentions notes and width', async () => {
  const c = await up();
  const first = await call(c, 'edit_story', draft(c, await readRev(c)));
  const photos = blockIn(first.text, 2);
  const added = await call(c, 'edit_story', {
    folder: c.folder, label: '글 상자', rev: revIn(first.text), continue: true,
    commands: [{ type: 'addNote', blockId: photos, note: { text: '첫 줄\n둘째 줄' } }],
  });
  expect(added.isError, added.text).toBe(false);
  const story = await getStory(c);
  const block = story.blocks[1]!;
  if (block.type !== 'photos') throw new Error('photos expected');
  const { id: noteId, box } = block.notes![0]!;
  const r = await call(c, 'read_story', { folder: c.folder });
  expect(r.text).toMatch(new RegExp(`/ 폭 ${story.width}px / 제목: `));
  // Claude가 글 상자를 옮기고 고칠 수 있게 자리·크기·글씨도 보인다(최종 검토)
  const line = `  글 상자 ${noteId}: "첫 줄\\n둘째 줄" · 자리 ${box.x},${box.y} 크기 ${box.w}×${box.h} · 글자 30px 검정 왼쪽`;
  expect(r.text.split('\n')).toContain(line);
  expect(r.text).toContain(`IMG 0002.JPG\n${line}`);

  const styled = await call(c, 'edit_story', {
    folder: c.folder, label: '글 상자 글씨', rev: revIn(added.text), continue: true,
    commands: [{ type: 'updateNote', blockId: photos, noteId, patch: { size: 44, color: '#123456', align: 'center' } }],
  });
  expect(styled.isError, styled.text).toBe(false);
  const after = (await getStory(c)).blocks[1]!;
  if (after.type !== 'photos') throw new Error('photos expected');
  const b2 = after.notes![0]!.box;
  const again = await call(c, 'read_story', { folder: c.folder });
  expect(again.text.split('\n')).toContain(`  글 상자 ${noteId}: "첫 줄\\n둘째 줄" · 자리 ${b2.x},${b2.y} 크기 ${b2.w}×${b2.h} · 글자 44px #123456 가운데`);
  expect(INSTRUCTIONS).toContain('사진 옆 빈 곳의 설명은 글 상자로 둔다(addNote, box를 빼면 빈 곳을 찾아 놓는다). 묶음 위·아래의 긴 글은 글 블록(insertText).');
  expect(INSTRUCTIONS).toContain('폭은 바꾸지 않는다. 사용자가 원할 때만 setWidth(600~2000).');
});
