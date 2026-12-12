// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { MAX_BUNDLE_HEIGHT, MISSING_ASPECT } from '../../src/core/place';
import type { Block, Label, PhotoItem, Story } from '../../src/core/types';
import { DRAG_PX, SNAP_PX, dragMaxY, swapMate } from '../../src/web/photoDrag';
import { B, bundle, photoItem, ref, storyOf } from '../helpers/bundles';
import { ctxOf, fakeLayout, fig, photoAsset, pull, renderPane } from '../helpers/weblayout';

// 묶음 p: '한 줄' a, b, c (모두 '세로반.jpg' 800×1600 → 칸 (0,0,400,800), (400,0,400,800), (800,0,400,800)). 아래에 글 t1
const ctx = ctxOf([photoAsset('세로반.jpg', 800, 1600), photoAsset('가로.jpg', 1600, 1200), photoAsset('세로.jpg', 750, 1000), photoAsset('넓은.jpg', 1500, 1000)]);
const half = (id: string, over: Partial<PhotoItem> = {}) => photoItem(id, { src: ref('세로반.jpg'), ...over });
const text = (id: string, line = '베르힐 첫 홀'): Block => ({ id, type: 'text', paragraphs: [line] });

function rowStory(over: { b?: Partial<PhotoItem>; t1?: string } = {}): Story {
  return storyOf(bundle('p', [half('a'), half('b', over.b), half('c')], 'row'), text('t1', over.t1));
}

/** 직접 놓은 묶음 p: a (0,0,300,300), b (400,400,200,200). 묶음 높이 600 */
function freeStory(): Story {
  return storyOf(bundle('p', [half('a', { box: B(0, 0, 300, 300) }), half('b', { box: B(400, 400, 200, 200) })]), text('t1'));
}

const B_SELECTED = { blockId: 'p', itemId: 'b' };
const photosOf = (blockId: string) => document.querySelector(`section[data-block-id="${blockId}"] > .photos`) as HTMLElement;
const sectionOf = (blockId: string) => document.querySelector(`section[data-block-id="${blockId}"]`) as HTMLElement;
const guide = (axis?: 'x' | 'y') => document.querySelector(axis ? `.guide-${axis}` : '.guide');
const toolbar = () => document.querySelector('.toolbar-anchor .toolbar');
const up = (el: Element, x: number, y: number, more: object = {}) => fireEvent.pointerUp(el, { pointerId: 1, button: 0, clientX: x, clientY: y, ...more });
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

describe('photoDrag rules', () => {
  test('the screen distances and the top-edge limit of a pointer drag', () => {
    expect([DRAG_PX, SNAP_PX]).toEqual([4, 6]);
    expect(dragMaxY(800, 800)).toBe(800); // 끌기를 시작할 때의 묶음 높이까지
    // 19,200px보다 긴 묶음: 명령의 높이 한계(max(20000, 높이) − 사진 높이)가 먼저다(설계 17절 10)
    expect(dragMaxY(19600, 800)).toBe(MAX_BUNDLE_HEIGHT - 800);
    expect(dragMaxY(30000, 800)).toBe(30000 - 800);
  });
});

