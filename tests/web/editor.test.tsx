// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, test, vi } from 'vitest';
import type { AssetInfo } from '../../src/core/library';
import type { AssetRef, Story } from '../../src/core/types';
import { Editor } from '../../src/web/App';
import { api } from '../../src/web/api';

const ACTIVITY = '20260524 베르힐 영종 CC';
const ref = (p: string): AssetRef => ({ root: 'activity', path: p });
const photo = (name: string, aliases: string[] = []): AssetInfo => ({
  ref: ref(name), aliases: aliases.map(ref), kind: 'photo', name, bytes: 10, width: 400, height: 300, takenAt: 1, topLuma: 0.5,
});
const storyWith = (src: string): Story => ({
  version: 1, rev: 1, title: ACTIVITY, width: 1200, exports: [],
  blocks: [{ id: 'p1', type: 'photos', layout: 'auto', items: [{ id: 'i1', src: ref(src), focus: { x: 0.5, y: 0.5 }, labels: [] }] }],
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const tile = (name: string) => screen.getByRole('button', { name: new RegExp(name.replace(/[.()]/g, '\\$&')) });

describe('Editor and duplicate photos', () => {
  test('a story photo pointing at a folded-away copy is drawn and marks the kept photo as used', async () => {
    vi.spyOn(api, 'assets').mockResolvedValue([photo('foo.jpg', ['foo (1).jpg']), photo('bar.jpg')]);
    vi.spyOn(api, 'story').mockResolvedValue(storyWith('foo (1).jpg'));
    vi.spyOn(api, 'onRev').mockImplementation(() => () => {});
    render(<Editor activity={ACTIVITY} hasLogo={false} onBack={vi.fn()} onOpenSetup={vi.fn()} />);
    await waitFor(() => expect(document.querySelector('.paper figure[data-item-id="i1"]')).not.toBeNull());
    const figure = document.querySelector('.paper figure[data-item-id="i1"]') as HTMLElement;
    expect(figure.classList.contains('missing')).toBe(false);
    expect(figure.textContent).not.toContain('사진을 찾을 수 없습니다');
    expect(new URL(figure.querySelector('img')!.src).searchParams.get('path')).toBe('foo (1).jpg');
    expect(within(tile('foo.jpg')).getByText('사용됨')).toBeTruthy();
    expect(within(tile('bar.jpg')).queryByText('사용됨')).toBeNull();
  });
});

describe('Editor asset list', () => {
  test('reloads the asset list when the window regains focus', async () => {
    const assets = vi.spyOn(api, 'assets')
      .mockResolvedValueOnce([photo('a.jpg')])
      .mockResolvedValueOnce([photo('a.jpg'), photo('새 사진.jpg')]);
    vi.spyOn(api, 'story').mockResolvedValue({ ...storyWith('a.jpg'), blocks: [] });
    vi.spyOn(api, 'onRev').mockImplementation(() => () => {});
    render(<Editor activity={ACTIVITY} hasLogo={false} onBack={vi.fn()} onOpenSetup={vi.fn()} />);
    await screen.findByRole('button', { name: /a\.jpg/ });
    expect(screen.queryByRole('button', { name: /새 사진\.jpg/ })).toBeNull();
    await act(async () => {
      window.dispatchEvent(new Event('focus'));
    });
    expect(await screen.findByRole('button', { name: /새 사진\.jpg/ })).toBeTruthy();
    expect(assets).toHaveBeenCalledTimes(2);
  });
});

describe('Editor and cuts', () => {
  test('cuts are kept out of the asset pane', async () => {
    const cut: AssetInfo = { ...photo('스윙-abcdef-f00045.jpg'), ref: ref('등록/_도구/컷/스윙-abcdef-f00045.jpg'), kind: 'cut', takenAt: null };
    vi.spyOn(api, 'assets').mockResolvedValue([photo('a.jpg'), cut]);
    vi.spyOn(api, 'story').mockResolvedValue({ ...storyWith('a.jpg'), blocks: [] });
    vi.spyOn(api, 'onRev').mockImplementation(() => () => {});
    render(<Editor activity={ACTIVITY} hasLogo={false} onBack={vi.fn()} onOpenSetup={vi.fn()} />);
    await screen.findByRole('button', { name: /a\.jpg/ });
    expect(screen.queryByRole('button', { name: /스윙-abcdef/ })).toBeNull();
    expect(document.querySelectorAll('.asset')).toHaveLength(1);
  });
});

describe('Editor shell', () => {
  const twoBlocks = (rev = 1): Story => ({
    version: 1, rev, title: ACTIVITY, width: 1200, exports: [],
    blocks: [
      { id: 't1', type: 'text', paragraphs: ['첫 문단'] },
      { id: 'p1', type: 'photos', layout: 'auto', items: [{ id: 'i1', src: ref('a.jpg'), focus: { x: 0.5, y: 0.5 }, labels: [] }] },
    ],
  });
  function stub() {
    vi.spyOn(api, 'assets').mockResolvedValue([photo('a.jpg')]);
    vi.spyOn(api, 'story').mockResolvedValue(twoBlocks());
    vi.spyOn(api, 'onRev').mockImplementation(() => () => {});
  }
  async function show() {
    render(<Editor activity={ACTIVITY} hasLogo={false} onBack={vi.fn()} onOpenSetup={vi.fn()} />);
    await waitFor(() => expect(document.querySelector('.paper figure')).not.toBeNull());
  }
  const saveState = () => document.querySelector('.save-state') as HTMLElement;
  const removePhoto = () => {
    fireEvent.click(document.querySelector('.paper figure')!);
    fireEvent.keyDown(document, { key: 'Delete' });
  };

  test('the header shows the save state: saved, then saving while a command is out', async () => {
    stub();
    let finish!: (s: Story) => void;
    vi.spyOn(api, 'command').mockImplementation(() => new Promise((r) => { finish = r; }));
    await show();
    expect(saveState().getAttribute('role')).toBe('status');
    expect(saveState().textContent).toBe('모두 저장됨');
    removePhoto();
    await waitFor(() => expect(saveState().textContent).toBe('저장하는 중'));
    await act(async () => finish(twoBlocks(2)));
    expect(saveState().textContent).toBe('모두 저장됨');
  });

  test('a failed command puts its sentence in the header status', async () => {
    stub();
    vi.spyOn(api, 'command').mockRejectedValue(new Error('끊김'));
    await show();
    removePhoto();
    await waitFor(() => expect(saveState().getAttribute('role')).toBe('alert'));
    expect(saveState().textContent).not.toBe('');
    expect(saveState().textContent).not.toBe('모두 저장됨');
    expect(screen.getAllByRole('alert')).toHaveLength(1);
  });

  test('자료 toggles the asset panel', async () => {
    stub();
    await show();
    const toggle = screen.getByRole('button', { name: '자료' });
    expect(toggle.getAttribute('aria-pressed')).toBe('true');
    expect(document.querySelector('aside.assets')).not.toBeNull();
    await userEvent.click(toggle);
    expect(toggle.getAttribute('aria-pressed')).toBe('false');
    expect(document.querySelector('aside.assets')).toBeNull();
  });

  test('글 opens a text entry after the selected block, or at the end when nothing is selected', async () => {
    stub();
    const command = vi.spyOn(api, 'command').mockResolvedValue(twoBlocks(2));
    await show();
    await userEvent.click(screen.getByRole('button', { name: '글' }));
    await userEvent.type(screen.getByRole('textbox', { name: '넣을 글' }), '끝 글{Control>}{Enter}{/Control}');
    expect(command).toHaveBeenLastCalledWith(ACTIVITY, { type: 'insertText', at: 2, text: '끝 글' });

    fireEvent.click(document.querySelector('.paper section[data-block-id="t1"]')!);
    await userEvent.click(screen.getByRole('button', { name: '글' }));
    await userEvent.type(screen.getByRole('textbox', { name: '넣을 글' }), '사이 글{Control>}{Enter}{/Control}');
    expect(command).toHaveBeenLastCalledWith(ACTIVITY, { type: 'insertText', at: 1, text: '사이 글' });
  });

  test('undo and redo buttons call the api', async () => {
    stub();
    const undo = vi.spyOn(api, 'undo').mockResolvedValue(null);
    const redo = vi.spyOn(api, 'redo').mockResolvedValue(null);
    await show();
    await userEvent.click(screen.getByRole('button', { name: '되돌리기' }));
    await userEvent.click(screen.getByRole('button', { name: '다시 하기' }));
    expect(undo).toHaveBeenCalledWith(ACTIVITY);
    expect(redo).toHaveBeenCalledWith(ACTIVITY);
  });
});
