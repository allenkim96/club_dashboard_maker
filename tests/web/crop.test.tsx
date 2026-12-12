// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { focusAfterZoom, MISSING_ASPECT } from '../../src/core/place';
import { docVersion, type LayoutKind, type PhotoItem, type PhotosBlock, type Story } from '../../src/core/types';
import { aspectList, aspectsOf } from '../../src/web/bundle';
import { ctxOf, fakeLayout, fig, photoAsset, pull, renderPane } from '../helpers/weblayout';

// 묶음 p1: 사진 i1 '가로.jpg' 1600×1200, i2 '세로.jpg' 900×1600
const ctx = ctxOf([photoAsset('가로.jpg', 1600, 1200), photoAsset('세로.jpg', 900, 1600)]);

const item = (id: string, path: string, over: Partial<PhotoItem> = {}): PhotoItem => ({
  id, src: { root: 'activity', path }, focus: { x: 0.5, y: 0.5 }, labels: [], ...over,
});

function storyWith(layout: LayoutKind = 'grid', i1: Partial<PhotoItem> = {}): Story {
  const s: Story = {
    version: 1, rev: 3, title: '활동', width: 1200, exports: [],
    blocks: [
      { id: 'p1', type: 'photos', layout, items: [item('i1', '가로.jpg', i1), item('i2', '세로.jpg')] },
      { id: 't1', type: 'text', paragraphs: ['베르힐 첫 홀'] },
    ],
  };
  return { ...s, version: docVersion(s) };
}

const I1 = { blockId: 'p1', itemId: 'i1' };
const layer = () => screen.queryByLabelText('끌어서 보이는 부분 옮기기') as HTMLElement | null;
const cropBar = () => screen.queryByRole('toolbar', { name: '자르기 도구' });
const img = (itemId: string) => fig(itemId).querySelector('img') as HTMLImageElement;
const key = (k: string, more: object = {}) => fireEvent.keyDown(document.body, { key: k, ...more });
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

function rect(left: number, top: number, width: number, height: number): DOMRect {
  return { left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) } as DOMRect;
}

