// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { applyCommand, MAX_PER_BLOCK, type Command } from '../../src/core/commands';
import { MAX_BUNDLE_HEIGHT, MISSING_ASPECT } from '../../src/core/place';
import type { Block, Label, Note, PhotoItem, Story } from '../../src/core/types';
import { api } from '../../src/web/api';
import { Editor } from '../../src/web/App';
import { flyPhoto } from '../../src/web/motion';
import { DRAG_PX, LEAVE_PX, SNAP_PX, dragMaxY, dragZone, dropFor, nextPlace, swapMate, type MoveTarget } from '../../src/web/photoDrag';
import { B, bundle, ids, photoItem, ref, storyOf } from '../helpers/bundles';
import { ctxOf, fakeLayout, fig, photoAsset, pull, renderPane } from '../helpers/weblayout';

// 묶음 p: '한 줄' a, b, c (모두 '세로반.jpg' 800×1600 → 칸 (0,0,400,800), (400,0,400,800), (800,0,400,800)). 아래에 글 t1
const ctx = ctxOf([photoAsset('세로반.jpg', 800, 1600), photoAsset('가로.jpg', 1600, 1200), photoAsset('세로.jpg', 750, 1000), photoAsset('넓은.jpg', 1500, 1000)]);
const half = (id: string, over: Partial<PhotoItem> = {}) => photoItem(id, { src: ref('세로반.jpg'), ...over });
const text = (id: string, line = '베르힐 첫 홀'): Block => ({ id, type: 'text', paragraphs: [line] });
/** 꽉 찬 묶음(MAX_PER_BLOCK장)의 사진 id: 앞의 것들 뒤에 f0, f1, …를 채운다. */
const fullIds = (first: string[]) => [...first, ...Array.from({ length: MAX_PER_BLOCK - first.length }, (_, i) => `f${i}`)];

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
    // 아래로는 끌기를 시작할 때의 묶음 높이(800)까지만 간다: 위 끝이 800에서 멈춘다(설계 9.2).
    // (Task 21이 다시 씀: 처음에는 포인터를 5000까지 내렸다. 이제 멈춘 묶음의 아래 끝 1600에서 40px 넘게 내리면 "밖"이라 1630에서 놓는다)
    pull(fig('b'), [500, 100], [[500, 1630]]);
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

  test('a drag that starts while its bundle is moving (transform) measures from the paper: the neighbour under the pointer is still found', async () => {
    // 블록이 미끄러지거나 나타나는 동안 브라우저는 그 블록을 .photos의 offsetParent로 삼는다: 묶음의 자리를 블록 기준으로 재면
    // 포인터 아래의 짝을 엉뚱한 자리에서 찾는다(이 묶음은 종이의 900에 있다)
    renderPane(rowStory(), B_SELECTED, ctx);
    const section = sectionOf('p');
    const photos = photosOf('p');
    section.style.top = '900px'; // fakeLayout: offsetTop = style.top
    Object.defineProperty(photos, 'offsetParent', { configurable: true, get: () => section });
    const at900 = { left: 0, top: 900, width: 1200, height: 800, right: 1200, bottom: 1700, x: 0, y: 900, toJSON: () => ({}) } as DOMRect;
    Object.defineProperty(photos, 'getBoundingClientRect', { configurable: true, value: () => at900 });
    pull(fig('b'), [500, 1000], [[850, 1000]], { up: false });
    expect(mark()).not.toBeNull();
    expect([mark()!.style.left, mark()!.style.top]).toEqual(['800px', '900px']);
    fireEvent.keyDown(document.body, { key: 'Escape' });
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

// ---------- 밖으로 끌기(설계 9.2, 9.10, 17절 9) ----------

describe('nextPlace', () => {
  const photos = (id: string, n: number) => bundle(id, Array.from({ length: n }, (_, i) => photoItem(`${id}${i}`)));
  const t = (id = 't') => text(id);
  test('nextPlace (설계 9.8의 예)', () => {
    // [A(3장), B(12장), 글]: 바로 옆 경계
    expect(nextPlace(storyOf(photos('A', 3), photos('B', MAX_PER_BLOCK), t()), 'A', 1)).toEqual({ target: { kind: 'slot', index: 1 }, passedFull: false });
    // [A(2장), N(1장), B(12장), 글]: N의 바로 옆 경계는 옮겨도 같다: 건너뛰고, 꽉 찬 B도 건너뛰어 B 뒤의 경계
    expect(nextPlace(storyOf(photos('A', 2), photos('N', 1), photos('B', MAX_PER_BLOCK), t()), 'N', 1)).toEqual({ target: { kind: 'slot', index: 3 }, passedFull: true });
    // 위쪽: 한 장뿐인 N의 바로 위 경계를 건너뛰고 3장 이하의 사진 묶음 A
    expect(nextPlace(storyOf(photos('A', 2), photos('N', 1)), 'N', -1)).toEqual({ target: { kind: 'block', blockId: 'A' }, passedFull: false });
    // 끝: 놓을 곳이 없다
    expect(nextPlace(storyOf(photos('N', 1), t()), 'N', -1)).toBeNull();
    expect(nextPlace(storyOf(t(), photos('N', 1), { id: 'logo', type: 'logo' } as Block), 'N', 1)).toBeNull();
  });
  test('nextPlace going down steps into the next bundle of three or fewer, and passing text is not passing a full bundle', () => {
    expect(nextPlace(storyOf(photos('N', 1), photos('A', 2), t()), 'N', 1)).toEqual({ target: { kind: 'block', blockId: 'A' }, passedFull: false });
    expect(nextPlace(storyOf(photos('N', 1), t('t1'), t('t2')), 'N', 1)).toEqual({ target: { kind: 'slot', index: 2 }, passedFull: false });
  });
  test('nextPlace walks over text, honours the logo limit, and uses the boundary above a bundle of several photos', () => {
    // 글을 지나 그 너머의 경계, 로고 앞까지
    const s = storyOf(photos('A', 2), t('t1'), { id: 'logo', type: 'logo' } as Block);
    expect(nextPlace(s, 'A', 1)).toEqual({ target: { kind: 'slot', index: 1 }, passedFull: false });
    // 여러 장인 묶음은 바로 위 경계가 놓을 곳이다(묶음 맨 앞으로 새 묶음)
    expect(nextPlace(storyOf(t(), photos('A', 2)), 'A', -1)).toEqual({ target: { kind: 'slot', index: 1 }, passedFull: false });
    // 위로 꽉 찬 묶음을 지나 맨 위 경계
    expect(nextPlace(storyOf(photos('F', MAX_PER_BLOCK), photos('N', 1)), 'N', -1)).toEqual({ target: { kind: 'slot', index: 0 }, passedFull: true });
    // 사진 묶음이 아닌 블록이거나 없는 블록
    expect(nextPlace(storyOf(t(), photos('N', 1)), 't', 1)).toBeNull();
    expect(nextPlace(storyOf(photos('N', 1)), 'zz', 1)).toBeNull();
  });
  test('nextPlace never offers a place dropFor refuses', () => {
    const s = storyOf(photos('A', 3), photos('N', 1), photos('F', MAX_PER_BLOCK), t(), photos('G', 2), photos('H', 1));
    for (const b of s.blocks) {
      if (b.type !== 'photos') continue;
      for (const dir of [-1, 1] as const) {
        const r = nextPlace(s, b.id, dir);
        if (r) expect(dropFor(s, { blockId: b.id, itemId: b.items[0]!.id }, r.target), `${b.id} ${dir}`).toEqual(r.target);
      }
    }
  });
});

describe('drag-out rules', () => {
  test('dragZone (설계 9.2)', () => {
    expect(LEAVE_PX).toBe(40);
    expect(dragZone('in', 840, 0, 800)).toBe('in'); // 아래 끝에서 40
    expect(dragZone('in', 841, 0, 800)).toBe('out');
    expect(dragZone('in', -41, 0, 800)).toBe('out');
    expect(dragZone('in', -40, 0, 800)).toBe('in');
    expect(dragZone('out', 820, 0, 800)).toBe('out'); // 띠에 돌아온 것으로는 안이 되지 않는다
    expect(dragZone('out', -20, 0, 800)).toBe('out');
    expect(dragZone('out', 800, 0, 800)).toBe('in');
    expect(dragZone('out', 0, 0, 800)).toBe('in');
  });

  test('dropFor', () => {
    const quad = bundle('p4', fullIds(['q', 'r', 's', 'u']).map((id) => photoItem(id)));
    const s = storyOf(bundle('p1', [photoItem('x'), photoItem('y')]), text('t'), bundle('p2', [photoItem('z')]), quad);
    const from = { blockId: 'p1', itemId: 'x' };
    expect(dropFor(s, from, { kind: 'block', blockId: 'p2' })).toEqual({ kind: 'block', blockId: 'p2' });
    expect(dropFor(s, from, { kind: 'block', blockId: 'p4' })).toEqual({ kind: 'full', blockId: 'p4' });
    expect(dropFor(s, from, { kind: 'block', blockId: 'p1' })).toBeNull(); // 제 묶음
    expect(dropFor(s, from, { kind: 'block', blockId: 't' })).toBeNull(); // 사진 묶음이 아닌 블록
    expect(dropFor(s, from, { kind: 'slot', index: 2 })).toEqual({ kind: 'slot', index: 2 });
    expect(dropFor(s, from, { kind: 'slot', index: 0 })).toEqual({ kind: 'slot', index: 0 }); // 사진이 남는 묶음의 바로 위
    expect(dropFor(s, from, null)).toBeNull();

    const one = storyOf(bundle('p1', [photoItem('x')]), text('t'));
    const solo = { blockId: 'p1', itemId: 'x' };
    expect(dropFor(one, solo, { kind: 'slot', index: 0 })).toBeNull(); // 한 장뿐인 묶음의 바로 위·아래: 옮겨도 같다
    expect(dropFor(one, solo, { kind: 'slot', index: 1 })).toBeNull();
    expect(dropFor(one, solo, { kind: 'slot', index: 2 })).toEqual({ kind: 'slot', index: 2 });
  });

  test('dropFor offers exactly the places movePhoto accepts (the command and the screen share one rule)', () => {
    const stories = [
      storyOf(bundle('p1', [photoItem('x'), photoItem('y')]), text('t'), bundle('p2', [photoItem('z')]), bundle('p4', fullIds(['q', 'r', 's', 'u']).map((id) => photoItem(id)))),
      storyOf(text('t0'), bundle('p1', [photoItem('x')]), text('t2'), bundle('p3', [photoItem('z'), photoItem('w')])),
      storyOf(bundle('p1', [photoItem('x')]), { id: 'L', type: 'logo' }),
    ];
    let checked = 0;
    for (const s of stories) {
      const editable = s.blocks.filter((b) => b.type !== 'logo');
      for (const b of s.blocks) {
        if (b.type !== 'photos') continue;
        for (const it of b.items) {
          const targets: MoveTarget[] = [
            ...editable.map((d) => ({ kind: 'block' as const, blockId: d.id })),
            ...Array.from({ length: editable.length + 1 }, (_, index) => ({ kind: 'slot' as const, index })),
          ];
          for (const target of targets) {
            const got = dropFor(s, { blockId: b.id, itemId: it.id }, target);
            const to = target.kind === 'block' ? { blockId: target.blockId } : { at: target.index };
            let accepted = true;
            try {
              applyCommand(s, { type: 'movePhoto', blockId: b.id, itemId: it.id, to, aspect: 1 }, ids());
            } catch {
              accepted = false;
            }
            expect(got !== null && got.kind !== 'full', `${b.id}/${it.id} → ${JSON.stringify(target)}`).toBe(accepted);
            checked++;
          }
        }
      }
    }
    expect(checked).toBeGreaterThan(40);
  });

  test('flyPhoto takes a duration, and without one it still runs 460 ms', () => {
    // jsdom에는 animate가 없다: 적어 두는 가짜를 두고 끝에 지운다(flyPhoto가 돌려받은 값에 onfinish를 적으므로 객체를 돌려준다)
    const animate = vi.fn((_k: unknown, _o: KeyframeAnimationOptions) => ({}));
    (HTMLElement.prototype as { animate?: unknown }).animate = animate;
    try {
      const r = { left: 0, top: 0, width: 100, height: 80 };
      const to = { left: 300, top: 200, width: 200, height: 160 };
      expect(flyPhoto(r, to, 'x.jpg', 0)).toBe(460);
      expect(animate.mock.calls[0]![1]).toMatchObject({ duration: 460, delay: 0 });
      expect(flyPhoto(r, to, 'x.jpg', 0, 280)).toBe(280);
      expect(animate.mock.calls[1]![1]).toMatchObject({ duration: 280 });
      expect(flyPhoto(r, to, 'x.jpg', 55, 280)).toBe(335); // 돌려주는 값은 지금처럼 duration + delay
    } finally {
      delete (HTMLElement.prototype as { animate?: unknown }).animate;
      document.querySelectorAll('.fly-ghost').forEach((g) => g.remove());
    }
  });
});

/**
 * 밖으로 끄는 시험의 문서: p1 '한 줄' a, b, c(칸 400×800, 높이 800), 글 t1, p2 z 한 장(가로.jpg → 1200×900), p4 열두 장(w, x, y, v, …: 꽉 찼다).
 * stackLayout(1)에서 p1은 y 0~800, t1 800~900, p2 900~1800, p4 1800~.
 */
function outStory(): Story {
  return storyOf(
    bundle('p1', [half('a'), half('b'), half('c')], 'row'),
    text('t1'),
    bundle('p2', [photoItem('z', { src: ref('가로.jpg') })]),
    bundle('p4', fullIds(['w', 'x', 'y', 'v']).map((id) => half(id))),
  );
}
const TEXT_H = 100;

/**
 * jsdom은 배치를 하지 않는다: 이야기의 섹션을 위에서부터 쌓아 화면 자리를 낸다(종이는 화면 (0, 0), 배율 k). 사진 묶음 섹션의 높이는 .photos의
 * 높이(min-height가 더 크면 그것: CSS와 같다), 글 블록은 TEXT_H. .photos는 제 섹션과 같은 자리, 사진은 .photos 안의 제 칸.
 * jsdom에는 document.elementFromPoint가 없다(typeof undefined: vi.spyOn을 쓸 수 없다): 같은 쌓기로 Object.defineProperty로 정의한다.
 * 종이 폭 밖이면 body, 섹션 위면 그 .photos(없으면 섹션), 그 밖의 종이는 .story. 되돌리는 함수를 돌려준다.
 * offsets면 섹션의 offsetTop·offsetHeight도 같은 쌓기로 낸다(잰 자리가 바뀌면 블록이 미끄러지는 것을 볼 때).
 */
function stackLayout(k = 1, opts: { offsets?: boolean } = {}): () => void {
  const num = (v: string) => (v.endsWith('px') ? parseFloat(v) : 0);
  const heightOf = (s: Element) => {
    const ph = s.querySelector<HTMLElement>(':scope > .photos');
    return ph ? Math.max(num(ph.style.height), num(ph.style.minHeight)) : TEXT_H;
  };
  const sections = () => {
    let y = 0;
    return Array.from(document.querySelectorAll('.story > section[data-block-id]')).map((el) => {
      const h = heightOf(el);
      const at = { el, top: y, h };
      y += h;
      return at;
    });
  };
  const rect = (left: number, top: number, width: number, height: number) =>
    ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) }) as DOMRect;
  const real = Element.prototype.getBoundingClientRect;
  Element.prototype.getBoundingClientRect = function (this: Element) {
    const section = this.closest('.story > section[data-block-id]');
    const s = section ? sections().find((v) => v.el === section) : undefined;
    if (s && this.matches('figure[data-item-id]')) {
      const f = this as HTMLElement;
      return rect(num(f.style.left) * k, (s.top + num(f.style.top)) * k, num(f.style.width) * k, num(f.style.height) * k);
    }
    if (s && (this === section || this.matches('.photos'))) return rect(0, s.top * k, 1200 * k, s.h * k);
    return real.call(this);
  };
  Object.defineProperty(document, 'elementFromPoint', {
    configurable: true,
    value: (x: number, y: number): Element | null => {
      if (x < 0 || x >= 1200 * k) return document.body;
      const s = sections().find((v) => y >= v.top * k && y < (v.top + v.h) * k);
      if (!s) return document.querySelector('.story') ?? document.body;
      return s.el.querySelector(':scope > .photos') ?? s.el;
    },
  });
  const saved = (['offsetTop', 'offsetHeight'] as const).map((key) => [key, Object.getOwnPropertyDescriptor(HTMLElement.prototype, key)!] as const);
  if (opts.offsets) {
    for (const [key, was] of saved) {
      Object.defineProperty(HTMLElement.prototype, key, {
        configurable: true,
        get(this: HTMLElement) {
          const s = this.matches('.story > section[data-block-id]') ? sections().find((v) => v.el === this) : undefined;
          return s ? (key === 'offsetTop' ? s.top : s.h) : (was.get!.call(this) as number);
        },
      });
    }
  }
  return () => {
    Element.prototype.getBoundingClientRect = real;
    delete (document as { elementFromPoint?: unknown }).elementFromPoint;
    if (opts.offsets) for (const [key, was] of saved) Object.defineProperty(HTMLElement.prototype, key, was);
  };
}

