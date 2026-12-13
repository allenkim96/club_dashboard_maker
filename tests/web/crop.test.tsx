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

  test('keys on the 확대 slider gather like the other crop keys: one setZoom after 0.4 s', async () => {
    const { run } = renderPane(storyWith('grid'), I1, ctx);
    fireEvent.click(screen.getByRole('button', { name: '자르기' }), { detail: 1 });
    const slider = screen.getByRole('slider', { name: '확대' }) as HTMLInputElement;
    // 브라우저처럼 누른다: 키를 막지 않으면 브라우저가 한 칸(step 0.01) 옮기고 input, 그리고 change를 낸다
    const press = (key: string) => {
      if (fireEvent.keyDown(slider, { key })) {
        const v = Math.min(4, Math.max(1, Number(slider.value) + (key === 'ArrowLeft' ? -0.01 : 0.01)));
        fireEvent.input(slider, { target: { value: String(v) } });
        fireEvent.change(slider);
      }
      fireEvent.keyUp(slider, { key });
    };
    press('ArrowRight');
    press('ArrowRight');
    press('ArrowRight');
    expect(run).not.toHaveBeenCalled();
    expect(img('i1').style.transform).toBe('scale(1.3)'); // 0.1배씩, 바로 보인다
    expect(screen.getByText('1.3배')).toBeTruthy();
    await wait(400);
    expect(run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledWith({ type: 'setZoom', blockId: 'p1', itemId: 'i1', zoom: 1.3, focus: { x: 0.5, y: 0.5 } });
    // End는 끝(4배)까지, 역시 모아서 한 번
    press('End');
    await wait(400);
    expect(run).toHaveBeenCalledTimes(2);
    expect(run).toHaveBeenLastCalledWith({ type: 'setZoom', blockId: 'p1', itemId: 'i1', zoom: 4, focus: { x: 0.5, y: 0.5 } });
  });

  test('a key right after a slide is not lost while the slide is on its way: slide to 2×, then 0 → back to 1×', async () => {
    let answer: () => void = () => {};
    const run = vi.fn((_cmd: unknown) => new Promise<void>((done) => (answer = done)));
    renderPane(storyWith('grid'), I1, ctx, { run });
    fireEvent.click(screen.getByRole('button', { name: '자르기' }), { detail: 1 });
    const slider = screen.getByRole('slider', { name: '확대' }) as HTMLInputElement;
    fireEvent.input(slider, { target: { value: '2' } });
    fireEvent.pointerUp(slider);
    expect(run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledWith({ type: 'setZoom', blockId: 'p1', itemId: 'i1', zoom: 2, focus: { x: 0.5, y: 0.5 } });
    // 답이 오기 전(문서는 아직 1배)에 `0`: 버리지 않고, 답이 온 뒤의 문서(2배)에서 1배로 돌아가는 setZoom이 된다
    key('0');
    await wait(400);
    expect(run).toHaveBeenCalledTimes(1); // 먼저 간 값의 답을 기다린다
    await act(async () => answer());
    await wait(0);
    expect(run).toHaveBeenCalledTimes(2);
    expect(run).toHaveBeenLastCalledWith({ type: 'setZoom', blockId: 'p1', itemId: 'i1', zoom: 1, focus: { x: 0.5, y: 0.5 } });
  });

  test('Enter leaves crop; Esc, pointercancel, lost capture and window blur stop a drag without sending', () => {
    const { run } = renderPane(storyWith('grid'), I1, ctx);
    fireEvent.dblClick(img('i1'));
    key('Enter');
    expect(layer()).toBeNull();
    expect(screen.getByRole('toolbar', { name: '사진 도구' })).toBeTruthy();

    fireEvent.dblClick(img('i1'));
    const stops: [string, () => void][] = [
      ['Esc', () => key('Escape')],
      ['pointercancel', () => fireEvent.pointerCancel(layer()!, { pointerId: 1 })],
      ['lostpointercapture', () => fireEvent.lostPointerCapture(layer()!, { pointerId: 1 })],
      ['window blur', () => fireEvent.blur(window)],
    ];
    for (const [name, stop] of stops) {
      pull(layer()!, [300, 300], [[239, 340]], { up: false });
      expect(img('i1').style.objectPosition, name).toBe('75% 50%');
      stop();
      expect(img('i1').style.objectPosition, name).toBe('50% 50%'); // 미리 보기를 걷는다
      expect(layer(), name).not.toBeNull(); // Esc는 끌기만 그만둔다(자르기에서 나가기보다 먼저)
      fireEvent.pointerUp(layer()!, { pointerId: 1, clientX: 239, clientY: 340 });
      expect(run, name).not.toHaveBeenCalled();
    }
  });

  test('처음으로 sends the same command the 0 key sends', async () => {
    // 확대는 1배 그대로, 보이는 부분만 옮겨 두었다: 둘 다 setFocus(가운데)
    const { run } = renderPane(storyWith('grid', { focus: { x: 0.7, y: 0.5 } }), I1, ctx);
    fireEvent.dblClick(img('i1'));
    key('0');
    await wait(400);
    expect(run).toHaveBeenCalledTimes(1);
    const byKey = run.mock.calls[0]![0];
    expect(byKey).toEqual({ type: 'setFocus', blockId: 'p1', itemId: 'i1', focus: { x: 0.5, y: 0.5 } });
    fireEvent.click(screen.getByRole('button', { name: '처음으로' }));
    expect(run).toHaveBeenCalledTimes(2);
    expect(run.mock.calls[1]![0]).toEqual(byKey);
  });

  test('the bar is placed again when it turns into the crop bar and back', () => {
    // jsdom은 띠를 재지 못한다: 사진 띠를 300px, 자르기 띠를 420px로 잰 것처럼 둔다(가운데는 같다 → 60px 왼쪽)
    const width = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetWidth')!;
    Object.defineProperty(HTMLElement.prototype, 'offsetWidth', {
      configurable: true,
      get(this: HTMLElement) {
        const name = this.classList.contains('toolbar') ? this.getAttribute('aria-label') : null;
        return name === '사진 도구' ? 300 : name === '자르기 도구' ? 420 : width.get!.call(this);
      },
    });
    try {
      renderPane(storyWith('grid'), { blockId: 'p1', itemId: 'i2' }, ctx);
      const left = () => parseFloat((document.querySelector('.toolbar-anchor') as HTMLElement).style.left);
      const photoBar = left();
      expect(photoBar).toBeGreaterThan(100);
      fireEvent.dblClick(img('i2'));
      expect(cropBar()).not.toBeNull();
      expect(left()).toBe(photoBar - 60);
      key('Escape');
      expect(left()).toBe(photoBar);
    } finally {
      Object.defineProperty(HTMLElement.prototype, 'offsetWidth', width);
    }
  });

  test('keyboard focus: entering by key goes to the slider; leaving gives it back to 자르기, or to the photo', () => {
    const { show } = renderPane(storyWith('grid'), I1, ctx);
    const slider = () => screen.queryByRole('slider', { name: '확대' });
    const cropButton = () => screen.getByRole('button', { name: '자르기' });
    // Enter on the selected photo → slider. Esc on the slider → back to 자르기
    key('Enter');
    expect(slider()).not.toBeNull();
    expect(document.activeElement).toBe(slider());
    fireEvent.keyDown(slider()!, { key: 'Escape' });
    expect(layer()).toBeNull();
    expect(document.activeElement).toBe(cropButton());
    // 자르기 pressed with a key (click with detail 0) → slider. Enter on the slider → back to 자르기
    fireEvent.click(cropButton(), { detail: 0 });
    expect(document.activeElement).toBe(slider());
    fireEvent.keyDown(slider()!, { key: 'Enter' });
    expect(layer()).toBeNull();
    expect(document.activeElement).toBe(cropButton());
    // With the mouse, focus is not moved
    cropButton().blur();
    fireEvent.click(cropButton(), { detail: 1 });
    expect(layer()).not.toBeNull();
    expect(document.activeElement).toBe(document.body);
    key('Escape');
    expect(document.activeElement).toBe(document.body);
    // The button is gone (the selection was cleared while the slider had focus) → the photo
    key('Enter');
    expect(document.activeElement).toBe(slider());
    show(storyWith('grid'), null);
    expect(layer()).toBeNull();
    expect(document.activeElement).toBe(fig('i1'));
  });

  test('a turn spins the picture about the box centre, also when it is zoomed', () => {
    const calls: { el: Element; frames: Keyframe[] }[] = [];
    (HTMLElement.prototype as { animate?: unknown }).animate = function (this: HTMLElement, frames: Keyframe[]) {
      calls.push({ el: this, frames });
      return {} as Animation;
    };
    try {
      const zoomed = { zoom: 2, focus: { x: 0.3, y: 0.6 } };
      const { show } = renderPane(storyWith('grid', { ...zoomed, turn: 270 }), I1, ctx);
      // 270 → 0: 돌리지 않은 그림은 transform-origin이 보이는 점이다. 가운데를 돌도록 확대를 가운데 기준으로 다시 적는다
      show(storyWith('grid', zoomed));
      const rest = 'translate(-20%, 10%) scale(2) translate(20%, -10%)';
      expect(calls.find((c) => c.el === img('i1'))?.frames).toEqual([
        { transformOrigin: '50% 50%', transform: `rotate(-90deg) ${rest}` },
        { transformOrigin: '50% 50%', transform: `rotate(0deg) ${rest}` },
      ]);
      // 0 → 90: 감싼 span.turn이 제 가운데(= 칸의 가운데)를 돈다
      calls.length = 0;
      show(storyWith('grid', { ...zoomed, turn: 90 }));
      const span = fig('i1').querySelector('.turn');
      expect(span).not.toBeNull();
      expect(calls.find((c) => c.el === span)?.frames).toEqual([{ rotate: '-90deg' }, { rotate: '0deg' }]);
    } finally {
      delete (HTMLElement.prototype as { animate?: unknown }).animate;
    }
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

describe('crop layer on decorated photos', () => {
  const circles = (): Story => {
    const s: Story = {
      version: 1, rev: 3, title: '활동', width: 1200, exports: [],
      blocks: [{ id: 'p1', type: 'photos', layout: 'circles', items: [item('i1', '가로.jpg'), item('i2', '세로.jpg')] }],
    };
    return { ...s, version: docVersion(s) };
  };

  test('a face card crops inside its circle square', () => {
    renderPane(circles(), I1, ctx);
    const f = fig('i1');
    const w = parseFloat(f.style.width);
    fireEvent.dblClick(img('i1'));
    const l = layer()!;
    expect(l).not.toBeNull();
    // 칸 폭 = 지름 d (이 줄은 2장: 340), 정사각이고 칸의 위쪽에 놓인다
    expect(parseFloat(l.style.width)).toBe(w);
    expect(l.style.height).toBe(l.style.width);
    expect(l.style.top).toBe(f.style.top);
    expect(parseFloat(l.style.height)).toBeLessThan(parseFloat(f.style.height));
  });

  test('a framed photo crops inside its 14px frame', () => {
    const s: Story = {
      version: 1, rev: 3, title: '활동', width: 1200, exports: [],
      blocks: [{ id: 'p1', type: 'photos', layout: 'inset', items: [item('i1', '가로.jpg'), item('i2', '세로.jpg')] }],
    };
    renderPane({ ...s, version: docVersion(s) }, { blockId: 'p1', itemId: 'i2' }, ctx);
    const f = fig('i2');
    fireEvent.dblClick(img('i2'));
    const l = layer()!;
    expect(parseFloat(l.style.left)).toBe(parseFloat(f.style.left) + 14);
    expect(parseFloat(l.style.top)).toBe(parseFloat(f.style.top) + 14);
    expect(parseFloat(l.style.width)).toBe(parseFloat(f.style.width) - 28);
    expect(parseFloat(l.style.height)).toBe(parseFloat(f.style.height) - 28);
  });
});
