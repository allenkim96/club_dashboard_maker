// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Command } from '../../src/core/commands';
import type { Story } from '../../src/core/types';
import { FACE_CORNER_TITLE } from '../../src/web/dragRules';
import { FACE_NOTE } from '../../src/web/TitlePanel';
import { Toolbar } from '../../src/web/Toolbar';
import { B, bundle, freeBundle, photoItem, storyOf } from '../helpers/bundles';
import { ctxOf, fakeLayout, photoAsset, renderPane } from '../helpers/weblayout';

// 동그라미 얼굴 카드(4단계 설계 5.4, 9절): 빈 이름 자리, 모서리 손잡이만, 비율을 지키는 크기, 회원 이름이 곧 이름.
const ctx = ctxOf(['a', 'b', 'c'].map((n) => photoAsset(`${n}.jpg`, 900, 1200)));
const MEMBERS = ['박서준', '이하늘', '최민수'];
const titled = (text: string) => ({ title: { text, color: 'auto' as const, size: 34 } });
const faces = (): Story => storyOf(bundle('f', [photoItem('a', titled('박서준')), photoItem('b'), photoItem('c')], 'circles'));
const slots = () => screen.queryAllByRole('button', { name: '이름 넣기' });

let restore: () => void = () => {};
beforeEach(() => {
  restore = fakeLayout();
});
afterEach(() => {
  cleanup();
  restore();
  vi.useRealTimers();
});

test('every face card without a name shows 이름 넣기 on the edit screen; other bundles do not', () => {
  renderPane(faces(), null, ctx);
  expect(slots()).toHaveLength(2);
  // 이름 자리 안쪽(이야기 px의 name 칸에서 옆 16, 위 12 안쪽)에 선다
  for (const el of slots()) expect(el.classList.contains('face-slot')).toBe(true);
  cleanup();
  renderPane(storyOf(bundle('p', [photoItem('a'), photoItem('b')], 'row')), null, ctx);
  expect(slots()).toHaveLength(0);
});

test('이름 넣기 selects that photo and the toolbar opens the name panel in its name field', async () => {
  const pane = renderPane(faces(), null, ctx, { members: MEMBERS });
  fireEvent.click(slots()[0]!);
  expect(pane.onSelect).toHaveBeenCalledWith({ blockId: 'f', itemId: 'b' });
  act(() => pane.show(faces(), { blockId: 'f', itemId: 'b' }));
  const dialog = screen.getByRole('dialog', { name: '이름' });
  expect(document.activeElement).toBe(within(dialog).getByRole('textbox', { name: '이름' }));
  expect(within(dialog).getByText(FACE_NOTE)).toBeTruthy();
  // 다른 것을 골랐다가 같은 사진을 다시 고르면 판은 저절로 열리지 않는다
  act(() => pane.show(faces(), { blockId: 'f', itemId: 'c' }));
  act(() => pane.show(faces(), { blockId: 'f', itemId: 'b' }));
  expect(screen.queryByRole('dialog', { name: '이름' })).toBeNull();
});

test('a selected face card has only the four corner handles, and they keep the card ratio', () => {
  renderPane(faces(), { blockId: 'f', itemId: 'b' }, ctx);
  const handles = document.querySelectorAll<HTMLElement>('.photo-handle');
  expect([...handles].map((h) => [...h.classList].find((c) => c.startsWith('is-')))).toEqual(['is-nw', 'is-ne', 'is-se', 'is-sw']);
  for (const h of handles) expect(h.title).toBe(FACE_CORNER_TITLE);
});

test('Ctrl+arrows on a face card grow it with its ratio, like [ and ]', async () => {
  vi.useFakeTimers();
  const card = B(0, 24, 300, 384); // 지름 300 + 이름 84
  const story = storyOf(freeBundle('f', { a: card, b: B(356, 24, 300, 384) }, 'circles'));
  const { run } = renderPane(story, { blockId: 'f', itemId: 'a' }, ctx);
  fireEvent.keyDown(document.body, { key: 'ArrowDown', ctrlKey: true, shiftKey: true });
  await act(async () => { await vi.advanceTimersByTimeAsync(400); });
  expect(run).toHaveBeenCalledTimes(1);
  const box = (run.mock.calls[0]![0] as Extract<Command, { type: 'setItemBox' }>).box;
  // 높이로 10 → 같은 비율의 폭으로: w 300 + round(10 × 300/384) = 308, h = 308 / (300/384) ≈ 394
  expect(box.w).toBe(308);
  expect(Math.abs(box.h - 394)).toBeLessThanOrEqual(1);
});

test('on a face card a member chip becomes the whole name, and typing lights the members that match', async () => {
  const user = userEvent.setup();
  const run = vi.fn(async (_c: Command) => {});
  render(<Toolbar story={faces()} selected={{ blockId: 'f', itemId: 'b' }} members={MEMBERS} run={run} openNameFor="f/b" />);
  const dialog = screen.getByRole('dialog', { name: '이름' });
  await user.keyboard('하늘');
  const chips = within(within(dialog).getByRole('group', { name: '회원 이름 고르기' }));
  expect(chips.getByRole('button', { name: '이하늘' }).classList.contains('is-hit')).toBe(true);
  expect(chips.getByRole('button', { name: '박서준' }).classList.contains('is-hit')).toBe(false);
  await user.click(chips.getByRole('button', { name: '이하늘' }));
  expect(run).toHaveBeenCalledTimes(1); // 쓰던 '하늘'은 이름으로 가지 않는다
  expect(run).toHaveBeenLastCalledWith({ type: 'setTitle', blockId: 'f', itemId: 'b', title: { text: '이하늘', color: 'auto', size: 34 } });
  cleanup();
  // 지금 이름인 회원은 눌려 있다
  render(<Toolbar story={faces()} selected={{ blockId: 'f', itemId: 'a' }} members={MEMBERS} run={run} openNameFor="f/a" />);
  expect(screen.getByRole('button', { name: '박서준' }).getAttribute('aria-pressed')).toBe('true');
});