/** 지금 포인터를 따라다니는 작은 사진(제자리로 돌아가거나 사라지는 중인 것은 is-done) */
const ghost = () => document.querySelector('.drag-ghost:not(.is-done)') as HTMLElement | null;
const moveMark = () => document.querySelector('.mark-drop:not(.mark-swap)') as HTMLElement | null;
const lineNote = () => document.querySelector('.mark-line .mark-note')?.textContent ?? null;
const fullNote = () => document.querySelector('.mark-full')?.textContent ?? null;
const move = (x: number, y: number) => fireEvent.pointerMove(fig('b') ?? document.body, { pointerId: 1, buttons: 1, clientX: x, clientY: y });

describe('dragging a photo out of its bundle (설계 9.2)', () => {
  let unstack: () => void = () => {};
  afterEach(() => {
    unstack();
    unstack = () => {};
    document.querySelectorAll('.drag-ghost, .fly-ghost').forEach((g) => g.remove());
  });

  test('widening a gap downwards stays "in"; 40 screen px past the stopped photo is "out"', async () => {
    for (const k of [1, 0.25]) {
      unstack = stackLayout(k);
      const { run } = renderPane(outStory(), null, ctx, { scale: k });
      // b를 사진의 맨 아래(이야기 y 790)에서 잡고 아래로: 사진은 maxY 800에서 멈춘다(묶음 높이 1600 = 화면 1600k)
      pull(fig('b'), [500 * k, 790 * k], [[500 * k, 1200 * k], [500 * k, 1600 * k + 39]], { up: false });
      expect(fig('b').style.top, `scale ${k}`).toBe('800px');
      expect(photosOf('p1').style.height, `scale ${k}`).toBe('1600px');
      expect(fig('b').classList.contains('is-leaving'), `scale ${k}`).toBe(false);
      expect(ghost(), `scale ${k}`).toBeNull();
      move(500 * k, 1600 * k + 41);
      expect(fig('b').classList.contains('is-leaving'), `scale ${k}`).toBe(true);
      expect(ghost(), `scale ${k}`).not.toBeNull();
      // 위로도: 위 끝(0)보다 화면 40px 넘게 위
      fireEvent.keyDown(document.body, { key: 'Escape' });
      pull(fig('b'), [500 * k, 100 * k], [[500 * k, -40]], { up: false });
      expect(fig('b').classList.contains('is-leaving'), `scale ${k}`).toBe(false);
      move(500 * k, -41);
      expect(fig('b').classList.contains('is-leaving'), `scale ${k}`).toBe(true);
      fireEvent.keyDown(document.body, { key: 'Escape' });
      expect(run).not.toHaveBeenCalled();
      cleanup();
      unstack();
    }
    await settle();
  });

  test('while "out" the blocks below do not move, and coming back continues from where it left', async () => {
    unstack = stackLayout(1);
    renderPane(outStory(), null, ctx);
    const t1Top = () => sectionOf('t1').getBoundingClientRect().top;
    pull(fig('b'), [500, 790], [[500, 1590]], { up: false });
    expect(fig('b').style.top).toBe('800px');
    expect(t1Top()).toBe(1600);
    move(500, 1700); // 밖
    // 사진은 시작 자리로 돌아가 흐려지고, 묶음의 높이는 나가는 순간 그대로다
    expect(fig('b').style.top).toBe('0px');
    expect(fig('b').classList.contains('is-leaving')).toBe(true);
    expect(photosOf('p1').style.height).toBe('800px');
    expect(t1Top()).toBe(1600);
    expect(guide()).toBeNull();
    move(500, 2150); // p2 위를 지나도 아무것도 움직이지 않는다
    expect(t1Top()).toBe(1600);
    expect(fig('a').style.top).toBe('0px');
    // 묶음 안(위 0 ~ 아래 1600)으로 돌아오면 나가기 직전의 자리(400, 800)에서 이어 간다: 바라는 자리 (0, 500)는 a에 막혀 (0, 800).
    // 시작 자리(400, 0)에서 다시 시작했다면 a에 막혀 (400, 500)이다
    move(100, 1290);
    expect(fig('b').classList.contains('is-leaving')).toBe(false);
    expect(ghost()).toBeNull();
    expect([fig('b').style.left, fig('b').style.top]).toEqual(['0px', '800px']);
    expect(photosOf('p1').style.minHeight).toBe('');
    expect(t1Top()).toBe(1600);
    fireEvent.keyDown(document.body, { key: 'Escape' });
    await settle();
  });

  test('out and back in, then release: one setItemBox', async () => {
    unstack = stackLayout(1);
    const { run } = renderPane(outStory(), null, ctx);
    pull(fig('b'), [500, 790], [[500, 1590], [500, 1700], [500, 2150], [100, 1290]]);
    expect(run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledWith({
      type: 'setItemBox', blockId: 'p1', itemId: 'b', box: { x: 0, y: 800, w: 400, h: 800 }, aspects: { a: 0.5, b: 0.5, c: 0.5 },
    });
    await settle();
  });

  test('a blank place is not where a photo of the story goes (설계 6.5): over a photo blank it is the nearer boundary, a new bundle', async () => {
    unstack = stackLayout(1);
    // p1 y 0~800, 빈 사진 자리 k1 800~900(글 블록처럼 TEXT_H), t1 900~1000
    const story = storyOf(bundle('p1', [half('a'), half('b'), half('c')], 'row'), { id: 'k1', type: 'blank', want: 'photos', layout: 'grid', hint: '' }, text('t1'));
    const { run } = renderPane(story, null, ctx);
    pull(fig('b'), [500, 100], [[500, 50], [500, -100], [500, 870]], { up: false });
    // 채우기 표시도 "이 묶음으로 옮기기"도 없고, 빈 자리 아래 경계에 새 묶음의 선이 뜬다
    expect(document.querySelector('.mark-fill')).toBeNull();
    expect(moveMark()).toBeNull();
    expect(sectionOf('k1').classList.contains('is-filling')).toBe(false);
    expect(lineNote()).toBe('여기에 새 묶음으로');
    up(fig('b'), 500, 870);
    fireEvent.click(fig('b'));
    expect(run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledWith({ type: 'movePhoto', blockId: 'p1', itemId: 'b', to: { at: 2 }, aspect: 0.5 });
    await settle();
  });

  test('released over the middle of another bundle: movePhoto to that block, and the photo is still selected there', async () => {
    unstack = stackLayout(1);
    const story = outStory();
    const { run, onSelect, show } = renderPane(story, null, ctx);
    // 위로 끌어 나간 뒤(묶음 높이 800 그대로) p2(900~1800)의 가운데로
    pull(fig('b'), [500, 100], [[500, 50], [500, -100], [500, 1350]], { up: false });
    expect(moveMark()).not.toBeNull();
    expect(moveMark()!.textContent).toBe('이 묶음으로 옮기기');
    expect(lineNote()).toBeNull();
    expect(run).not.toHaveBeenCalled();
    up(fig('b'), 500, 1350);
    fireEvent.click(fig('b'));
    expect(run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledWith({ type: 'movePhoto', blockId: 'p1', itemId: 'b', to: { blockId: 'p2' }, aspect: 0.5 });
    expect(moveMark()).toBeNull();
    expect(ghost()).toBeNull();
    await settle();
    // 답으로 온 문서를 그리면 b가 든 묶음을 고른다(설계 17절 9)
    show(applyCommand(story, run.mock.calls[0]![0] as Command, ids()));
    expect(onSelect).toHaveBeenLastCalledWith({ blockId: 'p2', itemId: 'b' });
    await settle();
  });

  test('the moved photo is selected in its new bundle in the same update; a selection changed while the answer is on its way is kept', async () => {
    unstack = stackLayout(1);
    const story = outStory();
    const out = (pane: ReturnType<typeof renderPane>) => {
      pull(fig('b'), [500, 100], [[500, 50], [500, -100], [500, 1350]]);
      return applyCommand(story, pane.run.mock.calls[0]![0] as Command, ids());
    };
    // 놓을 때 고른 것(옛 묶음의 b)은 답으로 온 문서에 없다: 앱(App.tsx)은 null을 넘긴다. 같은 그리기에서 곧바로 새 묶음의 b를 고른다(늦은 타이머 없이)
    const first = renderPane(story, { blockId: 'p1', itemId: 'b' }, ctx);
    const next = out(first);
    await settle();
    first.onSelect.mockClear();
    first.show(next, null);
    expect(first.onSelect).toHaveBeenCalledTimes(1);
    expect(first.onSelect).toHaveBeenLastCalledWith({ blockId: 'p2', itemId: 'b' });
    cleanup();
    // 답을 기다리는 사이 다른 사진을 골랐거나 고른 것을 풀었으면 답이 와도 그대로 둔다
    for (const picked of [{ blockId: 'p4', itemId: 'w' }, null]) {
      const pane = renderPane(story, { blockId: 'p1', itemId: 'b' }, ctx);
      const after = out(pane);
      await settle();
      pane.show(story, picked);
      pane.onSelect.mockClear();
      pane.show(after, picked);
      expect(pane.onSelect).not.toHaveBeenCalled();
      cleanup();
    }
    await settle();
  });

  test('in the editor the moved photo stays selected in its new bundle at once: the app clears the old selection without undoing the new one', async () => {
    unstack = stackLayout(1);
    const story = outStory();
    vi.spyOn(api, 'assets').mockResolvedValue([photoAsset('세로반.jpg', 800, 1600), photoAsset('가로.jpg', 1600, 1200)]);
    vi.spyOn(api, 'story').mockResolvedValue(story);
    vi.spyOn(api, 'onEvents').mockImplementation(() => () => {});
    let answer!: (s: Story) => void;
    const command = vi.spyOn(api, 'command').mockImplementation(() => new Promise((r) => { answer = r; }));
    render(<Editor activity="t" onBack={vi.fn()} onOpenSetup={vi.fn()} />);
    await waitFor(() => expect(fig('b')).not.toBeNull());
    // 고른 사진의 크기 손잡이는 그 사진의 묶음에 달린다
    const handlesOn = () => document.querySelector('.photo-handles')?.getAttribute('data-overlay-block') ?? null;
    pull(fig('b'), [500, 100], [[500, 50], [500, -100], [500, 1350]]);
    expect(command).toHaveBeenCalledTimes(1);
    expect(handlesOn()).toBe('p1');
    const next = { ...applyCommand(story, command.mock.calls[0]![1], ids()), rev: story.rev + 1 };
    vi.useFakeTimers(); // 늦은 타이머로 다시 고르는 것이 아니다: 타이머는 돌지 않는다
    try {
      await act(async () => answer(next));
      expect(handlesOn()).toBe('p2');
    } finally {
      vi.useRealTimers();
    }
  });

  test('released on a boundary: movePhoto to { at }, and the selection follows into the new bundle', async () => {
    unstack = stackLayout(1);
    const story = outStory();
    const { run, onSelect, show } = renderPane(story, null, ctx);
    // p2(900~1800)의 위 18% 띠: 경계 2(t1과 p2 사이)
    pull(fig('b'), [500, 100], [[500, -100], [500, 950]], { up: false });
    expect(lineNote()).toBe('여기에 새 묶음으로');
    expect(moveMark()).toBeNull();
    up(fig('b'), 500, 950);
    fireEvent.click(fig('b'));
    expect(run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledWith({ type: 'movePhoto', blockId: 'p1', itemId: 'b', to: { at: 2 }, aspect: 0.5 });
    expect(lineNote()).toBeNull();
    await settle();
    const next = applyCommand(story, run.mock.calls[0]![0] as Command, () => 'n1');
    expect(next.blocks.map((b) => b.id)).toEqual(['p1', 't1', 'n1', 'p2', 'p4']);
    show(next);
    expect(onSelect).toHaveBeenLastCalledWith({ blockId: 'n1', itemId: 'b' });
    await settle();
  });

  test('over a full bundle: the note 사진 12장이 다 찼습니다, no frame, and releasing sends nothing', async () => {
    unstack = stackLayout(1);
    const { run } = renderPane(outStory(), null, ctx);
    const p4 = sectionOf('p4').getBoundingClientRect();
    const middle = p4.top + p4.height / 2;
    pull(fig('b'), [500, 100], [[500, -100], [500, middle]], { up: false });
    expect(fullNote()).toBe('사진 12장이 다 찼습니다');
    expect(moveMark()).toBeNull(); // 틀이 없다
    expect(lineNote()).toBeNull();
    // 꽉 찬 묶음의 위 18%는 다른 블록과 마찬가지로 경계다
    move(500, p4.top + 10);
    expect(fullNote()).toBeNull();
    expect(lineNote()).toBe('여기에 새 묶음으로');
    move(500, middle);
    expect(fullNote()).toBe('사진 12장이 다 찼습니다');
    up(fig('b'), 500, middle);
    fireEvent.click(fig('b'));
    expect(run).not.toHaveBeenCalled();
    expect(fullNote()).toBeNull();
    expect(fig('b').classList.contains('is-leaving')).toBe(false);
    expect(fig('b').style.top).toBe('0px');
    await settle();
  });

  test('released nowhere, or Esc while out: nothing is sent and the photo is back', async () => {
    unstack = stackLayout(1);
    const { run, onSelect } = renderPane(outStory(), { blockId: 'p1', itemId: 'b' }, ctx);
    const watch = watchWindow();
    // 종이 밖(오른쪽)에서 놓는다
    pull(fig('b'), [500, 100], [[500, -100], [1300, 1350]], { up: false });
    expect(moveMark()).toBeNull();
    expect(lineNote()).toBeNull();
    expect(fullNote()).toBeNull();
    up(fig('b'), 1300, 1350);
    expect(run).not.toHaveBeenCalled();
    expect(ghost()).toBeNull();
    expect(fig('b').classList.contains('is-leaving')).toBe(false);
    expect(photosOf('p1').style.minHeight).toBe('');
    expect(toolbar()).not.toBeNull();
    // Esc는 밖에서도 끌기만 그만둔다: 고른 것은 남고, 뒤의 click은 고른 것을 바꾸지 않는다
    onSelect.mockClear();
    pull(fig('b'), [500, 100], [[500, -100], [500, 1350]], { up: false });
    expect(moveMark()).not.toBeNull();
    expect(fireEvent.keyDown(document.body, { key: 'Escape' })).toBe(false);
    expect(moveMark()).toBeNull();
    expect(ghost()).toBeNull();
    expect(fig('b').classList.contains('is-leaving')).toBe(false);
    expect(photosOf('p1').style.minHeight).toBe('');
    up(document.querySelector('.story')!, 500, 1350);
    fireEvent.click(document.querySelector('.story')!);
    expect(onSelect).not.toHaveBeenCalled();
    // 한 장뿐인 묶음(p2, 900~1800)의 바로 위·아래 경계는 놓을 곳이 아니다: 표시가 없고 놓아도 보내지 않는다
    const zMove = (y: number) => fireEvent.pointerMove(fig('z'), { pointerId: 1, buttons: 1, clientX: 600, clientY: y });
    fireEvent.pointerDown(fig('z'), { pointerId: 1, button: 0, buttons: 1, clientX: 600, clientY: 1300 });
    zMove(855); // 위 끝 900에서 40을 넘었다: 밖. t1의 아래쪽(경계 2 = p2의 바로 위)
    expect(fig('z').classList.contains('is-leaving')).toBe(true);
    expect(lineNote()).toBeNull();
    zMove(1810); // 묶음 아래 끝 밖: 그대로 밖. p4의 위 띠(경계 3 = p2의 바로 아래)
    expect(fig('z').classList.contains('is-leaving')).toBe(true);
    expect(lineNote()).toBeNull();
    zMove(950); // 제 묶음(900~1800) 안으로 돌아오면 안이다
    expect(fig('z').classList.contains('is-leaving')).toBe(false);
    zMove(700); // 다시 밖, t1 위의 경계 1은 놓을 곳이다
    expect(lineNote()).toBe('여기에 새 묶음으로');
    zMove(855);
    expect(lineNote()).toBeNull();
    fireEvent.pointerUp(fig('z'), { pointerId: 1, button: 0, clientX: 600, clientY: 855 });
    expect(run).not.toHaveBeenCalled();
    // 그만둔 뒤에 남는 듣기는 click 삼키기뿐이고 칸이 닫히면 그것도 거둔다
    cleanup();
    expect(watch.leftover()).toEqual([]);
    await settle();
  });

  test('closing the pane while "out" removes the small photo, the held height and every listener, and sends nothing', async () => {
    unstack = stackLayout(1);
    const { run } = renderPane(outStory(), null, ctx);
    const watch = watchWindow();
    pull(fig('b'), [500, 100], [[500, -100], [500, 1350]], { up: false });
    expect(ghost()).not.toBeNull();
    const photos = photosOf('p1');
    expect(photos.style.minHeight).toBe('800px');
    cleanup();
    expect(ghost()).toBeNull();
    expect(photos.style.minHeight).toBe('');
    expect(watch.leftover()).toEqual([]);
    fireEvent.pointerUp(window, { pointerId: 1, clientX: 500, clientY: 1350 });
    expect(run).not.toHaveBeenCalled();
    await settle();
  });

  test('a lost pointer or a changed story while "out" also ends it with nothing sent', async () => {
    unstack = stackLayout(1);
    const story = outStory();
    const { run, show } = renderPane(story, null, ctx);
    pull(fig('b'), [500, 100], [[500, -100], [500, 1350]], { up: false });
    fireEvent.pointerCancel(fig('b'), { pointerId: 1 });
    expect(ghost()).toBeNull();
    expect(moveMark()).toBeNull();
    expect(photosOf('p1').style.minHeight).toBe('');
    pull(fig('b'), [500, 100], [[500, -100], [500, 1350]], { up: false });
    expect(() => show(storyOf(bundle('p1', [half('a'), half('c')], 'row'), text('t1'), ...story.blocks.slice(2)))).not.toThrow();
    expect(ghost()).toBeNull();
    expect(moveMark()).toBeNull();
    up(document.body, 500, 1350);
    expect(run).not.toHaveBeenCalled();
    await settle();
  });

  test('the small photo is 120 px wide and follows the pointer; it shrinks from the photo in 160 ms and flies back in 160 ms when cancelled', async () => {
    unstack = stackLayout(1);
    const calls: { el: Element; keys: Keyframe[]; duration: unknown }[] = [];
    const proto = HTMLElement.prototype as { animate?: unknown };
    proto.animate = function (this: Element, keys: Keyframe[], opts: KeyframeAnimationOptions) {
      calls.push({ el: this, keys, duration: opts?.duration });
      return { onfinish: null, oncancel: null } as unknown as Animation;
    };
    try {
      renderPane(outStory(), null, ctx);
      pull(fig('b'), [500, 100], [[500, -100]], { up: false });
      const g = ghost()!;
      expect(g.style.width).toBe('120px');
      expect(g.style.height).toBe('240px'); // 칸 400×800의 비율
      const at = [g.style.left, g.style.top];
      move(700, 1350);
      expect([g.style.left, g.style.top]).not.toEqual(at);
      const enter = calls.find((c) => c.el === g);
      expect(enter?.duration).toBe(160);
      expect(String(enter?.keys[0]?.transform)).toContain('scale'); // 사진의 크기에서 줄어든다
      calls.length = 0;
      fireEvent.keyDown(document.body, { key: 'Escape' });
      expect(calls.find((c) => c.el === g)?.duration).toBe(160); // 제자리로 돌아간다
      expect(g.classList.contains('is-done')).toBe(true); // 돌아가는 사진은 이제 끄는 사진이 아니다(끝나면 스스로 사라진다)
      expect(ghost()).toBeNull();
    } finally {
      delete proto.animate;
    }
    await settle();
  });

  test('after the move the photo flies from its old place in 280 ms and its new place stays empty until it lands; not with reduced motion', async () => {
    unstack = stackLayout(1);
    const calls: { el: Element; keys: Keyframe[]; duration: unknown }[] = [];
    const proto = HTMLElement.prototype as { animate?: unknown };
    proto.animate = function (this: Element, keys: Keyframe[], opts: KeyframeAnimationOptions) {
      calls.push({ el: this, keys, duration: opts?.duration });
      return { onfinish: null, oncancel: null } as unknown as Animation;
    };
    try {
      for (const reduced of [false, true]) {
        if (reduced) {
          window.matchMedia = vi.fn().mockReturnValue({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }) as unknown as typeof window.matchMedia;
        }
        const story = outStory();
        const { run, show } = renderPane(story, null, ctx);
        pull(fig('b'), [500, 100], [[500, -100], [500, 1350]]);
        await settle();
        calls.length = 0;
        show(applyCommand(story, run.mock.calls[0]![0] as Command, ids()));
        const flight = calls.find((c) => c.el.classList.contains('fly-ghost'));
        const landing = calls.find((c) => c.el === fig('b'));
        if (reduced) {
          expect(flight).toBeUndefined();
          expect(landing).toBeUndefined();
        } else {
          expect(flight?.duration).toBe(280);
          // 옛 자리(p1의 b: 화면 (400, 0), 400×800)에서 새 자리로
          expect((document.querySelector('.fly-ghost') as HTMLElement).style.left).toBe('400px');
          expect(landing?.keys[0]).toMatchObject({ opacity: 0 });
        }
        cleanup();
        document.querySelectorAll('.fly-ghost').forEach((g) => g.remove());
      }
    } finally {
      delete proto.animate;
      delete (window as { matchMedia?: unknown }).matchMedia;
    }
    await settle();
  });

  test('a bundle that is moving (transform) is measured in the same place: the photo frame of a moved photo is where the photo is', () => {
    // 새 묶음으로 옮긴 사진의 묶음은 나타나는 동안(scale) 변형을 탄다. 그동안 브라우저는 그 블록을 .photos의 offsetParent로 삼는다:
    // 그때 잰 사진 자리가 블록 기준이 되어 고른 테두리가 종이 맨 위로 가던 것을 막는다(실제 Chrome에서 본 것)
    const story = outStory();
    const { show } = renderPane(story, { blockId: 'p2', itemId: 'z' }, ctx);
    const section = sectionOf('p2');
    section.style.top = '900px'; // fakeLayout: offsetTop = style.top
    const photos = photosOf('p2');
    Object.defineProperty(photos, 'offsetParent', { configurable: true, get: () => section });
    show({ ...story }); // 다시 잰다
    const mark = document.querySelector('.mark-selected') as HTMLElement;
    expect(mark.style.top).toBe(`${900 + parseFloat(fig('z').style.top)}px`);
    Object.defineProperty(photos, 'offsetParent', { configurable: true, get: () => null });
    section.style.top = '';
  });

  test('the flight lands where the photo is laid out even while its new bundle is moving (transform), not where it is drawn now', async () => {
    unstack = stackLayout(1);
    const keyframes: { el: Element; keys: Keyframe[] }[] = [];
    const proto = HTMLElement.prototype as { animate?: unknown };
    proto.animate = function (this: Element, keys: Keyframe[]) {
      keyframes.push({ el: this, keys });
      return { onfinish: null, oncancel: null } as unknown as Animation;
    };
    try {
      const story = outStory();
      const { run, show } = renderPane(story, null, ctx);
      pull(fig('b'), [500, 100], [[500, -100], [500, 1350]]);
      await settle();
      // 답이 오는 그리기에서 p2는 움직이는 중이다: .photos의 offsetParent가 블록이고, 블록의 배치 자리(5000)는 지금 그려진 자리(쌓기의 900)와 다르다
      const section = sectionOf('p2');
      section.style.top = '5000px';
      Object.defineProperty(photosOf('p2'), 'offsetParent', { configurable: true, get: () => section });
      keyframes.length = 0;
      show(applyCommand(story, run.mock.calls[0]![0] as Command, ids()));
      const flight = keyframes.find((c) => c.el.classList.contains('fly-ghost'));
      const [x, y] = [parseFloat(fig('b').style.left), parseFloat(fig('b').style.top)];
      // 옛 자리(화면 (400, 0))에서 배치의 자리(5000 + 칸의 위)로
      expect(String(flight?.keys.at(-1)?.transform)).toMatch(new RegExp(`^translate\\(${x - 400}px, ${5000 + y}px\\)`));
    } finally {
      delete proto.animate;
    }
    await settle();
  });

  test('the held height is the one drawn after leaving: a photo that made the bottom and went up first does not cut the bundle short', async () => {
    // 직접 놓은 묶음: a (0,0,400,400), b (400,200,400,600)이 아래 끝 800을 만든다. 아래에 글 t1
    unstack = stackLayout(1);
    renderPane(storyOf(bundle('p', [half('a', { box: B(0, 0, 400, 400) }), half('b', { box: B(400, 200, 400, 600) })]), text('t1')), null, ctx);
    pull(fig('b'), [600, 500], [[600, 300]], { up: false });
    expect(fig('b').style.top).toBe('0px');
    expect(photosOf('p').style.height).toBe('600px'); // 끄는 동안 묶음이 줄었다
    move(600, -50); // 위 끝 0에서 40을 넘었다: 밖. b는 시작 자리로 돌아가 묶음은 다시 800으로 그려진다
    expect(ghost()).not.toBeNull();
    expect(photosOf('p').style.minHeight).toBe('800px');
    move(600, 700); // 그려진 묶음(0~800) 안: 다시 안이다
    expect(ghost()).toBeNull();
    expect(fig('b').classList.contains('is-leaving')).toBe(false);
    fireEvent.keyDown(document.body, { key: 'Escape' });
    await settle();
  });

  test('after release or Esc while "out" the blocks below slide back as the bundle returns to its own height', async () => {
    unstack = stackLayout(1, { offsets: true });
    const calls: { el: Element; keys: Keyframe[] }[] = [];
    const proto = HTMLElement.prototype as { animate?: unknown };
    proto.animate = function (this: Element, keys: Keyframe[]) {
      calls.push({ el: this, keys });
      return { onfinish: null, oncancel: null } as unknown as Animation;
    };
    try {
      for (const end of ['release', 'Esc'] as const) {
        renderPane(outStory(), null, ctx);
        // 아래로 틈을 벌려(묶음 1600) 나간다: 묶음은 "밖"인 동안 1600을 붙잡는다
        pull(fig('b'), [500, 790], [[500, 1590], [500, 1700]], { up: false });
        expect(photosOf('p1').style.minHeight).toBe('1600px');
        calls.length = 0;
        if (end === 'release') up(fig('b'), 1300, 1700);
        else fireEvent.keyDown(document.body, { key: 'Escape' });
        expect(photosOf('p1').style.minHeight).toBe('');
        // 묶음이 제 높이(800)로 돌아가며 아래 글은 1600에서 800으로 미끄러진다
        const slide = calls.find((c) => c.el === sectionOf('t1'));
        expect(slide?.keys[0]).toMatchObject({ transform: 'translate(0px, 800px) scale(1, 1)' });
        cleanup();
      }
    } finally {
      delete proto.animate;
    }
    await settle();
  });

  test('a bundle made longer by a note under its photos: the lower photo dragged 60px past the photos into that part stays "in" and sends setItemBox (글 상자 설계 8장)', async () => {
    // 직접 놓은 묶음: a (0,0,1200,900), b (0,900,800,300)이 사진 칸의 아래 끝 1200을 만든다. 그 아래에 붙은 글 상자로 묶음은 1704까지다
    const n: Note = { id: 'n1', text: '설명', box: B(40, 1224, 1120, 480), size: 30, color: '#111111', align: 'left' };
    const story = storyOf({ ...bundle('p', [half('a', { box: B(0, 0, 1200, 900) }), half('b', { box: B(0, 900, 800, 300) })]), notes: [n] }, text('t1'));
    const { run } = renderPane(story, null, ctx);
    // b의 위 끝을 사진 칸의 아래 끝(1200)보다 60px 아래(1260)로: 포인터는 사진 칸 아래 끝보다 화면 40px 넘게 내려가도 글 상자의 자리 안이다
    pull(fig('b'), [400, 1190], [[400, 1550]], { up: false });
    expect(fig('b').style.top).toBe('1260px');
    expect(fig('b').classList.contains('is-leaving')).toBe(false);
    expect(ghost()).toBeNull();
    up(fig('b'), 400, 1550);
    fireEvent.click(fig('b'));
    expect(run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledWith(expect.objectContaining({ type: 'setItemBox', blockId: 'p', itemId: 'b', box: { x: 0, y: 1260, w: 800, h: 300 } }));
    await settle();
  });

  test('the small photo and the marks are styled: fixed and not hit by the pointer; the full note has no frame', () => {
    const css = readFileSync(path.resolve('src/web/app.css'), 'utf8');
    const ghostRule = /\.drag-ghost\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(ghostRule).toContain('position: fixed;');
    expect(ghostRule).toContain('pointer-events: none;');
    // 꽉 찬 묶음은 놓을 곳이 아니다: 틀(점선)도 놓을 곳의 파랑도 쓰지 않는다
    const fullRule = /\.mark-full\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(fullRule).not.toMatch(/outline|border|--pick/);
    const fullNoteRule = /\.mark-full \.mark-note\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(fullNoteRule).toContain('background: var(--chrome);');
  });
});
