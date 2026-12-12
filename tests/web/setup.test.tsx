// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { ActivityPicker, splitActivityName } from '../../src/web/ActivityPicker';
import { api, type ConfigView } from '../../src/web/api';
import { addMembers, pathCrumbs, Setup } from '../../src/web/Setup';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const ROOT = 'C:\\내 드라이브\\300야드 동호회';
const config = (members: string[], logo: string | null = null): ConfigView => ({ clubRoot: ROOT, club: { members, logo } }) as ConfigView;

describe('ActivityPicker', () => {
  test('splitActivityName reads the date in front of the folder name', () => {
    expect(splitActivityName('20260524 베르힐 영종 CC')).toEqual({ date: '2026. 5. 24.', place: '베르힐 영종 CC' });
    expect(splitActivityName('20261203_송년회')).toEqual({ date: '2026. 12. 3.', place: '송년회' });
    expect(splitActivityName('연습 모임')).toEqual({ date: null, place: '연습 모임' });
    expect(splitActivityName('20260524')).toEqual({ date: '2026. 5. 24.', place: '20260524' });
  });

  test('each activity is a card with date, place and state; the club name shows its path', async () => {
    const user = userEvent.setup();
    vi.spyOn(api, 'activities').mockResolvedValue([
      { name: '20260524 베르힐 영종 CC', dir: 'x', hasStory: true },
      { name: '20260412 스카이72', dir: 'y', hasStory: false },
    ]);
    const onPick = vi.fn();
    const onOpenSetup = vi.fn();
    render(<ActivityPicker clubRoot={ROOT} onPick={onPick} onOpenSetup={onOpenSetup} />);
    const cards = await screen.findAllByRole('button', { name: /만드는 중|아직 시작 안 함/ });
    expect(cards.map((c) => c.getAttribute('aria-label'))).toEqual([
      '2026. 5. 24. 베르힐 영종 CC, 만드는 중',
      '2026. 4. 12. 스카이72, 아직 시작 안 함',
    ]);
    expect(within(cards[0]!).getByText('베르힐 영종 CC')).toBeTruthy();
    const club = screen.getByRole('heading', { level: 1, name: '300야드 동호회' });
    expect(club.getAttribute('title')).toBe(ROOT);
    await user.click(cards[1]!);
    expect(onPick).toHaveBeenCalledWith('20260412 스카이72');
    await user.click(screen.getByRole('button', { name: '설정' }));
    expect(onOpenSetup).toHaveBeenCalled();
  });

  test('an empty club folder says what to do', async () => {
    vi.spyOn(api, 'activities').mockResolvedValue([]);
    render(<ActivityPicker clubRoot={ROOT} onPick={vi.fn()} onOpenSetup={vi.fn()} />);
    expect(await screen.findByText(/활동 폴더가 없습니다/)).toBeTruthy();
  });
});

