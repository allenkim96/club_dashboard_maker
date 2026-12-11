// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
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
