// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { Handle } from '../../src/core/place';
import type { Block, Box, Label, Story } from '../../src/core/types';
import { HANDLE_NAMES } from '../../src/web/PhotoHandles';
import { B, bundle, photoItem, ref, storyOf } from '../helpers/bundles';
import { ctxOf, fakeLayout, fig, photoAsset, pull, renderPane } from '../helpers/weblayout';

// 직접 놓은 묶음 p: a B(0,0,400,300)(글자 L1이 x 0.9, y 0.5, rotate 0), b B(600,0,600,800). 아래에 글 t1. 고른 것은 a
const ctx = ctxOf([photoAsset('a.jpg', 400, 300), photoAsset('b.jpg', 600, 800), photoAsset('세로반.jpg', 800, 1600)]);
const L1: Label = { id: 'L1', text: '예스~', x: 0.9, y: 0.5, rotate: 0, color: '#F2792B', size: 34 };
const text = (id: string): Block => ({ id, type: 'text', paragraphs: ['베르힐 첫 홀'] });
function freeStory(a: Box = B(0, 0, 400, 300)): Story {
  return storyOf(bundle('p', [photoItem('a', { box: a, labels: [L1] }), photoItem('b', { box: B(600, 0, 600, 800) })]), text('t1'));
}
const A_SELECTED = { blockId: 'p', itemId: 'a' };
const ASPECTS = { a: 400 / 300, b: 600 / 800 };

/** 설계 9.8·계획 Task 17의 이름 그대로(HANDLE_NAMES를 거치지 않고 적는다) */
const NAMES: Record<Handle, string> = {
  nw: '왼쪽 위 모서리, 끌어서 크기 바꾸기',
  n: '위 변, 끌어서 크기 바꾸기',
  ne: '오른쪽 위 모서리, 끌어서 크기 바꾸기',
  e: '오른쪽 변, 끌어서 크기 바꾸기',
  se: '오른쪽 아래 모서리, 끌어서 크기 바꾸기',
  s: '아래 변, 끌어서 크기 바꾸기',
  sw: '왼쪽 아래 모서리, 끌어서 크기 바꾸기',
  w: '왼쪽 변, 끌어서 크기 바꾸기',
};
const handle = (h: Handle) => screen.getByRole('button', { name: NAMES[h] });
const handleNames = () => Array.from(document.querySelectorAll('.photo-handles button')).map((b) => b.getAttribute('aria-label'));
const size = () => document.querySelector('.resize-size') as HTMLElement | null;
const toolbar = () => document.querySelector('.toolbar-anchor .toolbar');
const photosOf = (blockId: string) => document.querySelector(`section[data-block-id="${blockId}"] > .photos`) as HTMLElement;
const up = (el: Element, x: number, y: number, more: object = {}) => fireEvent.pointerUp(el, { pointerId: 1, button: 0, clientX: x, clientY: y, ...more });
const boxOf = (el: HTMLElement) => [el.style.left, el.style.top, el.style.width, el.style.height];
/** 보낸 명령의 답(약속)을 기다린다 */
const settle = () => act(async () => {});

/** 이제부터 window에 거는 듣기를 적는다. leftover()는 아직 거두지 않은 것들의 종류 */
function watchWindow(): { leftover(): string[] } {
  const live: { type: string; fn: unknown; capture: boolean }[] = [];
  const realAdd = window.addEventListener;
  const realRemove = window.removeEventListener;
  const capture = (o: unknown) => (typeof o === 'boolean' ? o : Boolean((o as EventListenerOptions | undefined)?.capture));
  vi.spyOn(window, 'addEventListener').mockImplementation((...a: Parameters<Window['addEventListener']>) => {
    live.push({ type: a[0], fn: a[1], capture: capture(a[2]) });
    realAdd.apply(window, a);
  });
  vi.spyOn(window, 'removeEventListener').mockImplementation((...a: Parameters<Window['removeEventListener']>) => {
    const i = live.findIndex((l) => l.type === a[0] && l.fn === a[1] && l.capture === capture(a[2]));
    if (i >= 0) live.splice(i, 1);
    realRemove.apply(window, a);
  });
  return { leftover: () => live.map((l) => l.type) };
}

