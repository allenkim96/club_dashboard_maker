// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { Command } from '../../src/core/commands';
import type { AssetInfo } from '../../src/core/library';
import type { AssetRef, Label, LayoutKind, PhotoItem, Story } from '../../src/core/types';
import { assetKey, type RenderCtx } from '../../src/render/StoryView';
import { focusAfterDrag } from '../../src/web/FocusDrag';
import { Inspector, withMember } from '../../src/web/Inspector';
import { clampLabelCenter, LabelLayer } from '../../src/web/LabelLayer';
import { StoryPane, type Selection } from '../../src/web/StoryPane';

const ref = (p: string): AssetRef => ({ root: 'activity', path: p });
const photo = (name: string, w: number, h: number): AssetInfo => ({
  ref: ref(name), aliases: [], kind: 'photo', name, bytes: 10, width: w, height: h, takenAt: null, topLuma: 0.5,
});
const assets = [photo('가로.jpg', 1600, 1200), photo('세로.jpg', 900, 1600)];
const ctx: RenderCtx = {
  assets: new Map(assets.map((a) => [assetKey(a.ref), a])),
  urlFor: (r) => `/img/${encodeURIComponent(r.path)}`,
  logoUrl: null,
};
const MEMBERS = ['Allen', 'Theo', 'Lucas'];

const label = (id: string, over: Partial<Label> = {}): Label => ({
  id, text: '예스~', x: 0.5, y: 0.5, rotate: -12, color: '#F2792B', size: 34, ...over,
});
const item = (id: string, path: string, labels: Label[] = []): PhotoItem => ({
  id, src: ref(path), focus: { x: 0.5, y: 0.5 }, labels,
});

function makeStory(opts: { layout?: LayoutKind; bundleTitle?: string; items?: PhotoItem[] } = {}): Story {
  return {
    version: 1, rev: 3, title: '활동', width: 1200, exports: [],
    blocks: [
      {
        id: 'p1', type: 'photos', layout: opts.layout ?? 'auto',
        items: opts.items ?? [item('i1', '가로.jpg', [label('L1')]), item('i2', '세로.jpg')],
        ...(opts.bundleTitle !== undefined ? { title: { text: opts.bundleTitle, color: 'auto', size: 34 } } : {}),
      },
      { id: 't1', type: 'text', paragraphs: ['베르힐 첫 홀'] },
      { id: 't2', type: 'text', paragraphs: ['둘째 글'] },
    ],
  };
}

function renderInspector(story: Story, selected: Selection, extra: { onSelect?: (s: Selection) => void } = {}) {
  const run = vi.fn(async (_cmd: Command) => {});
  const view = render(<Inspector story={story} selected={selected} members={MEMBERS} run={run} {...extra} />);
  return { run, ...view };
}

/** jsdom은 배치를 하지 않는다: 인라인 style의 left/top/width/height를 offset 값으로 돌려준다. */
let restoreLayout: (() => void) | null = null;
function fakeLayout() {
  const map = { offsetLeft: 'left', offsetTop: 'top', offsetWidth: 'width', offsetHeight: 'height' } as const;
  const saved = Object.keys(map).map((k) => [k, Object.getOwnPropertyDescriptor(HTMLElement.prototype, k)] as const);
  for (const [k, css] of Object.entries(map)) {
    Object.defineProperty(HTMLElement.prototype, k, {
      configurable: true,
      get(this: HTMLElement) {
        const v = this.style[css as 'left'];
        return v.endsWith('px') ? parseFloat(v) : 0;
      },
    });
  }
  restoreLayout = () => {
    for (const [k, d] of saved) if (d) Object.defineProperty(HTMLElement.prototype, k, d);
  };
}

