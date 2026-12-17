// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { Story } from '../../src/core/types';
import { Editor } from '../../src/web/App';
import { api, ApiError, type VersionInfo } from '../../src/web/api';
import { VersionPanel } from '../../src/web/VersionPanel';

const ACTIVITY = '20260524 베르힐 영종 CC';
const NOW = new Date(2026, 11, 12, 14, 20, 0);
const iso = (d: number, h: number, m: number) => new Date(2026, 11, d, h, m).toISOString();

const VERSIONS: VersionInfo[] = [
  { id: 'v4', at: iso(12, 14, 5), reason: 'auto', blocks: 12, photos: 34 },
  { id: 'v3', at: iso(12, 13, 5), reason: 'export', blocks: 9, photos: 27 },
  { id: 'v2', at: iso(11, 21, 40), reason: 'import', blocks: 6, photos: 15 },
  { id: 'v1', at: iso(10, 9, 0), reason: 'restore', blocks: 2, photos: 3 },
];

// jsdom에는 showModal이 없다: 브라우저처럼 open을 켜고 끄고, 닫을 때 close 이벤트를 보낸다.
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
  vi.useRealTimers();
});

function panel(props: Partial<React.ComponentProps<typeof VersionPanel>> = {}) {
  const onSelect = vi.fn();
  const onClose = vi.fn();
  const view = render(
    <VersionPanel activity={ACTIVITY} rev={1} selected={null} onSelect={onSelect} onClose={onClose} now={() => NOW} {...props} />,
  );
  return { onSelect, onClose, view };
}

describe('VersionPanel', () => {
  test('groups versions by day under 지금, with the reason tags', async () => {
    vi.spyOn(api, 'versions').mockResolvedValue(VERSIONS);
    panel();
    const aside = screen.getByRole('complementary', { name: '버전 기록' });
    await waitFor(() => expect(within(aside).getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(['오늘', '어제', '12월 10일 (목)']));
    expect(within(aside).getByText('10분마다, 그리고 되돌리거나 불러오기 전에 자동으로 남깁니다.')).toBeTruthy();
    const names = within(aside).getAllByRole('button', { pressed: false }).concat(within(aside).getAllByRole('button', { pressed: true }))
      .map((b) => b.getAttribute('aria-label')).filter(Boolean);
    expect(names).toEqual(expect.arrayContaining([
      '지금 문서',
      '14:05 버전, 블록 12개, 사진 34장',
      '13:05 버전, 이미지로 저장함, 블록 9개, 사진 27장',
      '21:40 버전, 불러오기 전, 블록 6개, 사진 15장',
      '09:00 버전, 되돌리기 전, 블록 2개, 사진 3장',
    ]));
    expect(within(aside).getByText('이미지로 저장함')).toBeTruthy();
  });

  test('tags a claude version', async () => {
    vi.spyOn(api, 'versions').mockResolvedValue([{ id: 'v9', at: iso(12, 15, 0), reason: 'claude', blocks: 4, photos: 8 }]);
    panel();
    const aside = screen.getByRole('complementary', { name: '버전 기록' });
    expect(await within(aside).findByText('Claude가 고치기 전')).toBeTruthy();
    expect(within(aside).getByRole('button', { name: '15:00 버전, Claude가 고치기 전, 블록 4개, 사진 8장' })).toBeTruthy();
  });

  test('keeps the server order (newest id first) even when the PC clock went backwards; days are not merged across it', async () => {
    const skewed: VersionInfo[] = [
      { id: 'v3', at: iso(12, 9, 0), reason: 'auto', blocks: 3, photos: 3 },
      { id: 'v2', at: iso(11, 21, 40), reason: 'auto', blocks: 2, photos: 2 },
      { id: 'v1', at: iso(12, 14, 5), reason: 'auto', blocks: 1, photos: 1 },
    ];
    vi.spyOn(api, 'versions').mockResolvedValue(skewed);
    panel();
    const aside = screen.getByRole('complementary', { name: '버전 기록' });
    await within(aside).findByRole('button', { name: /^09:00 버전/ });
    const rows = within(aside).getAllByRole('button').map((b) => b.getAttribute('aria-label')).filter((n) => n?.includes('버전,'));
    expect(rows).toEqual(['09:00 버전, 블록 3개, 사진 3장', '21:40 버전, 블록 2개, 사진 2장', '14:05 버전, 블록 1개, 사진 1장']);
    expect(within(aside).getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(['오늘', '어제', '오늘']);
  });

  test('picking a row hands it up; 지금 문서 hands up null; the picked row is pressed', async () => {
    vi.spyOn(api, 'versions').mockResolvedValue(VERSIONS);
    const { onSelect, view } = panel();
    await userEvent.click(await screen.findByRole('button', { name: '13:05 버전, 이미지로 저장함, 블록 9개, 사진 27장' }));
    expect(onSelect).toHaveBeenLastCalledWith(VERSIONS[1]);
    view.rerender(<VersionPanel activity={ACTIVITY} rev={1} selected="v3" onSelect={onSelect} onClose={vi.fn()} now={() => NOW} />);
    expect(screen.getByRole('button', { name: /^13:05 버전/ }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: '지금 문서' }).getAttribute('aria-pressed')).toBe('false');
    await userEvent.click(screen.getByRole('button', { name: '지금 문서' }));
    expect(onSelect).toHaveBeenLastCalledWith(null);
  });

  test('reads the list again when the document changes', async () => {
    const versions = vi.spyOn(api, 'versions').mockResolvedValue(VERSIONS);
    const { view } = panel();
    await waitFor(() => expect(versions).toHaveBeenCalledTimes(1));
    view.rerender(<VersionPanel activity={ACTIVITY} rev={2} selected={null} onSelect={vi.fn()} onClose={vi.fn()} now={() => NOW} />);
    await waitFor(() => expect(versions).toHaveBeenCalledTimes(2));
  });

  test('says when there is nothing yet, and when the list could not be read', async () => {
    vi.spyOn(api, 'versions').mockResolvedValueOnce([]).mockRejectedValueOnce(new Error('x')).mockResolvedValueOnce(VERSIONS);
    panel();
    expect(await screen.findByText('아직 남은 버전이 없습니다. 고치기 시작하면 10분마다 남깁니다.')).toBeTruthy();
    expect(screen.getByRole('button', { name: '지금 문서' })).toBeTruthy();
    cleanup();
    panel();
    expect(await screen.findByText('버전 기록을 읽지 못했습니다')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: '다시 시도' }));
    expect(await screen.findByRole('button', { name: /^14:05 버전/ })).toBeTruthy();
  });

  test('the close button closes it', async () => {
    vi.spyOn(api, 'versions').mockResolvedValue([]);
    const { onClose } = panel();
    await userEvent.click(screen.getByRole('button', { name: '버전 기록 닫기' }));
    expect(onClose).toHaveBeenCalled();
  });
});