let restore: () => void = () => {};
beforeEach(() => {
  restore = fakeLayout();
});
afterEach(() => {
  cleanup();
  restore();
  vi.restoreAllMocks();
});

describe('resize handles on a selected photo (설계 9.3)', () => {
  test('a selected photo has eight named handles out of the tab order; a selected block has none', () => {
    expect(HANDLE_NAMES).toEqual(NAMES);
    const { show } = renderPane(freeStory(), A_SELECTED, ctx);
    expect(handleNames()).toEqual([NAMES.nw, NAMES.n, NAMES.ne, NAMES.e, NAMES.se, NAMES.s, NAMES.sw, NAMES.w]);
    for (const h of ['nw', 'ne', 'se', 'sw'] as const) {
      expect(handle(h).tabIndex, h).toBe(-1);
      expect(handle(h).title, h).toBe('끌어서 크기 바꾸기. Shift를 누르면 비율을 지킵니다');
    }
    for (const h of ['n', 'e', 's', 'w'] as const) {
      expect(handle(h).tabIndex, h).toBe(-1);
      expect(handle(h).title, h).toBe('끌어서 크기 바꾸기');
    }
    // 손잡이 층은 사진의 화면 자리에 선다. 손잡이 밖은 포인터를 막지 않는다(사진 끌기가 그 아래에서 시작한다): CSS가 맡는다
    const layer = document.querySelector('.photo-handles') as HTMLElement;
    expect(boxOf(layer)).toEqual(['0px', '0px', '400px', '300px']);
    expect(layer.dataset.overlayBlock).toBe('p'); // 자료 칸의 사진을 그 위에 놓아도 그 묶음으로 본다
    show(freeStory(), { blockId: 'p' });
    expect(handleNames()).toEqual([]);
    show(freeStory(), { blockId: 'p', itemId: 'a', labelId: 'L1' });
    expect(handleNames()).toEqual([]); // 글자를 고른 동안은 글자의 손잡이만
  });

  test('an edge handle changes one side and sends one setItemBox', async () => {
    const { run, onSelect } = renderPane(freeStory(), A_SELECTED, ctx);
    // 'e'를 화면 +100(세로로도 움직였지만 변 손잡이는 가로만 본다)
    pull(handle('e'), [400, 150], [[450, 200], [500, 250]], { up: false });
    expect(boxOf(fig('a'))).toEqual(['0px', '0px', '500px', '300px']);
    expect(toolbar()).toBeNull(); // 끄는 동안 도구 띠는 숨는다
    expect(run).not.toHaveBeenCalled();
    up(handle('e'), 500, 250);
    fireEvent.click(handle('e'));
    expect(run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledWith({ type: 'setItemBox', blockId: 'p', itemId: 'a', box: { x: 0, y: 0, w: 500, h: 300 }, aspects: ASPECTS });
    expect(onSelect).not.toHaveBeenCalled(); // 손잡이를 누른 click은 고른 것을 바꾸지 않는다
    expect(toolbar()).not.toBeNull();
    expect(boxOf(fig('a'))).toEqual(['0px', '0px', '500px', '300px']); // 답을 기다리는 동안 놓은 크기 그대로
    await settle();

    cleanup();

    // 왼쪽 위 모서리: 오른쪽 아래 모서리가 그대로다
    const second = renderPane(freeStory(B(100, 100, 400, 300)), A_SELECTED, ctx);
    pull(handle('nw'), [100, 100], [[60, 40]]);
    expect(second.run).toHaveBeenCalledTimes(1);
    expect(second.run).toHaveBeenCalledWith(expect.objectContaining({ itemId: 'a', box: { x: 60, y: 40, w: 440, h: 360 } }));
    await settle();
  });

  test('Shift on a corner keeps the ratio', async () => {
    const { run } = renderPane(freeStory(), A_SELECTED, ctx);
    // 비율 없이: 폭만 b의 가장자리(600)에 막히고 높이는 그대로
    pull(handle('se'), [400, 300], [[800, 300]]);
    expect(run).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'setItemBox', box: { x: 0, y: 0, w: 600, h: 300 } }));
    await settle();
    // 'se'를 (+400, 0), shiftKey → 4:3으로 커지다 b에 닿는다
    pull(handle('se'), [400, 300], [[800, 300]], { shiftKey: true });
    expect(run).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'setItemBox', box: { x: 0, y: 0, w: 600, h: 450 } }));
    await settle();
    // 끄는 도중에 Shift를 누르고 떼면 그 자리에서 바뀐다
    pull(handle('se'), [400, 300], [[800, 300]], { up: false });
    expect(fig('a').style.height).toBe('300px');
    fireEvent.keyDown(document.body, { key: 'Shift', shiftKey: true });
    expect(boxOf(fig('a'))).toEqual(['0px', '0px', '600px', '450px']);
    fireEvent.keyUp(document.body, { key: 'Shift' });
    expect(boxOf(fig('a'))).toEqual(['0px', '0px', '600px', '300px']);
    up(handle('se'), 800, 300);
    await settle();
    // Shift는 변 손잡이에서는 아무 일도 하지 않는다
    pull(handle('e'), [400, 150], [[500, 150]], { shiftKey: true });
    expect(run).toHaveBeenLastCalledWith(expect.objectContaining({ box: { x: 0, y: 0, w: 500, h: 300 } }));
    await settle();
  });

  test('the size is written under the box while dragging', async () => {
    renderPane(freeStory(), A_SELECTED, ctx);
    expect(size()).toBeNull();
    pull(handle('e'), [400, 150], [[500, 150]], { up: false });
    expect(screen.getByText('500 × 300')).toBe(size());
    expect(size()!.classList.contains('num')).toBe(true); // 고정폭 숫자
    expect([size()!.style.left, size()!.style.top]).toEqual(['250px', '300px']); // 칸 아래 가운데(화면 px)
    fireEvent.pointerMove(handle('e'), { pointerId: 1, buttons: 1, clientX: 450, clientY: 150 });
    expect(size()!.textContent).toBe('450 × 300');
    up(handle('e'), 450, 150);
    expect(size()).toBeNull(); // 놓으면 사라진다
    await settle();
  });

  test('shrinking pulls a label inside and sends it in the same command', async () => {
    // jsdom은 글자를 재지 못한다(잰 크기 0이면 clampLabelCenter는 0..1로만 자른다): 그려진 .label의 offsetWidth·offsetHeight를 60·40으로 둔다
    // (overlays.test.tsx의 방식: classList.contains('label')이면 60/40, 아니면 fakeLayout의 값. 끝에 되돌린다)
    const width = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetWidth')!;
    const height = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight')!;
    Object.defineProperty(HTMLElement.prototype, 'offsetWidth', {
      configurable: true, get(this: HTMLElement) { return this.classList.contains('label') ? 60 : width.get!.call(this); },
    });
    Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
      configurable: true, get(this: HTMLElement) { return this.classList.contains('label') ? 40 : height.get!.call(this); },
    });
    try {
      const { run } = renderPane(freeStory(), A_SELECTED, ctx);
      const drawn = () => document.querySelector('.paper .label[data-label-id="L1"]') as HTMLElement;
      // 'e'를 −300 → setItemBox 한 번: box.w 100, labels [{ id: 'L1', x: 0.7, y: 0.5 }] (100px 칸에서 폭 60인 글자의 가운데는 0.3~0.7)
      pull(handle('e'), [400, 150], [[100, 150]], { up: false });
      expect(drawn().style.left).toBe('70%'); // 끄는 동안에도 놓을 자리에 보인다
      up(handle('e'), 100, 150);
      expect(run).toHaveBeenCalledTimes(1);
      expect(run).toHaveBeenCalledWith({
        type: 'setItemBox', blockId: 'p', itemId: 'a', box: { x: 0, y: 0, w: 100, h: 300 }, aspects: ASPECTS, labels: [{ id: 'L1', x: 0.7, y: 0.5 }],
      });
      await settle();
      // 글자가 칸 안에 남으면 labels를 싣지 않는다
      pull(handle('e'), [400, 150], [[300, 150]]);
      expect(run).toHaveBeenLastCalledWith({ type: 'setItemBox', blockId: 'p', itemId: 'a', box: { x: 0, y: 0, w: 300, h: 300 }, aspects: ASPECTS });
      await settle();
    } finally {
      Object.defineProperty(HTMLElement.prototype, 'offsetWidth', width);
      Object.defineProperty(HTMLElement.prototype, 'offsetHeight', height);
    }
  });

  test('a lost pointer on a handle sends nothing', async () => {
    const { run, onSelect } = renderPane(freeStory(), A_SELECTED, ctx);
    const stops: [string, () => void][] = [
      ['pointercancel', () => fireEvent.pointerCancel(handle('e'), { pointerId: 1 })],
      ['lostpointercapture', () => fireEvent.lostPointerCapture(handle('e'), { pointerId: 1 })],
      ['window blur', () => fireEvent.blur(window)],
      // Esc는 끌기만 그만둔다(고른 것 풀기보다 먼저, 설계 9.8의 차례)
      ['Escape', () => expect(fireEvent.keyDown(document.body, { key: 'Escape' })).toBe(false)],
    ];
    for (const [name, stop] of stops) {
      pull(handle('e'), [400, 150], [[500, 150]], { up: false });
      expect(fig('a').style.width, name).toBe('500px');
      expect(toolbar(), name).toBeNull();
      stop();
      expect(boxOf(fig('a')), name).toEqual(['0px', '0px', '400px', '300px']);
      expect(size(), name).toBeNull();
      expect(document.querySelector('.guide'), name).toBeNull();
      expect(toolbar(), name).not.toBeNull();
      // 붙잡기를 놓았으므로 뗀 뒤의 click은 이야기로 간다: 그 click은 고른 것을 바꾸지 않는다
      up(document.querySelector('.story')!, 500, 150);
      fireEvent.click(document.querySelector('.story')!);
      expect(run, name).not.toHaveBeenCalled();
    }
    expect(onSelect).not.toHaveBeenCalled();
    // 다른 포인터는 이 끌기와 상관없다
    pull(handle('e'), [400, 150], [[500, 150]], { up: false });
    fireEvent.pointerCancel(handle('e'), { pointerId: 2 });
    up(handle('e'), 450, 150, { pointerId: 2 });
    expect(fig('a').style.width).toBe('500px');
    fireEvent.keyDown(document.body, { key: 'Escape' });
    // 끄는 중에 칸이 닫혀도(편집 화면을 떠남) 건 듣기를 모두 거두고 명령을 보내지 않는다
    const watch = watchWindow();
    pull(handle('e'), [400, 150], [[500, 150]], { up: false });
    expect(watch.leftover()).toContain('pointermove');
    cleanup();
    expect(watch.leftover()).toEqual([]);
    fireEvent.pointerUp(window, { pointerId: 1, clientX: 500, clientY: 150 });
    expect(run).not.toHaveBeenCalled();
    await settle();
  });

  test('with a photo selected there is no ⊕; with the block selected there is', () => {
    const { show } = renderPane(freeStory(), A_SELECTED, ctx);
    expect(screen.queryByRole('button', { name: '아래에 글 넣기' })).toBeNull();
    show(freeStory(), { blockId: 'p', itemId: 'a', labelId: 'L1' });
    expect(screen.queryByRole('button', { name: '아래에 글 넣기' })).toBeNull();
    show(freeStory(), { blockId: 'p' });
    expect(screen.getByRole('button', { name: '아래에 글 넣기' })).toBeTruthy();
  });

  test('pointing at a handle on a block edge does not open the insert slot there', () => {
    // 사진 a의 위 변은 첫 블록의 위 경계(0) 위에 있다. 경계 가까이 가리키면 넣기 자리(여기에 넣기)가 드러나지만,
    // 손잡이를 가리킬 때는 드러나지 않는다(손잡이 옆에 단추가 떠 가리지 않게. ⊕를 그리지 않는 것과 같은 까닭, 설계 9.3)
    renderPane(freeStory(), A_SELECTED, ctx);
    const near = () => document.querySelector('.slot-between.is-near');
    fireEvent.pointerMove(handle('n'), { clientX: 200, clientY: 2, buttons: 0 });
    expect(near()).toBeNull();
    fireEvent.pointerMove(document.querySelector('.paper-box')!, { clientX: 200, clientY: 2, buttons: 0 });
    expect(near()).not.toBeNull();
    fireEvent.pointerMove(handle('nw'), { clientX: 0, clientY: 2, buttons: 0 });
    expect(near()).toBeNull();
  });

  test('a side shorter than 40 screen px hides its middle handle', () => {
    // 배율 0.25, 칸 100×300 → 화면 25×75: 위·아래 변(길이 25)의 가운데 손잡이 'n', 's'가 없다
    renderPane(freeStory(B(0, 0, 100, 300)), A_SELECTED, ctx, { scale: 0.25 });
    expect(handleNames()).toEqual([NAMES.nw, NAMES.ne, NAMES.e, NAMES.se, NAMES.sw, NAMES.w]);
    cleanup();
    // 화면 40px이면 숨기지 않는다(배율 0.4에서 100 → 40)
    renderPane(freeStory(B(0, 0, 100, 300)), A_SELECTED, ctx, { scale: 0.4 });
    expect(handleNames()).toHaveLength(8);
    cleanup();
    // 세로가 짧으면 'e', 'w'
    renderPane(freeStory(B(0, 0, 300, 100)), A_SELECTED, ctx, { scale: 0.25 });
    expect(handleNames()).toEqual([NAMES.nw, NAMES.n, NAMES.ne, NAMES.se, NAMES.s, NAMES.sw]);
  });

  test('at scale 0.25 the bottom edge handle takes the pointer', async () => {
    const { run } = renderPane(freeStory(), A_SELECTED, ctx, { scale: 0.25 });
    expect(screen.queryByRole('button', { name: '아래에 글 넣기' })).toBeNull(); // 아래 변 손잡이를 덮을 ⊕가 없다
    // 's'의 pointerdown 뒤 +25 화면 px → h가 100 늘었다
    pull(handle('s'), [50, 75], [[50, 100]]);
    expect(run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledWith(expect.objectContaining({ type: 'setItemBox', itemId: 'a', box: { x: 0, y: 0, w: 400, h: 400 } }));
    await settle();
  });

  test('a moving edge snaps to a line within 6 screen px and shows the guide; Alt turns it off', async () => {
    const { run } = renderPane(freeStory(), A_SELECTED, ctx);
    // 오른쪽 가장자리 596 → 묶음 가운데(= b의 왼쪽) 600에 붙는다
    pull(handle('e'), [400, 150], [[596, 150]], { up: false });
    expect(fig('a').style.width).toBe('600px');
    const line = document.querySelector('.guide-x') as HTMLElement;
    expect([line.style.left, line.style.top, line.style.height]).toEqual(['600px', '0px', '800px']);
    expect(document.querySelector('.guide-y')).toBeNull();
    up(handle('e'), 596, 150);
    expect(run).toHaveBeenLastCalledWith(expect.objectContaining({ box: { x: 0, y: 0, w: 600, h: 300 } }));
    expect(document.querySelector('.guide')).toBeNull();
    await settle();
    pull(handle('e'), [400, 150], [[596, 150]], { up: false, altKey: true });
    expect(fig('a').style.width).toBe('596px');
    expect(document.querySelector('.guide')).toBeNull();
    up(handle('e'), 596, 150, { altKey: true });
    expect(run).toHaveBeenLastCalledWith(expect.objectContaining({ box: { x: 0, y: 0, w: 596, h: 300 } }));
    await settle();
  });

  test('after a mouse resize Enter still enters crop: a handle never takes focus (설계 9.8)', async () => {
    renderPane(freeStory(), A_SELECTED, ctx);
    const h = handle('e');
    // 브라우저(Chrome)는 누른 단추에 초점을 준다(tabIndex −1이어도). 기본 동작을 막지 않은 mousedown이면 그렇게 한다.
    // jsdom은 초점을 옮기지 않으므로 그 기본 동작을 여기서 흉내 낸다
    if (fireEvent.mouseDown(h, { button: 0 })) h.focus();
    pull(h, [400, 150], [[500, 150]]);
    await settle();
    expect(document.activeElement).toBe(document.body);
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Enter' });
    expect(document.querySelector('.crop-layer')).not.toBeNull();
    fireEvent.keyDown(document.body, { key: 'Escape' });
    await settle();
  });

  test('the first resize in a template bundle freezes it: the other photos keep their places', async () => {
    // '한 줄' 묶음 p: a, b, c (모두 800×1600 → 칸 (0,0,400,800), (400,0,400,800), (800,0,400,800)). b를 골랐다
    const half = (id: string) => photoItem(id, { src: ref('세로반.jpg') });
    const story = storyOf(bundle('p', [half('a'), half('b'), half('c')], 'row'), text('t1'));
    const { run } = renderPane(story, { blockId: 'p', itemId: 'b' }, ctx);
    pull(handle('e'), [800, 400], [[700, 400]], { up: false });
    expect(boxOf(fig('a'))).toEqual(['0px', '0px', '400px', '800px']);
    expect(boxOf(fig('b'))).toEqual(['400px', '0px', '300px', '800px']);
    expect(boxOf(fig('c'))).toEqual(['800px', '0px', '400px', '800px']);
    up(handle('e'), 700, 400);
    expect(run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledWith({
      type: 'setItemBox', blockId: 'p', itemId: 'b', box: { x: 400, y: 0, w: 300, h: 800 }, aspects: { a: 0.5, b: 0.5, c: 0.5 },
    });
    await settle();
  });

  test('in crop mode there are no handles', async () => {
    renderPane(freeStory(), A_SELECTED, ctx);
    expect(handleNames()).toHaveLength(8);
    fireEvent.doubleClick(fig('a'));
    expect(document.querySelector('.crop-layer')).not.toBeNull();
    expect(handleNames()).toEqual([]);
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(handleNames()).toHaveLength(8);
    await settle();
  });

  test('a value that starts late does not cover a live resize; the resize shows its own value at once on release', async () => {
    const answers: ((ok: unknown) => void)[] = [];
    const run = vi.fn((_cmd: unknown) => new Promise<unknown>((done) => answers.push(done)));
    renderPane(freeStory(), A_SELECTED, ctx, { run });
    pull(fig('b'), [900, 400], [[900, 500]]); // 끌기 0: 보냈고 답을 기다린다
    pull(fig('b'), [900, 500], [[900, 600]]); // 끌기 1: 끌기 0의 답 뒤로 줄을 선다
    expect(run).toHaveBeenCalledTimes(1);
    pull(handle('e'), [400, 150], [[500, 150]], { up: false }); // 크기 바꾸기: 끄는 중
    expect(fig('a').style.width).toBe('500px');
    await act(async () => answers[0]!(true)); // 끌기 1이 이제 시작한다
    expect(run).toHaveBeenCalledTimes(2);
    expect(fig('a').style.width).toBe('500px');
    up(handle('e'), 500, 150);
    expect(fig('a').style.width).toBe('500px'); // 놓은 크기가 바로, 답을 기다리는 동안에도
    await act(async () => answers[1]!(true));
    expect(run).toHaveBeenCalledTimes(3);
    expect(run.mock.calls[2]![0]).toMatchObject({ type: 'setItemBox', itemId: 'a', box: { x: 0, y: 0, w: 500, h: 300 } });
    expect(fig('a').style.width).toBe('500px');
    await act(async () => answers[2]!(true));
    expect(fig('a').style.width).toBe('400px'); // 답이 오면 문서 그대로(여기서는 문서가 바뀌지 않았다)
  });

  test('the heights reach the minimap once after a resize, not on every move (설계 10절)', async () => {
    const onGeometry = vi.fn();
    // 답은 오지 않는다: 놓은 크기가 미리 보기로 남는다
    renderPane(freeStory(), A_SELECTED, ctx, { onGeometry, run: vi.fn(() => new Promise<unknown>(() => {})) });
    // jsdom은 높이를 재지 않는다: 이야기의 높이를 묶음의 높이로 둔다
    const storyEl = document.querySelector('.story') as HTMLElement;
    Object.defineProperty(storyEl, 'offsetHeight', { configurable: true, get: () => photosOf('p').offsetHeight });
    const totals = () => onGeometry.mock.calls.map(([g]) => (g as { total: number }).total);
    onGeometry.mockClear();
    pull(handle('s'), [200, 300], [[200, 500], [200, 900], [200, 1000]], { up: false });
    await settle();
    expect(photosOf('p').style.height).toBe('1000px'); // 아래로는 묶음이 자란다
    expect(totals()).toEqual([]);
    up(handle('s'), 200, 1000);
    await settle();
    expect(totals()).toEqual([1000]);
  });
});