describe('Setup', () => {
  test('pathCrumbs splits a path into openable parts', () => {
    expect(pathCrumbs('C:\\내 드라이브\\300야드 동호회')).toEqual([
      { label: 'C:', path: 'C:\\' },
      { label: '내 드라이브', path: 'C:\\내 드라이브' },
      { label: '300야드 동호회', path: 'C:\\내 드라이브\\300야드 동호회' },
    ]);
    expect(pathCrumbs('G:\\')).toEqual([{ label: 'G:', path: 'G:\\' }]);
    expect(pathCrumbs('/home/club')).toEqual([{ label: '/', path: '/' }, { label: 'home', path: '/home' }, { label: 'club', path: '/home/club' }]);
  });

  test('addMembers appends trimmed, new names split by lines or commas', () => {
    expect(addMembers(['Theo'], ' Eaton \n김민수\r\nTheo,, 박서연 ')).toEqual(['Theo', 'Eaton', '김민수', '박서연']);
    expect(addMembers(['Theo'], '   ')).toEqual(['Theo']);
  });

  test('the step list is kept and the folder step shows crumbs that open their folder', async () => {
    const user = userEvent.setup();
    const dirs = vi.spyOn(api, 'dirs').mockImplementation(async (p) => ({ path: p === '' ? '' : p, parent: p === '' ? null : '', dirs: ['20260524 베르힐 영종 CC'] }));
    render(<Setup config={config([])} firstRun onChange={vi.fn()} onClose={vi.fn()} />);
    const steps = within(screen.getByRole('navigation', { name: '설정 단계' })).getAllByRole('button');
    expect(steps.map((s) => s.textContent)).toEqual(['1동호회 폴더300야드 동호회', '2회원 이름없음']);
    const crumbs = await screen.findByRole('navigation', { name: '지금 폴더' });
    expect(within(crumbs).getAllByRole('button').map((b) => b.textContent)).toEqual(['내 PC', 'C:', '내 드라이브', '300야드 동호회']);
    await user.click(within(crumbs).getByRole('button', { name: '내 드라이브' }));
    expect(dirs).toHaveBeenLastCalledWith('C:\\내 드라이브');
  });

  test('members are chips: Enter adds, pasting lines adds each, X removes, save sends the list', async () => {
    const user = userEvent.setup();
    const setMembers = vi.spyOn(api, 'setMembers').mockImplementation(async (m) => ({ members: m, logo: null }));
    const onChange = vi.fn();
    render(<Setup config={config(['Theo'])} firstRun={false} onChange={onChange} onClose={vi.fn()} />);
    const field = screen.getByRole('textbox', { name: '회원 이름 더하기' });
    await user.type(field, 'Eaton{Enter}');
    await user.type(field, 'Theo{Enter}'); // 이미 있는 이름은 더하지 않는다
    await user.click(field);
    await user.paste('김민수\n박서연\n');
    const names = () => within(screen.getByRole('list', { name: '회원 이름 목록' })).getAllByRole('listitem').map((li) => li.textContent);
    expect(names()).toEqual(['Theo', 'Eaton', '김민수', '박서연']);
    expect(screen.getByText('4명')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Eaton 빼기' }));
    await user.type(field, '이도현'); // Enter를 누르지 않은 이름도 저장에 들어간다
    await user.click(screen.getByRole('button', { name: '저장' }));
    expect(setMembers).toHaveBeenCalledWith(['Theo', '김민수', '박서연', '이도현']);
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('저장했습니다.'));
    expect(onChange).toHaveBeenCalled();
  });

  test('there is no logo step, even for a club that registered a logo before', () => {
    render(<Setup config={config(['Theo'], 'logo.png')} firstRun={false} onChange={vi.fn()} onClose={vi.fn()} />);
    const steps = within(screen.getByRole('navigation', { name: '설정 단계' })).getAllByRole('button');
    expect(steps.map((s) => s.textContent)).toEqual(['1동호회 폴더300야드 동호회', '2회원 이름1명']);
    expect(screen.queryByText(/로고/)).toBeNull();
    expect(document.querySelector('input[type="file"]')).toBeNull();
  });

  test('on first run the names step is the last: saving finishes the setup', async () => {
    const user = userEvent.setup();
    vi.spyOn(api, 'dirs').mockResolvedValue({ path: ROOT, parent: 'C:\\내 드라이브', dirs: [] });
    const setMembers = vi.spyOn(api, 'setMembers').mockImplementation(async (m) => ({ members: m, logo: null }));
    const onChange = vi.fn();
    const onClose = vi.fn();
    render(<Setup config={config(['Theo'])} firstRun onChange={onChange} onClose={onClose} />);
    await user.click(screen.getByRole('button', { name: /회원 이름/ }));
    await user.type(screen.getByRole('textbox', { name: '회원 이름 더하기' }), 'Eaton');
    await user.click(screen.getByRole('button', { name: '저장하고 마치기' }));
    expect(setMembers).toHaveBeenCalledWith(['Theo', 'Eaton']);
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(onChange).toHaveBeenCalledWith({ clubRoot: ROOT, club: { members: ['Theo', 'Eaton'], logo: null } });
  });

  test('on first run skipping the names finishes the setup without saving', async () => {
    const user = userEvent.setup();
    vi.spyOn(api, 'dirs').mockResolvedValue({ path: ROOT, parent: 'C:\\내 드라이브', dirs: [] });
    const setMembers = vi.spyOn(api, 'setMembers');
    const onClose = vi.fn();
    render(<Setup config={config([])} firstRun onChange={vi.fn()} onClose={onClose} />);
    await user.click(screen.getByRole('button', { name: /회원 이름/ }));
    await user.click(screen.getByRole('button', { name: '건너뛰기' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(setMembers).not.toHaveBeenCalled();
  });
});
