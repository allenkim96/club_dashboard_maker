// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { api, ApiError } from '../../src/web/api';
import { gifNote, KEEP_TEXT, DROP_TEXT, REPLACE_ASK, savedNote, SAVE_TITLE, TemplateSaveDialog } from '../../src/web/TemplateSave';

const SUMMARY = { id: 'abcdefghij12', name: '봄 모임', builtIn: false, savedAt: '2026-12-13T00:00:00.000Z', outline: '' };

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    if (!this.hasAttribute('open')) return;
    this.removeAttribute('open');
    this.dispatchEvent(new Event('close'));
  };
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const open = (gifs = 0) => {
  const onSaved = vi.fn();
  const onClose = vi.fn();
  render(<TemplateSaveDialog activity="a1" gifs={gifs} onSaved={onSaved} onClose={onClose} />);
  return { onSaved, onClose };
};

test('처음엔 글 비우기, 저장하면 saveTemplate(keepText false)', async () => {
  const save = vi.spyOn(api, 'saveTemplate').mockResolvedValue(SUMMARY);
  const { onSaved } = open();
  expect(screen.getByRole('dialog', { name: SAVE_TITLE })).toBeTruthy();
  expect(screen.getByRole('button', { name: DROP_TEXT }).getAttribute('aria-pressed')).toBe('true');
  expect(screen.getByRole('button', { name: KEEP_TEXT }).getAttribute('aria-pressed')).toBe('false');
  const input = screen.getByLabelText('틀 이름') as HTMLInputElement;
  expect(input.value).toBe('');
  expect((screen.getByRole('button', { name: '저장' }) as HTMLButtonElement).disabled).toBe(true);
  await userEvent.type(input, ' 봄 모임 ');
  await userEvent.click(screen.getByRole('button', { name: '저장' }));
  await waitFor(() => expect(onSaved).toHaveBeenCalledWith(savedNote('봄 모임')));
  expect(save).toHaveBeenCalledWith('a1', { name: '봄 모임', keepText: false });
  expect(savedNote('봄 모임')).toBe('틀로 저장했습니다: 봄 모임');
});

test('글 남기기를 고르면 keepText true', async () => {
  const save = vi.spyOn(api, 'saveTemplate').mockResolvedValue(SUMMARY);
  open();
  await userEvent.click(screen.getByRole('button', { name: KEEP_TEXT }));
  await userEvent.type(screen.getByLabelText('틀 이름'), 'A');
  await userEvent.click(screen.getByRole('button', { name: '저장' }));
  await waitFor(() => expect(save).toHaveBeenCalledWith('a1', { name: 'A', keepText: true }));
});

test('40자가 넘으면 저장이 꺼지고 규칙을 보인다', async () => {
  open();
  await userEvent.type(screen.getByLabelText('틀 이름'), 'ㄱ'.repeat(41));
  expect((screen.getByRole('button', { name: '저장' }) as HTMLButtonElement).disabled).toBe(true);
  expect(screen.getByRole('alert').textContent).toBe('틀 이름은 1~40자로 적어 주세요');
});

test('409면 바꿀까요?를 묻고, 예면 replace: true로 다시 보낸다', async () => {
  const save = vi.spyOn(api, 'saveTemplate')
    .mockRejectedValueOnce(new ApiError(409, '같은 이름의 틀이 있습니다'))
    .mockResolvedValueOnce(SUMMARY);
  const { onSaved } = open();
  await userEvent.type(screen.getByLabelText('틀 이름'), '봄 모임');
  await userEvent.click(screen.getByRole('button', { name: '저장' }));
  expect(await screen.findByText(REPLACE_ASK)).toBeTruthy();
  expect(REPLACE_ASK).toBe('같은 이름의 틀이 있습니다. 바꿀까요?');
  await userEvent.click(screen.getByRole('button', { name: '바꾸기' }));
  await waitFor(() => expect(onSaved).toHaveBeenCalled());
  expect(save).toHaveBeenLastCalledWith('a1', { name: '봄 모임', keepText: false, replace: true });
});

test('409에서 아니오면 창에 남고 이름을 고칠 수 있다', async () => {
  const save = vi.spyOn(api, 'saveTemplate').mockRejectedValue(new ApiError(409, '같은 이름의 틀이 있습니다'));
  const { onSaved } = open();
  await userEvent.type(screen.getByLabelText('틀 이름'), '봄');
  await userEvent.click(screen.getByRole('button', { name: '저장' }));
  await screen.findByText(REPLACE_ASK);
  await userEvent.click(screen.getByRole('button', { name: '이름 고치기' }));
  expect(screen.queryByText(REPLACE_ASK)).toBeNull();
  const input = screen.getByLabelText('틀 이름') as HTMLInputElement;
  expect(document.activeElement).toBe(input);
  await userEvent.type(input, '2');
  expect(save).toHaveBeenCalledTimes(1);
  expect(onSaved).not.toHaveBeenCalled();
});

test('다른 오류는 explain 문장으로 보인다', async () => {
  vi.spyOn(api, 'saveTemplate').mockRejectedValue(new ApiError(400, '틀로 저장할 블록이 없습니다'));
  open();
  await userEvent.type(screen.getByLabelText('틀 이름'), 'A');
  await userEvent.click(screen.getByRole('button', { name: '저장' }));
  expect((await screen.findByRole('alert')).textContent).toBe('틀로 저장할 블록이 없습니다. 다시 해 보세요');
});

test('움짤이 있으면 개수를 알린다', () => {
  open(2);
  expect(screen.getByText('움짤 2개는 틀에 들어가지 않습니다')).toBeTruthy();
  expect(gifNote(2)).toBe('움짤 2개는 틀에 들어가지 않습니다');
});

test('움짤이 없으면 알리지 않는다', () => {
  open(0);
  expect(screen.queryByText(/움짤/)).toBeNull();
});
