import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { BatchError, runBatch, type BatchCommand } from '../../src/core/batch';
import { CommandError } from '../../src/core/commands';
import { RefusedError } from '../../src/core/errors';
import { toolDir, type Roots } from '../../src/core/paths';
import {
  CLAUDE_PREFIX, LABEL_MAX, NOT_CLAUDE_STEP, NOTHING_TO_UNDO, STALE_STORY, StoryStore,
} from '../../src/core/store';
import type { Story } from '../../src/core/types';
import { makeClub } from '../helpers/fixtures';

let roots: Roots;
let cleanup: () => Promise<void>;
let clock: number;
let store: StoryStore;
const now = () => new Date(clock);
const tick = (ms = 1000) => { clock += ms; };

const insertText = (text: string, at = 0): BatchCommand => ({ type: 'insertText', at, text });
/** 글 명령만 쓰므로 자료 표는 비어도 된다. */
const run = (cmds: BatchCommand[]) => (cur: Story) => runBatch(cur, cmds, new Map(), randomUUID);
/** 화면에서 한 고침. */
const human = (text: string) => store.apply({ type: 'insertText', at: 0, text });
/** 지금 판으로 보내는 Claude의 묶음. 이름이 곧 넣는 글이다. */
const batch = async (label: string, cont: boolean) =>
  store.applyBatch({ label, rev: (await store.load()).rev, continue: cont }, run([insertText(label)]));
const labels = async () => (await store.history()).undo.map((s) => s.label);
const texts = (s: Story) => s.blocks.map((b) => (b.type === 'text' ? b.paragraphs[0] : b.type));

/** 거절을 받아 온다. 풀리면 시험이 실패한다. */
async function refusal(p: Promise<unknown>): Promise<RefusedError> {
  const e = await p.then(() => null, (x: unknown) => x);
  expect(e).toBeInstanceOf(RefusedError);
  return e as RefusedError;
}

beforeEach(async () => {
  ({ roots, cleanup } = await makeClub());
  clock = new Date(2026, 11, 13, 14, 0, 0).getTime();
  store = new StoryStore(roots, { now });
});
afterEach(async () => { await cleanup(); });

it('keeps the plan values', () => {
  expect(CLAUDE_PREFIX).toBe('Claude: ');
  expect(LABEL_MAX).toBe(40);
  expect(STALE_STORY).toBe('그사이 화면에서 이야기가 바뀌었습니다. read_story로 다시 읽고 고쳐 주세요.');
  expect(NOT_CLAUDE_STEP).toBe('가장 최근 고침은 화면에서 한 것입니다. 되돌리려면 화면에서 Ctrl+Z를 눌러 주세요.');
  expect(NOTHING_TO_UNDO).toBe('되돌릴 단계가 없습니다.');
});

it('a batch is one step named Claude: <label>', async () => {
  const before = await store.load();
  const r = await store.applyBatch({ label: '초안 만듦', rev: before.rev, continue: false }, run([insertText('가'), insertText('나', 1)]));
  expect(texts(r.story)).toEqual(['가', '나']);
  expect(r.story.rev).toBe(before.rev + 1);
  expect(r.created).toEqual([[r.story.blocks[0]!.id], [r.story.blocks[1]!.id]]);
  expect(await store.load()).toEqual(r.story);
  const h = await store.history();
  expect(h.undo).toEqual([{ label: 'Claude: 초안 만듦', at: now().toISOString() }]);
  expect(h.redo).toEqual([]);
  expect((await store.undo())!.blocks).toEqual(before.blocks);
});

it('continue merges into the previous Claude step', async () => {
  const before = await store.load();
  const a = await store.applyBatch({ label: 'A', rev: before.rev, continue: false }, run([insertText('가')]));
  tick(5000);
  const b = await store.applyBatch({ label: 'B', rev: a.story.rev, continue: true }, run([insertText('나', 1)]));
  expect(texts(b.story)).toEqual(['가', '나']);
  expect(b.story.rev).toBe(a.story.rev + 1);
  // 이름과 시각은 새 묶음의 것이다
  expect((await store.history()).undo).toEqual([{ label: 'Claude: B', at: now().toISOString() }]);
  const undone = (await store.undo())!;
  expect(undone.blocks).toEqual(before.blocks); // 한 번에 A 전으로
  expect(await store.undo()).toBeNull();
});

