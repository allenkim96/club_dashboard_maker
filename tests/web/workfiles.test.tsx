// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { Story } from '../../src/core/types';
import { Editor } from '../../src/web/App';
import { api, ApiError, type WorkCheck, type WorkFileList } from '../../src/web/api';
import { defaultWorkName, WorkExportDialog, WorkFileMenu, WorkImportDialog } from '../../src/web/WorkFiles';

const ACTIVITY = '20260524 베르힐 영종 CC';
const DIR = 'D:\\동호회\\20260524 베르힐 영종 CC\\등록\\작업 파일';
const NOW = new Date(2026, 11, 12, 14, 20, 0);
const iso = (d: number, h: number, m: number) => new Date(2026, 11, d, h, m).toISOString();

const LIST: WorkFileList = {
  dir: DIR,
  files: [
    { name: '20260524 베르힐 영종 CC 작업 2026-12-12 1420', savedAt: iso(12, 14, 20), activity: ACTIVITY, blocks: 12, photos: 34 },
    { name: '1차 정리', savedAt: iso(11, 21, 40), activity: ACTIVITY, blocks: 6, photos: 15 },
  ],
};
const CHECK: WorkCheck = { activity: ACTIVITY, savedAt: iso(11, 21, 40), blocks: 6, photos: 15, sameActivity: true, missing: 0 };
const story = (rev: number, text: string): Story => ({
  version: 1, rev, title: ACTIVITY, width: 1200, exports: [], blocks: [{ id: 't1', type: 'text', paragraphs: [text] }],
});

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

test('the default name is the activity, 작업, then the date and time', () => {
  expect(defaultWorkName(ACTIVITY, NOW)).toBe('20260524 베르힐 영종 CC 작업 2026-12-12 1420');
});

describe('WorkFileMenu', () => {
  test('opens a menu with the two actions; Escape closes it', async () => {
    const onExport = vi.fn();
    const onImport = vi.fn();
    render(<WorkFileMenu disabled={false} onExport={onExport} onImport={onImport} onSaveTemplate={vi.fn()} />);
    const button = screen.getByRole('button', { name: '작업 파일' });
    await userEvent.click(button);
    const menu = screen.getByRole('menu', { name: '작업 파일' });
    expect(within(menu).getAllByRole('menuitem').map((m) => m.textContent)).toEqual(['작업 파일로 내보내기…', '작업 파일 불러오기…', '틀로 저장…']);
    expect(document.activeElement).toBe(within(menu).getAllByRole('menuitem')[0]);
    await userEvent.keyboard('{ArrowDown}{Enter}');
    expect(onImport).toHaveBeenCalled();
    expect(screen.queryByRole('menu')).toBeNull();
    await userEvent.click(button);
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(button);
    expect(onExport).not.toHaveBeenCalled();
  });
});

