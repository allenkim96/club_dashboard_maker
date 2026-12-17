// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { applyCommand, MAX_PER_BLOCK } from '../../src/core/commands';
import type { AssetInfo } from '../../src/core/library';
import type { Label, PhotoItem, Story } from '../../src/core/types';
import { SAY_DELAY_MS } from '../../src/web/StoryPane';
import { Editor } from '../../src/web/App';
import { api } from '../../src/web/api';
import { B, bundle, freeBundle, photoItem, ref, storyOf } from '../helpers/bundles';
import { ctxOf, fakeLayout, fig, photoAsset, renderPane } from '../helpers/weblayout';

// 키보드로 사진 옮기기·크기 바꾸기·고르기·알림(자유 배치 설계 9.8, 9.9, 17절 11). 사진 자료가 없으면 비율은 4/3이다.
const ctx = ctxOf([photoAsset('세로.jpg', 900, 1600), photoAsset('가로.jpg', 1600, 1200)]);
const text = { id: 't1', type: 'text' as const, paragraphs: ['첫 문단'] };
const A = { blockId: 'p', itemId: 'a' };

/** 직접 놓은 묶음 p: a는 B(0,0,400,300), b는 B(600,0,400,300) */
const twoFree = (a = B(0, 0, 400, 300)): Story => storyOf(freeBundle('p', { a, b: B(600, 0, 400, 300) }), text);

const key = (k: string, more: object = {}, target: Element = document.body) => fireEvent.keyDown(target, { key: k, ...more });
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const said = () => document.querySelector('[data-announce]')?.textContent;
const picks = () => screen.queryAllByRole('button', { name: /^사진 \d+ \/ \d+ 고르기$/ });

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

