// @vitest-environment jsdom
// Task 23: 바꾸기. 설계 9.7의 글과 9.8의 Esc 차례를 따른다(브리프의 테스트 이름 그대로).
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';
import type { AssetInfo } from '../../src/core/library';
import type { AssetRef, Story } from '../../src/core/types';
import { Editor } from '../../src/web/App';
import { api, ApiError } from '../../src/web/api';
import { B, freeBundle, storyOf } from '../helpers/bundles';
import { fakeLayout } from '../helpers/weblayout';

const ACTIVITY = '20260524 베르힐 영종 CC';
const ref = (p: string): AssetRef => ({ root: 'activity', path: p });
const photo = (name: string, takenAt: number): AssetInfo => ({
  ref: ref(name), aliases: [], kind: 'photo', name, bytes: 10, width: 400, height: 300, takenAt, topLuma: 0.5,
});
const video = (name: string, takenAt: number): AssetInfo => ({
  ref: ref(name), aliases: [], kind: 'video', name, bytes: 10, width: 0, height: 0, takenAt, topLuma: null,
});
const ASSETS = [photo('a.jpg', 1), photo('b.jpg', 2), photo('c.jpg', 3), video('v.mp4', 4)];
const WAITING = '왼쪽에서 바꿀 사진을 누르세요';