describe('WorkExportDialog', () => {
  const open = () => {
    const onClose = vi.fn();
    render(<WorkExportDialog activity={ACTIVITY} onClose={onClose} now={() => NOW} />);
    return onClose;
  };

  test('saves under the default name into the activity folder, then shows where', async () => {
    vi.spyOn(api, 'workFiles').mockResolvedValue(LIST);
    const save = vi.spyOn(api, 'exportWork').mockResolvedValue({ path: `${DIR}\\20260524 베르힐 영종 CC 작업 2026-12-12 1420.cpm.json` });
    open();
    expect(screen.getByRole('heading', { name: '작업 파일로 내보내기' })).toBeTruthy();
    const name = screen.getByRole('textbox', { name: '이름' }) as HTMLInputElement;
    expect(name.value).toBe('20260524 베르힐 영종 CC 작업 2026-12-12 1420');
    expect(await screen.findByText(DIR)).toBeTruthy();
    expect(screen.getByText('.cpm.json')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: '내보내기' }));
    expect(save).toHaveBeenCalledWith(ACTIVITY, '20260524 베르힐 영종 CC 작업 2026-12-12 1420', false);
    expect(await screen.findByText('저장했습니다')).toBeTruthy();
    expect(screen.getByText(`${DIR}\\20260524 베르힐 영종 CC 작업 2026-12-12 1420.cpm.json`)).toBeTruthy();
    expect(screen.getByRole('button', { name: '경로 복사' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '내보내기' })).toBeNull();
  });

  test('a name already there asks to overwrite; changing the name drops the question', async () => {
    vi.spyOn(api, 'workFiles').mockResolvedValue(LIST);
    const save = vi.spyOn(api, 'exportWork')
      .mockRejectedValueOnce(new ApiError(409, '같은 이름의 작업 파일이 있습니다'))
      .mockRejectedValueOnce(new ApiError(409, '같은 이름의 작업 파일이 있습니다'))
      .mockResolvedValueOnce({ path: `${DIR}\\1차 정리.cpm.json` });
    open();
    const name = screen.getByRole('textbox', { name: '이름' });
    await userEvent.clear(name);
    await userEvent.type(name, '1차 정리');
    await userEvent.click(screen.getByRole('button', { name: '내보내기' }));
    expect(await screen.findByText('같은 이름의 작업 파일이 있습니다.')).toBeTruthy();
    await userEvent.type(name, '2');
    expect(screen.queryByRole('button', { name: '덮어쓰기' })).toBeNull();
    await userEvent.type(name, '{Backspace}');
    await userEvent.click(screen.getByRole('button', { name: '내보내기' }));
    await userEvent.click(await screen.findByRole('button', { name: '덮어쓰기' }));
    expect(save).toHaveBeenLastCalledWith(ACTIVITY, '1차 정리', true);
    expect(await screen.findByText('저장했습니다')).toBeTruthy();
  });

  test('when overwriting is refused (another kind of file has the name), the sentence is shown and not asked again', async () => {
    vi.spyOn(api, 'workFiles').mockResolvedValue(LIST);
    const refused = '같은 이름의 다른 파일이 있어 덮어쓰지 않았습니다. 다른 이름을 적어 주세요';
    const save = vi.spyOn(api, 'exportWork')
      .mockRejectedValueOnce(new ApiError(409, '같은 이름의 작업 파일이 있습니다'))
      .mockRejectedValueOnce(new ApiError(409, refused));
    open();
    await userEvent.click(screen.getByRole('button', { name: '내보내기' }));
    await userEvent.click(await screen.findByRole('button', { name: '덮어쓰기' }));
    expect(save).toHaveBeenLastCalledWith(ACTIVITY, '20260524 베르힐 영종 CC 작업 2026-12-12 1420', true);
    expect((await screen.findByRole('alert')).textContent).toBe(refused);
    expect(screen.queryByRole('button', { name: '덮어쓰기' })).toBeNull();
    expect(screen.queryByText('같은 이름의 작업 파일이 있습니다.')).toBeNull();
  });

  test('the saved sentence shows the name the server actually used', async () => {
    vi.spyOn(api, 'workFiles').mockResolvedValue(LIST);
    vi.spyOn(api, 'exportWork').mockResolvedValue({ path: `${DIR}\\정리_1.cpm.json` });
    open();
    const name = screen.getByRole('textbox', { name: '이름' });
    await userEvent.clear(name);
    await userEvent.type(name, '정리:1');
    await userEvent.click(screen.getByRole('button', { name: '내보내기' }));
    expect(await screen.findByText(`${DIR}\\정리_1.cpm.json`)).toBeTruthy();
  });

  test('an empty name cannot be saved; a server error is said in the dialog', async () => {
    vi.spyOn(api, 'workFiles').mockRejectedValue(new Error('x'));
    vi.spyOn(api, 'exportWork').mockRejectedValue(new ApiError(500, '파일을 쓰지 못했습니다'));
    open();
    expect(screen.getByText('등록\\작업 파일')).toBeTruthy(); // 폴더 경로를 모르면 활동 폴더 안의 자리만
    const name = screen.getByRole('textbox', { name: '이름' });
    await userEvent.clear(name);
    expect((screen.getByRole('button', { name: '내보내기' }) as HTMLButtonElement).disabled).toBe(true);
    await userEvent.type(name, '정리');
    await userEvent.click(screen.getByRole('button', { name: '내보내기' }));
    expect((await screen.findByRole('alert')).textContent).toBe('파일을 쓰지 못했습니다. 다시 해 보세요');
  });
});