describe('dragging a photo inside its bundle', () => {
  test('under 4px is a click; over it the photo is dragged and selected, and nothing is sent until release', async () => {
    const { run, onSelect } = renderPane(rowStory(), null, ctx);
    // pull은 pointerup 뒤에 같은 요소에 click도 낸다(브라우저처럼). 고르기는 그 click에서 지금의 onPaperClick이 한다
    pull(fig('b'), [500, 100], [[502, 102]]);
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenLastCalledWith({ blockId: 'p', itemId: 'b' });
    expect(run).not.toHaveBeenCalled();
    expect(fig('b').style.top).toBe('0px');
    expect(sectionOf('p').hasAttribute('data-dragging')).toBe(false);
    // 맞춤을 꺼도(Alt) 4px 안쪽은 끌기가 아니다
    pull(fig('b'), [500, 100], [[503, 102]], { up: false, altKey: true });
    expect(fig('b').style.top).toBe('0px');
    up(fig('b'), 503, 102, { altKey: true });
    expect(run).not.toHaveBeenCalled();

    pull(fig('b'), [500, 100], [[500, 400]], { up: false });
    expect(run).not.toHaveBeenCalled();
    expect(fig('b').style.top).toBe('300px'); // 바로 따라온다
    expect(photosOf('p').style.height).toBe('1100px'); // 묶음도 함께 자란다
    expect((guide('x') as HTMLElement).style.height).toBe('1100px'); // a의 오른쪽 끝(400)에 선 안내선도 자란 묶음의 끝까지
    expect(fig('b').classList.contains('is-live')).toBe(true);
    expect(sectionOf('p').hasAttribute('data-dragging')).toBe(true);
    expect(fig('a').classList.contains('is-live')).toBe(false);
    expect(onSelect).toHaveBeenCalledTimes(1); // 끌기는 고르지 않는다: 놓은 뒤의 click이 고른다
    // 같은 자리에서 한 번 더 움직여도 보내지 않는다
    fireEvent.pointerMove(fig('b'), { pointerId: 1, buttons: 1, clientX: 500, clientY: 400 });
    expect(run).not.toHaveBeenCalled();

    up(fig('b'), 500, 400);
    fireEvent.click(fig('b'));
    expect(run).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledTimes(2);
    expect(onSelect).toHaveBeenLastCalledWith({ blockId: 'p', itemId: 'b' });
    expect(fig('b').classList.contains('is-live')).toBe(false);
    expect(sectionOf('p').hasAttribute('data-dragging')).toBe(false);
    await settle();
  });

  test('release sends one setItemBox with the aspects of every photo', async () => {
    const { run } = renderPane(rowStory(), null, ctx);
    pull(fig('b'), [500, 100], [[500, 250], [500, 400]]);
    expect(run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledWith({
      type: 'setItemBox', blockId: 'p', itemId: 'b', box: { x: 400, y: 300, w: 400, h: 800 }, aspects: { a: 0.5, b: 0.5, c: 0.5 },
    });
    await settle();
  });

  test('a neighbour stops the photo and the free axis keeps going', async () => {
    const { run } = renderPane(rowStory(), null, ctx);
    pull(fig('b'), [500, 100], [[530, 400]]);
    expect(run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'setItemBox', box: { x: 400, y: 300, w: 400, h: 800 } }));
    await settle();
    // 빠르게 c 안까지 끌어도 c의 가장자리에 붙어 멈춘다: 시작 자리 그대로라 setItemBox는 없다. 포인터가 c 안이므로 c와 맞바꾼다(설계 9.12, Task 16)
    pull(fig('b'), [500, 100], [[1100, 100]], { up: false });
    expect(fig('b').style.left).toBe('400px');
    up(fig('b'), 1100, 100);
    expect(run).toHaveBeenCalledTimes(2);
    expect(run).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'swapPhotos', a: 'b', b: 'c' }));
    await settle();
    // 아래로는 끌기를 시작할 때의 묶음 높이(800)까지만 간다: 위 끝이 800에서 멈춘다(설계 9.2)
    pull(fig('b'), [500, 100], [[500, 5000]]);
    expect(run).toHaveBeenCalledTimes(3);
    expect(run).toHaveBeenLastCalledWith(expect.objectContaining({ box: { x: 400, y: 800, w: 400, h: 800 } }));
    await settle();
  });

  test('back at the start, and Esc during the drag, send nothing; the selection stays', async () => {
    const { run, onSelect } = renderPane(rowStory(), B_SELECTED, ctx);
    pull(fig('b'), [500, 100], [[500, 400], [500, 100]]);
    expect(run).not.toHaveBeenCalled();
    expect(fig('b').style.top).toBe('0px');
    expect(onSelect).toHaveBeenLastCalledWith(B_SELECTED); // 놓은 뒤의 click(붙잡은 사진에 온다)은 그 사진을 고른다
    onSelect.mockClear();

    pull(fig('b'), [500, 100], [[500, 400]], { up: false });
    expect(fig('b').style.top).toBe('300px');
    // Esc는 끌기만 그만둔다(고른 것 풀기보다 먼저, 설계 9.8의 차례)
    expect(fireEvent.keyDown(document.body, { key: 'Escape' })).toBe(false);
    expect(fig('b').style.top).toBe('0px');
    expect(guide()).toBeNull();
    expect(toolbar()).not.toBeNull();
    // 붙잡기를 놓았으므로 브라우저의 click은 누른 곳과 뗀 곳을 함께 품은 요소(여기서는 이야기)로 간다: 그 click은 고른 것을 바꾸지 않는다
    up(document.querySelector('.story')!, 500, 400);
    fireEvent.click(document.querySelector('.story')!);
    expect(run).not.toHaveBeenCalled();
    expect(onSelect).not.toHaveBeenCalled();
    // 그 다음의 누르기는 평소대로다. 그만둔 뒤 뗀 것이 오지 않았어도(창 밖에서 뗐다) 다음 누르기의 click은 삼키지 않는다
    pull(fig('b'), [500, 100], [[500, 400]], { up: false });
    fireEvent.keyDown(document.body, { key: 'Escape' });
    pull(fig('a'), [200, 100], [[201, 101]]);
    expect(onSelect).toHaveBeenLastCalledWith({ blockId: 'p', itemId: 'a' });
    // 끄는 중이 아니면 Esc는 평소대로 고른 것을 푼다
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(onSelect).toHaveBeenLastCalledWith(null);
    // Esc로 그만둔 뒤 칸이 닫히면 click을 기다리던 듣기도 거둔다
    const watch = watchWindow();
    pull(fig('b'), [500, 100], [[500, 400]], { up: false });
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(watch.leftover()).toContain('click');
    cleanup();
    expect(watch.leftover()).toEqual([]);
    expect(run).not.toHaveBeenCalled();
    await settle();
  });

  test('at scale 0.25 a pointer move of 100 screen px is 400 story px, and the snap distance is 6 screen px', async () => {
    const { run } = renderPane(freeStory(), B_SELECTED, ctx, { scale: 0.25 });
    pull(fig('b'), [125, 125], [[225, 125]]);
    expect(run).toHaveBeenLastCalledWith(expect.objectContaining({ itemId: 'b', box: { x: 800, y: 400, w: 200, h: 200 } }));
    await settle();

    // b를 화면 dx −19(이야기 −76 → x 324: a의 오른쪽 300에서 24) → 붙는다
    pull(fig('b'), [125, 125], [[106, 125]], { up: false });
    expect(fig('b').style.left).toBe('300px');
    expect(guide('x')).not.toBeNull();
    expect(guide('y')).toBeNull();
    up(fig('b'), 106, 125);
    expect(run).toHaveBeenLastCalledWith(expect.objectContaining({ box: { x: 300, y: 400, w: 200, h: 200 } }));
    expect(guide()).toBeNull(); // 놓으면 사라진다
    await settle();

    // dx −18.75(이야기 −75 → 325: 300에서 25) → 붙지 않는다
    pull(fig('b'), [125, 125], [[106.25, 125]], { up: false });
    expect(fig('b').style.left).toBe('325px');
    expect(guide()).toBeNull();
    up(fig('b'), 106.25, 125);
    expect(run).toHaveBeenLastCalledWith(expect.objectContaining({ box: { x: 325, y: 400, w: 200, h: 200 } }));
    await settle();
  });

  test('a guide is drawn only while the photo really sits on its line', async () => {
    // b가 a의 오른쪽(300)에 붙으려 하지만 가는 길의 e(320,450,50,50)에 막혀 e의 오른쪽 370에 멈춘다: 300에 선이 없다
    const story = storyOf(
      bundle('p', [half('a', { box: B(0, 0, 300, 300) }), half('b', { box: B(400, 400, 200, 200) }), half('e', { box: B(320, 450, 50, 50) })]),
      text('t1'),
    );
    const { run } = renderPane(story, B_SELECTED, ctx);
    pull(fig('b'), [500, 500], [[402, 500]], { up: false });
    expect(fig('b').style.left).toBe('370px');
    expect(guide()).toBeNull();
    up(fig('b'), 402, 500);
    expect(run).toHaveBeenLastCalledWith(expect.objectContaining({ box: { x: 370, y: 400, w: 200, h: 200 } }));
    await settle();
  });

  test('Alt turns snapping off', async () => {
    const { run } = renderPane(freeStory(), B_SELECTED, ctx, { scale: 0.25 });
    pull(fig('b'), [125, 125], [[106, 125]], { up: false, altKey: true });
    expect(fig('b').style.left).toBe('324px');
    expect(guide()).toBeNull();
    // 끄는 동안의 Alt keydown·keyup은 막는다(Windows의 Chrome이 초점을 브라우저 메뉴로 옮기지 않게)
    expect(fireEvent.keyDown(document.body, { key: 'Alt', altKey: true })).toBe(false);
    up(fig('b'), 106, 125, { altKey: true });
    expect(run).toHaveBeenLastCalledWith(expect.objectContaining({ box: { x: 324, y: 400, w: 200, h: 200 } }));
    // 끝난 직후의 Alt keyup도 막는다. 그 뒤의 Alt는 건드리지 않는다
    expect(fireEvent.keyUp(document.body, { key: 'Alt' })).toBe(false);
    expect(fireEvent.keyUp(document.body, { key: 'Alt' })).toBe(true);
    await settle();

    // Alt를 누른 채 끌다 Alt만 떼면(포인터는 그대로) 그 자리에서 다시 붙는다
    pull(fig('b'), [125, 125], [[106, 125]], { up: false, altKey: true });
    expect(fig('b').style.left).toBe('324px');
    expect(fireEvent.keyUp(document.body, { key: 'Alt' })).toBe(false);
    expect(fig('b').style.left).toBe('300px');
    expect(guide('x')).not.toBeNull();
    up(fig('b'), 106, 125);
    expect(run).toHaveBeenLastCalledWith(expect.objectContaining({ box: { x: 300, y: 400, w: 200, h: 200 } }));
    await settle();

    // Alt를 누른 채 놓고 Alt를 떼기 전에 칸이 닫히면 Alt 막기의 듣기도 거둔다
    const watch = watchWindow();
    pull(fig('b'), [125, 125], [[106, 125]], { altKey: true });
    expect(watch.leftover()).toContain('keyup');
    cleanup();
    expect(watch.leftover()).toEqual([]);
    expect(fireEvent.keyUp(document.body, { key: 'Alt' })).toBe(true);
    await settle();
  });

  test('the aspects sent are the ones the renderer used', async () => {
    // 자료 목록에 없는 사진 → 4/3 ; 별칭 경로로 적힌 사진 → 그 자료의 비율 ; turn 90인 사진 → 돌리기 전 값(1600/1200)
    const shared = { ...photoAsset('원본.jpg', 1000, 800), aliases: [ref('복사본.jpg')] };
    const assets = ctxOf([shared, photoAsset('가로.jpg', 1600, 1200)]);
    const story = storyOf(
      bundle('p', [photoItem('x', { src: ref('없는.jpg') }), photoItem('y', { src: ref('복사본.jpg') }), photoItem('z', { src: ref('가로.jpg'), turn: 90 })], 'row'),
      text('t1'),
    );
    const { run } = renderPane(story, null, assets);
    pull(fig('x'), [50, 50], [[50, 150]]);
    expect(run).toHaveBeenCalledTimes(1);
    expect(run.mock.calls[0]![0]).toMatchObject({ type: 'setItemBox', itemId: 'x', aspects: { x: MISSING_ASPECT, y: 1000 / 800, z: 1600 / 1200 } });
    await settle();
  });

  test('a cancelled or lost pointer ends the drag with no command', async () => {
    const { run } = renderPane(rowStory(), B_SELECTED, ctx);
    const stops: [string, () => void][] = [
      ['pointercancel', () => fireEvent.pointerCancel(fig('b'), { pointerId: 1 })],
      ['lostpointercapture', () => fireEvent.lostPointerCapture(fig('b'), { pointerId: 1 })],
      ['window blur', () => fireEvent.blur(window)],
    ];
    for (const [name, stop] of stops) {
      pull(fig('b'), [500, 100], [[500, 400]], { up: false });
      expect(fig('b').style.top, name).toBe('300px');
      expect(guide('x'), name).not.toBeNull(); // 왼쪽 가장자리가 a의 오른쪽 400에 있다
      expect(toolbar(), name).toBeNull(); // 끄는 동안 도구 띠는 없다
      stop();
      expect(fig('b').style.top, name).toBe('0px');
      expect(guide(), name).toBeNull();
      expect(toolbar(), name).not.toBeNull();
      expect(fig('b').classList.contains('is-live'), name).toBe(false);
      up(fig('b'), 500, 400);
      expect(run, name).not.toHaveBeenCalled();
    }
    // 다른 포인터의 cancel·move·up은 이 끌기와 상관없다
    const watch = watchWindow();
    pull(fig('b'), [500, 100], [[500, 400]], { up: false });
    fireEvent.pointerCancel(fig('b'), { pointerId: 2 });
    fireEvent.pointerMove(fig('b'), { pointerId: 2, buttons: 1, clientX: 500, clientY: 600 });
    up(fig('b'), 500, 600, { pointerId: 2 });
    expect(fig('b').style.top).toBe('300px');
    expect(run).not.toHaveBeenCalled();
    expect(watch.leftover()).toContain('pointermove');
    // 끄는 중에 칸이 닫혀도(편집 화면을 떠남) 건 듣기는 모두 거두고, 명령을 보내지 않으며, Esc·Alt를 막지 않는다
    cleanup();
    expect(watch.leftover()).toEqual([]);
    fireEvent.pointerMove(window, { pointerId: 1, clientX: 500, clientY: 600 });
    fireEvent.pointerUp(window, { pointerId: 1, clientX: 500, clientY: 600 });
    expect(fireEvent.keyDown(document.body, { key: 'Alt', altKey: true })).toBe(true);
    expect(fireEvent.keyDown(document.body, { key: 'Escape' })).toBe(true);
    expect(run).not.toHaveBeenCalled();
    await settle();
  });

  test('when the story changes under the drag the preview is dropped', async () => {
    const { run, show } = renderPane(rowStory(), B_SELECTED, ctx);
    // 끄는 묶음과 상관없는 것이 바뀌면(글 블록) 끌기는 이어진다
    pull(fig('b'), [500, 100], [[500, 400]], { up: false });
    show(rowStory({ t1: '고친 글' }));
    expect(fig('b').style.top).toBe('300px');
    up(fig('b'), 500, 400);
    expect(run).toHaveBeenCalledTimes(1);
    await settle();

    // b가 없는 문서(다른 창, 되돌리기): 예외 없이 미리 보기를 걷고, 뒤의 pointerup에 아무것도 보내지 않는다
    show(rowStory());
    pull(fig('b'), [500, 100], [[500, 400]], { up: false });
    expect(() => show(storyOf(bundle('p', [half('a'), half('c')], 'row'), text('t1')))).not.toThrow();
    expect(fig('b')).toBeNull();
    expect(guide()).toBeNull();
    fireEvent.pointerMove(window, { pointerId: 1, clientX: 500, clientY: 500 });
    up(document.body, 500, 500);
    expect(run).toHaveBeenCalledTimes(1);

    // 묶음의 다른 사진이 바뀌면(되돌리기로 a가 옮겨졌다): 끌기를 그만둔다
    show(rowStory());
    pull(fig('b'), [500, 100], [[500, 400]], { up: false });
    show(storyOf(bundle('p', [half('a', { box: B(0, 900, 400, 800) }), half('b', { box: B(400, 0, 400, 800) }), half('c', { box: B(800, 0, 400, 800) })]), text('t1')));
    expect(fig('b').style.top).toBe('0px');
    up(fig('b'), 500, 400);
    expect(run).toHaveBeenCalledTimes(1);
    await settle();
  });

  test('nothing slides while dragging; a guide that goes fades out in 120ms (80ms with reduced motion)', async () => {
    // jsdom에는 Web Animations가 없다: 누가 무엇을 얼마 동안 움직이는지 적는다
    const calls: { el: Element; duration: unknown }[] = [];
    const proto = Element.prototype as { animate?: unknown };
    proto.animate = function (this: Element, _k: unknown, opts: KeyframeAnimationOptions) {
      calls.push({ el: this, duration: opts?.duration });
      return { onfinish: null, oncancel: null } as unknown as Animation;
    };
    try {
      renderPane(rowStory(), B_SELECTED, ctx);
      calls.length = 0;
      pull(fig('b'), [500, 100], [[500, 250], [500, 400]], { up: false });
      expect(guide('x')).not.toBeNull();
      expect(calls.map((c) => c.el.tagName)).toEqual([]); // 사진도, 묶음도, 아래 글도 미끄러지지 않는다
      fireEvent.keyDown(document.body, { key: 'Escape' });
      expect(calls.filter((c) => c.el.classList.contains('guide-fade')).map((c) => c.duration)).toEqual([120]);
      expect(calls.some((c) => c.el === fig('b'))).toBe(true); // 그만두면 시작 자리로 미끄러져 돌아간다
      cleanup();

      const media = vi.fn().mockReturnValue({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() });
      window.matchMedia = media as unknown as typeof window.matchMedia;
      renderPane(rowStory(), B_SELECTED, ctx);
      calls.length = 0;
      pull(fig('b'), [500, 100], [[500, 400]], { up: false });
      fireEvent.keyDown(document.body, { key: 'Escape' });
      expect(calls.map((c) => (c.el.classList.contains('guide-fade') ? c.duration : c.el.tagName))).toEqual([80]);
    } finally {
      delete proto.animate;
      delete (window as { matchMedia?: unknown }).matchMedia;
    }
  });

  test('a value waiting to be sent goes out when the drag starts, before the drag sends its own', async () => {
    const tag: Label = { id: 'L1', text: '예스~', x: 0.5, y: 0.5, rotate: 0, color: '#F2792B', size: 34 };
    const story = storyOf(bundle('p', [half('a'), half('b', { labels: [tag] }), half('c')], 'row'), text('t1'));
    const { run } = renderPane(story, { blockId: 'p', itemId: 'b', labelId: 'L1' }, ctx);
    fireEvent.keyDown(document.body, { key: 'ArrowRight' }); // 글자를 조금 옮겨 0.4초 모은다
    expect(run).not.toHaveBeenCalled();
    pull(fig('a'), [200, 100], [[200, 400]], { up: false });
    expect(run).toHaveBeenCalledTimes(1);
    expect(run.mock.calls[0]![0]).toMatchObject({ type: 'updateLabel', labelId: 'L1' });
    up(fig('a'), 200, 400);
    await settle();
    expect(run).toHaveBeenCalledTimes(2);
    expect(run.mock.calls[1]![0]).toMatchObject({ type: 'setItemBox', itemId: 'a', box: { x: 0, y: 300, w: 400, h: 800 } });
  });

  test('the heights reach the minimap once after the drag, not on every move (설계 10절)', async () => {
    // 끄는 동안 바깥(App)까지 프레임마다 다시 그리면 블록 60개 이야기에서 React가 "Maximum update depth exceeded"로 멈췄다(Chrome에서 봄)
    const onGeometry = vi.fn();
    // 답은 오지 않는다: 놓은 자리가 미리 보기로 남는다
    renderPane(rowStory(), B_SELECTED, ctx, { onGeometry, run: vi.fn(() => new Promise<unknown>(() => {})) });
    // jsdom은 높이를 재지 않는다: 이야기의 높이를 묶음의 높이로 둔다
    const storyEl = document.querySelector('.story') as HTMLElement;
    Object.defineProperty(storyEl, 'offsetHeight', { configurable: true, get: () => photosOf('p').offsetHeight });
    const totals = () => onGeometry.mock.calls.map(([g]) => (g as { total: number }).total);
    onGeometry.mockClear();
    pull(fig('b'), [500, 100], [[500, 200], [500, 300], [500, 400]], { up: false });
    await settle();
    expect(photosOf('p').style.height).toBe('1100px');
    expect(totals()).toEqual([]);
    up(fig('b'), 500, 400);
    await settle();
    expect(totals()).toEqual([1100]);
  });

  test('a value that starts late does not cover the preview of a drag that is live now', async () => {
    // 앞의 값이 가는 중에 놓은 끌기 1은 그 답을 기다렸다가 시작한다. 그사이 시작한 끌기 2의 미리 보기는 끌기 2의 것이다
    const answers: ((ok: unknown) => void)[] = [];
    const run = vi.fn((_cmd: unknown) => new Promise<unknown>((done) => answers.push(done)));
    renderPane(rowStory(), B_SELECTED, ctx, { run });
    pull(fig('b'), [500, 100], [[500, 400]]); // 끌기 0: 보냈고 답을 기다린다
    expect(run).toHaveBeenCalledTimes(1);
    pull(fig('a'), [200, 100], [[200, 300]]); // 끌기 1: 끌기 0의 답 뒤로 줄을 선다
    expect(run).toHaveBeenCalledTimes(1);
    pull(fig('c'), [1000, 100], [[1000, 250]], { up: false }); // 끌기 2: 끄는 중
    expect(fig('c').style.top).toBe('150px');
    await act(async () => answers[0]!(true)); // 끌기 1이 이제 시작한다
    expect(run).toHaveBeenCalledTimes(2);
    expect(run.mock.calls[1]![0]).toMatchObject({ type: 'setItemBox', itemId: 'a', box: { x: 0, y: 200, w: 400, h: 800 } });
    expect(fig('c').style.top).toBe('150px');
    await act(async () => answers[1]!(true)); // 끌기 1의 답: 끌기 2의 미리 보기는 그대로
    expect(fig('c').style.top).toBe('150px');
    up(fig('c'), 1000, 250);
    await settle();
    expect(run).toHaveBeenCalledTimes(3);
    expect(run.mock.calls[2]![0]).toMatchObject({ type: 'setItemBox', itemId: 'c', box: { x: 800, y: 150, w: 400, h: 800 } });
    expect(fig('c').style.top).toBe('150px'); // 답을 기다리는 동안 놓은 자리에
    await act(async () => answers[2]!(true));
  });

  test('a value that starts late does not cover a label being dragged either; the label sends its own value after', async () => {
    const tag: Label = { id: 'L1', text: '예스~', x: 0.5, y: 0.5, rotate: 0, color: '#F2792B', size: 34 };
    const answers: ((ok: unknown) => void)[] = [];
    const run = vi.fn((_cmd: unknown) => new Promise<unknown>((done) => answers.push(done)));
    renderPane(rowStory({ b: { labels: [tag] } }), B_SELECTED, ctx, { run });
    const drawn = () => document.querySelector('.paper .label[data-label-id="L1"]') as HTMLElement;
    pull(fig('a'), [200, 100], [[200, 300]]); // 사진 a: 보냈고 답을 기다린다
    pull(fig('c'), [1000, 100], [[1000, 250]]); // 사진 c: 그 답 뒤로 줄을 선다
    expect(run).toHaveBeenCalledTimes(1);
    // b의 글자를 끈다(화면에 400×800으로 그려진 b): 가운데에서 왼쪽으로 100 → x 0.25
    const layer = document.querySelector('.label-layer') as HTMLElement;
    layer.getBoundingClientRect = () => ({ left: 400, top: 0, right: 800, bottom: 800, width: 400, height: 800, x: 400, y: 0, toJSON: () => ({}) }) as DOMRect;
    const handle = screen.getByRole('button', { name: /예스~/ });
    fireEvent.pointerDown(handle, { button: 0, pointerId: 1, clientX: 600, clientY: 400 });
    fireEvent.pointerMove(handle, { pointerId: 1, clientX: 500, clientY: 400 });
    expect(drawn().style.left).toBe('25%');
    await act(async () => answers[0]!(true)); // 사진 c가 이제 시작한다
    expect(run).toHaveBeenCalledTimes(2);
    expect(drawn().style.left).toBe('25%');
    fireEvent.pointerUp(handle, { pointerId: 1, clientX: 500, clientY: 400 });
    await act(async () => answers[1]!(true)); // 사진 c의 답: 이제 글자의 값이 간다
    expect(run).toHaveBeenCalledTimes(3);
    expect(run.mock.calls[2]![0]).toMatchObject({ type: 'updateLabel', itemId: 'b', labelId: 'L1', patch: { x: 0.25 } });
    expect(drawn().style.left).toBe('25%'); // 답을 기다리는 동안 놓은 자리에
    await act(async () => answers[2]!(true));
    expect(drawn().style.left).toBe('50%'); // 답이 오면 문서 그대로(여기서는 문서가 바뀌지 않았다)
  });

  test('a label drag that a selection change ended is no longer live: a crop button pressed after it shows its value at once', async () => {
    const tag: Label = { id: 'L1', text: '예스~', x: 0.5, y: 0.5, rotate: 0, color: '#F2792B', size: 34 };
    const run = vi.fn((_cmd: unknown) => new Promise<unknown>(() => {}));
    const story = rowStory({ b: { labels: [tag] } });
    const { show } = renderPane(story, B_SELECTED, ctx, { run });
    const layer = document.querySelector('.label-layer') as HTMLElement;
    layer.getBoundingClientRect = () => ({ left: 400, top: 0, right: 800, bottom: 800, width: 400, height: 800, x: 400, y: 0, toJSON: () => ({}) }) as DOMRect;
    const handle = screen.getByRole('button', { name: /예스~/ });
    fireEvent.pointerDown(handle, { button: 0, pointerId: 1, clientX: 600, clientY: 400 });
    fireEvent.pointerMove(handle, { pointerId: 1, clientX: 500, clientY: 400 });
    // 끄는 도중에 고른 것이 바뀐다(Esc, 되돌리기): 손잡이가 사라져 글자의 끌기는 놓이지 않고 끝난다
    show(story, { blockId: 'p', itemId: 'a' });
    show(story, B_SELECTED);
    expect(run).not.toHaveBeenCalled();
    // 자르기의 확대 단추: 답을 기다리는 동안에도 눌러 바꾼 배율이 바로 보인다
    fireEvent.doubleClick(fig('b'));
    expect(screen.getByText('1.0배')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '확대' }));
    expect(run).toHaveBeenCalledTimes(1);
    const zoom = (run.mock.calls[0]![0] as { type: string; zoom: number });
    expect(zoom.type).toBe('setZoom');
    expect(screen.getByText(`${zoom.zoom.toFixed(1)}배`)).toBeTruthy();
    await settle();
  });

  test('a photo that can be dragged shows grab and keeps touch panning off; in crop mode the photos do not (설계 9.5)', async () => {
    // jsdom은 CSS를 읽지 않으므로 규칙을 직접 확인한다(storypane.test의 띠와 같다): 자르는 동안(.paper-box.is-cropping)은 grab이 아니다
    const css = readFileSync(path.resolve('src/web/app.css'), 'utf8');
    const rule = /([^{}]*\.photos\) > figure)\s*\{([^}]*)\}/.exec(css)!;
    expect(rule[1]).toContain(':where(.paper-box:not(.is-cropping))');
    expect(rule[2]).toContain('cursor: grab;');
    expect(rule[2]).toContain('touch-action: none;');

    renderPane(rowStory(), B_SELECTED, ctx);
    const box = document.querySelector('.paper-box') as HTMLElement;
    expect(box.classList.contains('is-cropping')).toBe(false);
    fireEvent.doubleClick(fig('b'));
    expect(document.querySelector('.crop-layer')).not.toBeNull();
    expect(box.classList.contains('is-cropping')).toBe(true);
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(document.querySelector('.crop-layer')).toBeNull();
    expect(box.classList.contains('is-cropping')).toBe(false);
    await settle();
  });

  test('in crop mode no photo of the bundle moves (설계 9.5)', async () => {
    const { run } = renderPane(rowStory(), B_SELECTED, ctx);
    fireEvent.doubleClick(fig('b'));
    expect(document.querySelector('.crop-layer')).not.toBeNull();
    pull(fig('a'), [200, 100], [[200, 400]]);
    expect(fig('a').style.top).toBe('0px');
    expect(run).not.toHaveBeenCalled();
    await settle();
  });

  test('near the top or bottom of the work area the stage scrolls while dragging; it stops at the end and on release', async () => {
    const frames: FrameRequestCallback[] = [];
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => frames.push(cb));
    const cancelFrame = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});
    const step = (n: number) => {
      for (let i = 0; i < n; i++) frames.shift()?.(0);
    };
    renderPane(rowStory(), B_SELECTED, ctx);
    // 작업 면(.stage): 화면 0~600, 굴릴 수 있는 길이 0~1000
    const stage = document.querySelector('.story-pane')!.parentElement!;
    stage.classList.add('stage');
    let top = 30;
    Object.defineProperty(stage, 'scrollTop', { configurable: true, get: () => top, set: (v: number) => (top = Math.max(0, Math.min(1000, v))) });
    stage.getBoundingClientRect = () => ({ left: 0, top: 0, right: 1200, bottom: 600, width: 1200, height: 600, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;

    // 아래 끝에서 48px 안: 프레임마다 14px씩 아래로
    pull(fig('b'), [500, 100], [[500, 580]], { up: false });
    step(3);
    expect(top).toBe(30 + 3 * 14);
    // 가운데로 돌아오면 멈춘다
    fireEvent.pointerMove(fig('b'), { pointerId: 1, buttons: 1, clientX: 500, clientY: 300 });
    step(3);
    expect(top).toBe(72);
    expect(frames).toHaveLength(0);
    // 위 끝에서 48px 안: 위로 굴리다 맨 위(0)에 닿으면 멈춘다
    fireEvent.pointerMove(fig('b'), { pointerId: 1, buttons: 1, clientX: 500, clientY: 20 });
    step(10);
    expect(top).toBe(0);
    expect(frames).toHaveLength(0);
    // 다시 아래 끝: 놓으면 남은 프레임은 굴리지 않고 걸어 둔 프레임을 거둔다
    fireEvent.pointerMove(fig('b'), { pointerId: 1, buttons: 1, clientX: 500, clientY: 590 });
    step(1);
    expect(top).toBe(14);
    up(fig('b'), 500, 590);
    expect(cancelFrame).toHaveBeenCalled();
    step(3);
    expect(top).toBe(14);
    await settle();
  });

  test('a refused command puts the photo back', async () => {
    let answer: (ok: unknown) => void = () => {};
    const run = vi.fn((_cmd: unknown) => new Promise<unknown>((done) => (answer = done)));
    renderPane(rowStory(), B_SELECTED, ctx, { run });
    pull(fig('b'), [500, 100], [[500, 400]]);
    expect(run).toHaveBeenCalledTimes(1);
    expect(fig('b').style.top).toBe('300px'); // 답을 기다리는 동안 놓은 자리에 있다
    await act(async () => answer(false));
    expect(fig('b').style.top).toBe('0px');
  });

  test('a label handle on the selected photo wins over the photo drag; sequence and gif blocks do not drag', async () => {
    const tag: Label = { id: 'L1', text: '예스~', x: 0.5, y: 0.5, rotate: 0, color: '#F2792B', size: 34 };
    const story = storyOf(
      bundle('p', [half('a'), half('b', { labels: [tag] }), half('c')], 'row'),
      { id: 's', type: 'sequence', video: ref('영상.mp4'), cuts: [1, 2, 3, 4].map((n) => ({ id: `k${n}`, src: ref('가로.jpg'), t: n })) },
      { id: 'g', type: 'gif', video: ref('영상.mp4'), from: 0, to: 30, speed: 1, src: ref('등록/_도구/움짤/a.gif'), width: 360, height: 480, bytes: 1000 },
    );
    const { run } = renderPane(story, B_SELECTED, ctx);
    const layer = document.querySelector('.label-layer') as HTMLElement;
    layer.getBoundingClientRect = () => ({ left: 400, top: 0, right: 800, bottom: 800, width: 400, height: 800, x: 400, y: 0, toJSON: () => ({}) }) as DOMRect;
    const handle = screen.getByRole('button', { name: /예스~/ });
    pull(handle, [600, 400], [[600, 480]]);
    expect(fig('b').style.top).toBe('0px');
    expect(run).toHaveBeenCalledTimes(1);
    expect(run.mock.calls[0]![0]).toMatchObject({ type: 'updateLabel', itemId: 'b', labelId: 'L1' });
    await settle();
    cleanup();

    // 고르지 않은 사진의 글자를 누르고 끌면 사진이 끌린다
    const onA = storyOf(bundle('p', [half('a', { labels: [tag] }), half('b'), half('c')], 'row'));
    const second = renderPane(onA, B_SELECTED, ctx);
    pull(document.querySelector('.paper .label[data-label-id="L1"]')!, [200, 400], [[200, 500]]);
    expect(second.run).toHaveBeenCalledWith(expect.objectContaining({ type: 'setItemBox', itemId: 'a', box: { x: 0, y: 100, w: 400, h: 800 } }));
    await settle();
    cleanup();

    // 연속 컷과 움짤은 끌어도 움직이지 않는다
    const third = renderPane(story, null, ctx);
    const cut = document.querySelector('figure[data-cut-id="k2"]') as HTMLElement;
    const before = cut.getAttribute('style');
    pull(cut, [400, 1000], [[400, 1300]], { up: false });
    expect(cut.getAttribute('style')).toBe(before);
    expect(document.querySelector('[data-dragging]')).toBeNull();
    up(cut, 400, 1300);
    const gif = document.querySelector('section[data-block-type="gif"] > *') as HTMLElement;
    pull(gif, [600, 1500], [[600, 1800]]);
    expect(third.run).not.toHaveBeenCalled();
  });
});

