// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { api } from '../../src/web/api';
import { addMembers, Settings } from '../../src/web/Settings';

const MINE = { id: 'abcdefghij12', name: '봄 모임', builtIn: false, savedAt: '2026-12-13T00:00:00.000Z', outline: '제목, 사진 3, 글' };
const BUILT = { id: 'golf-round', name: '골프 라운드', builtIn: true, outline: '' };

beforeEach(() => {
  vi.spyOn(api, 'templates').mockResolvedValue([BUILT, MINE]);
  // 설정 아래의 "Claude와 연결"이 읽는 등록 내용
  vi.spyOn(api, 'claudeSetup').mockResolvedValue({ mcpPath: 'C:/tool/bin/mcp.mjs', nodePath: 'C:/node.exe', desktopConfig: '{}', claudeCode: 'claude mcp add' });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('Settings', () => {
  test('addMembers appends trimmed, new names split by lines or commas', () => {
    expect(addMembers(['Theo'], ' Eaton \n김민수\r\nTheo,, 박서연 ')).toEqual(['Theo', 'Eaton', '김민수', '박서연']);
    expect(addMembers(['Theo'], '   ')).toEqual(['Theo']);
  });

  test('members are chips: Enter adds, pasting lines adds each, X removes, save sends the list', async () => {
    const user = userEvent.setup();
    const setMembers = vi.spyOn(api, 'setMembers').mockImplementation(async (m) => ({ members: m }));
    const onSaved = vi.fn();
    render(<Settings members={['Theo']} onSaved={onSaved} onClose={vi.fn()} />);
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
    expect(onSaved).toHaveBeenCalledWith(['Theo', '김민수', '박서연', '이도현']);
  });

  test('member names and Claude connection are left: no steps, no folder to choose, no logo', () => {
    const dirs = vi.spyOn(api, 'dirs');
    render(<Settings members={['Theo']} onSaved={vi.fn()} onClose={vi.fn()} />);
    expect(screen.getByRole('heading', { level: 1, name: '설정' })).toBeTruthy();
    expect(screen.getByRole('heading', { level: 2, name: '회원 이름' })).toBeTruthy();
    expect(screen.getByRole('heading', { level: 2, name: 'Claude와 연결' })).toBeTruthy();
    expect(screen.queryByRole('navigation')).toBeNull();
    expect(screen.queryByText(/동호회 폴더|로고/)).toBeNull();
    expect(screen.queryByRole('group', { name: '드라이브' })).toBeNull();
    expect(document.querySelector('input[type="file"]')).toBeNull();
    expect(dirs).not.toHaveBeenCalled();
  });

  test('a failed save says what to do and keeps the names; close goes back', async () => {
    const user = userEvent.setup();
    vi.spyOn(api, 'setMembers').mockRejectedValue(new Error('boom'));
    const onClose = vi.fn();
    render(<Settings members={['Theo']} onSaved={vi.fn()} onClose={onClose} />);
    await user.click(screen.getByRole('button', { name: '저장' }));
    expect((await screen.findByRole('alert')).textContent).toBe('알 수 없는 오류가 발생했습니다. 잠시 뒤 다시 저장하세요');
    expect(screen.getByText('Theo')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: '닫기' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  describe('틀', () => {
    const open = async () => {
      render(<Settings members={[]} onSaved={vi.fn()} onClose={vi.fn()} />);
      return screen.findByRole('region', { name: '틀' });
    };

    test('칸은 회원 이름과 Claude와 연결 사이에 있다', async () => {
      const section = await open();
      const heads = Array.from(document.querySelectorAll('h2.step-title')).map((h) => h.textContent);
      expect(heads.indexOf('틀')).toBe(heads.indexOf('회원 이름') + 1);
      expect(section.compareDocumentPosition(screen.getByRole('region', { name: '회원 이름' })) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
    });

    test('기본 틀은 단추가 없고, 사용자 틀은 이름 바꾸기·지우기', async () => {
      const section = await open();
      await within(section).findByText('봄 모임');
      const rows = within(section).getAllByRole('listitem');
      expect(within(rows[0]!).getByText('골프 라운드')).toBeTruthy();
      expect(within(rows[0]!).getByText('기본 틀')).toBeTruthy();
      expect(within(rows[0]!).queryByRole('button')).toBeNull();
      expect(within(rows[1]!).getByRole('button', { name: '봄 모임 이름 바꾸기' })).toBeTruthy();
      expect(within(rows[1]!).getByRole('button', { name: '봄 모임 지우기' })).toBeTruthy();
    });

    test('사용자 틀 줄에 뼈대 한 줄이 보인다', async () => {
      const section = await open();
      const row = (await within(section).findByText('봄 모임')).closest('li')!;
      expect(within(row).getByText('제목, 사진 3, 글')).toBeTruthy();
    });

    test('이름 바꾸기: 입력에서 Enter로 renameTemplate, 목록에 반영', async () => {
      const rename = vi.spyOn(api, 'renameTemplate').mockResolvedValue({ ...MINE, name: '가을 모임' });
      const section = await open();
      await userEvent.click(await within(section).findByRole('button', { name: '봄 모임 이름 바꾸기' }));
      const input = within(section).getByLabelText('틀 이름') as HTMLInputElement;
      expect(input.value).toBe('봄 모임');
      await userEvent.clear(input);
      await userEvent.type(input, ' 가을 모임 {Enter}');
      await waitFor(() => expect(rename).toHaveBeenCalledWith('abcdefghij12', '가을 모임'));
      expect(await within(section).findByText('가을 모임')).toBeTruthy();
    });

    test('이름 바꾸기: 40자 넘으면 저장이 꺼지고, Esc는 취소', async () => {
      const rename = vi.spyOn(api, 'renameTemplate');
      const section = await open();
      await userEvent.click(await within(section).findByRole('button', { name: '봄 모임 이름 바꾸기' }));
      const input = within(section).getByLabelText('틀 이름');
      await userEvent.clear(input);
      await userEvent.type(input, 'ㄱ'.repeat(41));
      expect((within(section).getByRole('button', { name: '이름 저장' }) as HTMLButtonElement).disabled).toBe(true);
      expect(within(section).getByText('틀 이름은 1~40자로 적어 주세요')).toBeTruthy();
      await userEvent.keyboard('{Escape}');
      expect(within(section).queryByLabelText('틀 이름')).toBeNull();
      expect(rename).not.toHaveBeenCalled();
    });

    test('지우기는 확인한 뒤에만 deleteTemplate', async () => {
      const del = vi.spyOn(api, 'deleteTemplate').mockResolvedValue(undefined);
      const section = await open();
      await userEvent.click(await within(section).findByRole('button', { name: '봄 모임 지우기' }));
      expect(within(section).getByText('지운 틀은 되돌릴 수 없습니다')).toBeTruthy();
      expect(del).not.toHaveBeenCalled();
      await userEvent.click(within(section).getByRole('button', { name: '그만두기' }));
      expect(del).not.toHaveBeenCalled();
      await userEvent.click(within(section).getByRole('button', { name: '봄 모임 지우기' }));
      await userEvent.click(within(section).getByRole('button', { name: '지우기' }));
      await waitFor(() => expect(del).toHaveBeenCalledWith('abcdefghij12'));
      await waitFor(() => expect(within(section).queryByText('봄 모임')).toBeNull());
    });

    test('목록을 읽지 못하면 이유를 보인다', async () => {
      vi.spyOn(api, 'templates').mockRejectedValue(new Error('x'));
      const section = await open();
      expect((await within(section).findByRole('alert')).textContent).toContain('잠시 뒤 다시 해 보세요');
    });
  });
});
