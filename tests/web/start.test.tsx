// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { App, NOT_ON_LIST } from '../../src/web/App';
import { api, ApiError, type DirListing, type Folder } from '../../src/web/api';
import { pathCrumbs } from '../../src/web/FolderBrowser';
import { holdsRecent, parentPath, splitActivityName, Start } from '../../src/web/Start';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.location.hash = '';
});

const CLUB = 'G:\\내 드라이브\\300야드 동호회';
const folder = (over: Partial<Folder>): Folder => ({
  id: 'a1', name: '20260524 베르힐 영종 CC', path: `${CLUB}\\20260524 베르힐 영종 CC`, openedAt: 2, exists: true, hasStory: true, ...over,
});
const BERHILL = folder({});
const SKY = folder({ id: 'b2', name: '20260412 스카이72', path: `${CLUB}\\20260412 스카이72`, openedAt: 1, hasStory: false });
const GONE = folder({ id: 'c3', name: '연습 모임', path: 'D:\\사진\\연습 모임', openedAt: 0, exists: false, hasStory: false });

/** 둘러보기: 경로마다 하위 폴더 하나씩. 빈 경로는 드라이브 목록. */
function stubDirs() {
  return vi.spyOn(api, 'dirs').mockImplementation(async (p): Promise<DirListing> =>
    p === '' ? { path: '', parent: null, dirs: ['C:\\', 'G:\\'] } : { path: p, parent: parentPath(p), dirs: ['20261212 송년회'] });
}

const recentRows = () => within(screen.getByRole('list', { name: '최근 연 폴더' })).getAllByRole('listitem');

describe('splitting names and paths', () => {
  test('splitActivityName reads the date in front of the folder name', () => {
    expect(splitActivityName('20260524 베르힐 영종 CC')).toEqual({ date: '2026. 5. 24.', place: '베르힐 영종 CC' });
    expect(splitActivityName('20261203_송년회')).toEqual({ date: '2026. 12. 3.', place: '송년회' });
    expect(splitActivityName('연습 모임')).toEqual({ date: null, place: '연습 모임' });
    expect(splitActivityName('20260524')).toEqual({ date: '2026. 5. 24.', place: '20260524' });
  });

  test('pathCrumbs splits a path into openable parts', () => {
    expect(pathCrumbs('C:\\내 드라이브\\300야드 동호회')).toEqual([
      { label: 'C:', path: 'C:\\' },
      { label: '내 드라이브', path: 'C:\\내 드라이브' },
      { label: '300야드 동호회', path: 'C:\\내 드라이브\\300야드 동호회' },
    ]);
    expect(pathCrumbs('G:\\')).toEqual([{ label: 'G:', path: 'G:\\' }]);
    expect(pathCrumbs('/home/club')).toEqual([{ label: '/', path: '/' }, { label: 'home', path: '/home' }, { label: 'club', path: '/home/club' }]);
  });

  test('holdsRecent: the folder shown contains a folder opened before', () => {
    expect(holdsRecent(CLUB, [BERHILL])).toBe(true);
    expect(holdsRecent('g:\\내 드라이브\\300야드 동호회\\', [BERHILL])).toBe(true);
    expect(holdsRecent(BERHILL.path, [BERHILL])).toBe(false);
    expect(holdsRecent('G:\\내 드라이브', [BERHILL])).toBe(false);
  });

  test('parentPath is the folder the folder sits in', () => {
    expect(parentPath(`${CLUB}\\20260524 베르힐 영종 CC`)).toBe(CLUB);
    expect(parentPath(`${CLUB}\\`)).toBe('G:\\내 드라이브');
    expect(parentPath('G:\\사진')).toBe('G:\\');
    expect(parentPath('G:\\')).toBe('');
    expect(parentPath('/home/club')).toBe('/home');
  });
});

