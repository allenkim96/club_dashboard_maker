// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, test, vi } from 'vitest';
import type { Command } from '../../src/core/commands';
import type { AssetInfo } from '../../src/core/library';
import type { AssetRef, Story } from '../../src/core/types';
import { assetKey, type RenderCtx } from '../../src/render/StoryView';
import { Editor } from '../../src/web/App';
import { api, ApiError } from '../../src/web/api';
import { DRAG_TYPE } from '../../src/web/AssetPane';
import { StoryPane, type Selection } from '../../src/web/StoryPane';

const ACTIVITY = '20260524 베르힐 영종 CC';
const ref = (p: string): AssetRef => ({ root: 'activity', path: p });
const photo = (name: string, w: number, h: number, takenAt: number | null): AssetInfo => ({
  ref: ref(name), aliases: [], kind: 'photo', name, bytes: 10, width: w, height: h, takenAt, topLuma: 0.5,
});
const assets = [photo('사진 1.jpg', 1600, 1200, 1000), photo('사진 2.jpg', 900, 1600, 2000), photo('사진 3.jpg', 1200, 1200, null)];

const story = (rev: number, firstText = '첫 문단'): Story => ({
  version: 1, rev, title: ACTIVITY, width: 1200, exports: [],
  blocks: [
    { id: 't1', type: 'text', paragraphs: [firstText] },
    {
      id: 'p1', type: 'photos', layout: 'auto',
      items: [
        { id: 'i1', src: ref('사진 1.jpg'), focus: { x: 0.5, y: 0.5 }, labels: [] },
        { id: 'i2', src: ref('사진 2.jpg'), focus: { x: 0.5, y: 0.5 }, labels: [] },
      ],
    },
  ],
});

const ctx: RenderCtx = {
  assets: new Map(assets.map((a) => [assetKey(a.ref), a])),
  urlFor: (r) => `/img/${encodeURIComponent(r.path)}`,
  logoUrl: null,
};

function carrying(refs: AssetRef[]) {
  const data = JSON.stringify(refs);
  return { getData: (t: string) => (t === DRAG_TYPE ? data : ''), types: [DRAG_TYPE], dropEffect: 'none', effectAllowed: 'copy' };
}

function renderPane(selected: Selection = null) {
  const run = vi.fn(async (_cmd: Command) => {});
  const onSelect = vi.fn();
  const view = render(<StoryPane story={story(3)} ctx={ctx} selected={selected} onSelect={onSelect} run={run} />);
  return { run, onSelect, ...view };
}

