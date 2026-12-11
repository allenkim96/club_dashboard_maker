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

describe('Editor and gif blocks', () => {
  const gifStory = (blocks: Story['blocks'], rev = 1): Story => ({ version: 1, rev, title: ACTIVITY, width: 1200, exports: [], blocks });
  const gif = {
    id: 'g1', type: 'gif' as const, video: ref('영상/스윙 1.mp4'), from: 20, to: 49, speed: 1 as const,
    src: ref('등록/_도구/움짤/스윙 1-abc123-f00020-00049-x1.gif'), width: 360, height: 640, bytes: 3_200_000,
  };
  const text = (id: string) => ({ id, type: 'text' as const, paragraphs: [`${id} 글`] });

  test('a story with a gif block opens, and the block can be selected, moved and deleted', async () => {
    vi.spyOn(api, 'assets').mockResolvedValue([photo('a.jpg')]);
    vi.spyOn(api, 'story').mockResolvedValue(gifStory([text('t1'), gif, text('t2')]));
    vi.spyOn(api, 'onRev').mockImplementation(() => () => {});
    const command = vi.spyOn(api, 'command').mockResolvedValue(gifStory([text('t1'), gif, text('t2')], 2));
    render(<Editor activity={ACTIVITY} hasLogo={false} onBack={vi.fn()} onOpenSetup={vi.fn()} />);
    await waitFor(() => expect(document.querySelector('.paper section[data-block-id="g1"]')).not.toBeNull());

    // 움직이는 원본 파일을 그대로 받는다(사진처럼 줄인 정지 사본이 아니다)
    const img = document.querySelector('.paper section[data-block-id="g1"] img') as HTMLImageElement;
    const url = new URL(img.src);
    expect(url.pathname).toBe(`/api/activities/${encodeURIComponent(ACTIVITY)}/gif`);
    expect(url.searchParams.get('path')).toBe(gif.src.path);
    expect(img.src).toBe(new URL(api.gifUrl(ACTIVITY, gif.src), window.location.href).href);

    // 고르면 도구 띠에는 지우기만 있다
    fireEvent.click(img);
    const bar = await screen.findByRole('toolbar', { name: '움짤 도구' });
    expect(within(bar).getAllByRole('button').map((b) => b.getAttribute('aria-label') ?? b.textContent)).toEqual(['움짤 지우기']);

    // 옮기기(Alt+↑)와 지우기(Delete)
    fireEvent.keyDown(document, { key: 'ArrowUp', altKey: true });
    await waitFor(() => expect(command).toHaveBeenLastCalledWith(ACTIVITY, { type: 'moveBlock', blockId: 'g1', to: 0 }));
    fireEvent.keyDown(document, { key: 'Delete' });
    await waitFor(() => expect(command).toHaveBeenLastCalledWith(ACTIVITY, { type: 'removeBlock', blockId: 'g1' }));
    fireEvent.click(within(screen.getByRole('toolbar', { name: '움짤 도구' })).getByRole('button', { name: '움짤 지우기' }));
    await waitFor(() => expect(command).toHaveBeenCalledTimes(3));
    expect(command).toHaveBeenLastCalledWith(ACTIVITY, { type: 'removeBlock', blockId: 'g1' });
  });

  test('a gif whose file cannot be read shows the missing placeholder', async () => {
    vi.spyOn(api, 'assets').mockResolvedValue([]);
    vi.spyOn(api, 'story').mockResolvedValue(gifStory([gif]));
    vi.spyOn(api, 'onRev').mockImplementation(() => () => {});
    render(<Editor activity={ACTIVITY} hasLogo={false} onBack={vi.fn()} onOpenSetup={vi.fn()} />);
    await waitFor(() => expect(document.querySelector('.paper section[data-block-id="g1"] img')).not.toBeNull());
    fireEvent.error(document.querySelector('.paper section[data-block-id="g1"] img')!);
    const placeholder = document.querySelector('.paper section[data-block-id="g1"] figure.missing') as HTMLElement;
    expect(placeholder).not.toBeNull();
    expect(placeholder.textContent).toContain('스윙 1-abc123-f00020-00049-x1.gif');
    expect(placeholder.textContent).toContain('찾을 수 없습니다');
    expect([placeholder.style.width, placeholder.style.height]).toEqual(['360px', '640px']);
    expect(document.querySelector('.paper section[data-block-id="g1"] img')).toBeNull();
  });
});
