// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, test, vi } from 'vitest';
import type { Command } from '../../src/core/commands';
import { LAYOUT_KINDS, type Story } from '../../src/core/types';
import { Icon } from '../../src/web/Icon';
import { HEAD_BLANK } from '../../src/web/LayoutPanel';
import { Toolbar } from '../../src/web/Toolbar';

// 빈 사진 자리의 도구 띠(4단계 설계 6.5, 9절; 배치 고르기 판 그림의 "빈 사진 자리에서"): 배치 · 빈 자리: 배치 이름 · 복제 · 제목 · 지우기.
const story = (): Story => ({
  version: 3, rev: 1, title: 't', width: 1200, exports: [],
  blocks: [
    { id: 't1', type: 'text', paragraphs: ['첫 문단'] },
    { id: 'x', type: 'blank', want: 'photos', layout: 'circles', hint: '조 편성' },
    { id: 's', type: 'blank', want: 'sequence', hint: '회원별 스윙' },
  ],
});

function renderBar(blockId: string) {
  const run = vi.fn(async (_c: Command) => {});
  render(<Toolbar story={story()} selected={{ blockId }} members={['박서준', '이하늘']} run={run} />);
  return { run };
}
const layoutButton = () => screen.getByRole('button', { name: '배치' });
const panel = () => screen.getByRole('group', { name: '배치 고르기' });

afterEach(cleanup);

test('a blank photo place gets its own bar: 배치, the place and its layout, 복제, 제목, 지우기', () => {
  renderBar('x');
  const bar = screen.getByRole('toolbar', { name: '빈 사진 자리 도구' });
  const names = within(bar).getAllByRole('button').map((b) => b.getAttribute('aria-label') ?? b.textContent);
  expect(names).toEqual(['배치', '복제', '제목', '빈 자리 지우기']);
  expect(within(bar).getByRole('status').textContent).toBe('빈 자리: 동그라미 얼굴');
  // 배치 단추의 아이콘은 지금 배치의 것
  const circles = render(<Icon name="layout-circles" size={16} />).container.querySelector('svg')!.innerHTML;
  expect(layoutButton().querySelector('svg')!.innerHTML).toBe(circles);
});

test('배치 opens the panel with all 14 kinds from sample shapes, the current one pressed', async () => {
  const user = userEvent.setup();
  renderBar('x');
  await user.click(layoutButton());
  expect(layoutButton().getAttribute('aria-expanded')).toBe('true');
  expect(within(panel()).getByText(HEAD_BLANK)).toBeTruthy();
  const picks = within(panel()).getAllByRole('button').filter((b) => b.classList.contains('pick'));
  expect(picks).toHaveLength(LAYOUT_KINDS.length);
  expect(within(panel()).getByRole('button', { name: /^동그라미 얼굴/ }).getAttribute('aria-pressed')).toBe('true');
  expect(within(panel()).queryAllByRole('img')).toHaveLength(0); // 사진이 없으니 그림은 정해 둔 모양뿐
});

test('picking a layout sends setLayout for the place, closes the panel and returns focus to 배치', async () => {
  const user = userEvent.setup();
  const { run } = renderBar('x');
  await user.click(layoutButton());
  await user.click(within(panel()).getByRole('button', { name: /^파노라마 띠/ }));
  expect(run).toHaveBeenCalledTimes(1);
  expect(run).toHaveBeenLastCalledWith({ type: 'setLayout', blockId: 'x', layout: 'panorama' });
  expect(screen.queryByRole('group', { name: '배치 고르기' })).toBeNull();
  expect(document.activeElement).toBe(layoutButton());
  // 지금과 같은 배치는 보내지 않는다
  await user.click(layoutButton());
  await user.click(within(panel()).getByRole('button', { name: /^동그라미 얼굴/ }));
  expect(run).toHaveBeenCalledTimes(1);
});

test('복제, 지우기 and 제목 send the block commands; the title cannot be lowered to text', async () => {
  const user = userEvent.setup();
  const { run } = renderBar('x');
  await user.click(screen.getByRole('button', { name: '복제' }));
  expect(run).toHaveBeenLastCalledWith({ type: 'duplicateBlock', blockId: 'x' });
  await user.click(screen.getByRole('button', { name: '빈 자리 지우기' }));
  expect(run).toHaveBeenLastCalledWith({ type: 'removeBlock', blockId: 'x' });
  await user.click(screen.getByRole('button', { name: '제목' }));
  const field = screen.getByRole('textbox', { name: '묶음 제목' });
  expect(screen.queryByRole('button', { name: '글로 내리기' })).toBeNull();
  await user.type(field, '1조{Enter}');
  expect(run).toHaveBeenLastCalledWith({ type: 'setTitle', blockId: 'x', title: { text: '1조', color: 'auto', size: 34 } });
});

test('a blank video place has no bar', () => {
  renderBar('s');
  expect(screen.queryByRole('toolbar')).toBeNull();
});
