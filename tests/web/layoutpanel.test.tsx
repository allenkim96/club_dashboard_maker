// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { LAYOUT_KINDS } from '../../src/core/types';
import { fitText, HEAD_BLANK, LayoutPanel } from '../../src/web/LayoutPanel';

afterEach(cleanup);

const panel = () => screen.getByRole('group', { name: '배치 고르기' });
const names = (sel: string) => [...panel().querySelectorAll(sel)].map((b) => b.querySelector('.pick-name')!.textContent);

test('on an empty photo place all 14 layouts are drawn from fixed sample shapes, with no photos', () => {
  const onPick = vi.fn();
  render(<LayoutPanel id="b1-layouts" current="justified" onPick={onPick} onClose={() => {}} />);
  expect(within(panel()).getByText(HEAD_BLANK)).toBeTruthy();
  expect(names('.pick')).toEqual(['자동', '한 줄', '쌓기', '큰 사진+아래', '격자', '절반', '큰 사진+옆', '가운데 큰 사진', '가지런한 줄', '벽돌 쌓기', '3열 격자', '속 사진', '파노라마 띠', '동그라미 얼굴']);
  expect(panel().querySelectorAll('.pick-chip')).toHaveLength(0);
  expect(panel().querySelector('img')).toBeNull();
  expect(panel().querySelector('.panel-note')).toBeNull();
  // 자동은 그릴 사진이 없어 아이콘과 "넣는 사진 수에 맞춰"
  const auto = panel().querySelectorAll('.pick')[0]!;
  expect(auto.querySelector('.thumb-box.is-icon svg')).toBeTruthy();
  expect(auto.querySelector('.pick-sub')!.textContent).toBe('넣는 사진 수에 맞춰');
  // 지금 배치가 눌려 있고, 초점이 거기서 시작한다
  const pressed = [...panel().querySelectorAll('[aria-pressed="true"]')];
  expect(pressed.map((b) => b.querySelector('.pick-name')!.textContent)).toEqual(['가지런한 줄']);
  expect(document.activeElement).toBe(pressed[0]);
  fireEvent.click(panel().querySelectorAll('.pick')[13]!);
  expect(onPick).toHaveBeenCalledWith('circles');
});

test('face cards draw a circle and a name line; framed photos sit on top of the base photo', () => {
  render(<LayoutPanel id="b1-layouts" current={null} onPick={() => {}} onClose={() => {}} />);
  const circles = panel().querySelectorAll('.pick')[13]!;
  expect(circles.querySelectorAll('.thumb-cell.is-circle')).toHaveLength(4);
  expect(circles.querySelectorAll('.thumb-name')).toHaveLength(4);
  const inset = panel().querySelectorAll('.pick')[11]!;
  const cells = [...inset.querySelectorAll('.thumb > .thumb-cell')];
  expect(cells.map((c) => c.classList.contains('is-framed'))).toEqual([false, true, true]);
});

test('turned photos are drawn turned in the small pictures', () => {
  render(
    <LayoutPanel
      id="p1-layouts"
      photos={{ aspects: [0.75, 4 / 3], srcs: ['/a.jpg', '/b.jpg'], turns: [90, undefined] }}
      current="row"
      onPick={() => {}}
      onClose={() => {}}
    />,
  );
  const imgs = [...panel().querySelectorAll('.pick')[1]!.querySelectorAll('img')];
  expect(imgs[0]!.className).toBe('is-turned');
  expect(imgs[0]!.style.transform).toBe('translate(-50%, -50%) rotate(90deg)');
  expect(imgs[1]!.className).toBe('');
});

test('a photo that cannot be read is an empty cell', () => {
  render(<LayoutPanel id="p1-layouts" photos={{ aspects: [1.5, 1.5], srcs: ['/a.jpg', null] }} current="row" onPick={() => {}} onClose={() => {}} />);
  const row = panel().querySelectorAll('.pick')[1]!;
  expect(row.querySelectorAll('.thumb-cell')).toHaveLength(2);
  expect(row.querySelectorAll('img')).toHaveLength(1);
});

test('fitText reads LAYOUT_FIT in plain words', () => {
  expect(LAYOUT_KINDS.map(fitText)).toEqual(['몇 장이든', '1~4장', '1~3장', '2~5장', '4~8장', '1장', '2~5장', '3~7장', '4~12장', '4~10장', '6~12장', '2~3장', '1~4장', '3~8장']);
});

test('on opening, the panel scrolls itself fully into view once, and focus does not scroll on its own', () => {
  const into = vi.fn();
  const focus = vi.spyOn(HTMLElement.prototype, 'focus');
  Element.prototype.scrollIntoView = into;
  try {
    render(<LayoutPanel id="b1-layouts" current="grid" onPick={() => {}} onClose={() => {}} />);
    expect(into).toHaveBeenCalledTimes(1);
    expect(into.mock.contexts[0]).toBe(panel());
    expect(into).toHaveBeenCalledWith({ block: 'nearest', inline: 'nearest' });
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
  } finally {
    delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
    focus.mockRestore();
  }
});