const story = (rev = 1): Story => ({
  version: 1, rev, title: ACTIVITY, width: 1200, exports: [],
  blocks: [
    { id: 'p1', type: 'photos', layout: 'auto', items: [{ id: 'i1', src: ref('a.jpg'), focus: { x: 0.5, y: 0.5 }, labels: [] }] },
    { id: 'p2', type: 'photos', layout: 'auto', items: [{ id: 'i2', src: ref('c.jpg'), focus: { x: 0.5, y: 0.5 }, labels: [] }] },
  ],
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const tile = (name: string) => screen.getByRole('button', { name: new RegExp(name.replace('.', '\\.')) });
const figure = (id: string) => document.querySelector(`.paper figure[data-item-id="${id}"]`) as HTMLElement;
const replaceButton = () => screen.queryByRole('button', { name: '바꾸기' });
const header = () => document.querySelector('.save-state') as HTMLElement;

async function show() {
  vi.spyOn(api, 'assets').mockResolvedValue(ASSETS);
  vi.spyOn(api, 'story').mockResolvedValue(story());
  vi.spyOn(api, 'onEvents').mockImplementation(() => () => {});
  const command = vi.spyOn(api, 'command').mockResolvedValue(story(2));
  render(<Editor activity={ACTIVITY} onBack={vi.fn()} onOpenSetup={vi.fn()} />);
  await waitFor(() => expect(figure('i1')).not.toBeNull());
  return command;
}
/** 종이의 사진 한 장을 고른다(도구 띠가 뜬다) */
async function selectPhoto(id: string) {
  fireEvent.click(figure(id));
  await waitFor(() => expect(replaceButton()).not.toBeNull());
}

describe('바꾸기', () => {
  test('with exactly one photo picked on the left, 바꾸기 replaces at once and clears the pick', async () => {
    const command = await show();
    await userEvent.click(tile('b.jpg'));
    expect(tile('b.jpg').getAttribute('aria-pressed')).toBe('true');
    await selectPhoto('i1');
    await userEvent.click(replaceButton()!);
    await waitFor(() => expect(command).toHaveBeenCalledTimes(1));
    expect(command).toHaveBeenCalledWith(ACTIVITY, { type: 'replacePhoto', blockId: 'p1', itemId: 'i1', src: ref('b.jpg') });
    // 고른 것은 풀리고 기다리는 일은 없다
    await waitFor(() => expect(tile('b.jpg').getAttribute('aria-pressed')).toBe('false'));
    expect(screen.queryByText(WAITING)).toBeNull();
  });

  test('with none or several picked it waits: the bar says 왼쪽에서 바꿀 사진을 누르세요, and the next photo clicked on the left replaces', async () => {
    const command = await show();
    await selectPhoto('i1');
    // 하나도 고르지 않았다
    await userEvent.click(replaceButton()!);
    expect(screen.getByText(WAITING)).toBeTruthy();
    expect(command).not.toHaveBeenCalled();
    await userEvent.click(tile('b.jpg'));
    await waitFor(() => expect(command).toHaveBeenCalledTimes(1));
    expect(command).toHaveBeenCalledWith(ACTIVITY, { type: 'replacePhoto', blockId: 'p1', itemId: 'i1', src: ref('b.jpg') });
    expect(screen.queryByText(WAITING)).toBeNull();
    // 이 누르기는 고르기가 아니다
    expect(tile('b.jpg').getAttribute('aria-pressed')).toBe('false');

    // 여러 장을 골라 두었어도 기다린다
    fireEvent.click(tile('a.jpg'));
    fireEvent.click(tile('b.jpg'), { ctrlKey: true });
    expect(tile('a.jpg').getAttribute('aria-pressed')).toBe('true');
    expect(tile('b.jpg').getAttribute('aria-pressed')).toBe('true');
    await selectPhoto('i1');
    await userEvent.click(replaceButton()!);
    expect(screen.getByText(WAITING)).toBeTruthy();
    expect(command).toHaveBeenCalledTimes(1);
  });

  test('a closed asset panel is opened; a video cannot be picked; a photo already used can', async () => {
    const command = await show();
    await selectPhoto('i1');
    await userEvent.click(screen.getByRole('button', { name: '자료' }));
    expect(document.querySelector('aside.assets')).toBeNull();
    // 선택은 그대로이므로 띠가 남아 있다
    await userEvent.click(replaceButton()!);
    expect(document.querySelector('aside.assets')).not.toBeNull();
    expect(screen.getByText(WAITING)).toBeTruthy();

    // 영상은 고를 수 없다: 명령도 없고 기다림도 이어진다(필름 띠도 열리지 않는다)
    await userEvent.click(screen.getByRole('button', { name: /v\.mp4/ }));
    expect(command).not.toHaveBeenCalled();
    expect(screen.getByText(WAITING)).toBeTruthy();
    expect(document.querySelector('dialog[open]')).toBeNull();

    // 이미 쓴 사진(c.jpg는 다른 묶음에 있다)도 고를 수 있다
    await userEvent.click(tile('c.jpg'));
    await waitFor(() => expect(command).toHaveBeenCalledTimes(1));
    expect(command).toHaveBeenCalledWith(ACTIVITY, { type: 'replacePhoto', blockId: 'p1', itemId: 'i1', src: ref('c.jpg') });
  });

  test('Esc or a click elsewhere stops waiting without a command, and Esc again clears the selection', async () => {
    const command = await show();
    await selectPhoto('i1');
    await userEvent.click(replaceButton()!);
    expect(screen.getByText(WAITING)).toBeTruthy();

    // 첫 Esc: 기다림만 그만둔다. 고른 사진과 띠는 남는다
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByText(WAITING)).toBeNull();
    expect(replaceButton()).not.toBeNull();
    expect(document.querySelector('.toolbar')).not.toBeNull();
    // 둘째 Esc: 고른 것을 푼다
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(replaceButton()).toBeNull());

    // 다른 곳 누르기(머리줄)도 기다림만 그만둔다
    await selectPhoto('i1');
    await userEvent.click(replaceButton()!);
    expect(screen.getByText(WAITING)).toBeTruthy();
    fireEvent.pointerDown(document.querySelector('.bar-title')!);
    await waitFor(() => expect(screen.queryByText(WAITING)).toBeNull());
    expect(command).not.toHaveBeenCalled();
    // 그만둔 뒤의 자료 칸 누르기는 평소의 고르기다
    await userEvent.click(tile('b.jpg'));
    expect(tile('b.jpg').getAttribute('aria-pressed')).toBe('true');
    expect(command).not.toHaveBeenCalled();
  });

  test('waiting also ends when the photo is deleted, the selection moves, or the story is undone', async () => {
    const command = await show();
    // 사진 지우기
    await selectPhoto('i1');
    await userEvent.click(replaceButton()!);
    expect(screen.getByText(WAITING)).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Delete' });
    await waitFor(() => expect(command).toHaveBeenCalledTimes(1));
    expect(command.mock.calls[0]![1]).toMatchObject({ type: 'removePhoto', itemId: 'i1' });
    await waitFor(() => expect(screen.queryByText(WAITING)).toBeNull());
    // 되돌리기
    vi.spyOn(api, 'undo').mockResolvedValue(story(3));
    await selectPhoto('i2');
    await userEvent.click(replaceButton()!);
    expect(screen.getByText(WAITING)).toBeTruthy();
    fireEvent.keyDown(document, { key: 'z', ctrlKey: true });
    await waitFor(() => expect(screen.queryByText(WAITING)).toBeNull());
  });

  test('the same photo shows the refusal 같은 사진입니다 in the header', async () => {
    const command = await show();
    command.mockRejectedValue(new ApiError(400, '같은 사진입니다'));
    await userEvent.click(tile('a.jpg')); // i1이 이미 이 사진이다
    await selectPhoto('i1');
    await userEvent.click(replaceButton()!);
    await waitFor(() => expect(header().textContent).toContain('같은 사진입니다'));
    expect(header().getAttribute('role')).toBe('alert');
    expect(command).toHaveBeenCalledWith(ACTIVITY, { type: 'replacePhoto', blockId: 'p1', itemId: 'i1', src: ref('a.jpg') });
  });

  test('Esc ends the waiting even when focus is in the asset panel, with no command (설계 9.7)', async () => {
    const command = await show();
    await selectPhoto('i1');
    await userEvent.click(replaceButton()!);
    expect(screen.getByText(WAITING)).toBeTruthy();
    // 자료 칸의 단추에 초점이 있다: 이야기 칸의 키 처리는 그쪽 일이라며 물러난다
    tile('b.jpg').focus();
    expect(document.activeElement).toBe(tile('b.jpg'));
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByText(WAITING)).toBeNull());
    expect(command).not.toHaveBeenCalled();
    // 한 번에 한 단계: 고른 사진과 띠는 남는다
    expect(replaceButton()).not.toBeNull();
  });

  test('Esc inside the story pane while a small panel is open closes the panel first and keeps waiting', async () => {
    const command = await show();
    await selectPhoto('i1');
    await userEvent.click(screen.getByRole('button', { name: '제목' }));
    const dialog = screen.getByRole('dialog');
    await userEvent.click(replaceButton()!); // 판이 열린 채 기다린다(도구 띠 안의 누르기)
    expect(screen.getByText(WAITING)).toBeTruthy();
    expect(screen.queryByRole('dialog')).not.toBeNull();
    fireEvent.keyDown(within(dialog).getByRole('textbox'), { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText(WAITING)).toBeTruthy();
    expect(command).not.toHaveBeenCalled();
    // 다음 Esc가 기다림을 끝낸다
    fireEvent.keyDown(document.body, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByText(WAITING)).toBeNull());
  });
});