describe('Start', () => {
  test('recent folders show the name, where it is and its state, newest first', async () => {
    stubDirs();
    vi.spyOn(api, 'folders').mockResolvedValue([BERHILL, SKY, GONE]);
    render(<Start onOpened={vi.fn()} onOpenSettings={vi.fn()} />);
    await waitFor(() => expect(recentRows()).toHaveLength(3));
    const opens = recentRows().map((li) => within(li).getAllByRole('button')[0]!);
    expect(opens.map((b) => b.getAttribute('aria-label'))).toEqual([
      `2026. 5. 24. 베르힐 영종 CC, 만드는 중, ${CLUB}`,
      `2026. 4. 12. 스카이72, 아직 시작 안 함, ${CLUB}`,
      '연습 모임, 찾을 수 없음, D:\\사진',
    ]);
    expect(within(recentRows()[0]!).getByText('베르힐 영종 CC')).toBeTruthy();
    expect(within(recentRows()[0]!).getByText(CLUB)).toBeTruthy();
    expect(opens[0]!.getAttribute('title')).toBe(BERHILL.path);
  });

  test('clicking a recent folder opens it again (it moves to the top on the server)', async () => {
    const user = userEvent.setup();
    stubDirs();
    vi.spyOn(api, 'folders').mockResolvedValue([BERHILL, SKY]);
    const open = vi.spyOn(api, 'openFolder').mockResolvedValue({ ...SKY, openedAt: 9 });
    const onOpened = vi.fn();
    render(<Start onOpened={onOpened} onOpenSettings={vi.fn()} />);
    await user.click(await screen.findByRole('button', { name: /스카이72, 아직 시작 안 함/ }));
    expect(open).toHaveBeenCalledWith(SKY.path);
    expect(onOpened).toHaveBeenCalledWith({ ...SKY, openedAt: 9 });
  });

  test('a folder that is gone is dimmed and cannot be opened, but can be taken off the list', async () => {
    const user = userEvent.setup();
    stubDirs();
    vi.spyOn(api, 'folders').mockResolvedValue([BERHILL, GONE]);
    const forget = vi.spyOn(api, 'forgetFolder').mockResolvedValue();
    render(<Start onOpened={vi.fn()} onOpenSettings={vi.fn()} />);
    const goneOpen = await screen.findByRole('button', { name: /연습 모임, 찾을 수 없음/ });
    expect((goneOpen as HTMLButtonElement).disabled).toBe(true);
    expect(goneOpen.closest('li')!.className).toContain('is-gone');
    await user.click(screen.getByRole('button', { name: '연습 모임 목록에서 빼기' }));
    expect(forget).toHaveBeenCalledWith('c3');
    await waitFor(() => expect(recentRows()).toHaveLength(1));
    expect(screen.queryByText('연습 모임')).toBeNull();
  });

  test('a folder removed since the list was read says so and shows as gone', async () => {
    const user = userEvent.setup();
    stubDirs();
    // 처음 읽을 때는 있었고, 열려고 하니 없다: 목록을 다시 읽어 서버가 알려 준 대로 흐리게 한다.
    vi.spyOn(api, 'folders').mockResolvedValueOnce([SKY]).mockResolvedValueOnce([{ ...SKY, exists: false }]);
    vi.spyOn(api, 'openFolder').mockRejectedValue(new ApiError(400, '폴더를 찾을 수 없습니다'));
    const onOpened = vi.fn();
    render(<Start onOpened={onOpened} onOpenSettings={vi.fn()} />);
    await user.click(await screen.findByRole('button', { name: /스카이72, 아직 시작 안 함/ }));
    expect((await screen.findByRole('alert')).textContent).toBe('폴더를 찾을 수 없습니다. 폴더가 옮겨졌다면 새 자리에서 다시 여세요');
    expect(await screen.findByRole('button', { name: /스카이72, 찾을 수 없음/ })).toBeTruthy();
    expect(onOpened).not.toHaveBeenCalled();
  });

  test('with no recent folders there is no recent list, only the folder browser', async () => {
    stubDirs();
    vi.spyOn(api, 'folders').mockResolvedValue([]);
    render(<Start onOpened={vi.fn()} onOpenSettings={vi.fn()} />);
    expect(await screen.findByRole('group', { name: '드라이브' })).toBeTruthy();
    expect(screen.queryByRole('list', { name: '최근 연 폴더' })).toBeNull();
    expect(screen.queryByText(/동호회 폴더/)).toBeNull();
  });

  test('the browser starts where the newest folder sits; "이 폴더 열기" opens the folder shown', async () => {
    const user = userEvent.setup();
    const dirs = stubDirs();
    vi.spyOn(api, 'folders').mockResolvedValue([BERHILL]);
    const open = vi.spyOn(api, 'openFolder').mockImplementation(async (p) => folder({ id: 'n1', name: '20261212 송년회', path: p, hasStory: false }));
    const onOpened = vi.fn();
    render(<Start onOpened={onOpened} onOpenSettings={vi.fn()} />);
    await waitFor(() => expect(dirs).toHaveBeenCalledWith(CLUB));
    const crumbs = await screen.findByRole('navigation', { name: '지금 폴더' });
    expect(within(crumbs).getAllByRole('button').map((b) => b.textContent)).toEqual(['내 PC', 'G:', '내 드라이브', '300야드 동호회']);
    // 최근에 연 폴더를 품은 폴더: 열면 그 폴더들의 사진까지 한 글에 다 나온다고 미리 알린다(대소문자, 끝의 \는 따지지 않는다).
    expect(screen.getByText('이 폴더 안에 최근에 연 폴더가 있습니다. 여기서 열면 그 폴더들의 사진까지 모두 한 글에 나옵니다.')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: '20261212 송년회' }));
    expect(dirs).toHaveBeenLastCalledWith(`${CLUB}\\20261212 송년회`);
    await waitFor(() => expect(screen.queryByText(/최근에 연 폴더가 있습니다/)).toBeNull());
    await user.click(screen.getByRole('button', { name: '이 폴더 열기' }));
    expect(open).toHaveBeenCalledWith(`${CLUB}\\20261212 송년회`);
    expect(onOpened).toHaveBeenCalledWith(expect.objectContaining({ id: 'n1' }));
  });

  test('a pasted path goes there with "이동"; at the drive list nothing can be opened', async () => {
    const user = userEvent.setup();
    const dirs = stubDirs();
    vi.spyOn(api, 'folders').mockResolvedValue([]);
    render(<Start onOpened={vi.fn()} onOpenSettings={vi.fn()} />);
    await screen.findByRole('group', { name: '드라이브' });
    expect((screen.getByRole('button', { name: '이 폴더 열기' }) as HTMLButtonElement).disabled).toBe(true);
    const field = screen.getByRole('textbox', { name: '폴더 경로' });
    await user.clear(field);
    await user.type(field, 'D:\\사진\\송년회');
    await user.click(screen.getByRole('button', { name: '이동' }));
    expect(dirs).toHaveBeenLastCalledWith('D:\\사진\\송년회');
    await waitFor(() => expect((screen.getByRole('button', { name: '이 폴더 열기' }) as HTMLButtonElement).disabled).toBe(false));
  });

  test('a refused open explains what to do; settings opens from the bar', async () => {
    const user = userEvent.setup();
    stubDirs();
    vi.spyOn(api, 'folders').mockResolvedValue([BERHILL]);
    vi.spyOn(api, 'openFolder').mockRejectedValue(new ApiError(400, '이 PC의 드라이브 경로(예: D:\\동호회)만 쓸 수 있습니다'));
    const onOpenSettings = vi.fn();
    render(<Start onOpened={vi.fn()} onOpenSettings={onOpenSettings} />);
    await screen.findByRole('navigation', { name: '지금 폴더' });
    await user.click(screen.getByRole('button', { name: '이 폴더 열기' }));
    expect((await screen.findByRole('alert')).textContent).toBe('이 PC의 드라이브 경로(예: D:\\동호회)만 쓸 수 있습니다. 다른 폴더를 고르세요');
    await user.click(screen.getByRole('button', { name: '설정' }));
    expect(onOpenSettings).toHaveBeenCalled();
  });

  test('a note from the app (a folder no longer on the list) shows at the top', async () => {
    stubDirs();
    vi.spyOn(api, 'folders').mockResolvedValue([]);
    render(<Start note="최근 목록에 없는 폴더입니다. 폴더를 다시 열어 주세요" onOpened={vi.fn()} onOpenSettings={vi.fn()} />);
    expect(screen.getByRole('alert').textContent).toBe('최근 목록에 없는 폴더입니다. 폴더를 다시 열어 주세요');
  });
});

