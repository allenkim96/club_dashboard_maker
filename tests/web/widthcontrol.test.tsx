// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { WIDTH_BAD } from '../../src/core/width';
import { Editor } from '../../src/web/App';
import { api } from '../../src/web/api';
import { WidthControl } from '../../src/web/WidthControl';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const open = () => fireEvent.click(screen.getByRole('button', { name: '이야기 폭' }));
const dialog = () => screen.queryByRole('dialog', { name: '이야기 폭' });
const field = () => screen.getByLabelText('폭(px)');
const enter = (v: string) => {
  fireEvent.change(field(), { target: { value: v } });
  fireEvent.keyDown(field(), { key: 'Enter' });
};

test('the button reads "폭 1,200px" and opens a dialog with the current choice pressed', () => {
  render(<WidthControl width={1200} onPick={vi.fn()} />);
  expect(screen.getByRole('button', { name: '이야기 폭' }).textContent).toBe('폭 1,200px');
  expect(dialog()).toBeNull();
  open();
  expect(dialog()).not.toBeNull();
  expect(screen.getByRole('button', { name: '1200' }).getAttribute('aria-pressed')).toBe('true');
  expect(screen.getByRole('button', { name: '800' }).getAttribute('aria-pressed')).toBe('false');
});

test('a choice picks once and closes', () => {
  const onPick = vi.fn();
  render(<WidthControl width={1200} onPick={onPick} />);
  open();
  fireEvent.click(screen.getByRole('button', { name: '800' }));
  expect(onPick).toHaveBeenCalledTimes(1);
  expect(onPick).toHaveBeenCalledWith(800);
  expect(dialog()).toBeNull();
});

test('a number plus Enter picks it', () => {
  const onPick = vi.fn();
  render(<WidthControl width={1200} onPick={onPick} />);
  open();
  enter('1500');
  expect(onPick).toHaveBeenCalledWith(1500);
  expect(dialog()).toBeNull();
});

test('an out-of-range number shows WIDTH_BAD and stays open', () => {
  const onPick = vi.fn();
  render(<WidthControl width={1200} onPick={onPick} />);
  open();
  enter('599');
  expect(screen.getByText(WIDTH_BAD)).toBeTruthy();
  expect(onPick).not.toHaveBeenCalled();
  expect(dialog()).not.toBeNull();
});

test('the current width only closes', () => {
  const onPick = vi.fn();
  render(<WidthControl width={1200} onPick={onPick} />);
  open();
  enter('1200');
  expect(onPick).not.toHaveBeenCalled();
  expect(dialog()).toBeNull();
});

test('Esc and an outside press close it', () => {
  render(<WidthControl width={1200} onPick={vi.fn()} />);
  open();
  fireEvent.keyDown(field(), { key: 'Escape' });
  expect(dialog()).toBeNull();
  open();
  fireEvent.pointerDown(document.body);
  expect(dialog()).toBeNull();
});

test('in the editor, picking 800 sends one setWidth command', async () => {
  const story = { version: 1 as const, rev: 1, title: 't', width: 1200, exports: [], blocks: [{ id: 't1', type: 'text' as const, paragraphs: ['글'] }] };
  // jsdom lays nothing out; the minimap only shows once the story has a height
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(2400);
  vi.spyOn(api, 'assets').mockResolvedValue([]);
  vi.spyOn(api, 'story').mockResolvedValue(story);
  vi.spyOn(api, 'onEvents').mockImplementation(() => () => {});
  const command = vi.spyOn(api, 'command').mockResolvedValue({ ...story, rev: 2, width: 800 });
  render(<Editor activity="a" onBack={vi.fn()} onOpenSetup={vi.fn()} />);
  await waitFor(() => expect(screen.queryByRole('button', { name: '이야기 폭' })).not.toBeNull());
  open();
  fireEvent.click(screen.getByRole('button', { name: '800' }));
  await waitFor(() => expect(command).toHaveBeenCalledTimes(1));
  expect(command).toHaveBeenCalledWith('a', { type: 'setWidth', width: 800 });
});
