// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, test, vi } from 'vitest';
import type { Story } from '../../src/core/types';
import { Editor } from '../../src/web/App';
import { api, ApiError, type HistoryView } from '../../src/web/api';
import { HistoryMenu } from '../../src/web/HistoryMenu';

const ACTIVITY = '20260524 베르힐 영종 CC';
const NOW = new Date(2026, 11, 12, 14, 20, 0);
const ago = (min: number) => new Date(NOW.getTime() - min * 60_000).toISOString();

const VIEW: HistoryView = {
  undo: [
    { label: '배치를 격자로 바꿈', at: ago(2) },
    { label: '사진 3장 넣음', at: ago(5) },
    { label: '제목 넣음', at: ago(135) },
  ],
  redo: [
    { label: '사진 위 글자 지움', at: ago(0) },
    { label: '글 고침', at: ago(1) },
  ],
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const LOCKED = '작업 기록을 읽지 못했습니다. 잠시 뒤 다시 시도하세요.';

function menu(view: HistoryView | null = VIEW, failed: string | null = null, reload = vi.fn()) {
  const onJump = vi.fn();
  render(<HistoryMenu history={{ view, failed, reload }} disabled={false} onJump={onJump} now={() => NOW} />);
  return onJump;
}

describe('HistoryMenu', () => {
  test('lists redo steps above 지금 (furthest first) and undo steps below (latest first)', async () => {
    menu();
    await userEvent.click(screen.getByRole('button', { name: '작업 내역' }));
    const pop = screen.getByRole('dialog', { name: '작업 내역' });
    const rows = within(pop).getAllByRole('listitem').map((li) => li.textContent);
    expect(rows).toEqual([
      '글 고침1분 전',
      '사진 위 글자 지움방금',
      '지금',
      '배치를 격자로 바꿈2분 전',
      '사진 3장 넣음5분 전',
      '제목 넣음12:05',
    ]);
    expect(within(pop).getByText('10단계까지')).toBeTruthy();
    expect(within(pop).getByText('지금').closest('li')!.getAttribute('aria-current')).toBe('step');
  });

  test('a row below 지금 undoes up to it; a row above redoes up to it; the panel then closes', async () => {
    const onJump = menu();
    await userEvent.click(screen.getByRole('button', { name: '작업 내역' }));
    await userEvent.click(screen.getByRole('button', { name: '여기까지 되돌리기: 사진 3장 넣음, 5분 전' }));
    expect(onJump).toHaveBeenLastCalledWith({ undo: 2 });
    expect(screen.queryByRole('dialog', { name: '작업 내역' })).toBeNull();

    await userEvent.click(screen.getByRole('button', { name: '작업 내역' }));
    await userEvent.click(screen.getByRole('button', { name: '여기까지 다시 하기: 글 고침, 1분 전' }));
    expect(onJump).toHaveBeenLastCalledWith({ redo: 2 });
  });

  test('opens with the latest step focused, arrows move, Escape returns focus to the button', async () => {
    menu();
    const toggle = screen.getByRole('button', { name: '작업 내역' });
    await userEvent.click(toggle);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: '여기까지 되돌리기: 배치를 격자로 바꿈, 2분 전' }));
    await userEvent.keyboard('{ArrowDown}');
    expect(document.activeElement).toBe(screen.getByRole('button', { name: '여기까지 되돌리기: 사진 3장 넣음, 5분 전' }));
    await userEvent.keyboard('{ArrowUp}{ArrowUp}');
    expect(document.activeElement).toBe(screen.getByRole('button', { name: '여기까지 다시 하기: 사진 위 글자 지움, 방금' }));
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: '작업 내역' })).toBeNull();
    expect(document.activeElement).toBe(toggle);
  });

  test('a click outside closes it', async () => {
    menu();
    await userEvent.click(screen.getByRole('button', { name: '작업 내역' }));
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole('dialog', { name: '작업 내역' })).toBeNull();
  });

  test('says so when there is nothing yet, or when the history could not be read', async () => {
    menu({ undo: [], redo: [] });
    await userEvent.click(screen.getByRole('button', { name: '작업 내역' }));
    expect(screen.getByText('아직 한 일이 없습니다')).toBeTruthy();
    cleanup();
    menu(null, '작업 내역을 읽지 못했습니다');
    await userEvent.click(screen.getByRole('button', { name: '작업 내역' }));
    expect(screen.getByText('작업 내역을 읽지 못했습니다')).toBeTruthy();
  });

  test('opening the list after a failed read asks again; a full list is not asked again', async () => {
    const reload = vi.fn();
    menu(null, LOCKED, reload);
    await userEvent.click(screen.getByRole('button', { name: '작업 내역' }));
    expect(screen.getByText(LOCKED)).toBeTruthy();
    expect(reload).toHaveBeenCalledTimes(1);
    cleanup();
    const fine = vi.fn();
    menu(VIEW, null, fine);
    await userEvent.click(screen.getByRole('button', { name: '작업 내역' }));
    expect(fine).not.toHaveBeenCalled();
  });
});