describe('App: start screen → editor', () => {
  function stubEditor() {
    vi.spyOn(api, 'assets').mockResolvedValue([]);
    vi.spyOn(api, 'story').mockResolvedValue({ version: 1, rev: 1, title: 't', width: 1200, blocks: [], exports: [] });
    vi.spyOn(api, 'onEvents').mockImplementation(() => () => {});
    vi.spyOn(api, 'history').mockResolvedValue({ undo: [], redo: [] });
  }

  test('the first run asks nothing: it opens on the start screen', async () => {
    stubDirs();
    vi.spyOn(api, 'config').mockResolvedValue({ club: { members: [] } });
    vi.spyOn(api, 'folders').mockResolvedValue([]);
    render(<App />);
    expect(await screen.findByRole('heading', { level: 2, name: '사진 폴더 열기' })).toBeTruthy();
    expect(screen.queryByText(/처음 설정|회원 이름/)).toBeNull();
  });

  test('opening a recent folder puts its id in the address and shows its name in the editor', async () => {
    const user = userEvent.setup();
    stubDirs();
    stubEditor();
    vi.spyOn(api, 'config').mockResolvedValue({ club: { members: ['Theo'] } });
    vi.spyOn(api, 'folders').mockResolvedValue([BERHILL]);
    vi.spyOn(api, 'openFolder').mockResolvedValue(BERHILL);
    render(<App />);
    await user.click(await screen.findByRole('button', { name: /베르힐 영종 CC, 만드는 중/ }));
    const title = await screen.findByRole('heading', { level: 1, name: BERHILL.name });
    expect(title.getAttribute('title')).toBe(BERHILL.path);
    expect(window.location.hash).toBe('#/a1');
    expect(api.assets).toHaveBeenCalledWith('a1');
    await user.click(screen.getByRole('button', { name: '다른 폴더 열기' }));
    expect(await screen.findByRole('heading', { level: 2, name: '사진 폴더 열기' })).toBeTruthy();
  });

  test('a reload with an id finds the folder in the recent list; an id not on the list goes back to the start with a note', async () => {
    stubDirs();
    stubEditor();
    vi.spyOn(api, 'config').mockResolvedValue({ club: { members: [] } });
    vi.spyOn(api, 'folders').mockResolvedValue([BERHILL]);
    window.location.hash = '#/a1';
    const first = render(<App />);
    expect(await screen.findByRole('heading', { level: 1, name: BERHILL.name })).toBeTruthy();
    first.unmount();

    window.location.hash = '#/zz9';
    render(<App />);
    expect((await screen.findByRole('alert')).textContent).toBe(NOT_ON_LIST);
    expect(screen.getByRole('heading', { level: 2, name: '사진 폴더 열기' })).toBeTruthy();
    await waitFor(() => expect(window.location.hash).toBe(''));
  });

  test('settings hold only member names and go back to where they were opened', async () => {
    const user = userEvent.setup();
    stubDirs();
    vi.spyOn(api, 'config').mockResolvedValue({ club: { members: ['Theo'] } });
    vi.spyOn(api, 'folders').mockResolvedValue([]);
    vi.spyOn(api, 'setMembers').mockImplementation(async (m) => ({ members: m }));
    render(<App />);
    await user.click(await screen.findByRole('button', { name: '설정' }));
    expect(screen.getByText('Theo')).toBeTruthy();
    await user.type(screen.getByRole('textbox', { name: '회원 이름 더하기' }), 'Eaton{Enter}');
    await user.click(screen.getByRole('button', { name: '저장' }));
    await screen.findByRole('status');
    await user.click(screen.getByRole('button', { name: '닫기' }));
    expect(await screen.findByRole('heading', { level: 2, name: '사진 폴더 열기' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: '설정' }));
    expect(within(screen.getByRole('list', { name: '회원 이름 목록' })).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['Theo', 'Eaton']);
  });
});
