// @vitest-environment jsdom
import { StrictMode } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { blankSentence, findBlanks } from '../../src/core/placeholders';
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
  token: 't1', width: 1200, height: 8400, bytes: { png: Math.round(12.3 * MB), jpg: Math.round(2.1 * MB) }, missing: [], missingGifs: [],
  parts: [{ kind: 'image', height: 8400, blockIds: ['t1'] }], ...over,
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

  test('shows the placeholder notice and still lets you save', async () => {
    const user = userEvent.setup();
    const found = Array.from({ length: 7 }, (_, i) => ({ where: `${i + 1}번째 블록 글`, text: `✍ 안내 ${i + 1}` }));
    vi.spyOn(api, 'exportPrepare').mockResolvedValue(plan({ placeholders: found }));
    const commit = vi.spyOn(api, 'exportCommit').mockResolvedValue({ files: [`${OUT}\\a.png`], stale: [] });
    open();
    await screen.findByText('아직 채우지 않은 안내 7곳이 있습니다');
    const list = screen.getByRole('list', { name: '채우지 않은 안내' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(5);
    expect(within(list).getByText('1번째 블록 글: ✍ 안내 1')).toBeTruthy();
    expect(screen.getByText('외 2곳')).toBeTruthy();
    const save = screen.getByRole('button', { name: '저장' }) as HTMLButtonElement;
    expect(save.disabled).toBe(false);
    await user.click(save);
    expect(commit).toHaveBeenCalled();
  });

  test('저장 창: blankSentence와 자리 목록, 저장 단추는 켜져 있다', async () => {
    const user = userEvent.setup();
    const blanks: Story['blocks'] = [
      { id: 'b1', type: 'blank', want: 'photos', layout: 'circles', hint: '조 편성' },
      { id: 'b2', type: 'blank', want: 'photos', layout: 'grid3', hint: '' },
      { id: 'b3', type: 'blank', want: 'sequence', hint: '' },
      { id: 'b4', type: 'blank', want: 'sequence', hint: '마지막 홀' },
      ...['b5', 'b6', 'b7'].map((id) => ({ id, type: 'blank' as const, want: 'photos' as const, layout: 'row' as const, hint: '' })),
    ];
    const story: Story = { ...STORY, blocks: [STORY.blocks[0]!, ...blanks] };
    const found = findBlanks(story); // 서버의 준비 결과와 같은 것
    vi.spyOn(api, 'exportPrepare').mockResolvedValue(plan({ blanks: found, placeholders: [{ where: '1번째 블록 글', text: '✍ 글' }] }));
    const commit = vi.spyOn(api, 'exportCommit').mockResolvedValue({ files: [`${OUT}\\a.png`], stale: [] });
    render(<ExportDialog activity={ACTIVITY} story={story} ctx={CTX} onClose={vi.fn()} />);
    await screen.findByText(blankSentence(7));
    const list = screen.getByRole('list', { name: '채우지 않은 자리' });
    // 안내가 비었으면 배치 이름(사진 자리) 또는 "연속 컷"을 쓴다(설계 6.6)
    expect(within(list).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      '2번째 블록: 조 편성', '3번째 블록: 3열 격자', '4번째 블록: 연속 컷', '5번째 블록: 마지막 홀', '6번째 블록: 한 줄',
    ]);
    expect(screen.getByText('외 2곳')).toBeTruthy();
    // ✍ 안내 알림과 같은 자리에 함께 뜬다
    expect(screen.getByText('아직 채우지 않은 안내 1곳이 있습니다')).toBeTruthy();
    // 저장될 모습에는 빈 자리가 없다(저장할 때 빠진다)
    expect(document.querySelector('.export-preview .blank')).toBeNull();
    expect(document.querySelector('.export-preview .text-block')).not.toBeNull();
    const save = screen.getByRole('button', { name: '저장' }) as HTMLButtonElement;
    expect(save.disabled).toBe(false);
    await user.click(save);
    expect(commit).toHaveBeenCalled();
  });

  test('저장 창은 core가 준 자리 이름을 그대로 쓴다: 안내가 빈 자리는 배치 이름, 지금 화면의 문서와 상관없이', async () => {
    // 준비한 문서(서버)에는 빈 자리가 있지만 창이 받은 문서(화면)에는 없다: 창은 스스로 찾지 않고 준비 결과를 쓴다.
    const prepared: Story = {
      ...STORY,
      blocks: [STORY.blocks[0]!, { id: 'g', type: 'blank', want: 'photos', layout: 'grid3', hint: '' }, { id: 's', type: 'blank', want: 'sequence', hint: '' }],
    };
    vi.spyOn(api, 'exportPrepare').mockResolvedValue(plan({ blanks: findBlanks(prepared) }));
    open();
    await screen.findByText(blankSentence(2));
    const list = screen.getByRole('list', { name: '채우지 않은 자리' });
    expect(within(list).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['2번째 블록: 3열 격자', '3번째 블록: 연속 컷']);
  });

  test('shows no blank notice when there are none', async () => {
    vi.spyOn(api, 'exportPrepare').mockResolvedValue(plan({ blanks: [] }));
    open();
    await screen.findByRole('button', { name: '저장' });
    expect(screen.queryByText(/채우지 않은 자리/)).toBeNull();
  });

  test('shows no placeholder notice when there are none', async () => {
    vi.spyOn(api, 'exportPrepare').mockResolvedValue(plan({ placeholders: [] }));
    open();
    await screen.findByRole('button', { name: '저장' });
    expect(screen.queryByText(/아직 채우지 않은 안내/)).toBeNull();
  });

  test('photos the export could not read are named before the save button, and saving still works', async () => {
    const user = userEvent.setup();
    vi.spyOn(api, 'exportPrepare').mockResolvedValue(plan({ missing: ['사라진 사진.jpg', 'IMG_0002.jpg'] }));
    const commit = vi.spyOn(api, 'exportCommit').mockResolvedValue({ files: [`${OUT}\\a.png`], stale: [] });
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
    vi.spyOn(api, 'exportPrepare').mockResolvedValue(plan({ height: 70_000, parts: [{ kind: 'image', height: 70_000, blockIds: ['t1'] }] }));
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
    vi.spyOn(api, 'exportPrepare').mockResolvedValue(plan({ height: 65_535, parts: [{ kind: 'image', height: 65_535, blockIds: ['t1'] }] }));
    open();
    await user.click(await screen.findByRole('button', { name: /^JPG/ }));
    expect(screen.queryByText('JPG는 자동으로 여러 장으로 나뉩니다')).toBeNull();
  });

  test('commit shows saved paths', async () => {
    const user = userEvent.setup();
    vi.spyOn(api, 'exportPrepare').mockResolvedValue(plan());
    const files = [`${OUT}\\${ACTIVITY}.png`];
    const commit = vi.spyOn(api, 'exportCommit').mockResolvedValue({ files, stale: [] });
    open();
    await user.click(await screen.findByRole('button', { name: '저장' }));
    expect(commit).toHaveBeenCalledWith(ACTIVITY, 't1', { format: 'png', maxHeight: null });
    expect(await screen.findByText('저장했습니다')).toBeTruthy();
    const list = screen.getByRole('list', { name: '저장한 파일' });
    expect([...list.querySelectorAll('li')].map((li) => li.textContent)).toEqual(files);
    expect(screen.queryByRole('button', { name: '저장' })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: '닫기' }));
  });

  test('a prepare left over from a remount (StrictMode) neither undoes the save nor replaces the plan', async () => {
    // 개발 빌드의 StrictMode는 열 때 효과를 두 번 돌린다: 준비가 둘 나간다. 늦게 온 첫 준비가 저장한 화면을 되돌리면 안 된다.
    const user = userEvent.setup();
    const finishes: ((p: ExportPlan) => void)[] = [];
    const prepare = vi.spyOn(api, 'exportPrepare').mockImplementation(() => new Promise((r) => { finishes.push(r); }));
    const files = [`${OUT}\\${ACTIVITY}.png`];
    const commit = vi.spyOn(api, 'exportCommit').mockResolvedValue({ files, stale: [] });
    render(<StrictMode><ExportDialog activity={ACTIVITY} story={STORY} ctx={CTX} onClose={vi.fn()} /></StrictMode>);
    expect(prepare).toHaveBeenCalledTimes(2);
    await act(async () => finishes[1]!(plan({ token: 't2' })));
    await user.click(screen.getByRole('button', { name: '저장' }));
    expect(await screen.findByText('저장했습니다')).toBeTruthy();
    await act(async () => finishes[0]!(plan({ token: 't1', height: 100 })));
    expect(screen.getByText('저장했습니다')).toBeTruthy();
    expect([...screen.getByRole('list', { name: '저장한 파일' }).querySelectorAll('li')].map((li) => li.textContent)).toEqual(files);
    expect(screen.queryByRole('button', { name: '저장' })).toBeNull();
    expect(commit).toHaveBeenCalledTimes(1);
    expect(commit.mock.calls[0]![1]).toBe('t2');
  });

  test('after saving, the tool\'s earlier files still in the folder are named once, under the saved list', async () => {
    const user = userEvent.setup();
    vi.spyOn(api, 'exportPrepare').mockResolvedValue(plan());
    vi.spyOn(api, 'exportCommit').mockResolvedValue({ files: [`${OUT}\\${ACTIVITY}.png`], stale: [`${ACTIVITY}-1.png`, `${ACTIVITY}-2.gif`, `${ACTIVITY}-3.png`] });
    open();
    expect(screen.queryByText(/예전에 저장한 파일/)).toBeNull();
    await user.click(await screen.findByRole('button', { name: '저장' }));
    await screen.findByText('저장했습니다');
    const note = screen.getByText(`예전에 저장한 파일이 폴더에 남아 있습니다: ${ACTIVITY}-1.png, ${ACTIVITY}-2.gif, ${ACTIVITY}-3.png. 올릴 때 섞이지 않게 하세요.`);
    expect(note.classList.contains('export-notice')).toBe(true);
    const list = screen.getByRole('list', { name: '저장한 파일' });
    expect(list.compareDocumentPosition(note) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  test('more than five earlier files: the first five and how many more', async () => {
    const user = userEvent.setup();
    vi.spyOn(api, 'exportPrepare').mockResolvedValue(plan());
    const stale = ['a.png', 'b.png', 'c.png', 'd.png', 'e.png', 'f.png', 'g.png'];
    vi.spyOn(api, 'exportCommit').mockResolvedValue({ files: [`${OUT}\\${ACTIVITY}.png`], stale });
    open();
    await user.click(await screen.findByRole('button', { name: '저장' }));
    await screen.findByText('저장했습니다');
    expect(screen.getByText('예전에 저장한 파일이 폴더에 남아 있습니다: a.png, b.png, c.png, d.png, e.png 외 2개. 올릴 때 섞이지 않게 하세요.')).toBeTruthy();
  });

  test('no earlier-file sentence when nothing earlier is left', async () => {
    const user = userEvent.setup();
    vi.spyOn(api, 'exportPrepare').mockResolvedValue(plan());
    vi.spyOn(api, 'exportCommit').mockResolvedValue({ files: [`${OUT}\\${ACTIVITY}.png`], stale: [] });
    open();
    await user.click(await screen.findByRole('button', { name: '저장' }));
    await screen.findByText('저장했습니다');
    expect(screen.queryByText(/예전에 저장한 파일/)).toBeNull();
  });

  test('split saves jpg pages with the chosen maximum height', async () => {
    const user = userEvent.setup();
    vi.spyOn(api, 'exportPrepare').mockResolvedValue(plan({ height: 23_000 }));
    const files = [1, 2, 3].map((n) => `${OUT}\\${ACTIVITY}-${n}.jpg`);
    const commit = vi.spyOn(api, 'exportCommit').mockResolvedValue({ files, stale: [] });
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
      .mockResolvedValueOnce({ files: [`${OUT}\\a.png`], stale: [] });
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

  test('a commit the server refuses before writing (503 locked history, 409 folder in its place) shows its sentence and can be saved again', async () => {
    const user = userEvent.setup();
    vi.spyOn(api, 'exportPrepare').mockResolvedValue(plan());
    const commit = vi.spyOn(api, 'exportCommit')
      .mockRejectedValueOnce(new ApiError(503, '작업 기록을 읽지 못했습니다. 잠시 뒤 다시 시도하세요.'))
      .mockRejectedValueOnce(new ApiError(409, '작업 기록 파일(등록\\_도구\\story.history.json) 자리에 폴더가 있어 기록을 쓸 수 없습니다. 그 폴더를 옮기거나 지운 뒤 다시 시도하세요.'));
    open();
    await user.click(await screen.findByRole('button', { name: '저장' }));
    expect((await screen.findByRole('alert')).textContent).toBe('작업 기록을 읽지 못했습니다. 잠시 뒤 다시 시도하세요.');
    await user.click(screen.getByRole('button', { name: '저장' }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('작업 기록 파일(등록\\_도구\\story.history.json) 자리에 폴더가 있어 기록을 쓸 수 없습니다. 그 폴더를 옮기거나 지운 뒤 다시 시도하세요.'));
    expect(commit).toHaveBeenCalledTimes(2);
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
    let finish: (v: { files: string[]; stale: string[] }) => void = () => {};
    vi.spyOn(api, 'exportCommit').mockReturnValue(new Promise((r) => { finish = r; }));
    const onClose = open();
    await user.click(await screen.findByRole('button', { name: '저장' }));
    expect(screen.getByText('저장하는 중입니다')).toBeTruthy();
    const cancel = new Event('cancel', { cancelable: true });
    fireEvent(dialog(), cancel);
    expect(cancel.defaultPrevented).toBe(true);
    expect((screen.getByRole('button', { name: '닫기' }) as HTMLButtonElement).disabled).toBe(true);
    expect(onClose).not.toHaveBeenCalled();

    await act(async () => finish({ files: [`${OUT}\\a.png`], stale: [] }));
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
    vi.spyOn(api, 'onEvents').mockImplementation(() => () => {});
  }

  test('stays disabled while the story has no blocks', async () => {
    stub(story([]));
    render(<Editor activity={ACTIVITY} onBack={vi.fn()} onOpenSetup={vi.fn()} />);
    await screen.findByText('왼쪽에서 사진을 끌어다 놓거나, 여기를 눌러 글을 쓰세요.');
    expect((screen.getByRole('button', { name: '긴 이미지로 저장' }) as HTMLButtonElement).disabled).toBe(true);
  });

  test('opens the dialog and gives focus back when it closes', async () => {
    const user = userEvent.setup();
    stub(story([{ id: 't1', type: 'text', paragraphs: ['첫 문단'] }]));
    vi.spyOn(api, 'exportPrepare').mockResolvedValue(plan());
    render(<Editor activity={ACTIVITY} onBack={vi.fn()} onOpenSetup={vi.fn()} />);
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
    vi.spyOn(api, 'exportCommit').mockResolvedValue({ files: [`${OUT}\\${ACTIVITY}-1.png`, `${OUT}\\${ACTIVITY}-2.png`], stale: [] });
    open();
    await user.click(await screen.findByRole('button', { name: '저장' }));
    await user.click(await screen.findByRole('button', { name: '경로 복사' }));
    expect(writeText).toHaveBeenCalledWith(OUT);
    expect(await screen.findByRole('button', { name: '복사했습니다' })).toBeTruthy();
    expect(folderOf('/home/club/_도구/out/a.png')).toBe('/home/club/_도구/out');
  });
});

describe('ExportDialog with gifs', () => {
  const gif = {
    id: 'g1', type: 'gif' as const, video: { root: 'activity' as const, path: '스윙.mp4' }, from: 20, to: 49, speed: 1 as const,
    src: { root: 'activity' as const, path: '등록/_도구/움짤/스윙-abc123-f00020-00049-x1.gif' }, width: 360, height: 640, bytes: Math.round(3.2 * MB),
  };
  const GIF_STORY: Story = { ...STORY, blocks: [{ id: 't1', type: 'text', paragraphs: ['위 글'] }, gif, { id: 't2', type: 'text', paragraphs: ['아래 글'] }] };
  const listed: RenderCtx = {
    ...CTX,
    assets: new Map([[`activity:${gif.src.path}`, { ref: gif.src, aliases: [], kind: 'gif' as const, name: 'g.gif', bytes: gif.bytes, width: 360, height: 640, takenAt: null, topLuma: null }]]),
    gifUrl: () => '/g.gif',
  };
  const threeParts = plan({
    height: 1700,
    parts: [
      { kind: 'image', height: 1000, blockIds: ['t1'] },
      { kind: 'gif', blockId: 'g1', width: 360, height: 640, bytes: Math.round(3.2 * MB) },
      { kind: 'image', height: 700, blockIds: ['t2'] },
    ],
  });
  const openGif = (ctx: RenderCtx = listed) => render(<ExportDialog activity={ACTIVITY} story={GIF_STORY} ctx={ctx} onClose={vi.fn()} />);
  const rows = (name: string) => [...screen.getByRole('list', { name }).querySelectorAll('li')].map((li) =>
    [...li.querySelectorAll('span')].map((x) => x.textContent));

  test('the save dialog lists the files in upload order under 이 순서대로 올리세요', async () => {
    const user = userEvent.setup();
    vi.spyOn(api, 'exportPrepare').mockResolvedValue(threeParts);
    const files = [`${OUT}\\${ACTIVITY}-1.png`, `${OUT}\\${ACTIVITY}-2.gif`, `${OUT}\\${ACTIVITY}-3.png`];
    vi.spyOn(api, 'exportCommit').mockResolvedValue({ files, stale: [] });
    openGif();
    expect(screen.getByRole('dialog', { name: '파일 3개로 저장' })).toBeTruthy();
    // 미리 보기는 화면과 같은 조각 모양이다
    expect(document.querySelector('.export-preview-paper')!.classList.contains('pieces')).toBe(true);
    // 저장하기 전: 서버가 알려 준 조각마다 크기
    await screen.findByRole('list', { name: '저장할 파일' });
    expect(rows('저장할 파일')).toEqual([['1', '이미지', '1200 × 1,000'], ['2', '움짤', '360 × 640, 3.2MB'], ['3', '이미지', '1200 × 700']]);
    await user.click(screen.getByRole('button', { name: '저장' }));
    await screen.findByText('저장했습니다');
    const order = screen.getByText('이 순서대로 올리세요');
    const list = screen.getByRole('list', { name: '저장한 파일' });
    expect(order.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // 폴더는 한 번, 줄마다 파일 이름
    expect(document.querySelector('.export-folder')!.textContent).toBe(OUT);
    expect(rows('저장한 파일')).toEqual([['1', '이미지', `${ACTIVITY}-1.png`], ['2', '움짤', `${ACTIVITY}-2.gif`], ['3', '이미지', `${ACTIVITY}-3.png`]]);
    expect(screen.queryByText(/화면의 조각은/)).toBeNull(); // 화면과 같은 수
    expect(screen.queryByText(/예전에 저장한 파일/)).toBeNull();
  });

  test('the JPG notice looks at each image file, not at all images together', async () => {
    const user = userEvent.setup();
    const tallParts = (a: number, b: number) => plan({
      height: a + b,
      parts: [
        { kind: 'image', height: a, blockIds: ['t1'] },
        { kind: 'gif', blockId: 'g1', width: 360, height: 640, bytes: Math.round(3.2 * MB) },
        { kind: 'image', height: b, blockIds: ['t2'] },
      ],
    });
    vi.spyOn(api, 'exportPrepare').mockResolvedValue(tallParts(40_000, 40_000));
    openGif();
    await user.click(await screen.findByRole('button', { name: /^JPG/ }));
    expect(screen.queryByText('JPG는 자동으로 여러 장으로 나뉩니다')).toBeNull(); // 합은 80,000이지만 파일마다 65,535 아래
    cleanup();
    vi.spyOn(api, 'exportPrepare').mockResolvedValue(tallParts(1_000, 70_000));
    openGif();
    await user.click(await screen.findByRole('button', { name: /^JPG/ }));
    expect(screen.getByText('JPG는 자동으로 여러 장으로 나뉩니다')).toBeTruthy();
  });

  test('a gif save names the single image saved earlier that is still in the folder', async () => {
    const user = userEvent.setup();
    vi.spyOn(api, 'exportPrepare').mockResolvedValue(threeParts);
    const files = [`${OUT}\\${ACTIVITY}-1.png`, `${OUT}\\${ACTIVITY}-2.gif`, `${OUT}\\${ACTIVITY}-3.png`];
    vi.spyOn(api, 'exportCommit').mockResolvedValue({ files, stale: [`${ACTIVITY}.png`] });
    openGif();
    await user.click(await screen.findByRole('button', { name: '저장' }));
    await screen.findByText('저장했습니다');
    const note = screen.getByText(`예전에 저장한 파일이 폴더에 남아 있습니다: ${ACTIVITY}.png. 올릴 때 섞이지 않게 하세요.`);
    expect(screen.getByRole('list', { name: '저장한 파일' }).compareDocumentPosition(note) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  test('a gif the export could not read is called 움짤, and the dialog says why there are fewer files', async () => {
    vi.spyOn(api, 'exportPrepare').mockResolvedValue(plan({
      missingGifs: ['스윙-abc123-f00020-00049-x1.gif'],
      parts: [{ kind: 'image', height: 1000, blockIds: ['t1'] }, { kind: 'image', height: 700, blockIds: ['t2'] }],
    }));
    openGif(); // 화면은 아직 파일이 있다고 알고 있다(조각 셋)
    expect(await screen.findByText('움짤 1개를 읽지 못했습니다')).toBeTruthy();
    expect([...screen.getByRole('list', { name: '읽지 못한 움짤' }).querySelectorAll('li')].map((li) => li.textContent)).toEqual(['스윙-abc123-f00020-00049-x1.gif']);
    expect(screen.queryByText(/사진 \d+장을 읽지 못했습니다/)).toBeNull();
    expect(screen.getByText('화면의 조각은 3개이지만 파일은 2개입니다. 읽지 못한 움짤은 저장하지 않습니다.')).toBeTruthy();
    expect(rows('저장할 파일')).toEqual([['1', '이미지', '1200 × 1,000'], ['2', '이미지', '1200 × 700']]);
  });

  test('once the plan is known, the title and the preview follow the files the export will write', async () => {
    const user = userEvent.setup();
    vi.spyOn(api, 'exportPrepare').mockResolvedValue(plan({
      missingGifs: ['스윙-abc123-f00020-00049-x1.gif'],
      parts: [{ kind: 'image', height: 1000, blockIds: ['t1'] }, { kind: 'image', height: 700, blockIds: ['t2'] }],
    }));
    const files = [`${OUT}\\${ACTIVITY}-1.png`, `${OUT}\\${ACTIVITY}-2.png`];
    vi.spyOn(api, 'exportCommit').mockResolvedValue({ files, stale: [] });
    openGif();
    // 준비 전에는 화면의 수
    expect(screen.getByRole('dialog', { name: '파일 3개로 저장' })).toBeTruthy();
    await screen.findByRole('list', { name: '저장할 파일' });
    expect(screen.getByRole('dialog', { name: '파일 2개로 저장' })).toBeTruthy();
    expect(screen.queryByText(/파일 3개/)).toBeNull();
    // 미리 보기: 읽지 못한 움짤은 저장될 파일처럼 보이지 않는다(찾을 수 없는 자리로 그린다)
    const previewGif = document.querySelector('.export-preview-paper section[data-block-id="g1"]')!;
    expect(previewGif.querySelector('img')).toBeNull();
    expect(previewGif.querySelector('figure.missing')).not.toBeNull();
    await user.click(screen.getByRole('button', { name: '저장' }));
    await screen.findByText('저장했습니다');
    expect(screen.getByRole('dialog', { name: '파일 2개로 저장' })).toBeTruthy();
    expect(screen.queryByText(/파일 3개/)).toBeNull();
    expect(rows('저장한 파일').map((r) => r.slice(0, 2))).toEqual([['1', '이미지'], ['2', '이미지']]);
  });

  test('a height limit that makes more files than pieces is explained after saving', async () => {
    const user = userEvent.setup();
    vi.spyOn(api, 'exportPrepare').mockResolvedValue(threeParts);
    const files = [1, 2, 3, 4].map((n) => `${OUT}\\${ACTIVITY}-${n}.${n === 3 ? 'gif' : 'png'}`);
    vi.spyOn(api, 'exportCommit').mockResolvedValue({ files, stale: [] });
    openGif();
    await user.click(await screen.findByRole('checkbox', { name: '여러 장으로 나누기' }));
    expect(screen.getByText('최대 세로 길이를 넘는 이미지는 여러 파일로 나뉘고, 번호는 올릴 순서대로 이어집니다.')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: '저장' }));
    await screen.findByText('저장했습니다');
    expect(screen.getByText('화면의 조각은 3개이지만 파일 4개를 저장했습니다. 최대 세로 길이를 넘는 이미지를 나누었습니다.')).toBeTruthy();
    expect(rows('저장한 파일').map((r) => r.slice(0, 2))).toEqual([['1', '이미지'], ['2', '이미지'], ['3', '움짤'], ['4', '이미지']]);
  });
});