const mark = () => document.querySelector('.mark-drop') as HTMLElement | null;

describe('swapMate', () => {
  test('swapMate', () => {
    const r = [B(0, 0, 400, 800), B(400, 0, 400, 800), B(800, 0, 400, 800)];
    expect(swapMate(r, 1, r[1]!, { x: 500, y: 100 })).toBeNull(); // 끄는 사진 안
    expect(swapMate(r, 1, r[1]!, { x: 850, y: 100 })).toBe(2);
    expect(swapMate(r, 1, r[1]!, { x: 850, y: 900 })).toBeNull(); // 빈 곳
    // 끄는 사진이 지금 있는 칸(live) 안이면 그 아래의 이웃 칸이어도 짝이 아니다
    expect(swapMate(r, 1, B(600, 0, 400, 800), { x: 850, y: 100 })).toBeNull();
    // 칸의 오른쪽·아래 끝은 칸 밖이다(맞닿은 이웃의 칸이 아니라)
    expect(swapMate(r, 1, r[1]!, { x: 800, y: 100 })).toBe(2);
    expect(swapMate(r, 0, r[0]!, { x: 400, y: 100 })).toBe(1);
  });
});

describe('swapping by dragging onto a neighbour', () => {
  test('blocked, then the pointer over the neighbour: a mate appears, and releasing there sends one swapPhotos and no setItemBox', async () => {
    const { run } = renderPane(rowStory(), B_SELECTED, ctx);
    expect(mark()).toBeNull();
    pull(fig('b'), [500, 100], [[850, 100]], { up: false });
    // b는 c에 막혀 시작 자리에 있다. 짝 c의 칸에 틀과 글이 뜨고, b는 흐려진다
    expect(fig('b').style.left).toBe('400px');
    expect(fig('b').style.top).toBe('0px');
    expect(fig('b').classList.contains('is-leaving')).toBe(true);
    expect(fig('c').classList.contains('is-leaving')).toBe(false);
    expect(mark()).not.toBeNull();
    expect(mark()!.textContent).toBe('자리 바꾸기');
    expect([mark()!.style.left, mark()!.style.top, mark()!.style.width, mark()!.style.height]).toEqual(['800px', '0px', '400px', '800px']);
    expect(guide()).toBeNull();
    expect(run).not.toHaveBeenCalled();
    up(fig('b'), 850, 100);
    fireEvent.click(fig('b'));
    expect(run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledWith({ type: 'swapPhotos', blockId: 'p', a: 'b', b: 'c', aspects: { a: 0.5, b: 0.5, c: 0.5 } });
    expect(mark()).toBeNull();
    expect(fig('b').classList.contains('is-leaving')).toBe(false);
    await settle();
  });

  test('leaving the mate continues the drag; releasing off it sends setItemBox', async () => {
    const { run } = renderPane(rowStory(), B_SELECTED, ctx);
    pull(fig('b'), [500, 100], [[850, 100]], { up: false });
    expect(mark()).not.toBeNull();
    fireEvent.pointerMove(fig('b'), { pointerId: 1, buttons: 1, clientX: 500, clientY: 400 });
    expect(mark()).toBeNull();
    expect(fig('b').classList.contains('is-leaving')).toBe(false);
    expect(fig('b').style.top).toBe('300px');
    up(fig('b'), 500, 400);
    expect(run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledWith(expect.objectContaining({ type: 'setItemBox', itemId: 'b', box: { x: 400, y: 300, w: 400, h: 800 } }));
    await settle();
  });

  test('a pair whose swap would look the same gets no frame', async () => {
    // 큰 사진+아래: L2가 위에 크게, P1·P3가 아래에 나란히. P1과 L2를 맞바꿔도 보이는 순서가 같다
    const big = storyOf(bundle('p', [photoItem('P1', { src: ref('세로.jpg') }), photoItem('L2', { src: ref('넓은.jpg') }), photoItem('P3', { src: ref('세로.jpg') })], 'bigTop'));
    const { run } = renderPane(big, null, ctx);
    expect(document.querySelector('figure[data-item-id="L2"]')).not.toBeNull();
    pull(fig('P1'), [300, 1000], [[300, 100]], { up: false });
    expect(mark()).toBeNull();
    expect(fig('P1').classList.contains('is-leaving')).toBe(false);
    up(fig('P1'), 300, 100);
    expect(run).not.toHaveBeenCalled();
    // P1을 P3 위로는 보이는 순서가 달라진다: 틀이 뜬다
    pull(fig('P1'), [300, 1000], [[900, 1000]], { up: false });
    expect(mark()).not.toBeNull();
    up(fig('P1'), 900, 1000);
    expect(run).toHaveBeenCalledTimes(1);
    expect(run.mock.calls[0]![0]).toMatchObject({ type: 'swapPhotos', a: 'P1', b: 'P3' });
    await settle();
  });

  test('in a free bundle the mate is offered and swapPhotos is sent', async () => {
    const { run } = renderPane(freeStory(), B_SELECTED, ctx);
    pull(fig('b'), [500, 500], [[150, 150]], { up: false });
    expect(fig('b').style.left).toBe('400px'); // 시작 자리
    expect(fig('b').style.top).toBe('400px');
    expect(mark()!.textContent).toBe('자리 바꾸기');
    expect([mark()!.style.left, mark()!.style.top, mark()!.style.width, mark()!.style.height]).toEqual(['0px', '0px', '300px', '300px']);
    up(fig('b'), 150, 150);
    expect(run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledWith({ type: 'swapPhotos', blockId: 'p', a: 'b', b: 'a', aspects: { a: 0.5, b: 0.5 } });
    await settle();
  });

  test('Esc, a lost pointer or a changed story during the mate state clear the frame and send nothing', async () => {
    const { run, show } = renderPane(rowStory(), B_SELECTED, ctx);
    const watch = watchWindow();
    pull(fig('b'), [500, 100], [[850, 100]], { up: false });
    expect(mark()).not.toBeNull();
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(mark()).toBeNull();
    expect(fig('b').classList.contains('is-leaving')).toBe(false);
    up(document.body, 850, 100);
    pull(fig('b'), [500, 100], [[850, 100]], { up: false });
    fireEvent.pointerCancel(fig('b'), { pointerId: 1 });
    expect(mark()).toBeNull();
    pull(fig('b'), [500, 100], [[850, 100]], { up: false });
    expect(() => show(storyOf(bundle('p', [half('a'), half('c')], 'row'), text('t1')))).not.toThrow();
    expect(mark()).toBeNull();
    expect(run).not.toHaveBeenCalled();
    cleanup();
    expect(watch.leftover().filter((t) => t !== 'click')).toEqual([]);
    await settle();
  });

  test('a mate that went away with the drag leaves the figure fully drawn: no is-leaving stays after release', async () => {
    renderPane(rowStory(), B_SELECTED, ctx);
    pull(fig('b'), [500, 100], [[850, 100]]);
    expect(document.querySelector('.is-leaving')).toBeNull();
    await settle();
  });

  test('the frame and the leaving look are styled: dashed pick outline, 40% opacity, none of it clickable', () => {
    const css = readFileSync(path.resolve('src/web/app.css'), 'utf8');
    expect(/\.paper figure\.is-leaving\s*\{[^}]*opacity:\s*0\.4/.test(css)).toBe(true);
    expect(/\.mark-drop\.mark-swap\s*\{/.test(css)).toBe(true);
  });
});
