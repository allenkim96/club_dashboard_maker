// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { api } from '../../src/web/api';
import { addMembers, Settings } from '../../src/web/Settings';

beforeEach(() => {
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
});