function rectOf(w: number, h: number): DOMRect {
  return { left: 0, top: 0, right: w, bottom: h, width: w, height: h, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
}

beforeEach(fakeLayout);
afterEach(() => {
  cleanup();
  restoreLayout?.();
  vi.restoreAllMocks();
});

describe('Inspector', () => {
  test('picking a member prefixes the title once', async () => {
    const user = userEvent.setup();
    const { run, rerender } = renderInspector(makeStory({ bundleTitle: '300야드 젠틀맨' }), { blockId: 'p1' });
    await user.selectOptions(screen.getByRole('combobox', { name: '회원 이름 붙이기' }), 'Theo');
    expect(run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenLastCalledWith({
      type: 'setTitle', blockId: 'p1', title: { text: 'Theo : 300야드 젠틀맨', color: 'auto', size: 34 },
    });

    rerender(<Inspector story={makeStory({ bundleTitle: 'Theo : 300야드 젠틀맨' })} selected={{ blockId: 'p1' }} members={MEMBERS} run={run} />);
    expect((screen.getByRole('textbox', { name: '묶음 제목' }) as HTMLInputElement).value).toBe('Theo : 300야드 젠틀맨');
    await user.selectOptions(screen.getByRole('combobox', { name: '회원 이름 붙이기' }), 'Lucas');
    expect(run).toHaveBeenCalledTimes(2);
    expect(run).toHaveBeenLastCalledWith({
      type: 'setTitle', blockId: 'p1', title: { text: 'Lucas : 300야드 젠틀맨', color: 'auto', size: 34 },
    });

    // 규칙 자체: 회원 이름이 아닌 앞말은 남긴다.
    expect(withMember('Theo : 굿샷', 'Allen', MEMBERS)).toBe('Allen : 굿샷');
    expect(withMember('Bob : 굿샷', 'Allen', MEMBERS)).toBe('Allen : Bob : 굿샷');
    expect(withMember('', 'Allen', MEMBERS)).toBe('Allen : ');
  });

  test('layout buttons run setLayout', async () => {
    const user = userEvent.setup();
    const { run } = renderInspector(makeStory({ layout: 'row' }), { blockId: 'p1' });
    const group = screen.getByRole('group', { name: '배치' });
    const names = within(group).getAllByRole('button').map((b) => b.textContent);
    expect(names).toEqual(['자동', '한 줄', '쌓기', '큰 사진+아래', '격자', '절반']);
    expect(within(group).getByRole('button', { name: '한 줄' }).getAttribute('aria-pressed')).toBe('true');
    await user.click(within(group).getByRole('button', { name: '격자' }));
    expect(run).toHaveBeenCalledWith({ type: 'setLayout', blockId: 'p1', layout: 'grid' });
    // 지금 배치를 다시 눌러도 명령을 보내지 않는다.
    await user.click(within(group).getByRole('button', { name: '한 줄' }));
    expect(run).toHaveBeenCalledTimes(1);
    cleanup();

    // 사진 하나를 고르면 그 사진의 설정 아래에 묶음의 배치도 있다.
    const second = renderInspector(makeStory(), { blockId: 'p1', itemId: 'i2' });
    expect(screen.getByRole('textbox', { name: '사진 제목' })).toBeTruthy();
    await user.click(within(screen.getByRole('group', { name: '배치' })).getByRole('button', { name: '쌓기' }));
    expect(second.run).toHaveBeenCalledWith({ type: 'setLayout', blockId: 'p1', layout: 'column' });
  });

  test('"사진 위에 얹기" is offered only when previous block is photos', async () => {
    const user = userEvent.setup();
    const { run, rerender } = renderInspector(makeStory(), { blockId: 't1' });
    await user.click(screen.getByRole('button', { name: '사진 위에 얹기' }));
    expect(run).toHaveBeenCalledWith({ type: 'textToTitle', blockId: 't1' });

    // 바로 앞이 글이면 없다.
    rerender(<Inspector story={makeStory()} selected={{ blockId: 't2' }} members={MEMBERS} run={run} />);
    expect(screen.queryByRole('button', { name: '사진 위에 얹기' })).toBeNull();
    // 앞 묶음에 이미 제목이 있어도 없다.
    rerender(<Inspector story={makeStory({ bundleTitle: '야경' })} selected={{ blockId: 't1' }} members={MEMBERS} run={run} />);
    expect(screen.queryByRole('button', { name: '사진 위에 얹기' })).toBeNull();

    // 제목이 있는 묶음은 "글로 내리기"를 준다. 제목이 없으면 주지 않는다.
    rerender(<Inspector story={makeStory({ bundleTitle: '야경' })} selected={{ blockId: 'p1' }} members={MEMBERS} run={run} />);
    await user.click(screen.getByRole('button', { name: '글로 내리기' }));
    expect(run).toHaveBeenLastCalledWith({ type: 'titleToText', blockId: 'p1' });
    rerender(<Inspector story={makeStory()} selected={{ blockId: 'p1' }} members={MEMBERS} run={run} />);
    expect(screen.queryByRole('button', { name: '글로 내리기' })).toBeNull();
    expect(run).toHaveBeenCalledTimes(2);
  });

  test('clearing the title text runs setTitle null', async () => {
    const user = userEvent.setup();
    const { run } = renderInspector(makeStory({ bundleTitle: '야경' }), { blockId: 'p1' });
    const field = screen.getByRole('textbox', { name: '묶음 제목' });
    await user.clear(field);
    expect(run).not.toHaveBeenCalled(); // 누를 때마다 보내지 않는다
    await user.tab();
    expect(run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledWith({ type: 'setTitle', blockId: 'p1', title: null });
  });

  test('a photo title commits once on Enter with the itemId; colour and size keep the rest', async () => {
    const user = userEvent.setup();
    const { run, rerender } = renderInspector(makeStory(), { blockId: 'p1', itemId: 'i1' });
    const field = screen.getByRole('textbox', { name: '사진 제목' });
    await user.type(field, '300야드');
    expect(run).not.toHaveBeenCalled();
    await user.keyboard('{Enter}');
    await user.tab(); // 이미 보낸 글은 다시 보내지 않는다
    expect(run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledWith({
      type: 'setTitle', blockId: 'p1', itemId: 'i1', title: { text: '300야드', color: 'auto', size: 34 },
    });

    const withTitle = makeStory();
    (withTitle.blocks[0] as { items: PhotoItem[] }).items[0]!.title = { text: '300야드', color: 'auto', size: 34 };
    rerender(<Inspector story={withTitle} selected={{ blockId: 'p1', itemId: 'i1' }} members={MEMBERS} run={run} />);
    const photoTitle = screen.getByRole('group', { name: '사진 제목 설정' });
    await user.click(within(photoTitle).getByRole('button', { name: '주황' }));
    expect(run).toHaveBeenLastCalledWith({
      type: 'setTitle', blockId: 'p1', itemId: 'i1', title: { text: '300야드', color: '#F2792B', size: 34 },
    });
    const size = within(photoTitle).getByRole('slider', { name: '크기' }) as HTMLInputElement;
    expect([size.min, size.max]).toEqual(['20', '80']);
    fireEvent.change(size, { target: { value: '60' } });
    expect(run).toHaveBeenCalledTimes(2); // 끄는 동안에는 보내지 않는다
    fireEvent.pointerUp(size);
    expect(run).toHaveBeenLastCalledWith({
      type: 'setTitle', blockId: 'p1', itemId: 'i1', title: { text: '300야드', color: 'auto', size: 60 },
    });
    expect(run).toHaveBeenCalledTimes(3);
  });

  test('"글자 추가" adds the default label at the centre, then selects it with its text ready to type over', async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    const { run, rerender } = renderInspector(makeStory(), { blockId: 'p1', itemId: 'i2' }, { onSelect });
    await user.click(screen.getByRole('button', { name: '글자 추가' }));
    expect(run).toHaveBeenCalledWith({
      type: 'addLabel', blockId: 'p1', itemId: 'i2',
      label: { text: '글자', x: 0.5, y: 0.5, rotate: -12, color: '#F2792B', size: 34 },
    });

    const after = makeStory();
    (after.blocks[0] as { items: PhotoItem[] }).items[1]!.labels.push(label('L9', { text: '글자' }));
    rerender(<Inspector story={after} selected={{ blockId: 'p1', itemId: 'i2' }} members={MEMBERS} run={run} onSelect={onSelect} />);
    expect(onSelect).toHaveBeenCalledWith({ blockId: 'p1', itemId: 'i2', labelId: 'L9' });

    rerender(<Inspector story={after} selected={{ blockId: 'p1', itemId: 'i2', labelId: 'L9' }} members={MEMBERS} run={run} onSelect={onSelect} />);
    const text = screen.getByRole('textbox', { name: '글자 내용' }) as HTMLInputElement;
    expect(document.activeElement).toBe(text);
    expect([text.selectionStart, text.selectionEnd]).toEqual([0, 2]);
  });

  test('label settings: text on Enter, colour, size and tilt on release, 지우기', async () => {
    const user = userEvent.setup();
    const { run } = renderInspector(makeStory(), { blockId: 'p1', itemId: 'i1', labelId: 'L1' });
    const ids = { blockId: 'p1', itemId: 'i1', labelId: 'L1' };
    const text = screen.getByRole('textbox', { name: '글자 내용' });
    await user.clear(text);
    await user.type(text, '요기 볼~{Enter}');
    expect(run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenLastCalledWith({ type: 'updateLabel', ...ids, patch: { text: '요기 볼~' } });

    const colours = within(screen.getByRole('group', { name: '글자 색' })).getAllByRole('button').map((b) => b.textContent);
    expect(colours).toEqual(['주황', '흰색', '검정']);
    await user.click(screen.getByRole('button', { name: '흰색' }));
    expect(run).toHaveBeenLastCalledWith({ type: 'updateLabel', ...ids, patch: { color: '#FFFFFF' } });

    const size = screen.getByRole('slider', { name: '크기' }) as HTMLInputElement;
    expect([size.min, size.max]).toEqual(['20', '96']);
    const tilt = screen.getByRole('slider', { name: '기울기' }) as HTMLInputElement;
    expect([tilt.min, tilt.max]).toEqual(['-45', '45']);
    fireEvent.change(tilt, { target: { value: '20' } });
    fireEvent.change(tilt, { target: { value: '25' } });
    expect(run).toHaveBeenCalledTimes(2);
    fireEvent.pointerUp(tilt);
    expect(run).toHaveBeenLastCalledWith({ type: 'updateLabel', ...ids, patch: { rotate: 25 } });
    fireEvent.change(size, { target: { value: '80' } });
    fireEvent.keyUp(size, { key: 'ArrowRight' });
    expect(run).toHaveBeenLastCalledWith({ type: 'updateLabel', ...ids, patch: { size: 80 } });

    await user.click(screen.getByRole('button', { name: '글자 지우기' }));
    expect(run).toHaveBeenLastCalledWith({ type: 'removeLabel', ...ids });
    expect(run).toHaveBeenCalledTimes(5);
  });

  test('지우기 removes the selected block or photo; nothing selected keeps the quiet hint', async () => {
    const user = userEvent.setup();
    const { run, rerender } = renderInspector(makeStory(), { blockId: 't1' });
    await user.click(screen.getByRole('button', { name: '글 지우기' }));
    expect(run).toHaveBeenLastCalledWith({ type: 'removeBlock', blockId: 't1' });
    rerender(<Inspector story={makeStory()} selected={{ blockId: 'p1', itemId: 'i2' }} members={MEMBERS} run={run} />);
    await user.click(screen.getByRole('button', { name: '사진 지우기' }));
    expect(run).toHaveBeenLastCalledWith({ type: 'removePhoto', blockId: 'p1', itemId: 'i2' });
    rerender(<Inspector story={makeStory()} selected={{ blockId: 'p1' }} members={MEMBERS} run={run} />);
    await user.click(screen.getByRole('button', { name: '묶음 지우기' }));
    expect(run).toHaveBeenLastCalledWith({ type: 'removeBlock', blockId: 'p1' });
    rerender(<Inspector story={makeStory()} selected={null} members={MEMBERS} run={run} />);
    expect(screen.getByText('블록을 고르면 여기에서 설정을 바꿉니다.')).toBeTruthy();
  });
});

describe('overlays on the paper', () => {
  function renderPane(story: Story, selected: Selection) {
    const run = vi.fn(async (_cmd: Command) => {});
    const onSelect = vi.fn();
    const view = render(<StoryPane story={story} ctx={ctx} selected={selected} onSelect={onSelect} run={run} />);
    return { run, onSelect, ...view };
  }

  test('dragging a label ends with updateLabel in 0..1 coordinates', async () => {
    const { run } = renderPane(makeStory(), { blockId: 'p1', itemId: 'i1', labelId: 'L1' });
    const layer = document.querySelector('.label-layer') as HTMLElement;
    layer.getBoundingClientRect = () => rectOf(400, 800); // 화면에 400×800으로 그려진 사진
    const handle = screen.getByRole('button', { name: /예스~/ });
    fireEvent.pointerDown(handle, { button: 0, pointerId: 1, clientX: 200, clientY: 400 });
    fireEvent.pointerMove(handle, { pointerId: 1, clientX: 150, clientY: 300 });
    // 끄는 동안 글자가 손을 따라온다(명령은 아직 없다).
    const drawn = document.querySelector('.paper .label[data-label-id="L1"]') as HTMLElement;
    expect([drawn.style.left, drawn.style.top]).toEqual(['37.5%', '37.5%']);
    fireEvent.pointerMove(handle, { pointerId: 1, clientX: 100, clientY: 200 });
    expect(run).not.toHaveBeenCalled();
    fireEvent.pointerUp(handle, { pointerId: 1, clientX: 100, clientY: 200 });
    expect(run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledWith({
      type: 'updateLabel', blockId: 'p1', itemId: 'i1', labelId: 'L1', patch: { x: 0.25, y: 0.25 },
    });
    // 명령이 답하면 종이는 문서 그대로다(여기서는 문서가 바뀌지 않았다).
    await waitFor(() => expect(drawn.style.left).toBe('50%'));

    // 사진 밖으로 끌면 0..1로 자른다.
    fireEvent.pointerDown(handle, { button: 0, pointerId: 1, clientX: 200, clientY: 400 });
    fireEvent.pointerMove(handle, { pointerId: 1, clientX: 900, clientY: -900 });
    fireEvent.pointerUp(handle, { pointerId: 1, clientX: 900, clientY: -900 });
    expect(run).toHaveBeenLastCalledWith({
      type: 'updateLabel', blockId: 'p1', itemId: 'i1', labelId: 'L1', patch: { x: 1, y: 0 },
    });
  });

  test('clampLabelCenter keeps the measured, rotated box inside the photo', () => {
    const photo = { w: 400, h: 300 };
    expect(clampLabelCenter({ x: 0.98, y: 0.5 }, { w: 200, h: 40 }, 0, photo)).toEqual({ x: 0.75, y: 0.5 });
    expect(clampLabelCenter({ x: 0.01, y: 0.01 }, { w: 200, h: 40 }, 0, photo)).toEqual({ x: 0.25, y: 0.0667 });
    // 90도: 폭과 높이가 바뀐다
    expect(clampLabelCenter({ x: 1, y: 1 }, { w: 200, h: 40 }, 90, photo)).toEqual({ x: 0.95, y: 0.6667 });
    // 45도: 기울인 상자의 바깥 상자 (200+40)/√2
    const half = (240 / Math.SQRT2) / 2;
    expect(clampLabelCenter({ x: 1, y: 0 }, { w: 200, h: 40 }, -45, photo)).toEqual({
      x: Math.round((1 - half / 400) * 10000) / 10000, y: Math.round((half / 300) * 10000) / 10000,
    });
    // 사진보다 크면 가운데
    expect(clampLabelCenter({ x: 0.9, y: 0.2 }, { w: 500, h: 40 }, 0, photo)).toEqual({ x: 0.5, y: 0.2 });
    // 재지 못했으면(0) 0..1만
    expect(clampLabelCenter({ x: 1.2, y: -1 }, { w: 0, h: 0 }, 0, photo)).toEqual({ x: 1, y: 0 });
  });

  test('dragging a measured label to the edge commits a position that keeps it inside the photo', () => {
    const run = { preview: vi.fn(), commit: vi.fn() };
    const labels = [label('L1', { rotate: 0 })];
    render(
      <LabelLayer
        style={{}} blockId="p1" labels={labels} sizes={{ L1: { w: 200, h: 40 } }} scale={0.5}
        selectedId="L1" onSelect={vi.fn()} onPreview={run.preview} onCommit={run.commit}
      />,
    );
    (document.querySelector('.label-layer') as HTMLElement).getBoundingClientRect = () => rectOf(200, 150); // 400×300 사진을 반으로 줄여 그렸다
    const handle = screen.getByRole('button', { name: /예스~/ });
    fireEvent.pointerDown(handle, { button: 0, pointerId: 1, clientX: 100, clientY: 75 });
    fireEvent.pointerMove(handle, { pointerId: 1, clientX: 400, clientY: 75 });
    expect(run.preview).toHaveBeenLastCalledWith('L1', { x: 0.75, y: 0.5 });
    fireEvent.pointerUp(handle, { pointerId: 1, clientX: 400, clientY: 80 });
    expect(run.commit).toHaveBeenCalledWith('L1', { x: 0.75, y: 0.5333 });
  });

  test('arrow nudges stop where the measured label meets the photo edge', async () => {
    // jsdom은 글자를 재지 못한다: 그려진 자유 글자를 200×40으로 잰 것처럼 둔다.
    const width = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetWidth')!;
    const height = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight')!;
    Object.defineProperty(HTMLElement.prototype, 'offsetWidth', {
      configurable: true, get(this: HTMLElement) { return this.classList.contains('label') ? 200 : width.get!.call(this); },
    });
    Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
      configurable: true, get(this: HTMLElement) { return this.classList.contains('label') ? 40 : height.get!.call(this); },
    });
    try {
      const user = userEvent.setup();
      const story = makeStory({ items: [item('i1', '가로.jpg', [label('L1', { x: 0.7, rotate: 0 })]), item('i2', '세로.jpg')] });
      const { run } = renderPane(story, { blockId: 'p1', itemId: 'i1', labelId: 'L1' });
      const photoW = parseFloat((document.querySelector('figure[data-item-id="i1"]') as HTMLElement).style.width);
      await user.keyboard('{Shift>}{ArrowRight}{ArrowRight}{ArrowRight}{ArrowRight}{/Shift}');
      await waitFor(() => expect(run).toHaveBeenCalledTimes(1));
      expect(run).toHaveBeenCalledWith({
        type: 'updateLabel', blockId: 'p1', itemId: 'i1', labelId: 'L1', patch: { x: Math.round((1 - 100 / photoW) * 10000) / 10000, y: 0.5 },
      });
    } finally {
      Object.defineProperty(HTMLElement.prototype, 'offsetWidth', width);
      Object.defineProperty(HTMLElement.prototype, 'offsetHeight', height);
    }
  });

  test('clicking a label in the story selects it; Delete then runs removeLabel', async () => {
    const user = userEvent.setup();
    const { run, onSelect, rerender } = renderPane(makeStory(), null);
    await user.click(document.querySelector('.paper .label[data-label-id="L1"]') as HTMLElement);
    expect(onSelect).toHaveBeenLastCalledWith({ blockId: 'p1', itemId: 'i1', labelId: 'L1' });
    rerender(<StoryPane story={makeStory()} ctx={ctx} selected={{ blockId: 'p1', itemId: 'i1', labelId: 'L1' }} onSelect={onSelect} run={run} />);
    await user.keyboard('{Delete}');
    expect(run).toHaveBeenCalledWith({ type: 'removeLabel', blockId: 'p1', itemId: 'i1', labelId: 'L1' });
  });

  test('a burst of arrow keys moves the selected label and sends one updateLabel', async () => {
    const user = userEvent.setup();
    const { run } = renderPane(makeStory(), { blockId: 'p1', itemId: 'i1', labelId: 'L1' });
    await user.keyboard('{ArrowRight}{ArrowRight}{ArrowRight}{Shift>}{ArrowDown}{/Shift}');
    const drawn = document.querySelector('.paper .label[data-label-id="L1"]') as HTMLElement;
    expect(parseFloat(drawn.style.left)).toBeCloseTo(53, 6);
    expect(parseFloat(drawn.style.top)).toBeCloseTo(55, 6);
    expect(run).not.toHaveBeenCalled();
    await waitFor(() => expect(run).toHaveBeenCalledTimes(1));
    expect(run).toHaveBeenCalledWith({
      type: 'updateLabel', blockId: 'p1', itemId: 'i1', labelId: 'L1', patch: { x: 0.53, y: 0.55 },
    });
  });

  test('focus drag is available only in grid layout', async () => {
    const grid = makeStory({ layout: 'grid' });
    const { run, rerender } = renderPane(grid, { blockId: 'p1', itemId: 'i1' });
    const drag = screen.getByLabelText('끌어서 보이는 부분 옮기기');
    // 격자에서 i1은 600×633 칸, 사진은 4:3 → 가로로 244px 넘친다. 왼쪽으로 61px 끌면 오른쪽이 더 보인다.
    fireEvent.pointerDown(drag, { button: 0, pointerId: 2, clientX: 300, clientY: 300 });
    fireEvent.pointerMove(drag, { pointerId: 2, clientX: 239, clientY: 340 });
    const img = document.querySelector('figure[data-item-id="i1"] img') as HTMLElement;
    expect(img.style.objectPosition).toBe('75% 50%'); // 끄는 동안 바로 보인다
    fireEvent.pointerUp(drag, { pointerId: 2, clientX: 239, clientY: 340 });
    expect(run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledWith({ type: 'setFocus', blockId: 'p1', itemId: 'i1', focus: { x: 0.75, y: 0.5 } });
    await waitFor(() => expect(img.style.objectPosition).toBe('50% 50%'));

    // 다른 배치에서는 없다.
    for (const layout of ['row', 'column', 'bigTop', 'half'] as const) {
      rerender(<StoryPane story={makeStory({ layout })} ctx={ctx} selected={{ blockId: 'p1', itemId: 'i1' }} onSelect={vi.fn()} run={run} />);
      expect(screen.queryByLabelText('끌어서 보이는 부분 옮기기')).toBeNull();
    }
    // '자동'이 격자로 풀리면(가로 사진 4장) 있다. 사진 2장 '자동'은 격자가 아니다.
    rerender(<StoryPane story={makeStory()} ctx={ctx} selected={{ blockId: 'p1', itemId: 'i1' }} onSelect={vi.fn()} run={run} />);
    expect(screen.queryByLabelText('끌어서 보이는 부분 옮기기')).toBeNull();
    const four = makeStory({ items: ['a', 'b', 'c', 'd'].map((n) => item(n, '가로.jpg')) });
    rerender(<StoryPane story={four} ctx={ctx} selected={{ blockId: 'p1', itemId: 'a' }} onSelect={vi.fn()} run={run} />);
    expect(screen.getByLabelText('끌어서 보이는 부분 옮기기')).toBeTruthy();
    // 묶음만 골랐을 때는 없다.
    rerender(<StoryPane story={grid} ctx={ctx} selected={{ blockId: 'p1' }} onSelect={vi.fn()} run={run} />);
    expect(screen.queryByLabelText('끌어서 보이는 부분 옮기기')).toBeNull();
  });

  test('focusAfterDrag clamps to 0..1 and leaves an axis without overflow alone', () => {
    // 600×633 칸, 4:3 사진: 가로 244px 넘침, 세로 0
    expect(focusAfterDrag({ x: 0.5, y: 0.5 }, -61, 50, 600, 633, 4 / 3)).toEqual({ x: 0.75, y: 0.5 });
    expect(focusAfterDrag({ x: 0.5, y: 0.5 }, 1000, 0, 600, 633, 4 / 3)).toEqual({ x: 0, y: 0.5 });
    // 세로 사진이 넓은 칸에: 세로로 넘친다. 위로 끌면 아래가 더 보인다.
    // 600×300 칸, 1:2 사진: 세로 1200px로 그려져 900px 넘친다.
    expect(focusAfterDrag({ x: 0.5, y: 0.5 }, 0, -90, 600, 300, 0.5)).toEqual({ x: 0.5, y: 0.6 });
  });
});

describe('sequence block on screen (read-only for now)', () => {
  const cutName = (i: number) => `등록/_도구/컷/스윙-abc123-f${String(i * 10).padStart(5, '0')}.jpg`;
  const cutInfo = (i: number): AssetInfo => ({
    ref: ref(cutName(i)), aliases: [], kind: 'cut', name: cutName(i), bytes: 10, width: 1080, height: 1920, takenAt: null, topLuma: 0.2,
  });
  const seqCtx: RenderCtx = { ...ctx, assets: new Map([...ctx.assets, ...[0, 1, 2, 3].map((i) => [assetKey(ref(cutName(i))), cutInfo(i)] as const)]) };
  const seqStory = (): Story => ({
    ...makeStory(),
    blocks: [
      ...makeStory().blocks,
      {
        id: 's1', type: 'sequence', video: ref('스윙.mp4'), title: { text: '1조 스윙', color: 'auto', size: 34 },
        cuts: [0, 1, 2, 3].map((i) => ({ id: `c${i}`, src: ref(cutName(i)), t: i / 3 })),
      },
    ],
  });

  test('clicking a cut selects the whole sequence block, and Delete removes the block', async () => {
    const user = userEvent.setup();
    const run = vi.fn(async (_cmd: Command) => {});
    const onSelect = vi.fn();
    const { rerender } = render(<StoryPane story={seqStory()} ctx={seqCtx} selected={null} onSelect={onSelect} run={run} />);
    expect(document.querySelectorAll('.paper section[data-block-id="s1"] figure img')).toHaveLength(4);
    await user.click(document.querySelector('.paper figure[data-cut-id="c2"]') as HTMLElement);
    expect(onSelect).toHaveBeenLastCalledWith({ blockId: 's1' });
    rerender(<StoryPane story={seqStory()} ctx={seqCtx} selected={{ blockId: 's1' }} onSelect={onSelect} run={run} />);
    expect(document.querySelector('.mark-selected')).not.toBeNull();
    await user.keyboard('{Delete}');
    expect(run).toHaveBeenCalledWith({ type: 'removeBlock', blockId: 's1' });
  });

  test('the inspector shows the block title fields and a delete button, and nothing for layout', async () => {
    const user = userEvent.setup();
    const { run } = renderInspector(seqStory(), { blockId: 's1' });
    expect(screen.getByRole('heading', { name: '연속 컷' })).toBeTruthy();
    expect(screen.queryByRole('group', { name: '배치' })).toBeNull();
    expect(screen.queryByText('글자 추가')).toBeNull();
    await user.click(screen.getByRole('button', { name: '연속 컷 지우기' }));
    expect(run).toHaveBeenCalledWith({ type: 'removeBlock', blockId: 's1' });
    // 사진 묶음과 같은 회원 칸이 있다
    expect(screen.getAllByText('Allen').length).toBeGreaterThan(0);
  });
});