it('continue after a human edit makes a new step', async () => {
  await batch('A', false);
  await human('사람');
  const [humanLabel] = await labels();
  await batch('B', true);
  expect(await labels()).toEqual(['Claude: B', humanLabel, 'Claude: A']);
  expect(texts((await store.undo())!)).toEqual(['사람', 'A']); // B만 되돌아간다
});

it('continue:false always makes a new step', async () => {
  await batch('A', false);
  await batch('B', false);
  expect(await labels()).toEqual(['Claude: B', 'Claude: A']);
});

it('continue with no history makes a new step', async () => {
  const before = await store.load();
  await batch('A', true);
  expect(await labels()).toEqual(['Claude: A']);
  expect((await store.undoClaude()).blocks).toEqual(before.blocks);
});

it('a stale rev is refused and nothing is written', async () => {
  const rev = (await store.load()).rev;
  await human('가');
  const story = await store.load();
  const history = await store.history();
  const versions = await store.versions();
  const cmds = vi.fn(run([insertText('나')]));
  const e = await refusal(store.applyBatch({ label: 'A', rev, continue: false }, cmds));
  expect([e.status, e.message]).toEqual([409, STALE_STORY]);
  expect(cmds).not.toHaveBeenCalled();
  expect(await store.load()).toEqual(story);
  expect(await store.history()).toEqual(history);
  expect(await store.versions()).toEqual(versions);
});

it('a batch waits for an edit queued before it and is refused by its rev', async () => {
  await human('가');
  const rev = (await store.load()).rev;
  const [h, b] = await Promise.allSettled([
    human('사람'),
    store.applyBatch({ label: 'A', rev, continue: false }, run([insertText('나')])),
  ]);
  expect(h.status).toBe('fulfilled');
  expect(b.status).toBe('rejected');
  expect((b as PromiseRejectedResult).reason).toMatchObject({ status: 409, message: STALE_STORY });
  expect(texts(await store.load())).toEqual(['사람', '가']);
});

it('saving an export does not make the rev stale', async () => {
  await human('가');
  const rev = (await store.load()).rev;
  await store.recordExport('a.png');
  const r = await store.applyBatch({ label: 'A', rev, continue: false }, run([insertText('나')]));
  expect(r.story.rev).toBe(rev + 1);
  expect(r.story.exports).toEqual(['a.png']);
  expect((await store.load()).exports).toEqual(['a.png']);
});

it('a claude version is kept before a new step only', async () => {
  await human('가'); // 블록 있는 문서. 빈 문서는 버전으로 남기지 않는다
  expect(await store.versions()).toEqual([]);
  tick();
  await batch('A', false);
  let list = await store.versions();
  expect(list).toHaveLength(1);
  expect(list[0]).toMatchObject({ reason: 'claude', at: now().toISOString(), blocks: 1 });
  tick();
  await batch('B', true); // 합칠 때는 남기지 않는다
  expect(await store.versions()).toEqual(list);
  tick();
  await batch('C', false); // 새 단계는 다시 남긴다
  list = await store.versions();
  expect(list.map((v) => [v.reason, v.blocks])).toEqual([['claude', 3], ['claude', 1]]);
});

it('a failing run writes nothing', async () => {
  await human('가');
  const story = await store.load();
  const history = await store.history();
  const versions = await store.versions();
  const fail = () => { throw new CommandError('x'); };
  await expect(store.applyBatch({ label: 'A', rev: story.rev, continue: false }, fail)).rejects.toThrow(CommandError);
  // 앞 명령이 된 뒤 뒤 명령이 거절되어도 마찬가지다
  const broken = run([insertText('나'), { type: 'updateText', blockId: '#9', paragraphs: ['다'] }]);
  await expect(store.applyBatch({ label: 'A', rev: story.rev, continue: false }, broken)).rejects.toMatchObject({ index: 2 });
  await expect(store.applyBatch({ label: 'A', rev: story.rev, continue: false }, broken)).rejects.toThrow(BatchError);
  expect(await store.load()).toEqual(story);
  expect(await store.history()).toEqual(history);
  expect(await store.versions()).toEqual(versions);
});