describe('바꾸기 after a held nudge', () => {
  let restore: () => void = () => {};
  afterEach(() => restore());

  test('a held nudge goes out before the replacePhoto', async () => {
    restore = fakeLayout(); // jsdom에는 자리 재기가 없다: 키로 옮기려면 재어 주는 가짜가 필요하다
    const doc = (rev: number): Story => ({ ...storyOf(freeBundle('p1', { i1: B(0, 0, 400, 300) })), rev });
    vi.spyOn(api, 'assets').mockResolvedValue(ASSETS);
    vi.spyOn(api, 'story').mockResolvedValue(doc(1));
    vi.spyOn(api, 'onEvents').mockImplementation(() => () => {});
    const command = vi.spyOn(api, 'command').mockResolvedValue(doc(2));
    render(<Editor activity={ACTIVITY} onBack={vi.fn()} onOpenSetup={vi.fn()} />);
    await waitFor(() => expect(figure('i1')).not.toBeNull());
    fireEvent.click(tile('b.jpg')); // 초점을 자료 칸에 두지 않는다: 이야기 칸 밖에 초점이 있으면 키는 그쪽 일이다
    await selectPhoto('i1');
    // →: 사진을 1px 옮긴다. 0.4초 모으는 값이라 아직 가지 않았다
    fireEvent.keyDown(document, { key: 'ArrowRight' });
    expect(command).not.toHaveBeenCalled();
    await userEvent.click(replaceButton()!);
    await waitFor(() => expect(command).toHaveBeenCalledTimes(2));
    expect(command.mock.calls.map((c) => c[1])).toEqual([
      { type: 'setItemBox', blockId: 'p1', itemId: 'i1', box: { x: 1, y: 0, w: 400, h: 300 } },
      { type: 'replacePhoto', blockId: 'p1', itemId: 'i1', src: ref('b.jpg') },
    ]);
  });

  test('a failed flush stops the replace: no replacePhoto is sent and the waiting ends', async () => {
    restore = fakeLayout();
    const doc = (rev: number): Story => ({ ...storyOf(freeBundle('p1', { i1: B(0, 0, 400, 300) })), rev });
    vi.spyOn(api, 'assets').mockResolvedValue(ASSETS);
    vi.spyOn(api, 'story').mockResolvedValue(doc(1));
    vi.spyOn(api, 'onEvents').mockImplementation(() => () => {});
    const command = vi.spyOn(api, 'command').mockRejectedValue(new ApiError(500, '저장하지 못했습니다'));
    render(<Editor activity={ACTIVITY} onBack={vi.fn()} onOpenSetup={vi.fn()} />);
    await waitFor(() => expect(figure('i1')).not.toBeNull());
    fireEvent.click(tile('b.jpg'));
    await selectPhoto('i1');
    fireEvent.keyDown(document, { key: 'ArrowRight' });
    await userEvent.click(replaceButton()!);
    await waitFor(() => expect(command).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(header().textContent).toContain('저장하지 못했습니다'));
    expect(command.mock.calls.map((c) => (c[1] as { type: string }).type)).toEqual(['setItemBox']);
    expect(screen.queryByText(WAITING)).toBeNull();
  });
});

describe('reduced motion', () => {
  test('the reduce block takes the swap frame\'s scale and the size handles\' slide away', () => {
    const css = readFileSync(path.resolve('src/web/app.css'), 'utf8').replace(/\r\n/g, '\n'); // core.autocrlf로 꺼내면 CRLF다
    const block = css.slice(css.lastIndexOf('@media (prefers-reduced-motion: reduce) {\n  *,'));
    const end = block.indexOf('\n}\n');
    const reduce = block.slice(0, end);
    expect(/\.photo-handles\s*\{[^}]*transition:\s*none/.test(reduce)).toBe(true);
    const swap = /@keyframes swap-in\s*\{\s*from\s*\{([^}]*)\}/.exec(reduce)?.[1] ?? '';
    expect(swap).toContain('opacity: 0');
    expect(swap).not.toContain('transform');
  });
});