const slot = (i: number) => document.querySelector(`[data-slot-index="${i}"]`) as HTMLElement;

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('StoryPane', () => {
  test('dropping assets on a slot runs insertPhotos at that index with takenAt and aspect from assets', () => {
    const { run } = renderPane();
    // 자료 목록에 없는 사진은 뺀다.
    fireEvent.drop(slot(1), { dataTransfer: carrying([ref('사진 2.jpg'), ref('없는 사진.jpg'), ref('사진 3.jpg')]) });
    expect(run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledWith({
      type: 'insertPhotos',
      at: 1,
      photos: [
        { src: ref('사진 2.jpg'), takenAt: 2000, aspect: 900 / 1600 },
        { src: ref('사진 3.jpg'), takenAt: null, aspect: 1 },
      ],
    });
    // 맨 아래 자리는 마지막 블록 다음이다.
    fireEvent.drop(slot(2), { dataTransfer: carrying([ref('사진 1.jpg')]) });
    expect(run).toHaveBeenLastCalledWith({
      type: 'insertPhotos', at: 2, photos: [{ src: ref('사진 1.jpg'), takenAt: 1000, aspect: 1600 / 1200 }],
    });
  });

  test('dropping on a photos block runs addPhotosToBlock', () => {
    const { run } = renderPane();
    const figure = document.querySelector('figure[data-item-id="i2"]') as HTMLElement;
    fireEvent.drop(figure, { dataTransfer: carrying([ref('사진 3.jpg')]) });
    expect(run).toHaveBeenCalledWith({
      type: 'addPhotosToBlock', blockId: 'p1', photos: [{ src: ref('사진 3.jpg'), takenAt: null, aspect: 1 }],
    });
  });

  test('typing in a slot and pressing Ctrl+Enter runs insertText', async () => {
    const user = userEvent.setup();
    const { run } = renderPane();
    await user.click(screen.getAllByRole('button', { name: /여기에 넣기/ })[1]!);
    const field = screen.getByRole('textbox');
    expect(document.activeElement).toBe(field);
    await user.type(field, '첫 줄{Enter}이어지는 줄{Enter}{Enter}둘째 문단');
    expect(run).not.toHaveBeenCalled(); // Enter는 줄을 바꿀 뿐이다
    await user.keyboard('{Control>}{Enter}{/Control}');
    expect(run).toHaveBeenCalledWith({ type: 'insertText', at: 1, text: '첫 줄\n이어지는 줄\n\n둘째 문단' });
    expect(screen.queryByRole('textbox')).toBeNull();

    // 빈 글은 아무것도 넣지 않고, Escape는 취소한다.
    await user.click(screen.getAllByRole('button', { name: /여기에 넣기/ })[0]!);
    await user.keyboard('{Control>}{Enter}{/Control}');
    await user.click(screen.getAllByRole('button', { name: /여기에 넣기/ })[0]!);
    await user.type(screen.getByRole('textbox'), '버릴 글');
    await user.keyboard('{Escape}');
    expect(run).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  test('double-clicking a text block edits it in place and runs updateText; emptied runs removeBlock', async () => {
    const user = userEvent.setup();
    const { run } = renderPane();
    const section = document.querySelector('section[data-block-id="t1"]') as HTMLElement;
    await user.dblClick(section);
    const field = screen.getByRole('textbox') as HTMLTextAreaElement;
    expect(field.value).toBe('첫 문단');
    await user.type(field, '{Enter}{Enter}새 문단');
    await user.keyboard('{Control>}{Enter}{/Control}');
    expect(run).toHaveBeenCalledWith({ type: 'updateText', blockId: 't1', paragraphs: ['첫 문단', '새 문단'] });

    await user.dblClick(section);
    await user.clear(screen.getByRole('textbox'));
    await user.keyboard('{Control>}{Enter}{/Control}');
    expect(run).toHaveBeenLastCalledWith({ type: 'removeBlock', blockId: 't1' });
  });

  test('Delete on selected block runs removeBlock; on selected photo runs removePhoto', async () => {
    const user = userEvent.setup();
    const { run, rerender } = renderPane({ blockId: 't1' });
    await user.keyboard('{Delete}');
    expect(run).toHaveBeenLastCalledWith({ type: 'removeBlock', blockId: 't1' });

    rerender(<StoryPane story={story(3)} ctx={ctx} selected={{ blockId: 'p1', itemId: 'i2' }} onSelect={vi.fn()} run={run} />);
    await user.keyboard('{Delete}');
    expect(run).toHaveBeenLastCalledWith({ type: 'removePhoto', blockId: 'p1', itemId: 'i2' });
    expect(run).toHaveBeenCalledTimes(2);
  });

  test('clicking selects a photo or a text block; Escape clears; Alt+ArrowDown moves the block', async () => {
    const user = userEvent.setup();
    const { run, onSelect, rerender } = renderPane();
    await user.click(document.querySelector('figure[data-item-id="i1"]') as HTMLElement);
    expect(onSelect).toHaveBeenLastCalledWith({ blockId: 'p1', itemId: 'i1' });
    await user.click(document.querySelector('section[data-block-id="t1"]') as HTMLElement);
    expect(onSelect).toHaveBeenLastCalledWith({ blockId: 't1' });

    rerender(<StoryPane story={story(3)} ctx={ctx} selected={{ blockId: 't1' }} onSelect={onSelect} run={run} />);
    await user.keyboard('{Alt>}{ArrowDown}{/Alt}');
    expect(run).toHaveBeenLastCalledWith({ type: 'moveBlock', blockId: 't1', to: 1 });
    await user.keyboard('{Escape}');
    expect(onSelect).toHaveBeenLastCalledWith(null);
  });

  test('selected photos on the left can be placed in a slot from the keyboard', async () => {
    const user = userEvent.setup();
    const run = vi.fn(async (_cmd: Command) => {});
    render(<StoryPane story={story(3)} ctx={ctx} selected={null} onSelect={vi.fn()} run={run} pendingAssets={[ref('사진 1.jpg'), ref('사진 3.jpg')]} />);
    const place = screen.getAllByRole('button', { name: /고른 사진 2장 넣기/ });
    expect(place).toHaveLength(3); // 블록 앞 두 자리와 맨 아래
    place[0]!.focus();
    await user.keyboard('{Enter}');
    expect(run).toHaveBeenCalledWith({
      type: 'insertPhotos', at: 0,
      photos: [{ src: ref('사진 1.jpg'), takenAt: 1000, aspect: 1600 / 1200 }, { src: ref('사진 3.jpg'), takenAt: null, aspect: 1 }],
    });
  });

  test('between-block slots let clicks through unless focused, dragged over, or pointed at near the boundary', () => {
    // jsdom은 CSS를 읽지 않으므로 규칙을 직접 확인한다: 띠는 평소에 누르기를 받지 않는다.
    const css = readFileSync(path.resolve('src/web/app.css'), 'utf8');
    const rule = /\.slot-between\s*\{[^}]*\}/.exec(css)![0];
    expect(rule).toContain('pointer-events: none');
    expect(css).toMatch(/\.slot-between:focus-within[^{]*\{[^}]*pointer-events: auto/);

    renderPane();
    const box = document.querySelector('.paper-box') as HTMLElement;
    box.getBoundingClientRect = () => ({ left: 0, top: 0, right: 600, bottom: 600, width: 600, height: 600, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;
    expect(document.querySelector('.slot-between.is-near')).toBeNull();
    fireEvent.pointerMove(box, { clientX: 50, clientY: 6 }); // 경계(0)에서 6px
    expect(document.querySelector('.slot-between.is-near')).toBeTruthy();
    fireEvent.pointerMove(box, { clientX: 50, clientY: 300 });
    expect(document.querySelector('.slot-between.is-near')).toBeNull();
  });

  test('a failed command does not leave the settle record behind', async () => {
    vi.useFakeTimers();
    const animate = vi.fn();
    (HTMLElement.prototype as { animate?: unknown }).animate = animate;
    try {
      const run = vi.fn(async (_cmd: Command) => {}); // 실패: 문서가 바뀌지 않는다
      const { rerender } = render(<StoryPane story={story(3)} ctx={ctx} selected={null} onSelect={vi.fn()} run={run} />);
      fireEvent.drop(slot(0), { dataTransfer: carrying([ref('사진 1.jpg'), ref('사진 3.jpg')]) });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2000);
      });
      // 한참 뒤 다른 일(되돌리기 등)로 블록이 생겨도 움직이지 않는다.
      const later: Story = { ...story(4), blocks: [{ id: 'n1', type: 'text', paragraphs: ['새 글'] }, ...story(4).blocks] };
      rerender(<StoryPane story={later} ctx={ctx} selected={null} onSelect={vi.fn()} run={run} />);
      expect(animate).not.toHaveBeenCalled();

      // 성공하면(답이 바로 오면) 새 블록이 한 번 자리를 잡는다.
      fireEvent.drop(slot(0), { dataTransfer: carrying([ref('사진 1.jpg'), ref('사진 3.jpg')]) });
      const placed: Story = { ...later, rev: 5, blocks: [{ id: 'n2', type: 'text', paragraphs: ['또 새 글'] }, ...later.blocks] };
      rerender(<StoryPane story={placed} ctx={ctx} selected={null} onSelect={vi.fn()} run={run} />);
      expect(animate).toHaveBeenCalledTimes(1);
    } finally {
      delete (HTMLElement.prototype as { animate?: unknown }).animate;
      vi.useRealTimers();
    }
  });

  test('an empty story invites dropping or writing', async () => {
    const user = userEvent.setup();
    const run = vi.fn(async (_cmd: Command) => {});
    const empty: Story = { ...story(1), blocks: [] };
    render(<StoryPane story={empty} ctx={ctx} selected={null} onSelect={vi.fn()} run={run} />);
    await user.click(screen.getByText('왼쪽에서 사진을 끌어다 놓거나, 여기를 눌러 글을 쓰세요.'));
    await user.type(screen.getByRole('textbox'), '라운드 후기');
    await user.click(document.body); // 바깥을 누르면 넣는다
    expect(run).toHaveBeenCalledWith({ type: 'insertText', at: 0, text: '라운드 후기' });
  });
});

describe('Editor with useStory', () => {
  function stubApi(first: Story) {
    let onRev: (rev: number) => void = () => {};
    const stop = vi.fn();
    vi.spyOn(api, 'assets').mockResolvedValue(assets);
    const storyFn = vi.spyOn(api, 'story').mockResolvedValue(first);
    vi.spyOn(api, 'onEvents').mockImplementation((_a, _e, on) => {
      onRev = on.rev;
      return stop;
    });
    const command = vi.spyOn(api, 'command');
    const undo = vi.spyOn(api, 'undo').mockResolvedValue(null);
    const redo = vi.spyOn(api, 'redo').mockResolvedValue(null);
    const at = new Date().toISOString();
    vi.spyOn(api, 'history').mockResolvedValue({
      undo: [{ label: '글자 옮김', at }, { label: '글 고침', at }], redo: [],
    });
    const jump = vi.spyOn(api, 'jump').mockResolvedValue(first);
    return { storyFn, command, undo, redo, jump, fireRev: (r: number) => onRev(r) };
  }

  const renderEditor = () =>
    render(<Editor activity={ACTIVITY} onBack={vi.fn()} onOpenSetup={vi.fn()} />);

  test('Ctrl+Z calls undo, but not while a text field has focus', async () => {
    const user = userEvent.setup();
    const { undo, redo } = stubApi(story(3));
    renderEditor();
    await screen.findByText('첫 문단');
    await user.keyboard('{Control>}z{/Control}');
    expect(undo).toHaveBeenCalledTimes(1);
    expect(undo).toHaveBeenCalledWith(ACTIVITY);
    await user.keyboard('{Control>}y{/Control}');
    await user.keyboard('{Control>}{Shift>}z{/Shift}{/Control}');
    expect(redo).toHaveBeenCalledTimes(2);

    await user.click(screen.getAllByRole('button', { name: /여기에 넣기/ })[0]!);
    expect(document.activeElement?.tagName).toBe('TEXTAREA');
    await user.keyboard('{Control>}z{/Control}');
    expect(undo).toHaveBeenCalledTimes(1);
  });

  test('rev event from outside reloads the story', async () => {
    const { storyFn, fireRev } = stubApi(story(3));
    renderEditor();
    await screen.findByText('첫 문단');
    expect(storyFn).toHaveBeenCalledTimes(1);
    act(() => fireRev(3)); // 지금과 같은 rev: 다시 읽지 않는다
    expect(storyFn).toHaveBeenCalledTimes(1);
    storyFn.mockResolvedValue(story(5, 'Claude가 고친 글'));
    act(() => fireRev(5));
    await screen.findByText('Claude가 고친 글');
    expect(storyFn).toHaveBeenCalledTimes(2);
    expect(screen.queryByText('첫 문단')).toBeNull();
  });

  test('server error is shown and story stays', async () => {
    const user = userEvent.setup();
    const { command, storyFn, fireRev } = stubApi(story(3));
    command.mockRejectedValue(new ApiError(400, '블록을 찾을 수 없습니다'));
    renderEditor();
    await screen.findByText('첫 문단');
    await user.click(document.querySelector('section[data-block-id="t1"]') as HTMLElement);
    await user.keyboard('{Delete}');
    expect(command).toHaveBeenCalledWith(ACTIVITY, { type: 'removeBlock', blockId: 't1' });
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('블록을 찾을 수 없습니다');
    expect(screen.getByText('첫 문단')).toBeTruthy();

    // 처음 읽은 뒤의 다시 읽기가 실패해도 편집 화면은 그대로다.
    storyFn.mockRejectedValue(new ApiError(0, '서버에 연결할 수 없습니다. 도구가 실행 중인지 확인하세요.'));
    act(() => fireRev(9));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('서버에 연결할 수 없습니다'));
    expect(screen.getByText('첫 문단')).toBeTruthy();
    expect(document.querySelector('section[data-block-id="p1"]')).toBeTruthy();
  });

  test('placing the photos picked on the left clears that pick', async () => {
    const user = userEvent.setup();
    const { command } = stubApi(story(3));
    command.mockResolvedValue(story(4));
    renderEditor();
    await screen.findByText('첫 문단');
    const thumb = screen.getByRole('button', { name: '사진 3.jpg' });
    await user.click(thumb);
    expect(thumb.getAttribute('aria-pressed')).toBe('true');
    const place = screen.getAllByRole('button', { name: '고른 사진 1장 넣기' });
    await user.click(place[place.length - 1]!);
    expect(command).toHaveBeenCalledWith(ACTIVITY, {
      type: 'insertPhotos', at: 2, photos: [{ src: ref('사진 3.jpg'), takenAt: null, aspect: 1 }],
    });
    await waitFor(() => expect(thumb.getAttribute('aria-pressed')).toBe('false'));
    expect(screen.queryByRole('button', { name: /고른 사진/ })).toBeNull();

    // 끌어 놓아도 같다.
    await user.click(thumb);
    fireEvent.drop(slot(0), { dataTransfer: carrying([ref('사진 3.jpg')]) });
    await waitFor(() => expect(thumb.getAttribute('aria-pressed')).toBe('false'));
  });

  test('Delete and Escape act only when focus is in the story column', async () => {
    const user = userEvent.setup();
    const { command } = stubApi(story(3));
    command.mockResolvedValue(story(4));
    renderEditor();
    await screen.findByText('첫 문단');
    await user.click(document.querySelector('section[data-block-id="t1"]') as HTMLElement);
    expect(screen.getByRole('button', { name: '글 지우기' })).toBeTruthy();

    screen.getByRole('button', { name: '사진 3.jpg' }).focus(); // 자료 칸의 축소 사진
    await user.keyboard('{Delete}');
    await user.keyboard('{Escape}');
    await user.keyboard('{Alt>}{ArrowDown}{/Alt}');
    expect(command).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: '글 지우기' })).toBeTruthy(); // 아직 골라져 있다

    (document.activeElement as HTMLElement).blur();
    await user.keyboard('{Delete}');
    expect(command).toHaveBeenCalledWith(ACTIVITY, { type: 'removeBlock', blockId: 't1' });
  });

  test('the selection is dropped when its block disappears', async () => {
    const user = userEvent.setup();
    const { storyFn, fireRev } = stubApi(story(3));
    render(<Editor activity={ACTIVITY} members={['Theo']} onBack={vi.fn()} onOpenSetup={vi.fn()} />);
    await screen.findByText('첫 문단');
    await user.click(document.querySelector('figure[data-item-id="i2"]') as HTMLElement);
    await user.click(screen.getByRole('button', { name: '회원' }));
    expect(screen.getByRole('textbox', { name: '사진 제목' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Theo' })).toBeTruthy(); // 회원 이름이 도구 띠의 판에 온다

    const without: Story = { ...story(5), blocks: story(5).blocks.slice(0, 1) };
    storyFn.mockResolvedValue(without);
    act(() => fireRev(5));
    await waitFor(() => expect(document.querySelector('section[data-block-id="p1"]')).toBeNull());
    expect(screen.queryByRole('toolbar')).toBeNull();

    // 되돌려서 묶음이 다시 생겨도 예전 고른 것이 살아나지 않는다.
    storyFn.mockResolvedValue(story(6));
    act(() => fireRev(6));
    await waitFor(() => expect(document.querySelector('section[data-block-id="p1"]')).toBeTruthy());
    expect(screen.queryByRole('toolbar')).toBeNull();
    expect(document.querySelector('.mark-selected')).toBeNull();
  });

  describe('the waiting nudge goes out first', () => {
    const withLabel = (rev: number): Story => {
      const s = story(rev);
      const p = s.blocks[1]!;
      if (p.type !== 'photos') throw new Error('fixture');
      p.items[0]!.labels = [{ id: 'L1', text: '예스~', x: 0.5, y: 0.5, rotate: 0, color: '#F2792B', size: 34 }];
      return s;
    };
    const nudged = { type: 'updateLabel', blockId: 'p1', itemId: 'i1', labelId: 'L1', patch: { x: 0.53, y: 0.5 } };

    async function ready() {
      vi.useFakeTimers();
      const api_ = stubApi(withLabel(3));
      api_.command.mockResolvedValue(withLabel(4));
      renderEditor();
      await act(async () => { await vi.advanceTimersByTimeAsync(0); });
      fireEvent.click(document.querySelector('.paper .label[data-label-id="L1"]') as HTMLElement);
      return api_;
    }
    const arrows = (n: number) => { for (let i = 0; i < n; i++) fireEvent.keyDown(document.body, { key: 'ArrowRight' }); };
    const ctrl = (key: string) => fireEvent.keyDown(document.body, { key, ctrlKey: true });
    const settle = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
    afterEach(() => vi.useRealTimers());

    test('a label nudged by arrows then Ctrl+Z at once: the move is sent first, then undo, and nothing is sent later', async () => {
      const { command, undo } = await ready();
      arrows(3);
      await settle(100);
      expect(command).not.toHaveBeenCalled();
      ctrl('z');
      await settle(0);
      expect(command).toHaveBeenCalledTimes(1);
      expect(command).toHaveBeenCalledWith(ACTIVITY, nudged);
      expect(undo).toHaveBeenCalledTimes(1);
      expect(command.mock.invocationCallOrder[0]!).toBeLessThan(undo.mock.invocationCallOrder[0]!);
      await settle(1000);
      expect(command).toHaveBeenCalledTimes(1);
    });

    test('redo and a jump from the history menu also send the waiting value first', async () => {
      const { command, redo, jump } = await ready();
      arrows(3);
      ctrl('y');
      await settle(0);
      expect(command).toHaveBeenCalledTimes(1);
      expect(redo).toHaveBeenCalledTimes(1);
      expect(command.mock.invocationCallOrder[0]!).toBeLessThan(redo.mock.invocationCallOrder[0]!);

      fireEvent.click(document.querySelector('.paper .label[data-label-id="L1"]') as HTMLElement);
      arrows(3);
      fireEvent.click(screen.getByRole('button', { name: '작업 내역' }));
      await settle(0);
      fireEvent.click(screen.getAllByRole('button', { name: /여기까지 되돌리기/ })[0]!);
      await settle(0);
      expect(command).toHaveBeenCalledTimes(2);
      expect(jump).toHaveBeenCalledTimes(1);
      expect(command.mock.invocationCallOrder[1]!).toBeLessThan(jump.mock.invocationCallOrder[0]!);
    });

    test('a toolbar command sends the waiting value first', async () => {
      const { command } = await ready();
      arrows(1);
      fireEvent.click(screen.getByRole('button', { name: '글자 지우기' }));
      await settle(0);
      expect(command.mock.calls.map((c) => (c[1] as Command).type)).toEqual(['updateLabel', 'removeLabel']);
    });

    /** 답이 늦게 오는 command: release()로 맨 앞의 것에 답한다. */
    function slowCommand(command: ReturnType<typeof stubApi>['command']) {
      const waiting: Array<(ok: boolean) => void> = [];
      command.mockImplementation(() => new Promise<Story>((resolve, reject) => {
        waiting.push((ok) => (ok ? resolve(withLabel(4)) : reject(new ApiError(400, '저장하지 못했습니다'))));
      }));
      return (ok = true) => waiting.shift()!(ok);
    }

    test('nudge, then Ctrl+Z and Ctrl+Y quickly: the API sees command, undo, redo in that order (slow command)', async () => {
      const { command, undo, redo } = await ready();
      const release = slowCommand(command);
      arrows(3);
      ctrl('z');
      ctrl('y');
      await settle(0);
      expect(command).toHaveBeenCalledTimes(1);
      expect(undo).not.toHaveBeenCalled();
      expect(redo).not.toHaveBeenCalled();
      release();
      await settle(0);
      await settle(0);
      expect(undo).toHaveBeenCalledTimes(1);
      expect(redo).toHaveBeenCalledTimes(1);
      expect(command.mock.invocationCallOrder[0]!).toBeLessThan(undo.mock.invocationCallOrder[0]!);
      expect(undo.mock.invocationCallOrder[0]!).toBeLessThan(redo.mock.invocationCallOrder[0]!);
    });

    test('nudge, then a toolbar command during the round trip: updateLabel reaches the API first, then the toolbar command', async () => {
      const { command } = await ready();
      const release = slowCommand(command);
      arrows(1);
      ctrl('z'); // the nudge is on its way
      await settle(0);
      expect(command).toHaveBeenCalledTimes(1);
      fireEvent.click(screen.getByRole('button', { name: '글자 지우기' }));
      await settle(0);
      expect(command).toHaveBeenCalledTimes(1); // still waiting for the nudge's answer
      release();
      await settle(0);
      await settle(0);
      expect(command.mock.calls.map((c) => (c[1] as Command).type)).toEqual(['updateLabel', 'removeLabel']);
    });

    test('when the flushed nudge fails, the waiting undo is not sent (the error banner shows)', async () => {
      const { command, undo } = await ready();
      const release = slowCommand(command);
      arrows(1);
      ctrl('z');
      await settle(0);
      release(false);
      await settle(0);
      await settle(0);
      expect(undo).not.toHaveBeenCalled();
      expect(screen.getByRole('alert').textContent).toContain('저장하지 못했습니다');
    });

    test('leaving the pane with a nudge on its way: the flush slot still waits for it, then clears', async () => {
      vi.useFakeTimers();
      stubApi(withLabel(3));
      let answer: () => void = () => {};
      const run = vi.fn(() => new Promise<void>((resolve) => { answer = resolve; }));
      const flush: { current: (() => Promise<void>) | null } = { current: null };
      const { unmount } = render(
        <StoryPane story={withLabel(3)} ctx={ctx} selected={{ blockId: 'p1', itemId: 'i1', labelId: 'L1' }} onSelect={vi.fn()} run={run} flush={flush} />,
      );
      arrows(1);
      unmount();
      expect(run).toHaveBeenCalledTimes(1);
      expect(flush.current).not.toBeNull();
      let done = false;
      void flush.current!().then(() => { done = true; });
      await settle(0);
      expect(done).toBe(false);
      answer();
      await settle(0);
      expect(done).toBe(true);
      expect(flush.current).toBeNull();
    });

    // 지킴 시험: 고치기 전에도 통과한다(떠날 때 보내는 길이 이미 있다). RED 증거가 아니다.
    test('leaving the editor sends the waiting value', async () => {
      const { command } = await ready();
      arrows(1);
      cleanup();
      expect(command).toHaveBeenCalledTimes(1);
      expect((command.mock.calls[0]![1] as Command).type).toBe('updateLabel');
    });
  });

  test('a successful command replaces the story with the server answer', async () => {
    const user = userEvent.setup();
    const { command } = stubApi(story(3));
    const next: Story = { ...story(4), blocks: story(4).blocks.slice(1) };
    command.mockResolvedValue(next);
    renderEditor();
    await screen.findByText('첫 문단');
    await user.click(document.querySelector('section[data-block-id="t1"]') as HTMLElement);
    await user.keyboard('{Delete}');
    await waitFor(() => expect(screen.queryByText('첫 문단')).toBeNull());
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('StoryPane on the zoomable stage', () => {
  test('the paper is scaled by the zoom and keeps the story width', () => {
    render(<StoryPane story={story(3)} ctx={ctx} selected={null} onSelect={vi.fn()} run={vi.fn(async () => {})} scale={0.45} />);
    const paper = document.querySelector('.paper') as HTMLElement;
    expect(paper.style.width).toBe('1200px');
    expect(paper.style.transform).toBe('scale(0.45)');
    expect((document.querySelector('.paper-box') as HTMLElement).style.width).toBe('540px');
  });

  test('⊕ under the selected block opens a text entry below it', async () => {
    const user = userEvent.setup();
    const run = vi.fn(async (_cmd: Command) => {});
    render(<StoryPane story={story(3)} ctx={ctx} selected={{ blockId: 't1' }} onSelect={vi.fn()} run={run} />);
    await user.click(screen.getByRole('button', { name: '아래에 글 넣기' }));
    await user.type(screen.getByRole('textbox', { name: '넣을 글' }), '사이 글{Control>}{Enter}{/Control}');
    expect(run).toHaveBeenCalledWith({ type: 'insertText', at: 1, text: '사이 글' });
  });

  test('an insert request from the asset panel places the photos at the end of the story once', () => {
    const run = vi.fn(async (_cmd: Command) => {});
    const props = { story: story(3), ctx, selected: null, onSelect: vi.fn(), run };
    const { rerender } = render(<StoryPane {...props} insertRequest={null} />);
    rerender(<StoryPane {...props} insertRequest={{ key: 1, refs: [ref('사진 3.jpg')] }} />);
    rerender(<StoryPane {...props} insertRequest={{ key: 1, refs: [ref('사진 3.jpg')] }} />);
    expect(run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledWith({ type: 'insertPhotos', at: 2, photos: [{ src: ref('사진 3.jpg'), takenAt: null, aspect: 1 }] });
  });

  test('reports the measured height and block tops for the minimap', () => {
    const onGeometry = vi.fn();
    render(<StoryPane story={story(3)} ctx={ctx} selected={null} onSelect={vi.fn()} run={vi.fn(async () => {})} onGeometry={onGeometry} />);
    expect(onGeometry).toHaveBeenCalledWith({ total: 0, blockTops: [0, 0], pieces: [] }); // jsdom은 높이를 재지 못한다
  });
});

describe('toolbar on the paper', () => {
  test('selecting a block shows its toolbar; Delete inside the title field does not remove the block', async () => {
    const user = userEvent.setup();
    const run = vi.fn(async (_cmd: Command) => {});
    render(<StoryPane story={story(3)} ctx={ctx} selected={{ blockId: 'p1' }} onSelect={vi.fn()} run={run} members={['Theo']} />);
    expect(screen.getByRole('toolbar', { name: '사진 묶음 도구' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: '제목' }));
    await user.type(screen.getByRole('textbox', { name: '묶음 제목' }), '야경{Delete}');
    expect(run).not.toHaveBeenCalled();
  });

  test('clicking in the toolbar keeps the selection', async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    render(<StoryPane story={story(3)} ctx={ctx} selected={{ blockId: 'p1' }} onSelect={onSelect} run={vi.fn(async () => {})} />);
    await user.click(screen.getByRole('button', { name: '제목' }));
    expect(onSelect).not.toHaveBeenCalled();
  });

  test('글 고치기 on a text block opens it for editing', async () => {
    const user = userEvent.setup();
    render(<StoryPane story={story(3)} ctx={ctx} selected={{ blockId: 't1' }} onSelect={vi.fn()} run={vi.fn(async () => {})} />);
    await user.click(screen.getByRole('button', { name: '글 고치기' }));
    expect((screen.getByRole('textbox', { name: '글 고치기' }) as HTMLTextAreaElement).value).toBe('첫 문단');
    expect(screen.queryByRole('toolbar')).toBeNull(); // 쓰는 동안에는 띠를 치운다
  });

describe('빈 자리 고르기', () => {
  const withBlanks: Story = {
    version: 3, rev: 3, title: ACTIVITY, width: 1200, exports: [],
    blocks: [
      { id: 't1', type: 'text', paragraphs: ['첫 문단'] },
      { id: 'x', type: 'blank', want: 'photos', layout: 'circles', hint: '조 편성' },
      { id: 's', type: 'blank', want: 'sequence', hint: '회원별 스윙', title: { text: 'Theo : ✍ 한 줄 평', color: 'auto', size: 34 } },
    ],
  };

  // 빈 사진 자리 x에는 배치·복제·제목 띠(tests/web/blankbar.test.tsx), 빈 연속 컷 자리 s에는 영상 고르기를 알리는 작은 띠. 둘 다 손잡이와 키로 옮기고 뺀다
  test.each([['x', 1, '빈 사진 자리 도구'], ['s', 2, '연속 컷 자리 도구']] as const)('빈 자리 %s를 누르면 골라지고, 제 띠 하나가 뜨며 손잡이와 키로 옮기고 뺀다', async (blockId, index, bar) => {
    const user = userEvent.setup();
    const run = vi.fn(async (_cmd: Command) => {});
    const onSelect = vi.fn();
    const { rerender } = render(<StoryPane story={withBlanks} ctx={ctx} selected={null} onSelect={onSelect} run={run} />);
    await user.click(document.querySelector(`section[data-block-id="${blockId}"] .blank-hint`) as HTMLElement);
    expect(onSelect).toHaveBeenLastCalledWith({ blockId });

    rerender(<StoryPane story={withBlanks} ctx={ctx} selected={{ blockId }} onSelect={onSelect} run={run} />);
    expect(screen.queryAllByRole('toolbar').map((t) => t.getAttribute('aria-label'))).toEqual([bar]);
    const handle = screen.getByRole('button', { name: `${index + 1}번째 블록, 끌어서 순서 바꾸기` });
    expect(handle.getAttribute('aria-pressed')).toBe('true');
    expect(handle.className).toContain('is-shown');
    await user.keyboard('{Alt>}{ArrowUp}{/Alt}');
    expect(run).toHaveBeenLastCalledWith({ type: 'moveBlock', blockId, to: index - 1 });
    await user.keyboard('{Delete}');
    expect(run).toHaveBeenLastCalledWith({ type: 'removeBlock', blockId });
  });
});

describe('going to a block inserted off screen', () => {
  test('the stage itself is scrolled to the measured block; the clipped paper is never scrolled', async () => {
    const into = vi.fn();
    const proto = Element.prototype as unknown as { scrollIntoView?: unknown };
    const had = proto.scrollIntoView;
    proto.scrollIntoView = into;
    const rect = (top: number, height: number) => ({ left: 0, top, width: 400, height, right: 400, bottom: top + height, x: 0, y: top, toJSON: () => ({}) });
    const real = Element.prototype.getBoundingClientRect;
    Element.prototype.getBoundingClientRect = function (this: Element) {
      if (this.classList.contains('stage')) return rect(0, 500);
      if (this.matches('section[data-block-id="p9"]')) return rect(900, 200);
      return rect(0, 0);
    };
    try {
      const run = vi.fn(async (_cmd: Command) => {});
      const base = story(3);
      const props = { ctx, selected: null, onSelect: vi.fn(), run };
      const stage = document.createElement('main');
      stage.className = 'stage';
      document.body.append(stage);
      const { rerender } = render(<StoryPane {...props} story={base} insertRequest={null} />, { container: stage });
      rerender(<StoryPane {...props} story={base} insertRequest={{ key: 1, refs: [ref('사진 3.jpg')] }} />);
      const grown: Story = {
        ...base, rev: 4,
        blocks: [...base.blocks, { id: 'p9', type: 'photos', layout: 'auto', items: [{ id: 'i9', src: ref('사진 3.jpg'), focus: { x: 0.5, y: 0.5 }, labels: [] }] }],
      };
      rerender(<StoryPane {...props} story={grown} insertRequest={{ key: 1, refs: [ref('사진 3.jpg')] }} />);
      await waitFor(() => expect(stage.scrollTop).toBe(750)); // 블록 가운데(1000)를 작업 면 가운데(250)로
      expect(into).not.toHaveBeenCalled();
      stage.remove();
    } finally {
      Element.prototype.getBoundingClientRect = real;
      proto.scrollIntoView = had;
    }
  });
});
});

describe('around the gap of a split paper', () => {
  const rect = (top: number, height: number) => ({ left: 0, top, width: 400, height, right: 400, bottom: top + height, x: 0, y: top, toJSON: () => ({}) });
  const gif = {
    id: 'g1', type: 'gif' as const, video: ref('v.mp4'), from: 0, to: 29, speed: 1 as const,
    src: ref('등록/_도구/움짤/v.gif'), width: 360, height: 640, bytes: 1000,
  };
  const gifCtx: RenderCtx = {
    ...ctx,
    assets: new Map([...ctx.assets, [assetKey(gif.src), { ref: gif.src, aliases: [], kind: 'gif', name: 'v.gif', bytes: 1000, width: 360, height: 640, takenAt: null, topLuma: null }]]),
  };
  const split: Story = { ...story(3), blocks: [{ id: 't1', type: 'text', paragraphs: ['위'] }, gif, { id: 't2', type: 'text', paragraphs: ['아래'] }] };

  function withRects(rects: (el: Element) => ReturnType<typeof rect> | null, body: () => void | Promise<void>) {
    const real = Element.prototype.getBoundingClientRect;
    Element.prototype.getBoundingClientRect = function (this: Element) {
      return (rects(this) ?? rect(0, 0)) as DOMRect;
    };
    return Promise.resolve(body()).finally(() => {
      Element.prototype.getBoundingClientRect = real;
    });
  }

  test('photos dropped on the gap join the nearer piece', async () => {
    const run = vi.fn(async (_cmd: Command) => {});
    await withRects((el) => {
      if (el.matches('section[data-block-id="t1"]')) return rect(0, 100);
      if (el.matches('section[data-block-id="g1"]')) return rect(128, 300);
      if (el.matches('section[data-block-id="t2"]')) return rect(456, 100);
      return null;
    }, () => {
      render(<StoryPane story={split} ctx={gifCtx} selected={null} onSelect={vi.fn()} run={run} />);
      const storyEl = document.querySelector('.paper .story') as HTMLElement;
      // 움짤 위의 틈: 위 조각의 끝(움짤 앞)
      // jsdom에는 DragEvent가 없어 fireEvent.drop은 clientY를 버린다: 마우스 이벤트에 끄는 자료를 붙여 보낸다
      const dropAt = (clientY: number) => {
        const ev = new MouseEvent('drop', { bubbles: true, cancelable: true, clientY });
        Object.defineProperty(ev, 'dataTransfer', { value: carrying([ref('사진 1.jpg')]) });
        fireEvent(storyEl, ev);
      };
      dropAt(114);
      expect(run).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'insertPhotos', at: 1 }));
      // 움짤 아래의 틈: 아래 조각의 처음(움짤 뒤)
      dropAt(442);
      expect(run).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'insertPhotos', at: 2 }));
      expect(run).toHaveBeenCalledTimes(2);
    });
  });

  test('rejoining twice in quick succession keeps one set of temporary sheets, each moved once, and cleans up on time and on unmount', async () => {
    vi.useFakeTimers();
    // 블록의 자리(offset): 움짤이 있으면 아래 글이 움짤 아래(456), 없으면 위 글 바로 아래(128)
    const realTop = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetTop')!;
    const realHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight')!;
    const hasGif = () => document.querySelector('.story > section[data-block-id="g1"]') !== null;
    Object.defineProperty(HTMLElement.prototype, 'offsetTop', {
      configurable: true,
      get(this: HTMLElement) {
        const id = this.matches('.story > section') ? this.dataset.blockId : undefined;
        return id === 'g1' ? 128 : id === 't2' ? (hasGif() ? 456 : 128) : 0;
      },
    });
    Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
      configurable: true,
      get(this: HTMLElement) {
        const id = this.matches('.story > section') ? this.dataset.blockId : undefined;
        return id === 'g1' ? 300 : id ? 100 : 0;
      },
    });
    const moved: Element[] = [];
    (HTMLElement.prototype as { animate?: unknown }).animate = function (this: HTMLElement) {
      moved.push(this);
      return { cancel: () => {}, finished: Promise.resolve() };
    };
    try {
      const joined: Story = { ...split, rev: 4, blocks: split.blocks.filter((b) => b.type !== 'gif') };
      const props = { ctx: gifCtx, selected: null, onSelect: vi.fn(), run: vi.fn(async () => {}) };
      const { rerender, unmount } = render(<StoryPane story={split} {...props} />);
      const box = () => document.querySelector('.paper-box')!;
      const temps = () => [...document.querySelectorAll('.paper-sheet.is-joining')];

      rerender(<StoryPane story={joined} {...props} />); // 움짤을 지웠다: 두 조각이 다시 붙는다
      expect(temps()).toHaveLength(2);
      expect(box().classList.contains('is-split')).toBe(true);
      // 임시 종이는 붙는 움직임 한 번만 한다(같은 효과가 조각 움직임으로 또 돌지 않는다)
      for (const t of temps()) expect(moved.filter((m) => m === t), 'first rejoin').toHaveLength(1);

      await act(async () => { await vi.advanceTimersByTimeAsync(100); });
      rerender(<StoryPane story={{ ...split, rev: 5 }} {...props} />); // 되돌리기: 다시 갈라졌다
      rerender(<StoryPane story={{ ...joined, rev: 6 }} {...props} />); // 다시 지웠다: 두 번째로 붙는다
      expect(temps()).toHaveLength(2); // 먼저 것은 치웠다
      for (const t of temps()) expect(moved.filter((m) => m === t), 'second rejoin').toHaveLength(1);

      // 첫 번째가 끝났을 시각: 두 번째가 아직 도는 중이므로 갈라진 모양을 그대로 둔다
      await act(async () => { await vi.advanceTimersByTimeAsync(200); });
      expect(box().classList.contains('is-split')).toBe(true);
      expect(temps()).toHaveLength(2);
      // 두 번째가 끝났다
      await act(async () => { await vi.advanceTimersByTimeAsync(100); });
      expect(box().classList.contains('is-split')).toBe(false);
      expect(temps()).toHaveLength(0);

      // 붙는 중에 화면을 닫으면 기다리던 정리를 함께 거둔다
      rerender(<StoryPane story={{ ...split, rev: 7 }} {...props} />);
      rerender(<StoryPane story={{ ...joined, rev: 8 }} {...props} />);
      expect(temps()).toHaveLength(2);
      const pending = vi.getTimerCount();
      unmount();
      expect(vi.getTimerCount()).toBe(pending - 1);
    } finally {
      Object.defineProperty(HTMLElement.prototype, 'offsetTop', realTop);
      Object.defineProperty(HTMLElement.prototype, 'offsetHeight', realHeight);
      delete (HTMLElement.prototype as { animate?: unknown }).animate;
      vi.useRealTimers();
    }
  });

  test('a block under the floating zoom bar is brought into the free part of the stage', async () => {
    const wrap = document.createElement('div');
    wrap.className = 'stage-wrap';
    const stage = document.createElement('main');
    stage.className = 'stage';
    const bar = document.createElement('div');
    bar.className = 'zoom-bar';
    wrap.append(stage, bar);
    document.body.append(wrap);
    let blockRect = rect(300, 130); // 아래 끝 430: 작업 면(500) 안이지만 띄운 배율 띠(440부터) 위에 ⊕가 걸린다
    try {
      await withRects((el) => {
        if (el.classList.contains('stage')) return rect(0, 500);
        if (el.classList.contains('zoom-bar')) return rect(440, 40);
        if (el.matches('section[data-block-id="p1"], section[data-block-id="t1"]')) return blockRect;
        return null;
      }, async () => {
        const props = { story: story(3), ctx, selected: null, onSelect: vi.fn(), run: vi.fn(async () => {}) };
        const { rerender } = render(<StoryPane {...props} reveal={null} />, { container: stage });
        rerender(<StoryPane {...props} reveal="p1" />);
        // 빈 곳(0~432)의 가운데(216)로: 블록 가운데 365 → 149만큼 굴린다
        await waitFor(() => expect(stage.scrollTop).toBe(149));
        // 배율 띠 위로 넉넉히 보이는 블록은 굴리지 않는다
        stage.scrollTop = 0;
        blockRect = rect(100, 100);
        rerender(<StoryPane {...props} reveal={null} />);
        rerender(<StoryPane {...props} reveal="t1" />);
        expect(stage.scrollTop).toBe(0);
      });
    } finally {
      wrap.remove();
    }
  });
});
