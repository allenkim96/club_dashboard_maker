// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { Story } from '../../src/core/types';
import { Editor } from '../../src/web/App';
import { api, ApiError, type ExportPlan } from '../../src/web/api';
import type { RenderCtx } from '../../src/render/StoryView';
import { ExportDialog, folderOf } from '../../src/web/ExportDialog';

const ACTIVITY = '20260524 베르힐 영종 CC';
const MB = 1024 * 1024;
const OUT = 'D:\\동호회\\20260524 베르힐 영종 CC\\등록';
const EXPIRED = '미리 준비한 내용이 없거나 시간이 지났습니다. 다시 시도해 주세요';

const plan = (over: Partial<ExportPlan> = {}): ExportPlan => ({
  token: 't1', width: 1200, height: 8400, bytes: { png: Math.round(12.3 * MB), jpg: Math.round(2.1 * MB) }, missing: [], ...over,
});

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
});

const STORY: Story = {
  version: 1, rev: 1, title: ACTIVITY, width: 1200, exports: [],
  blocks: [{ id: 't1', type: 'text', paragraphs: ['저장될 글'] }],
};
const CTX: RenderCtx = { urlFor: () => 'x.jpg', assets: new Map(), logoUrl: null };

const dialog = () => document.querySelector('dialog') as HTMLDialogElement;

function open(onClose = vi.fn()) {
  render(<ExportDialog activity={ACTIVITY} story={STORY} ctx={CTX} onClose={onClose} />);
  return onClose;
}

