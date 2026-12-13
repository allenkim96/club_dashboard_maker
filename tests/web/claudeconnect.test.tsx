// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { api, type ClaudeSetup } from '../../src/web/api';
import { ClaudeConnect, COPY_FAILED } from '../../src/web/ClaudeConnect';

const MCP = 'C:/Users/김 철수/club post maker/bin/mcp.mjs';
const SETUP: ClaudeSetup = {
  mcpPath: MCP,
  nodePath: 'C:/Program Files/nodejs/node.exe',
  desktopConfig: JSON.stringify({ mcpServers: { 'club-post-maker': { command: 'node', args: [MCP] } } }, null, 2),
  claudeCode: `claude mcp add --scope user club-post-maker -- node "${MCP}"`,
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const clipboard = (writeText: (t: string) => Promise<void>) =>
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });

describe('ClaudeConnect', () => {
  test("shows this PC's desktop config, node path and Claude Code command from the server", async () => {
    vi.spyOn(api, 'claudeSetup').mockResolvedValue(SETUP);
    render(<ClaudeConnect />);
    expect(screen.getByRole('heading', { level: 2, name: 'Claude와 연결' })).toBeTruthy();
    expect((await screen.findByLabelText('Claude 데스크톱 앱 설정 내용')).textContent).toBe(SETUP.desktopConfig);
    expect(screen.getByLabelText('Claude Code 명령').textContent).toBe(SETUP.claudeCode);
    expect(screen.getByText('C:/Program Files/nodejs/node.exe')).toBeTruthy();
    expect(screen.getByRole('heading', { level: 3, name: 'Claude 데스크톱 앱' })).toBeTruthy();
    expect(screen.getByRole('heading', { level: 3, name: 'Claude Code' })).toBeTruthy();
  });

  test('each copy button copies its own text and says so', async () => {
    const user = userEvent.setup();
    const writeText = vi.fn(async (_t: string) => {});
    clipboard(writeText);
    vi.spyOn(api, 'claudeSetup').mockResolvedValue(SETUP);
    render(<ClaudeConnect />);
    await user.click(await screen.findByRole('button', { name: 'Claude 데스크톱 앱 설정 내용 복사' }));
    expect(writeText).toHaveBeenLastCalledWith(SETUP.desktopConfig);
    expect(screen.getByRole('button', { name: 'Claude 데스크톱 앱 설정 내용 복사했습니다' }).textContent).toBe('복사했습니다');
    await user.click(screen.getByRole('button', { name: 'Claude Code 명령 복사' }));
    expect(writeText).toHaveBeenLastCalledWith(SETUP.claudeCode);
  });

  test('a blocked clipboard selects the text for Ctrl+C and says so', async () => {
    const user = userEvent.setup();
    clipboard(vi.fn(async () => Promise.reject(new Error('denied'))));
    vi.spyOn(api, 'claudeSetup').mockResolvedValue(SETUP);
    render(<ClaudeConnect />);
    const way = (await screen.findByRole('heading', { level: 3, name: 'Claude Code' })).parentElement!;
    await user.click(within(way).getByRole('button', { name: 'Claude Code 명령 복사' }));
    expect(await within(way).findByText(COPY_FAILED)).toBeTruthy();
    expect(window.getSelection()?.toString()).toBe(SETUP.claudeCode);
    expect(document.activeElement).toBe(screen.getByLabelText('Claude Code 명령'));
  });

  test('a blocked clipboard falls back to the selection copy command when the browser has it', async () => {
    const user = userEvent.setup();
    clipboard(vi.fn(async () => Promise.reject(new Error('denied'))));
    const execCommand = vi.fn((cmd: string) => cmd === 'copy' && window.getSelection()?.toString() === SETUP.claudeCode);
    Object.defineProperty(document, 'execCommand', { value: execCommand, configurable: true });
    try {
      vi.spyOn(api, 'claudeSetup').mockResolvedValue(SETUP);
      render(<ClaudeConnect />);
      await user.click(await screen.findByRole('button', { name: 'Claude Code 명령 복사' }));
      expect(execCommand).toHaveBeenCalledWith('copy');
      expect(screen.getByRole('button', { name: 'Claude Code 명령 복사했습니다' })).toBeTruthy();
      expect(screen.queryByText(COPY_FAILED)).toBeNull();
    } finally {
      delete (document as { execCommand?: unknown }).execCommand;
    }
  });

  test('a failed read says what to do', async () => {
    vi.spyOn(api, 'claudeSetup').mockRejectedValue(new Error('boom'));
    render(<ClaudeConnect />);
    expect((await screen.findByRole('alert')).textContent).toBe('알 수 없는 오류가 발생했습니다. 도구를 다시 실행하세요');
    expect(screen.queryByRole('button', { name: /복사/ })).toBeNull();
  });
});