describe('Editor and the 버전 기록', () => {
  const story = (rev: number, text: string): Story => ({
    version: 1, rev, title: ACTIVITY, width: 1200, exports: [], blocks: [{ id: 't1', type: 'text', paragraphs: [text] }],
  });

  function stub() {
    vi.spyOn(api, 'assets').mockResolvedValue([]);
    vi.spyOn(api, 'story').mockResolvedValue(story(7, '지금 글'));
    vi.spyOn(api, 'onEvents').mockImplementation(() => () => {});
    vi.spyOn(api, 'history').mockResolvedValue({ undo: [{ label: '글 고침', at: iso(12, 14, 10) }], redo: [] });
    vi.spyOn(api, 'versions').mockResolvedValue(VERSIONS);
    vi.spyOn(api, 'version').mockResolvedValue(story(3, '14시 5분의 글'));
  }
  const show = async () => {
    render(<Editor activity={ACTIVITY} onBack={vi.fn()} onOpenSetup={vi.fn()} />);
    await waitFor(() => expect(screen.getByText('지금 글')).toBeTruthy());
  };
  const openVersion = async () => {
    await userEvent.click(screen.getByRole('button', { name: '버전 기록' }));
    await userEvent.click(await screen.findByRole('button', { name: /^14:05 버전/ }));
    await waitFor(() => expect(screen.getByText('14시 5분의 글')).toBeTruthy());
  };

  test('a picked version is shown read-only with a dated banner, and editing pauses', async () => {
    stub();
    const undo = vi.spyOn(api, 'undo').mockResolvedValue(null);
    await show();
    await openVersion();
    expect(api.version).toHaveBeenCalledWith(ACTIVITY, 'v4');
    const banner = screen.getByRole('region', { name: '버전 보기' });
    expect(within(banner).getByText('이 버전을 보는 중입니다. 고칠 수 없습니다.')).toBeTruthy();
    expect(within(banner).getByText('12.12 14:05')).toBeTruthy();
    expect(screen.queryByText('지금 글')).toBeNull();
    expect(document.querySelector('.version-paper [inert]')).not.toBeNull();
    expect(document.querySelector('.tool-rail')!.hasAttribute('inert')).toBe(true);
    expect((screen.getByRole('button', { name: '되돌리기' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.keyDown(document.body, { key: 'z', ctrlKey: true });
    expect(undo).not.toHaveBeenCalled();

    await userEvent.click(within(banner).getByRole('button', { name: '지금 문서로' }));
    expect(screen.getByText('지금 글')).toBeTruthy();
    expect(screen.queryByRole('region', { name: '버전 보기' })).toBeNull();
    expect(document.querySelector('.tool-rail')!.hasAttribute('inert')).toBe(false);
  });

  test('이 버전으로 되돌리기 restores at once and says how to take it back', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW); // 알림의 시각: 오늘의 판이면 HH:mm만
    stub();
    const restore = vi.spyOn(api, 'restoreVersion').mockResolvedValue(story(8, '되돌린 글'));
    await show();
    await openVersion();
    await userEvent.click(screen.getByRole('button', { name: '이 버전으로 되돌리기' }));
    expect(restore).toHaveBeenCalledWith(ACTIVITY, 'v4');
    await waitFor(() => expect(screen.getByText('되돌린 글')).toBeTruthy());
    expect(screen.queryByRole('region', { name: '버전 보기' })).toBeNull();
    expect(screen.getByText('14:05 버전으로 되돌렸습니다. Ctrl+Z로 취소할 수 있습니다.')).toBeTruthy();
  });

  test('the "Ctrl+Z로 취소할 수 있습니다" notice goes away as soon as the document changes again (e.g. that Ctrl+Z)', async () => {
    stub();
    vi.spyOn(api, 'restoreVersion').mockResolvedValue(story(8, '되돌린 글'));
    vi.spyOn(api, 'undo').mockResolvedValue(story(9, '지금 글'));
    await show();
    await openVersion();
    await userEvent.click(screen.getByRole('button', { name: '이 버전으로 되돌리기' }));
    expect(await screen.findByText(/버전으로 되돌렸습니다\. Ctrl\+Z로 취소할 수 있습니다\./)).toBeTruthy();
    fireEvent.keyDown(document.body, { key: 'z', ctrlKey: true });
    await waitFor(() => expect(screen.getByText('지금 글')).toBeTruthy());
    expect(screen.queryByText(/Ctrl\+Z로 취소할 수 있습니다/)).toBeNull();
  });

  test('when the long image save closes, the open list is read again (the version it left may be newly tagged)', async () => {
    stub();
    vi.spyOn(api, 'exportPrepare').mockRejectedValue(new ApiError(500, '준비하지 못했습니다'));
    await show();
    await userEvent.click(screen.getByRole('button', { name: '버전 기록' }));
    await waitFor(() => expect(api.versions).toHaveBeenCalledTimes(1));
    await userEvent.click(screen.getByRole('button', { name: '긴 이미지로 저장' }));
    await userEvent.click(await screen.findByRole('button', { name: '닫기' }));
    await waitFor(() => expect(api.versions).toHaveBeenCalledTimes(2));
  });

  test('a restore the server refuses (503) shows its sentence once, without a second todo', async () => {
    stub();
    vi.spyOn(api, 'restoreVersion').mockRejectedValue(new ApiError(503, '작업 기록을 읽지 못했습니다. 잠시 뒤 다시 시도하세요.'));
    await show();
    await openVersion();
    await userEvent.click(screen.getByRole('button', { name: '이 버전으로 되돌리기' }));
    expect((await screen.findByRole('alert')).textContent).toBe('작업 기록을 읽지 못했습니다. 잠시 뒤 다시 시도하세요.');
  });

  test('closing the panel goes back to the current document', async () => {
    stub();
    await show();
    await openVersion();
    await userEvent.click(screen.getByRole('button', { name: '버전 기록 닫기' }));
    expect(screen.getByText('지금 글')).toBeTruthy();
    expect(screen.queryByRole('complementary', { name: '버전 기록' })).toBeNull();
  });
});