describe('WorkImportDialog', () => {
  const open = () => {
    const onLoaded = vi.fn();
    const onClose = vi.fn();
    render(<WorkImportDialog activity={ACTIVITY} onLoaded={onLoaded} onClose={onClose} />);
    return { onLoaded, onClose };
  };

  test('lists the activity folder, checks the picked file, then loads it', async () => {
    vi.spyOn(api, 'workFiles').mockResolvedValue(LIST);
    const check = vi.spyOn(api, 'checkWork').mockResolvedValue(CHECK);
    const load = vi.spyOn(api, 'loadWork').mockResolvedValue(story(9, '불러온 글'));
    const { onLoaded } = open();
    const radios = await screen.findAllByRole('radio');
    expect(radios.map((r) => r.closest('label')!.querySelector('.work-name')!.textContent)).toEqual([
      '20260524 베르힐 영종 CC 작업 2026-12-12 1420', '1차 정리',
    ]);
    expect((screen.getByRole('button', { name: '불러오기' }) as HTMLButtonElement).disabled).toBe(true);
    await userEvent.click(screen.getByRole('radio', { name: /^1차 정리/ }));
    expect(check).toHaveBeenCalledWith(ACTIVITY, { name: '1차 정리' });
    expect(await screen.findByText('지금 작업은 버전 기록에 남고, 불러온 뒤 Ctrl+Z로 돌아올 수 있습니다.')).toBeTruthy();
    expect(screen.queryByText(/다른 활동/)).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: '불러오기' }));
    expect(load).toHaveBeenCalledWith(ACTIVITY, { name: '1차 정리' });
    await waitFor(() => expect(onLoaded).toHaveBeenCalledWith(story(9, '불러온 글')));
  });

  test('warns about a file from another activity and about photos this folder lacks', async () => {
    vi.spyOn(api, 'workFiles').mockResolvedValue(LIST);
    vi.spyOn(api, 'checkWork').mockResolvedValue({ ...CHECK, activity: '20260510 스카이72', sameActivity: false, missing: 3 });
    open();
    await userEvent.click(await screen.findByRole('radio', { name: /^1차 정리/ }));
    expect(await screen.findByText('다른 활동(20260510 스카이72)에서 만든 파일입니다.')).toBeTruthy();
    expect(screen.getByText('이 폴더에 없는 사진·영상 3개는 회색 칸으로 남습니다.')).toBeTruthy();
  });

  test('an empty folder says where else to look; a file from elsewhere is read and sent as text', async () => {
    vi.spyOn(api, 'workFiles').mockResolvedValue({ dir: DIR, files: [] });
    const check = vi.spyOn(api, 'checkWork').mockResolvedValue(CHECK);
    const load = vi.spyOn(api, 'loadWork').mockResolvedValue(story(9, '불러온 글'));
    open();
    expect(await screen.findByText('이 활동의 작업 파일 폴더가 비어 있습니다. 다른 곳에 둔 파일은 아래 단추로 고르세요.')).toBeTruthy();
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    const file = new File(['{"kind":"club-post-maker/work"}'], '백업.cpm.json', { type: 'application/json' });
    fireEvent.change(input, { target: { files: [file] } });
    await waitFor(() => expect(check).toHaveBeenCalledWith(ACTIVITY, { content: '{"kind":"club-post-maker/work"}' }));
    expect(screen.getByText('백업.cpm.json')).toBeTruthy();
    await userEvent.click(await screen.findByRole('button', { name: '불러오기' }));
    expect(load).toHaveBeenCalledWith(ACTIVITY, { content: '{"kind":"club-post-maker/work"}' });
  });

  test('a file the server refuses says why and cannot be loaded', async () => {
    vi.spyOn(api, 'workFiles').mockResolvedValue(LIST);
    vi.spyOn(api, 'checkWork').mockRejectedValue(new ApiError(400, '작업 파일이 아닙니다'));
    open();
    await userEvent.click(await screen.findByRole('radio', { name: /^1차 정리/ }));
    expect((await screen.findByRole('alert')).textContent).toBe('작업 파일이 아닙니다. 다른 파일을 골라 보세요');
    expect((screen.getByRole('button', { name: '불러오기' }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('WorkImportDialog refusals that already say what to do', () => {
  test('a load refused because a folder sits where the history file goes shows that sentence once', async () => {
    const folder = '작업 기록 파일(등록\\_도구\\story.history.json) 자리에 폴더가 있어 기록을 쓸 수 없습니다. 그 폴더를 옮기거나 지운 뒤 다시 시도하세요.';
    vi.spyOn(api, 'workFiles').mockResolvedValue(LIST);
    vi.spyOn(api, 'checkWork').mockResolvedValue(CHECK);
    vi.spyOn(api, 'loadWork').mockRejectedValue(new ApiError(409, folder));
    render(<WorkImportDialog activity={ACTIVITY} onLoaded={vi.fn()} onClose={vi.fn()} />);
    await userEvent.click(await screen.findByRole('radio', { name: /^1차 정리/ }));
    await userEvent.click(await screen.findByRole('button', { name: '불러오기' }));
    expect((await screen.findByRole('alert')).textContent).toBe(folder);
  });
});

describe('Editor and the 작업 파일', () => {
  test('loading a work file replaces the document and says how to take it back', async () => {
    vi.spyOn(api, 'assets').mockResolvedValue([]);
    vi.spyOn(api, 'story').mockResolvedValue(story(1, '지금 글'));
    vi.spyOn(api, 'onEvents').mockImplementation(() => () => {});
    vi.spyOn(api, 'history').mockResolvedValue({ undo: [], redo: [] });
    vi.spyOn(api, 'workFiles').mockResolvedValue(LIST);
    vi.spyOn(api, 'checkWork').mockResolvedValue(CHECK);
    vi.spyOn(api, 'loadWork').mockResolvedValue(story(9, '불러온 글'));
    render(<Editor activity={ACTIVITY} onBack={vi.fn()} onOpenSetup={vi.fn()} />);
    await waitFor(() => expect(screen.getByText('지금 글')).toBeTruthy());
    await userEvent.click(screen.getByRole('button', { name: '작업 파일' }));
    await userEvent.click(screen.getByRole('menuitem', { name: '작업 파일 불러오기…' }));
    await userEvent.click(await screen.findByRole('radio', { name: /^1차 정리/ }));
    await userEvent.click(await screen.findByRole('button', { name: '불러오기' }));
    await waitFor(() => expect(screen.getByText('불러온 글')).toBeTruthy());
    expect(document.querySelector('dialog')).toBeNull();
    expect(screen.getByText('작업 파일을 불러왔습니다. Ctrl+Z로 취소할 수 있습니다.')).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: '작업 파일' }));
  });

  test('틀로 저장…이 창을 열고, 저장하면 알림을 띄우고 초점을 돌린다', async () => {
    vi.spyOn(api, 'assets').mockResolvedValue([]);
    vi.spyOn(api, 'story').mockResolvedValue(story(1, '지금 글'));
    vi.spyOn(api, 'onEvents').mockImplementation(() => () => {});
    vi.spyOn(api, 'history').mockResolvedValue({ undo: [], redo: [] });
    const save = vi.spyOn(api, 'saveTemplate').mockResolvedValue({ id: 'abcdefghij12', name: '봄', builtIn: false, outline: '' });
    render(<Editor activity={ACTIVITY} onBack={vi.fn()} onOpenSetup={vi.fn()} />);
    await waitFor(() => expect(screen.getByText('지금 글')).toBeTruthy());
    await userEvent.click(screen.getByRole('button', { name: '작업 파일' }));
    await userEvent.click(screen.getByRole('menuitem', { name: '틀로 저장…' }));
    expect(screen.getByRole('dialog', { name: '틀로 저장' })).toBeTruthy();
    await userEvent.type(screen.getByLabelText('틀 이름'), '봄');
    await userEvent.click(screen.getByRole('button', { name: '저장' }));
    await waitFor(() => expect(screen.getByText('틀로 저장했습니다: 봄')).toBeTruthy());
    expect(save).toHaveBeenCalledWith(ACTIVITY, { name: '봄', keepText: false });
    expect(document.activeElement).toBe(screen.getByRole('button', { name: '작업 파일' }));
  });
});