describe('Editor and the 작업 내역', () => {
  const story = (rev: number, text = '글'): Story => ({
    version: 1, rev, title: ACTIVITY, width: 1200, exports: [], blocks: [{ id: 't1', type: 'text', paragraphs: [text] }],
  });

  function stub(view: HistoryView | Error = VIEW) {
    vi.spyOn(api, 'assets').mockResolvedValue([]);
    vi.spyOn(api, 'story').mockResolvedValue(story(1));
    vi.spyOn(api, 'onRev').mockImplementation(() => () => {});
    return view instanceof Error ? vi.spyOn(api, 'history').mockRejectedValue(view) : vi.spyOn(api, 'history').mockResolvedValue(view);
  }
  const show = async () => {
    render(<Editor activity={ACTIVITY} hasLogo={false} onBack={vi.fn()} onOpenSetup={vi.fn()} />);
    await waitFor(() => expect(document.querySelector('.paper section[data-block-id="t1"]')).not.toBeNull());
  };

  test('undo and redo say what they will do, and are off when there is nothing to do', async () => {
    const history = stub({ undo: [{ label: '사진 3장 넣음', at: ago(5) }], redo: [] });
    await show();
    await waitFor(() => expect(history).toHaveBeenCalledWith(ACTIVITY));
    await waitFor(() => expect(screen.getByRole('button', { name: '되돌리기' }).getAttribute('title')).toBe('되돌리기: 사진 3장 넣음 (Ctrl+Z)'));
    const redo = screen.getByRole('button', { name: '다시 하기' }) as HTMLButtonElement;
    expect(redo.disabled).toBe(true);
    expect(redo.getAttribute('title')).toBe('다시 하기 (Ctrl+Y)');
  });

  test('when the server cannot give the history, both buttons stay on', async () => {
    stub(new Error('옛 서버'));
    await show();
    await waitFor(() => expect(api.history).toHaveBeenCalled());
    expect((screen.getByRole('button', { name: '되돌리기' }) as HTMLButtonElement).disabled).toBe(false);
    expect((screen.getByRole('button', { name: '다시 하기' }) as HTMLButtonElement).disabled).toBe(false);
  });

  test('a locked history file (503) is said in the server sentence, and opening the list again reads it again', async () => {
    const history = stub();
    history.mockReset().mockRejectedValueOnce(new ApiError(503, LOCKED)).mockResolvedValue(VIEW);
    await show();
    await waitFor(() => expect(history).toHaveBeenCalledTimes(1));
    await userEvent.click(screen.getByRole('button', { name: '작업 내역' }));
    expect(await screen.findByRole('button', { name: /^여기까지 되돌리기: 배치를 격자로 바꿈/ })).toBeTruthy();
    expect(history).toHaveBeenCalledTimes(2);
  });

  test('a folder where the history file should be (409) is said in the server sentence, in the list and when undoing', async () => {
    const folder = '작업 기록 파일(등록\\_도구\\story.history.json) 자리에 폴더가 있어 기록을 쓸 수 없습니다. 그 폴더를 옮기거나 지운 뒤 다시 시도하세요.';
    stub(new ApiError(409, folder));
    vi.spyOn(api, 'undo').mockRejectedValue(new ApiError(409, folder));
    await show();
    await waitFor(() => expect(api.history).toHaveBeenCalled());
    await userEvent.click(screen.getByRole('button', { name: '작업 내역' }));
    expect(await screen.findByText(folder)).toBeTruthy();
    await userEvent.keyboard('{Escape}');
    await userEvent.click(screen.getByRole('button', { name: '되돌리기' }));
    await waitFor(() => expect(document.querySelector('.save-state')!.textContent).toBe(folder));
  });

  test('an old server (no history route) gets the screen sentence, not the server one', async () => {
    stub(new ApiError(404, 'Not Found'));
    await show();
    await waitFor(() => expect(api.history).toHaveBeenCalled());
    vi.mocked(api.history).mockRejectedValue(new ApiError(404, 'Not Found'));
    await userEvent.click(screen.getByRole('button', { name: '작업 내역' }));
    expect(await screen.findByText('작업 내역을 읽지 못했습니다')).toBeTruthy();
    expect(screen.queryByText(/Not Found/)).toBeNull();
  });

  test('a row in the list jumps there and the history is read again for the new rev', async () => {
    const history = stub();
    const jump = vi.spyOn(api, 'jump').mockResolvedValue(story(5, '되돌린 글'));
    await show();
    await waitFor(() => expect(history).toHaveBeenCalledTimes(1));
    await userEvent.click(screen.getByRole('button', { name: '작업 내역' }));
    await userEvent.click(screen.getByRole('button', { name: /^여기까지 되돌리기: 제목 넣음/ }));
    expect(jump).toHaveBeenCalledWith(ACTIVITY, { undo: 3 });
    await waitFor(() => expect(screen.getByText('되돌린 글')).toBeTruthy());
    await waitFor(() => expect(history).toHaveBeenCalledTimes(2));
  });
});