let restore: () => void = () => {};
beforeEach(() => {
  restore = fakeLayout();
  vi.useFakeTimers();
});
afterEach(() => {
  cleanup();
  restore();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('bundle aspects', () => {
  test('aspectList and aspectsOf give the aspects the renderer uses: before the turn, aliases found, 4/3 when missing', () => {
    const shared = { ...photoAsset('원본.jpg', 1600, 1200), aliases: [{ root: 'activity' as const, path: '복사본.jpg' }] };
    const assets = ctxOf([shared, photoAsset('세로.jpg', 900, 1600)]).assets;
    const block: PhotosBlock = {
      id: 'p', type: 'photos', layout: 'auto',
      items: [item('a', '복사본.jpg', { turn: 90 }), item('b', '세로.jpg'), item('c', '없는.jpg')],
    };
    expect(aspectList(block, assets)).toEqual([1600 / 1200, 900 / 1600, MISSING_ASPECT]);
    expect(aspectsOf(block, assets)).toEqual({ a: 1600 / 1200, b: 900 / 1600, c: MISSING_ASPECT });
  });
});

describe('crop mode', () => {
  test('double-click, Enter on the selected photo, and 자르기 all enter crop; Esc leaves it and keeps the selection', () => {
    const { onSelect, show } = renderPane(storyWith(), I1, ctx);
    expect(layer()).toBeNull();
    expect(fig('i1').title).toBe('두 번 누르면 자르기'); // 고른 사진에만
    expect(fig('i2').title).toBe('');

    // 두 번 누르기
    fireEvent.dblClick(img('i1'));
    expect(layer()).not.toBeNull();
    expect(cropBar()).not.toBeNull();
    expect(document.querySelectorAll('.crop-layer .crop-third')).toHaveLength(4); // 삼등분 선
    key('Escape');
    expect(layer()).toBeNull();
    expect(cropBar()).toBeNull();
    expect(screen.getByRole('toolbar', { name: '사진 도구' })).toBeTruthy();
    expect(onSelect).not.toHaveBeenCalledWith(null);

    // 고른 사진에서 Enter
    key('Enter');
    expect(layer()).not.toBeNull();
    key('Escape');
    expect(layer()).toBeNull();

    // 단추에 초점이 있으면 Enter는 그 단추의 일이다
    const button = screen.getByRole('button', { name: '자르기' });
    button.focus();
    fireEvent.keyDown(button, { key: 'Enter' });
    expect(layer()).toBeNull();
    button.blur();

    // 띠의 자르기
    fireEvent.click(screen.getByRole('button', { name: '자르기' }));
    expect(layer()).not.toBeNull();
    expect(cropBar()).not.toBeNull();
    key('Escape');
    expect(layer()).toBeNull();
    expect(onSelect).not.toHaveBeenCalledWith(null);
    key('Escape');
    expect(onSelect).toHaveBeenCalledWith(null);

    // 고르지 않은 사진도 두 번 누르면 고르고 자르기로 들어간다
    show(storyWith(), null);
    fireEvent.dblClick(img('i2'));
    expect(onSelect).toHaveBeenLastCalledWith({ blockId: 'p1', itemId: 'i2' });
    show(storyWith(), { blockId: 'p1', itemId: 'i2' });
    expect(layer()).not.toBeNull();
    expect(layer()!.style.left).toBe(fig('i2').style.left);
  });

  test('without crop mode there is no focus drag, in any layout', () => {
    for (const layout of ['row', 'column', 'bigTop', 'grid', 'half', 'auto'] as const) {
      renderPane(storyWith(layout), I1, ctx);
      expect(layer()).toBeNull();
      // 자르기는 어느 묶음에서나 된다
      fireEvent.dblClick(img('i1'));
      expect(layer()).not.toBeNull();
      cleanup();
    }
  });

  test('dragging inside the box sends one setFocus on release', () => {
    const { run } = renderPane(storyWith('grid'), I1, ctx);
    expect(layer()).toBeNull(); // 격자에서도 자르기 밖에서는 없다
    fireEvent.dblClick(img('i1'));
    // 격자에서 i1은 600×633 칸, 사진은 4:3 → 가로로 244px 넘친다. 왼쪽으로 61px 끌면 오른쪽이 더 보인다.
    pull(layer()!, [300, 300], [[239, 340]], { up: false });
    expect(img('i1').style.objectPosition).toBe('75% 50%'); // 끄는 동안 바로 보인다
    expect(run).not.toHaveBeenCalled();
    fireEvent.pointerUp(layer()!, { pointerId: 1, clientX: 239, clientY: 340 });
    expect(run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledWith({ type: 'setFocus', blockId: 'p1', itemId: 'i1', focus: { x: 0.75, y: 0.5 } });
    // 제자리에서 누르고 떼면 아무것도 보내지 않는다
    pull(layer()!, [300, 300], [[301, 301]]);
    expect(run).toHaveBeenCalledTimes(1);
    expect(layer()).not.toBeNull(); // 누르기는 자르기를 끝내지 않는다
  });

  test('dragging a turned photo moves what is seen the way the pointer goes', () => {
    // '쌓기' 묶음에 사진 하나: '가로.jpg'(4:3)를 90도 돌려 세로(3:4)로 그린다 → 칸 1200×1600. 2배면 보이는 그림이 2400×3200:
    // 가로로 1200px, 세로로 1600px 넘친다. 왼쪽으로 120px 끌면 오른쪽이 0.1 더, 아래로 160px 끌면 위가 0.1 더 보인다.
    const story: Story = {
      version: 2, rev: 3, title: '활동', width: 1200, exports: [],
      blocks: [{ id: 'p2', type: 'photos', layout: 'column', items: [item('k', '가로.jpg', { turn: 90, zoom: 2 })] }],
    };
    const { run } = renderPane(story, { blockId: 'p2', itemId: 'k' }, ctx);
    expect([fig('k').style.width, fig('k').style.height]).toEqual(['1200px', '1600px']);
    fireEvent.dblClick(img('k'));
    pull(layer()!, [600, 800], [[480, 960]]);
    expect(run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledWith({ type: 'setFocus', blockId: 'p2', itemId: 'k', focus: { x: 0.6, y: 0.4 } });
  });

  test('wheel over the cropped photo is prevented; outside it is not; Ctrl+wheel is left alone', () => {
    renderPane(storyWith('grid'), I1, ctx);
    fireEvent.dblClick(img('i1'));
    // 자르기 층에 wheel(deltaY −100): 막고, 확대한다
    expect(fireEvent.wheel(layer()!, { deltaY: -100, clientX: 300, clientY: 300 })).toBe(false);
    expect(img('i1').style.transform).toBe('scale(1.1)');
    // 종이의 다른 곳: 막지 않는다
    expect(fireEvent.wheel(img('i2'), { deltaY: -100, clientX: 900, clientY: 300 })).toBe(true);
    // Ctrl+휠은 종이의 배율이다: 막지 않고 확대도 그대로
    expect(fireEvent.wheel(layer()!, { deltaY: -100, ctrlKey: true, clientX: 300, clientY: 300 })).toBe(true);
    expect(img('i1').style.transform).toBe('scale(1.1)');
  });

  test('wheels inside 0.4 s are one setZoom with the focus', async () => {
    const { run } = renderPane(storyWith('grid'), I1, ctx);
    fireEvent.dblClick(img('i1'));
    // 격자, i1(칸 600×633, 비율 4/3), 배율 1. 자르기 층은 화면 (0, 0)에서 600×633
    layer()!.getBoundingClientRect = () => rect(0, 0, 600, 633);
    for (let i = 0; i < 3; i++) {
      fireEvent.wheel(layer()!, { deltaY: -100, clientX: 150, clientY: 100 });
      await wait(100);
    }
    expect(run).not.toHaveBeenCalled();
    await wait(400);
    expect(run).toHaveBeenCalledTimes(1);
    // p = (150, 100): 칸의 왼쪽 위에서 잰 이야기 px. 확대 값은 cleanZoom을 지난 1.1, 1.2, 1.3이다
    // (반올림이 없으면 1 + 0.1 + 0.1 + 0.1 = 1.3000000000000003)
    const p = { x: 150, y: 100 };
    const f1 = focusAfterZoom({ x: 0.5, y: 0.5 }, 1, 1.1, p, 600, 633, 4 / 3);
    const f2 = focusAfterZoom(f1, 1.1, 1.2, p, 600, 633, 4 / 3);
    const f3 = focusAfterZoom(f2, 1.2, 1.3, p, 600, 633, 4 / 3);
    expect(f3.x).toBeLessThan(0.5); // 왼쪽 위를 붙잡았다: 그쪽으로 간다
    expect(run).toHaveBeenCalledWith({ type: 'setZoom', blockId: 'p1', itemId: 'i1', zoom: 1.3, focus: f3 });
  });

  test('crop keys inside 0.4 s are one command', async () => {
    const { run, show } = renderPane(storyWith('grid'), I1, ctx);
    fireEvent.dblClick(img('i1'));
    // 격자(가로로만 넘친다): ArrowRight ×2, ArrowUp → 1%씩, 넘치지 않는 쪽은 그대로
    key('ArrowRight');
    key('ArrowRight');
    key('ArrowUp');
    expect(run).not.toHaveBeenCalled();
    expect(img('i1').style.objectPosition).toBe('52% 50%');
    await wait(400);
    expect(run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenLastCalledWith({ type: 'setFocus', blockId: 'p1', itemId: 'i1', focus: { x: 0.52, y: 0.5 } });
    // Shift+ArrowRight는 5%
    key('ArrowRight', { shiftKey: true });
    await wait(400);
    expect(run).toHaveBeenCalledTimes(2);
    expect(run).toHaveBeenLastCalledWith({ type: 'setFocus', blockId: 'p1', itemId: 'i1', focus: { x: 0.55, y: 0.5 } });
    // `+` ×2 → 1.2(cleanZoom을 지난 값. 반올림이 없으면 1.2000000000000002). 가운데를 붙잡으니 focus는 가운데 그대로
    key('+');
    key('+');
    await wait(400);
    expect(run).toHaveBeenCalledTimes(3);
    expect(run).toHaveBeenLastCalledWith({ type: 'setZoom', blockId: 'p1', itemId: 'i1', zoom: 1.2, focus: { x: 0.5, y: 0.5 } });
    // 서버가 답했다: 문서는 1.2배. `0`은 처음으로(1배, 가운데)
    show(storyWith('grid', { zoom: 1.2, focus: { x: 0.7, y: 0.5 } }));
    key('0');
    await wait(400);
    expect(run).toHaveBeenCalledTimes(4);
    expect(run).toHaveBeenLastCalledWith({ type: 'setZoom', blockId: 'p1', itemId: 'i1', zoom: 1, focus: { x: 0.5, y: 0.5 } });
    // `−`는 축소: 1.2 → 1.1
    key('-');
    await wait(400);
    expect(run).toHaveBeenCalledTimes(5);
    expect(run).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'setZoom', zoom: 1.1 }));
    // Ctrl과 함께면 종이 배율의 키다: 건드리지 않는다
    key('+', { ctrlKey: true });
    await wait(400);
    expect(run).toHaveBeenCalledTimes(5);
  });

  test('the slider sends one setZoom on release; 처음으로 resets; 완료 and a click outside leave crop', async () => {
    const { run, onSelect, show } = renderPane(storyWith('grid'), I1, ctx);
    fireEvent.click(screen.getByRole('button', { name: '자르기' }));
    const slider = screen.getByRole('slider', { name: '확대' }) as HTMLInputElement;
    expect([slider.min, slider.max, slider.step, slider.value]).toEqual(['1', '4', '0.01', '1']);
    expect(screen.getByText('1.0배')).toBeTruthy();
    fireEvent.input(slider, { target: { value: '1.5' } });
    fireEvent.input(slider, { target: { value: '2' } });
    expect(img('i1').style.transform).toBe('scale(2)'); // 끄는 동안 바로 보인다
    expect(screen.getByText('2.0배')).toBeTruthy();
    expect(run).not.toHaveBeenCalled();
    fireEvent.pointerUp(slider);
    expect(run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledWith({ type: 'setZoom', blockId: 'p1', itemId: 'i1', zoom: 2, focus: { x: 0.5, y: 0.5 } });
    await wait(0);

    // 축소·확대 단추는 누를 때마다 한 번
    show(storyWith('grid', { zoom: 2, focus: { x: 0.3, y: 0.6 } }));
    fireEvent.click(screen.getByRole('button', { name: '확대' }));
    expect(run).toHaveBeenCalledTimes(2);
    expect(run).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'setZoom', zoom: 2.1 }));
    await wait(0);

    // 처음으로: 1배, 가운데
    fireEvent.click(screen.getByRole('button', { name: '처음으로' }));
    expect(run).toHaveBeenCalledTimes(3);
    expect(run).toHaveBeenLastCalledWith({ type: 'setZoom', blockId: 'p1', itemId: 'i1', zoom: 1, focus: { x: 0.5, y: 0.5 } });
    await wait(0);

    // 완료: 자르기에서 나가고 사진은 고른 채로
    fireEvent.click(screen.getByRole('button', { name: '완료' }));
    expect(layer()).toBeNull();
    expect(screen.getByRole('toolbar', { name: '사진 도구' })).toBeTruthy();
    expect(onSelect).not.toHaveBeenCalled();

    // 밖 누르기: 그 누르기는 평소대로(다른 사진을 고른다), 자르기는 끝난다
    fireEvent.click(screen.getByRole('button', { name: '자르기' }));
    expect(layer()).not.toBeNull();
    fireEvent.click(img('i2'));
    expect(onSelect).toHaveBeenLastCalledWith({ blockId: 'p1', itemId: 'i2' });
    show(storyWith('grid', { zoom: 2, focus: { x: 0.3, y: 0.6 } }), { blockId: 'p1', itemId: 'i2' });
    expect(layer()).toBeNull();
    show(storyWith('grid', { zoom: 2, focus: { x: 0.3, y: 0.6 } }), I1);
    expect(layer()).toBeNull(); // 다시 골라도 자르기가 아니다
    expect(cropBar()).toBeNull();
  });

  test('돌리기 sends turnPhoto', () => {
    const { run } = renderPane(storyWith('grid'), I1, ctx);
    const turn = screen.getByRole('button', { name: '돌리기' });
    expect(turn.title).toBe('돌리기');
    expect(turn.textContent).toBe(''); // 아이콘만
    fireEvent.click(turn);
    expect(run).toHaveBeenCalledWith({ type: 'turnPhoto', blockId: 'p1', itemId: 'i1' });
  });

  test('leaving crop sends what was waiting', () => {
    const { run } = renderPane(storyWith('grid'), I1, ctx);
    fireEvent.dblClick(img('i1'));
    fireEvent.wheel(layer()!, { deltaY: -100, clientX: 300, clientY: 300 });
    expect(run).not.toHaveBeenCalled();
    key('Escape');
    expect(layer()).toBeNull();
    expect(run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledWith(expect.objectContaining({ type: 'setZoom', blockId: 'p1', itemId: 'i1', zoom: 1.1 }));
  });
});