describe('moving and resizing a selected photo with the keys', () => {
  test('arrows move 1px, with Shift 10px, and a burst is one setItemBox after 0.4 s', async () => {
    const { run } = renderPane(twoFree(), A, ctx);
    key('ArrowRight');
    key('ArrowRight');
    key('ArrowDown', { shiftKey: true });
    expect(run).not.toHaveBeenCalled();
    expect(fig('a').style.left).toBe('2px');
    expect(fig('a').style.top).toBe('10px');
    await wait(399);
    expect(run).not.toHaveBeenCalled();
    await wait(1);
    expect(run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenLastCalledWith({ type: 'setItemBox', blockId: 'p', itemId: 'a', box: { x: 2, y: 10, w: 400, h: 300 } });
  });

  test('a held arrow key is one command', async () => {
    const { run } = renderPane(twoFree(), A, ctx);
    for (let i = 0; i < 30; i++) {
      key('ArrowRight', { repeat: i > 0 });
      await wait(30);
    }
    expect(run).not.toHaveBeenCalled();
    await wait(400);
    expect(run).toHaveBeenCalledTimes(1);
    expect(run.mock.calls[0]![0]).toMatchObject({ type: 'setItemBox', box: { x: 30, y: 0, w: 400, h: 300 } });
  });

  test('a held arrow key is announced once, after the burst', async () => {
    renderPane(twoFree(), A, ctx);
    const seen: string[] = [];
    const live = document.querySelector('[data-announce]')!;
    new MutationObserver(() => seen.push(live.textContent ?? '')).observe(live, { childList: true, characterData: true, subtree: true });
    for (let i = 0; i < 30; i++) {
      key('ArrowRight', { repeat: i > 0 });
      await wait(30);
    }
    expect(seen.filter((t) => t !== '')).toEqual([]);
    await wait(500);
    expect(seen.filter((t) => t !== '')).toEqual(['왼쪽에서 30, 위에서 0. 폭 400, 높이 300.']);
  });

  test('the same blocked nudge twice, more than 0.4 s apart, is announced afresh each time', async () => {
    renderPane(twoFree(), A, ctx);
    const seen: string[] = [];
    const live = document.querySelector('[data-announce]')!;
    new MutationObserver(() => seen.push(live.textContent ?? '')).observe(live, { childList: true, characterData: true, subtree: true });
    key('ArrowLeft');
    await wait(500);
    key('ArrowLeft');
    await wait(500);
    expect(seen).toEqual(['묶음 가장자리입니다.', '', '묶음 가장자리입니다.']) // 처음에는 이미 비어 있어 바뀌지 않는다;
  });

  test('a key on photo A then a key on photo B within 0.4 s sends A\'s value, then B\'s', async () => {
    const { run, show } = renderPane(twoFree(), A, ctx);
    key('ArrowRight');
    show(twoFree(), { blockId: 'p', itemId: 'b' });
    key('ArrowDown');
    await wait(400);
    expect(run).toHaveBeenCalledTimes(2);
    expect(run.mock.calls[0]![0]).toMatchObject({ itemId: 'a', box: { x: 1, y: 0 } });
    expect(run.mock.calls[1]![0]).toMatchObject({ itemId: 'b', box: { x: 600, y: 1 } });
  });

  test('going back to where the burst started sends nothing', async () => {
    const { run } = renderPane(twoFree(), A, ctx);
    key('ArrowRight');
    key('ArrowLeft');
    await wait(1000);
    expect(run).not.toHaveBeenCalled();
    expect(fig('a').style.left).toBe('0px');
  });

  test('Ctrl+arrows change the right and bottom edges; [ and ] keep the ratio from the top-left', async () => {
    const first = renderPane(twoFree(), A, ctx);
    key('ArrowRight', { ctrlKey: true });
    key('ArrowRight', { ctrlKey: true });
    key('ArrowDown', { ctrlKey: true, shiftKey: true });
    await wait(400);
    expect(first.run).toHaveBeenCalledTimes(1);
    expect(first.run.mock.calls[0]![0]).toMatchObject({ box: { x: 0, y: 0, w: 402, h: 310 } });
    cleanup(); // 가짜 run은 문서를 바꾸지 않는다: 다음은 새 묶음에서 시작한다

    const second = renderPane(twoFree(), A, ctx);
    key(']');
    await wait(400);
    expect(second.run.mock.calls[0]![0]).toMatchObject({ box: { x: 0, y: 0, w: 401, h: 300 } }); // floor(401 / (4 / 3))
    cleanup();

    const third = renderPane(twoFree(), A, ctx);
    key('[', { shiftKey: true });
    await wait(400);
    expect(third.run.mock.calls[0]![0]).toMatchObject({ box: { x: 0, y: 0, w: 390, h: 292 } }); // floor(390 / (4 / 3))
  });

  test('a blocked nudge sends nothing and says why', async () => {
    const touching = renderPane(twoFree(B(200, 0, 400, 300)), A, ctx);
    key('ArrowRight');
    await wait(400);
    expect(touching.run).not.toHaveBeenCalled();
    expect(said()).toBe('옆 사진에 닿아 멈췄습니다.');
    cleanup();

    const atEdge = renderPane(twoFree(), A, ctx);
    key('ArrowLeft');
    await wait(400);
    expect(atEdge.run).not.toHaveBeenCalled();
    expect(said()).toBe('묶음 가장자리입니다.');
    cleanup();

    const small = renderPane(storyOf(freeBundle('p', { a: B(0, 0, 80, 80), b: B(600, 0, 400, 300) }), text), A, ctx);
    key('ArrowLeft', { ctrlKey: true });
    await wait(400);
    expect(small.run).not.toHaveBeenCalled();
    expect(said()).toBe('더 줄일 수 없습니다.');
  });

  test('after a move the place and size are announced', async () => {
    renderPane(twoFree(), A, ctx);
    const live = document.querySelector('[data-announce]') as HTMLElement;
    expect(live.tagName).toBe('P');
    expect(live.classList.contains('sr-only')).toBe(true);
    expect(live.getAttribute('aria-live')).toBe('polite');
    key('ArrowRight');
    key('ArrowRight');
    key('ArrowDown', { shiftKey: true });
    await wait(100);
    expect(said()).toBe(''); // 쉬기 전에는 말하지 않는다
    await wait(300);
    await wait(50);
    expect(said()).toBe('왼쪽에서 2, 위에서 10. 폭 400, 높이 300.');
  });

  test('the first arrow in a template bundle freezes it with aspects', async () => {
    const story = storyOf(bundle('p', [photoItem('a'), photoItem('b')], 'row'), text);
    const { run } = renderPane(story, A, ctx);
    key('ArrowDown');
    await wait(400);
    expect(run).toHaveBeenCalledTimes(1);
    const cmd = run.mock.calls[0]![0];
    expect(cmd).toMatchObject({ type: 'setItemBox', blockId: 'p', itemId: 'a', box: { x: 0, y: 1 }, aspects: { a: 4 / 3, b: 4 / 3 } });
  });

  test('Alt+ArrowDown still moves the block; a selected label still takes the arrows and [ ]', async () => {
    const label: Label = { id: 'L1', text: '예스~', x: 0.5, y: 0.5, rotate: 0, color: '#F2792B', size: 34 };
    const story = storyOf(freeBundle('p', { a: B(0, 0, 400, 300), b: B(600, 0, 400, 300) }), text);
    const withLabel: Story = {
      ...story,
      blocks: story.blocks.map((b) => (b.type === 'photos' ? { ...b, items: b.items.map((it: PhotoItem) => (it.id === 'a' ? { ...it, labels: [label] } : it)) } : b)),
    };
    const { run } = renderPane(withLabel, { ...A, labelId: 'L1' }, ctx);
    key('ArrowRight');
    key(']');
    await wait(400);
    expect(run).toHaveBeenCalledTimes(1);
    expect(run.mock.calls[0]![0]).toMatchObject({ type: 'updateLabel', labelId: 'L1' });
    cleanup();

    const moved = renderPane(story, A, ctx);
    key('ArrowDown', { altKey: true });
    await wait(0);
    expect(moved.run).toHaveBeenCalledWith({ type: 'moveBlock', blockId: 'p', to: 1 });
    await wait(1000);
    expect(moved.run).toHaveBeenCalledTimes(1);
  });

  test('keys do nothing while cropping or while a text field has focus', async () => {
    const { run } = renderPane(twoFree(), A, ctx);
    const input = document.body.appendChild(document.createElement('input'));
    input.focus();
    key('ArrowRight', {}, input);
    key('ArrowRight', { ctrlKey: true }, input);
    await wait(400);
    expect(run).not.toHaveBeenCalled();
    input.remove();

    key('Enter', {}, picks()[0]!);
    expect(screen.queryByRole('toolbar', { name: '자르기 도구' })).not.toBeNull();
    key('ArrowRight', { ctrlKey: true });
    key(']');
    key('ArrowDown', { ctrlKey: true });
    await wait(400);
    expect(run.mock.calls.filter(([c]) => c.type === 'setItemBox')).toEqual([]);
    expect(fig('a').style.width).toBe('400px');
  });

  test('a value waiting to be sent goes out when another photo is picked, and the timer is gone', async () => {
    const { run, show } = renderPane(twoFree(), A, ctx);
    key('ArrowRight');
    show(twoFree(), { blockId: 'p', itemId: 'b' });
    await wait(0);
    expect(run).toHaveBeenCalledTimes(1);
    expect(run.mock.calls[0]![0]).toMatchObject({ itemId: 'a', box: { x: 1 } });
    await wait(1000);
    expect(run).toHaveBeenCalledTimes(1);
  });

  test('unmounting sends the waiting value once and leaves no timer behind', async () => {
    const { run } = renderPane(twoFree(), A, ctx);
    key('ArrowRight');
    cleanup();
    await wait(0);
    expect(run).toHaveBeenCalledTimes(1);
    await wait(1000);
    expect(run).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('the photo pick buttons', () => {
  test('each photo has a pick button in visible order; Enter on one selects that photo', async () => {
    // bigTop: 가로 사진이 위에 크게, 세로 둘은 아래에. items 순서는 P1, L2, P3
    const story = storyOf(bundle('p', [
      photoItem('p1', { src: ref('세로.jpg') }), photoItem('l2', { src: ref('가로.jpg') }), photoItem('p3', { src: ref('세로.jpg') }),
    ], 'bigTop'), text);
    const { onSelect } = renderPane(story, { blockId: 'p' }, ctx);
    expect(picks().map((b) => b.getAttribute('aria-label'))).toEqual(['사진 1 / 3 고르기', '사진 2 / 3 고르기', '사진 3 / 3 고르기']);
    expect(picks().map((b) => b.getAttribute('data-item-id'))).toEqual(['l2', 'p1', 'p3']);
    expect(picks().every((b) => b.classList.contains('photo-pick'))).toBe(true);

    picks()[1]!.focus();
    key('Enter', {}, picks()[1]!);
    expect(onSelect).toHaveBeenLastCalledWith({ blockId: 'p', itemId: 'p1' });
    expect(screen.queryByRole('toolbar', { name: '자르기 도구' })).toBeNull();
  });

  test('Enter on the pick button of the selected photo enters crop; Enter on other buttons is unchanged', async () => {
    const story = storyOf(bundle('p', [photoItem('a'), photoItem('b')], 'row'), text);
    const { onSelect } = renderPane(story, A, ctx);
    key('Enter', {}, picks()[0]!);
    expect(screen.queryByRole('toolbar', { name: '자르기 도구' })).not.toBeNull();
    expect(onSelect).not.toHaveBeenCalled();
    key('Enter', {}, picks()[0]!); // 자르기 중의 Enter는 나가기
    expect(screen.queryByRole('toolbar', { name: '자르기 도구' })).toBeNull();
    cleanup();

    renderPane(story, A, ctx);
    const other = screen.getByRole('toolbar').querySelector('button')!; // 도구 띠의 단추: 그 Enter는 단추의 일이다
    key('Enter', {}, other);
    expect(screen.queryByRole('toolbar', { name: '자르기 도구' })).toBeNull();
  });

  test('the buttons stand only for a photo bundle or one of its photos, and let the mouse through', () => {
    const story = storyOf(bundle('p', [photoItem('a'), photoItem('b')], 'row'), text);
    const { show } = renderPane(story, null, ctx);
    expect(picks()).toHaveLength(0);
    show(story, { blockId: 't1' });
    expect(picks()).toHaveLength(0);
    show(story, { blockId: 'p' });
    expect(picks()).toHaveLength(2);
    show(story, A);
    expect(picks()).toHaveLength(2);
    expect(picks()[0]!.getAttribute('tabindex')).toBeNull();
    const css = readFileSync(path.join(__dirname, '../../src/web/app.css'), 'utf8');
    expect(/\.photo-pick \{[^}]*pointer-events: none/.test(css)).toBe(true);
  });

  test('a template bundle: a burst that returns to its start sends nothing and announces nothing', async () => {
    const story = storyOf(bundle('p', [photoItem('a'), photoItem('b')], 'row'), text);
    for (const [out, back] of [[['ArrowDown', {}], ['ArrowUp', {}]], [['ArrowDown', { ctrlKey: true }], ['ArrowUp', { ctrlKey: true }]], [['[', {}], [']', {}]]] as [string, object][][]) {
      const { run } = renderPane(story, A, ctx);
      key(out![0]!, out![1]);
      key(back![0]!, back![1]);
      await wait(1000);
      expect(run, out![0]).not.toHaveBeenCalled();
      expect(said()).toBe('');
      cleanup();
    }
  });

  test('labels are pulled in on every key of a burst, from the document labels', async () => {
    const label: Label = { id: 'L1', text: '예스~', x: 0.9, y: 0.5, rotate: 0, color: '#F2792B', size: 34 };
    const base = storyOf(freeBundle('p', { a: B(0, 0, 400, 300), b: B(600, 0, 400, 300) }), text);
    const withLabel: Story = {
      ...base,
      blocks: base.blocks.map((b) => (b.type === 'photos' ? { ...b, items: b.items.map((it: PhotoItem) => (it.id === 'a' ? { ...it, labels: [label] } : it)) } : b)),
    };
    // 글자 상자를 폭 100px로 재게 한다(jsdom은 배치를 하지 않는다)
    const wide = vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (this: HTMLElement) {
      return this.classList.contains('label') ? 100 : this.style.width.endsWith('px') ? parseFloat(this.style.width) : 0;
    });
    for (const second of [['ArrowRight', {}], ['ArrowUp', { ctrlKey: true }]] as [string, object][]) {
      const { run } = renderPane(withLabel, A, ctx);
      for (let i = 0; i < 20; i++) key('ArrowLeft', { ctrlKey: true, shiftKey: true });
      key(second[0], second[1]);
      await wait(400);
      expect(run).toHaveBeenCalledTimes(1);
      const cmd = run.mock.calls[0]![0] as { labels?: { id: string; x: number }[] };
      expect(cmd.labels?.[0]?.id, second[0]).toBe('L1');
      expect(cmd.labels![0]!.x).toBeLessThan(0.9);
      cleanup();
    }
    wide.mockRestore();
  });
});

describe('Ctrl+Z right after a key move', () => {
  const ACTIVITY = '20260524 베르힐 영종 CC';
  const asset = (name: string): AssetInfo => ({ ref: ref(name), aliases: [], kind: 'photo', name, bytes: 10, width: 1600, height: 1200, takenAt: 1, topLuma: 0.5 });
  const doc = (rev: number, x = 0): Story => ({
    version: 2, rev, title: ACTIVITY, width: 1200, exports: [],
    blocks: [bundle('p', [
      photoItem('a', { src: ref('사진 1.jpg'), box: B(x, 0, 400, 300) }), photoItem('b', { src: ref('사진 1.jpg'), box: B(600, 0, 400, 300) }),
    ])],
  });

  test('Ctrl+Z inside the 0.4 s sends the move first, then undo, and nothing is sent later', async () => {
    vi.spyOn(api, 'assets').mockResolvedValue([asset('사진 1.jpg')]);
    vi.spyOn(api, 'story').mockResolvedValue(doc(3));
    vi.spyOn(api, 'onEvents').mockImplementation(() => vi.fn());
    const command = vi.spyOn(api, 'command').mockResolvedValue(doc(4, 3));
    const undo = vi.spyOn(api, 'undo').mockResolvedValue(doc(5));
    vi.spyOn(api, 'history').mockResolvedValue({ undo: [], redo: [] });
    render(<Editor activity={ACTIVITY} onBack={vi.fn()} onOpenSetup={vi.fn()} />);
    await wait(0);
    fireEvent.click(fig('a'));
    for (let i = 0; i < 3; i++) key('ArrowRight');
    await wait(100);
    expect(command).not.toHaveBeenCalled();
    key('z', { ctrlKey: true });
    await wait(0);
    expect(command).toHaveBeenCalledTimes(1);
    expect(command.mock.calls[0]![1]).toMatchObject({ type: 'setItemBox', itemId: 'a', box: { x: 3, y: 0, w: 400, h: 300 } });
    expect(undo).toHaveBeenCalledTimes(1);
    expect(command.mock.invocationCallOrder[0]!).toBeLessThan(undo.mock.invocationCallOrder[0]!);
    await wait(1000);
    expect(command).toHaveBeenCalledTimes(1);
  });
});

describe('Alt+ArrowLeft and Alt+ArrowRight reorder the selected photo', () => {
  // 직접 놓은 묶음 p: a(0,0)·b(600,0)·c(0,400): 보이는 순서 a,b,c
  const three = (): Story => storyOf(freeBundle('p', { a: B(0, 0, 400, 300), b: B(600, 0, 400, 300), c: B(0, 400, 400, 300) }), text);

  test('Alt+ArrowRight and Alt+ArrowLeft do the same as the buttons and prevent the browser default; with no photo selected they are left alone', async () => {
    const { run } = renderPane(three(), { blockId: 'p', itemId: 'b' }, ctx);
    const right = key('ArrowRight', { altKey: true, cancelable: true });
    expect(right).toBe(false); // preventDefault가 불렸다(fireEvent는 취소되지 않았으면 true)
    await wait(0);
    expect(run).toHaveBeenLastCalledWith({ type: 'reorderPhoto', blockId: 'p', itemId: 'b', to: 2 });
    const left = key('ArrowLeft', { altKey: true, cancelable: true });
    expect(left).toBe(false);
    await wait(0);
    expect(run).toHaveBeenLastCalledWith({ type: 'reorderPhoto', blockId: 'p', itemId: 'b', to: 0 });
    await wait(1000);
    expect(run).toHaveBeenCalledTimes(2); // 사진을 옮기는 화살표 묶음은 없다
    cleanup();

    // 고른 것이 없으면 브라우저에 맡긴다
    const none = renderPane(three(), null, ctx);
    expect(key('ArrowLeft', { altKey: true, cancelable: true })).toBe(true);
    await wait(500);
    expect(none.run).not.toHaveBeenCalled();
  });

  test('at the end nothing is sent, the key is still kept from the browser; a held nudge goes out first', async () => {
    const { run } = renderPane(three(), { blockId: 'p', itemId: 'a' }, ctx);
    expect(key('ArrowLeft', { altKey: true, cancelable: true })).toBe(false);
    await wait(500);
    expect(run).not.toHaveBeenCalled();

    key('ArrowRight'); // 모으는 중인 옮기기
    key('ArrowRight', { altKey: true, cancelable: true });
    await wait(0);
    const types = run.mock.calls.map(([c]) => c.type);
    expect(types).toEqual(['setItemBox', 'reorderPhoto']);
    await wait(1000);
    expect(run).toHaveBeenCalledTimes(2);
  });

  test('a selected label, a crop and a text field leave Alt+arrows alone', async () => {
    const label: Label = { id: 'L1', text: '예스~', x: 0.5, y: 0.5, rotate: 0, color: '#F2792B', size: 34 };
    const base = three();
    const withLabel: Story = {
      ...base,
      blocks: base.blocks.map((b) => (b.type === 'photos' ? { ...b, items: b.items.map((it: PhotoItem) => (it.id === 'b' ? { ...it, labels: [label] } : it)) } : b)),
    };
    const lab = renderPane(withLabel, { blockId: 'p', itemId: 'b', labelId: 'L1' }, ctx);
    key('ArrowRight', { altKey: true });
    await wait(500);
    expect(lab.run).not.toHaveBeenCalled();
    cleanup();

    const { run } = renderPane(three(), { blockId: 'p', itemId: 'b' }, ctx);
    const input = document.body.appendChild(document.createElement('input'));
    input.focus();
    key('ArrowRight', { altKey: true }, input);
    input.remove();
    key('Enter', {}, picks()[1]!); // 이미 고른 사진: 자르기
    expect(screen.queryByRole('toolbar', { name: '자르기 도구' })).not.toBeNull();
    key('ArrowRight', { altKey: true });
    await wait(500);
    expect(run).not.toHaveBeenCalled();
  });

  test('in a template bundle the key sends the aspects like the button', async () => {
    const story = storyOf(bundle('p', [photoItem('a'), photoItem('b'), photoItem('c')], 'row'), text);
    const { run } = renderPane(story, { blockId: 'p', itemId: 'a' }, ctx);
    key('ArrowRight', { altKey: true });
    await wait(0);
    expect(run).toHaveBeenCalledWith({ type: 'reorderPhoto', blockId: 'p', itemId: 'a', to: 1, aspects: { a: 4 / 3, b: 4 / 3, c: 4 / 3 } });
  });
});

describe('Alt+Shift+ArrowUp and Alt+Shift+ArrowDown move the selected photo to the next place', () => {
  // 설계 9.8: Alt+Shift+↑/↓는 다음 놓을 곳. 순서 키(Alt+←/→, Shift 없음)와 블록 옮기기(Alt+↑/↓)와 겹치지 않는다
  /** 꽉 찬 묶음 B: MAX_PER_BLOCK장 */
  const fullB = () => bundle('B', ['w', 'x', 'y', 'v', ...Array.from({ length: MAX_PER_BLOCK - 4 }, (_, i) => `f${i}`)].map((id) => photoItem(id)));
  const three = (): Story => storyOf(bundle('A', ['a', 'b', 'c'].map((id) => photoItem(id))), fullB(), text);
  const FULL = '사진 12장이 다 찬 묶음을 지나 새 묶음으로 옮겼습니다.';

  test('Alt+Shift+ArrowDown sends movePhoto to the next place and Alt+ArrowDown still moves the block', async () => {
    const { run } = renderPane(three(), { blockId: 'A', itemId: 'a' }, ctx);
    expect(key('ArrowDown', { altKey: true, shiftKey: true, cancelable: true })).toBe(false); // 브라우저의 기본 동작을 막았다
    await wait(0);
    expect(run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenLastCalledWith({ type: 'movePhoto', blockId: 'A', itemId: 'a', to: { at: 1 }, aspect: 4 / 3 });
    cleanup();
    // Shift 없는 Alt+↓는 지금 그대로 블록 옮기기
    const plain = renderPane(three(), { blockId: 'A', itemId: 'a' }, ctx);
    key('ArrowDown', { altKey: true });
    await wait(0);
    expect(plain.run).toHaveBeenLastCalledWith({ type: 'moveBlock', blockId: 'A', to: 1 });
  });

  test('a held nudge goes out before the move', async () => {
    const { run } = renderPane(storyOf(freeBundle('p', { a: B(0, 0, 400, 300), b: B(600, 0, 400, 300) }), text), A, ctx);
    key('ArrowRight');
    key('ArrowDown', { altKey: true, shiftKey: true });
    await wait(0);
    expect(run.mock.calls.map(([c]) => c.type)).toEqual(['setItemBox', 'movePhoto']);
  });

  test('pressing twice moves twice', async () => {
    const story = three();
    const { run, onSelect, show } = renderPane(story, { blockId: 'A', itemId: 'a' }, ctx);
    key('ArrowDown', { altKey: true, shiftKey: true });
    await wait(0);
    expect(run).toHaveBeenLastCalledWith({ type: 'movePhoto', blockId: 'A', itemId: 'a', to: { at: 1 }, aspect: 4 / 3 });
    expect(said() ?? '').not.toBe(FULL);
    // 답의 문서: a가 새 묶음 N에. 고른 것이 사진을 따라간다
    const after = applyCommand(story, run.mock.calls[0]![0], () => 'N');
    show(after);
    expect(onSelect).toHaveBeenLastCalledWith({ blockId: 'N', itemId: 'a' });
    show(after, { blockId: 'N', itemId: 'a' });
    key('ArrowDown', { altKey: true, shiftKey: true });
    await wait(0);
    expect(run).toHaveBeenCalledTimes(2);
    expect(run).toHaveBeenLastCalledWith({ type: 'movePhoto', blockId: 'N', itemId: 'a', to: { at: 3 }, aspect: 4 / 3 });
    await wait(SAY_DELAY_MS); // 알림 줄은 비웠다가 다음 틈에 채운다
    expect(said()).toBe(FULL);
  });

  test('a refused move announces nothing', async () => {
    const story = storyOf(bundle('A', [photoItem('a')]), fullB(), text);
    const { run } = renderPane(story, { blockId: 'A', itemId: 'a' }, ctx);
    run.mockResolvedValue(false);
    key('ArrowDown', { altKey: true, shiftKey: true });
    await wait(0);
    expect(run).toHaveBeenCalledTimes(1);
    await wait(SAY_DELAY_MS + 100);
    expect(said() ?? '').toBe('');
  });

  test('Alt+Shift+ArrowUp goes up by the same rule, into a bundle of three or fewer', async () => {
    const story = storyOf(bundle('A', [photoItem('a'), photoItem('b')]), bundle('N', [photoItem('n')]), text);
    const { run } = renderPane(story, { blockId: 'N', itemId: 'n' }, ctx);
    expect(key('ArrowUp', { altKey: true, shiftKey: true, cancelable: true })).toBe(false);
    await wait(0);
    expect(run).toHaveBeenLastCalledWith({ type: 'movePhoto', blockId: 'N', itemId: 'n', to: { blockId: 'A' }, aspect: 4 / 3 });
  });

  test('at the top or bottom nothing is sent', async () => {
    const top = renderPane(storyOf(bundle('N', [photoItem('n')]), text), { blockId: 'N', itemId: 'n' }, ctx);
    key('ArrowUp', { altKey: true, shiftKey: true });
    await wait(500);
    expect(top.run).not.toHaveBeenCalled();
    cleanup();
    const bottom = renderPane(storyOf(text, bundle('N', [photoItem('n')]), { id: 'logo', type: 'logo' }), { blockId: 'N', itemId: 'n' }, ctx);
    key('ArrowDown', { altKey: true, shiftKey: true });
    await wait(500);
    expect(bottom.run).not.toHaveBeenCalled();
  });

  test('with no photo selected, a label selected, or a text field focused the keys are left alone', async () => {
    const none = renderPane(three(), { blockId: 'A' }, ctx);
    key('ArrowDown', { altKey: true, shiftKey: true });
    await wait(0);
    expect(none.run.mock.calls.map(([c]) => c.type)).not.toContain('movePhoto');
    cleanup();
    const input = document.body.appendChild(document.createElement('input'));
    const r = renderPane(three(), { blockId: 'A', itemId: 'a' }, ctx);
    key('ArrowDown', { altKey: true, shiftKey: true }, input);
    await wait(0);
    expect(r.run).not.toHaveBeenCalled();
    input.remove();
  });
});