describe('ExportDialog', () => {
  test('shows size and both byte counts after prepare', async () => {
    let finish: (p: ExportPlan) => void = () => {};
    const prepare = vi.spyOn(api, 'exportPrepare').mockReturnValue(new Promise((r) => { finish = r; }));
    open();
    expect(dialog().open).toBe(true);
    expect(prepare).toHaveBeenCalledWith(ACTIVITY);
    expect(screen.getByText('이미지를 만드는 중입니다')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '저장' })).toBeNull();

    await act(async () => finish(plan()));
    expect(screen.getByText('1200 × 8,400')).toBeTruthy();
    expect(screen.getByText('PNG 12.3MB')).toBeTruthy();
    expect(screen.getByText('JPG 2.1MB')).toBeTruthy();
    expect(screen.queryByText('이미지를 만드는 중입니다')).toBeNull();
    // PNG 기본, 나누기 꺼짐
    expect(screen.getByRole('button', { name: 'PNG 12.3MB' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: 'JPG 2.1MB' }).getAttribute('aria-pressed')).toBe('false');
    expect(screen.queryByRole('radio')).toBeNull(); // 형식은 눌린 상태가 있는 두 단추다
    expect((screen.getByRole('checkbox', { name: '여러 장으로 나누기' }) as HTMLInputElement).checked).toBe(false);
    expect(screen.queryByRole('textbox', { name: /최대 세로 길이/ })).toBeNull();
  });

  test('photos the export could not read are named before the save button, and saving still works', async () => {
    const user = userEvent.setup();
    vi.spyOn(api, 'exportPrepare').mockResolvedValue(plan({ missing: ['사라진 사진.jpg', 'IMG_0002.jpg'] }));
    const commit = vi.spyOn(api, 'exportCommit').mockResolvedValue({ files: [`${OUT}\\a.png`] });
    open();
    const warning = await screen.findByText('사진 2장을 읽지 못했습니다');
    const list = screen.getByRole('list', { name: '읽지 못한 사진' });
    expect([...list.querySelectorAll('li')].map((li) => li.textContent)).toEqual(['사라진 사진.jpg', 'IMG_0002.jpg']);
    const save = screen.getByRole('button', { name: '저장' }) as HTMLButtonElement;
    expect(warning.compareDocumentPosition(save) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(list.compareDocumentPosition(save) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(save.disabled).toBe(false);
    await user.click(save);
    expect(commit).toHaveBeenCalledTimes(1);
    expect(await screen.findByText('저장했습니다')).toBeTruthy();
  });

  test('no warning when every photo was read', async () => {
    vi.spyOn(api, 'exportPrepare').mockResolvedValue(plan());
    open();
    await screen.findByText('1200 × 8,400');
    expect(screen.queryByText(/읽지 못했습니다/)).toBeNull();
    expect(screen.queryByRole('list', { name: '읽지 못한 사진' })).toBeNull();
  });

  test('sizes under 1 MB are shown in whole KB', async () => {
    vi.spyOn(api, 'exportPrepare').mockResolvedValue(plan({ height: 12400, bytes: { png: 1.5 * MB, jpg: 840 * 1024 + 300 } }));
    open();
    expect(await screen.findByText('PNG 1.5MB')).toBeTruthy();
    expect(screen.getByText('JPG 840KB')).toBeTruthy();
    expect(screen.getByText('1200 × 12,400')).toBeTruthy();
  });

  test('warns when jpg exceeds 65535 height', async () => {
    const user = userEvent.setup();
    vi.spyOn(api, 'exportPrepare').mockResolvedValue(plan({ height: 70_000 }));
    open();
    const jpg = await screen.findByRole('button', { name: /^JPG/ });
    const notice = 'JPG는 자동으로 여러 장으로 나뉩니다';
    expect(screen.queryByText(notice)).toBeNull(); // PNG에서는 알리지 않는다
    await user.click(jpg);
    expect(screen.getByText(notice)).toBeTruthy();
    await user.click(screen.getByRole('checkbox', { name: '여러 장으로 나누기' }));
    expect(screen.queryByText(notice)).toBeNull(); // 직접 나누면 알릴 필요가 없다
    await user.click(screen.getByRole('checkbox', { name: '여러 장으로 나누기' }));
    await user.click(screen.getByRole('button', { name: /^PNG/ }));
    expect(screen.queryByText(notice)).toBeNull();
  });

  test('no jpg notice when the image fits in one jpg', async () => {
    const user = userEvent.setup();
    vi.spyOn(api, 'exportPrepare').mockResolvedValue(plan({ height: 65_535 }));
    open();
    await user.click(await screen.findByRole('button', { name: /^JPG/ }));
    expect(screen.queryByText('JPG는 자동으로 여러 장으로 나뉩니다')).toBeNull();
  });

  test('commit shows saved paths', async () => {
    const user = userEvent.setup();
    vi.spyOn(api, 'exportPrepare').mockResolvedValue(plan());
    const files = [`${OUT}\\${ACTIVITY}.png`];
    const commit = vi.spyOn(api, 'exportCommit').mockResolvedValue({ files });
    open();
    await user.click(await screen.findByRole('button', { name: '저장' }));
    expect(commit).toHaveBeenCalledWith(ACTIVITY, 't1', { format: 'png', maxHeight: null });
    expect(await screen.findByText('저장했습니다')).toBeTruthy();
    const list = screen.getByRole('list', { name: '저장한 파일' });
    expect([...list.querySelectorAll('li')].map((li) => li.textContent)).toEqual(files);
    expect(screen.queryByRole('button', { name: '저장' })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: '닫기' }));
  });

  test('split saves jpg pages with the chosen maximum height', async () => {
    const user = userEvent.setup();
    vi.spyOn(api, 'exportPrepare').mockResolvedValue(plan({ height: 23_000 }));
    const files = [1, 2, 3].map((n) => `${OUT}\\${ACTIVITY}-${n}.jpg`);
    const commit = vi.spyOn(api, 'exportCommit').mockResolvedValue({ files });
    open();
    await user.click(await screen.findByRole('button', { name: /^JPG/ }));
    await user.click(screen.getByRole('checkbox', { name: '여러 장으로 나누기' }));
    const field = screen.getByRole('textbox', { name: /최대 세로 길이/ }) as HTMLInputElement;
    expect(field.value).toBe('10000');

    const save = screen.getByRole('button', { name: '저장' }) as HTMLButtonElement;
    for (const bad of ['0', '-5', '12.5', 'abc', '']) {
      await user.clear(field);
      if (bad) await user.type(field, bad);
      expect(save.disabled, bad).toBe(true);
      expect(screen.getByText('최대 세로 길이는 1 이상의 정수로 적어 주세요')).toBeTruthy();
    }
    await user.clear(field);
    await user.type(field, '8000');
    expect(save.disabled).toBe(false);
    await user.click(save);
    expect(commit).toHaveBeenCalledWith(ACTIVITY, 't1', { format: 'jpg', maxHeight: 8000 });
    const list = await screen.findByRole('list', { name: '저장한 파일' });
    expect(list.querySelectorAll('li')).toHaveLength(3);
  });

  test('an expired token prepares again once by itself', async () => {
    const user = userEvent.setup();
    const prepare = vi.spyOn(api, 'exportPrepare')
      .mockResolvedValueOnce(plan())
      .mockResolvedValueOnce(plan({ token: 't2' }));
    const commit = vi.spyOn(api, 'exportCommit')
      .mockRejectedValueOnce(new ApiError(400, EXPIRED))
      .mockResolvedValueOnce({ files: [`${OUT}\\a.png`] });
    open();
    await user.click(await screen.findByRole('button', { name: '저장' }));
    expect(await screen.findByText('저장했습니다')).toBeTruthy();
    expect(prepare).toHaveBeenCalledTimes(2);
    expect(commit.mock.calls.map((c) => c[1])).toEqual(['t1', 't2']);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  test('a second expired token shows the server sentence', async () => {
    const user = userEvent.setup();
    const prepare = vi.spyOn(api, 'exportPrepare').mockResolvedValue(plan());
    const commit = vi.spyOn(api, 'exportCommit').mockRejectedValue(new ApiError(400, EXPIRED));
    open();
    await user.click(await screen.findByRole('button', { name: '저장' }));
    expect((await screen.findByRole('alert')).textContent).toBe(EXPIRED);
    expect(prepare).toHaveBeenCalledTimes(2);
    expect(commit).toHaveBeenCalledTimes(2);
  });

  test('a failed prepare shows one sentence and can be tried again', async () => {
    const user = userEvent.setup();
    const prepare = vi.spyOn(api, 'exportPrepare')
      .mockRejectedValueOnce(new ApiError(400, 'Chrome 또는 Edge가 필요합니다'))
      .mockResolvedValueOnce(plan());
    open();
    expect((await screen.findByRole('alert')).textContent).toBe('Chrome 또는 Edge가 필요합니다');
    await user.click(screen.getByRole('button', { name: '다시 시도' }));
    expect(await screen.findByText('1200 × 8,400')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(prepare).toHaveBeenCalledTimes(2);
  });

  test('a failure that is not from the server still reads as one sentence', async () => {
    const user = userEvent.setup();
    vi.spyOn(api, 'exportPrepare').mockResolvedValue(plan());
    vi.spyOn(api, 'exportCommit').mockRejectedValue(new TypeError('boom'));
    open();
    await user.click(await screen.findByRole('button', { name: '저장' }));
    expect((await screen.findByRole('alert')).textContent).toBe('저장하지 못했습니다. 다시 저장해 보세요');
    expect(screen.getByRole('button', { name: '저장' })).toBeTruthy();
  });

  test('Escape closes, but not while saving', async () => {
    const user = userEvent.setup();
    vi.spyOn(api, 'exportPrepare').mockResolvedValue(plan());
    let finish: (v: { files: string[] }) => void = () => {};
    vi.spyOn(api, 'exportCommit').mockReturnValue(new Promise((r) => { finish = r; }));
    const onClose = open();
    await user.click(await screen.findByRole('button', { name: '저장' }));
    expect(screen.getByText('저장하는 중입니다')).toBeTruthy();
    const cancel = new Event('cancel', { cancelable: true });
    fireEvent(dialog(), cancel);
    expect(cancel.defaultPrevented).toBe(true);
    expect((screen.getByRole('button', { name: '닫기' }) as HTMLButtonElement).disabled).toBe(true);
    expect(onClose).not.toHaveBeenCalled();

    await act(async () => finish({ files: [`${OUT}\\a.png`] }));
    const later = new Event('cancel', { cancelable: true });
    fireEvent(dialog(), later);
    expect(later.defaultPrevented).toBe(false);
    act(() => dialog().close()); // 브라우저는 막지 않은 cancel 뒤에 닫는다
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('Editor save button', () => {
  const story = (blocks: Story['blocks']): Story => ({ version: 1, rev: 1, title: ACTIVITY, width: 1200, exports: [], blocks });

  function stub(s: Story) {
    vi.spyOn(api, 'assets').mockResolvedValue([]);
    vi.spyOn(api, 'story').mockResolvedValue(s);
    vi.spyOn(api, 'onRev').mockImplementation(() => () => {});
  }

  test('stays disabled while the story has no blocks', async () => {
    stub(story([]));
    render(<Editor activity={ACTIVITY} hasLogo={false} onBack={vi.fn()} onOpenSetup={vi.fn()} />);
    await screen.findByText('왼쪽에서 사진을 끌어다 놓거나, 여기를 눌러 글을 쓰세요.');
    expect((screen.getByRole('button', { name: '긴 이미지로 저장' }) as HTMLButtonElement).disabled).toBe(true);
  });

  test('opens the dialog and gives focus back when it closes', async () => {
    const user = userEvent.setup();
    stub(story([{ id: 't1', type: 'text', paragraphs: ['첫 문단'] }]));
    vi.spyOn(api, 'exportPrepare').mockResolvedValue(plan());
    render(<Editor activity={ACTIVITY} hasLogo={false} onBack={vi.fn()} onOpenSetup={vi.fn()} />);
    await screen.findByText('첫 문단');
    const button = screen.getByRole('button', { name: '긴 이미지로 저장' }) as HTMLButtonElement;
    await waitFor(() => expect(button.disabled).toBe(false));
    await user.click(button);
    expect(await screen.findByRole('dialog', { name: '긴 이미지로 저장' })).toBeTruthy();
    await screen.findByText('1200 × 8,400');
    await user.click(screen.getByRole('button', { name: '닫기' }));
    expect(document.querySelector('dialog')).toBeNull();
    expect(document.activeElement).toBe(button);
  });
  test('the preview draws the story at 300px wide', async () => {
    vi.spyOn(api, 'exportPrepare').mockResolvedValue(plan());
    open();
    const preview = screen.getByLabelText('저장될 모습');
    expect(within(preview).getByText('저장될 글')).toBeTruthy(); // 준비하는 동안에도 보인다
    const paper = preview.querySelector('.export-preview-paper') as HTMLElement;
    expect(paper.style.zoom).toBe('0.25');
    expect((paper.querySelector('.story') as HTMLElement).style.width).toBe('1200px');
    expect(paper.hasAttribute('inert')).toBe(true);
    await screen.findByText('1200 × 8,400');
  });

  test('경로 복사 writes the folder of the saved file to the clipboard', async () => {
    const user = userEvent.setup();
    const writeText = vi.fn(async (_text: string) => {});
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    vi.spyOn(api, 'exportPrepare').mockResolvedValue(plan());
    vi.spyOn(api, 'exportCommit').mockResolvedValue({ files: [`${OUT}\\${ACTIVITY}-1.png`, `${OUT}\\${ACTIVITY}-2.png`] });
    open();
    await user.click(await screen.findByRole('button', { name: '저장' }));
    await user.click(await screen.findByRole('button', { name: '경로 복사' }));
    expect(writeText).toHaveBeenCalledWith(OUT);
    expect(await screen.findByRole('button', { name: '복사했습니다' })).toBeTruthy();
    expect(folderOf('/home/club/_도구/out/a.png')).toBe('/home/club/_도구/out');
  });
});