it('undoClaude refuses a human step', async () => {
  await batch('A', false);
  await human('사람');
  const story = await store.load();
  const history = await store.history();
  const e = await refusal(store.undoClaude());
  expect([e.status, e.message]).toEqual([409, NOT_CLAUDE_STEP]);
  expect(await store.load()).toEqual(story);
  expect(await store.history()).toEqual(history);
});

it('undoClaude undoes a Claude step', async () => {
  const before = await store.load();
  await batch('A', false);
  const undone = await store.undoClaude();
  expect(undone.blocks).toEqual(before.blocks);
  expect(await store.load()).toEqual(undone);
  const h = await store.history();
  expect(h.undo).toEqual([]);
  expect(h.redo[0]!.label).toBe('Claude: A');
});

it('undo then redo keeps the Claude owner', async () => {
  const before = await store.load();
  await batch('A', false);
  await store.undo();
  await store.redo();
  await batch('B', true); // 사람의 되돌리기·다시 하기가 끼었으니 합치지 않고 새 단계다
  expect(await labels()).toEqual(['Claude: B', 'Claude: A']);
  expect(texts(await store.undoClaude())).toEqual(['A']);
  expect((await store.undoClaude()).blocks).toEqual(before.blocks); // 다시 한 A도 Claude의 단계다
});

it('continue after a human undo of a Claude step does not merge into the older Claude step', async () => {
  await batch('A', false);
  const b = await batch('B', false);
  await store.undo(); // 사람이 화면에서 B를 되돌린다
  // Claude는 B의 판으로 보냈다가 거절되고, 다시 읽어 continue로 보낸다
  const stale = await refusal(store.applyBatch({ label: 'C', rev: b.story.rev, continue: true }, run([insertText('C')])));
  expect([stale.status, stale.message]).toEqual([409, STALE_STORY]);
  await batch('C', true);
  expect(await labels()).toEqual(['Claude: C', 'Claude: A']);
  expect(texts((await store.undo())!)).toEqual(['A']); // C만 되돌아가고 A는 남는다
});

it('continue after undoClaude makes a new step', async () => {
  await batch('A', false);
  await batch('B', false);
  await store.undoClaude();
  await batch('C', true);
  expect(await labels()).toEqual(['Claude: C', 'Claude: A']);
});

it('an export between two Claude batches still lets continue merge', async () => {
  const before = await store.load();
  const a = await batch('A', false);
  await store.recordExport('a.png');
  const b = await store.applyBatch({ label: 'B', rev: a.story.rev, continue: true }, run([insertText('B')]));
  expect(b.story.exports).toEqual(['a.png']);
  expect(await labels()).toEqual(['Claude: B']);
  expect((await store.undo())!.blocks).toEqual(before.blocks);
});

it('a history file without the Claude rev still reads and does not merge', async () => {
  await batch('A', false);
  const file = path.join(toolDir(roots.activityDir), 'story.history.json');
  const { claudeRev, ...old } = JSON.parse(await fs.readFile(file, 'utf8'));
  expect(claudeRev).toBe((await store.load()).rev);
  await fs.writeFile(file, JSON.stringify(old), 'utf8'); // 이 값이 없던 때의 기록 파일
  await batch('B', true);
  expect(await labels()).toEqual(['Claude: B', 'Claude: A']);
});

it('the Claude owner survives a fresh store on the same folder', async () => {
  await batch('A', false);
  const other = new StoryStore(roots, { now });
  await expect(other.undoClaude()).resolves.toMatchObject({ blocks: [] });
});

it('undoClaude with no steps is refused', async () => {
  const e = await refusal(store.undoClaude());
  expect([e.status, e.message]).toEqual([409, NOTHING_TO_UNDO]);
});

it('a long label is cut to 40 characters', async () => {
  const name = async (label: string) => {
    await store.applyBatch({ label, rev: (await store.load()).rev, continue: false }, run([insertText('가')]));
    return (await labels())[0];
  };
  expect(await name('ㄱ'.repeat(50))).toBe('Claude: ' + 'ㄱ'.repeat(40));
  expect(await name('😀'.repeat(50))).toBe('Claude: ' + '😀'.repeat(40)); // 글자 수는 코드 포인트로 센다
  expect(await name('  초안 만듦  ')).toBe('Claude: 초안 만듦');
  expect(await name('   ')).toBe('Claude: 고침');
});
