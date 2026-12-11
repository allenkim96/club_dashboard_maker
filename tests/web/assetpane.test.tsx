// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, test, vi } from 'vitest';
import type { AssetInfo } from '../../src/core/library';
import type { AssetRef } from '../../src/core/types';
import { assetKey } from '../../src/render/StoryView';
import { AssetPane, DRAG_TYPE } from '../../src/web/AssetPane';

const ACTIVITY = '20260524 베르힐 영종 CC';
const ref = (p: string): AssetRef => ({ root: 'activity', path: p });
const photo = (name: string, takenAt: number): AssetInfo => ({
  ref: ref(name), aliases: [], kind: 'photo', name, bytes: 10, width: 400, height: 300, takenAt, topLuma: 0.5,
});
const video = (name: string, takenAt: number): AssetInfo => ({
  ref: ref(name), aliases: [], kind: 'video', name, bytes: 10, width: 0, height: 0, takenAt, topLuma: null,
});

// 서버가 주는 순서(찍은 시간 순) 그대로
const assets = [photo('a 1.jpg', 1), photo('b 2.jpg', 2), video('스윙 1.mp4', 3), photo('c 3.jpg', 4), photo('d 4.jpg', 5)];

afterEach(cleanup);

const tile = (name: string) => screen.getByRole('button', { name: new RegExp(name.replace('.', '\\.')) });

function dragFrom(el: HTMLElement): AssetRef[] | null {
  const store = new Map<string, string>();
  const dataTransfer = {
    setData: vi.fn((type: string, value: string) => store.set(type, value)),
    getData: (type: string) => store.get(type) ?? '',
    setDragImage: vi.fn(),
    effectAllowed: 'none',
    dropEffect: 'none',
    types: [] as string[],
  };
  fireEvent.dragStart(el, { dataTransfer });
  const raw = store.get(DRAG_TYPE);
  return raw === undefined ? null : (JSON.parse(raw) as AssetRef[]);
}

describe('AssetPane', () => {
  test('used assets are marked', () => {
    render(<AssetPane activity={ACTIVITY} assets={assets} used={new Set([assetKey(ref('b 2.jpg'))])} />);
    expect(within(tile('b 2.jpg')).getByText('사용됨')).toBeTruthy();
    for (const other of ['a 1.jpg', 'c 3.jpg', 'd 4.jpg']) expect(within(tile(other)).queryByText('사용됨')).toBeNull();
    expect(screen.getAllByText('사용됨')).toHaveLength(1);
  });

  test('photos show 320px thumbnails in the order given', () => {
    render(<AssetPane activity={ACTIVITY} assets={assets} used={new Set()} />);
    const imgs = [...document.querySelectorAll('img')];
    expect(imgs).toHaveLength(4);
    const paths = imgs.map((i) => new URL(i.src).searchParams.get('path'));
    expect(paths).toEqual(['a 1.jpg', 'b 2.jpg', 'c 3.jpg', 'd 4.jpg']);
    for (const i of imgs) expect(new URL(i.src).searchParams.get('size')).toBe('320');
  });

  test('videos are listed but disabled with "다음 단계에서 지원"', async () => {
    const user = userEvent.setup();
    render(<AssetPane activity={ACTIVITY} assets={assets} used={new Set()} />);
    const v = screen.getByText('스윙 1.mp4').closest('[data-kind="video"]') as HTMLElement;
    expect(v).toBeTruthy();
    expect(within(v).getByText('다음 단계에서 지원')).toBeTruthy();
    expect(v.getAttribute('aria-disabled')).toBe('true');
    expect(v.getAttribute('draggable')).not.toBe('true');
    await user.click(v);
    expect(v.getAttribute('aria-pressed')).not.toBe('true');
    expect(dragFrom(v)).toBeNull();
  });

  test('dragging a multi-selection carries all refs in time order', async () => {
    const user = userEvent.setup();
    render(<AssetPane activity={ACTIVITY} assets={assets} used={new Set()} />);
    // 나중 사진부터 고른다: 끌 때는 목록(시간) 순서여야 한다.
    await user.click(tile('d 4.jpg'));
    await user.keyboard('{Control>}');
    await user.click(tile('a 1.jpg'));
    await user.click(tile('c 3.jpg'));
    await user.keyboard('{/Control}');
    expect(tile('a 1.jpg').getAttribute('aria-pressed')).toBe('true');
    expect(tile('b 2.jpg').getAttribute('aria-pressed')).toBe('false');
    expect(tile('a 1.jpg').getAttribute('draggable')).toBe('true');
    expect(dragFrom(tile('c 3.jpg'))).toEqual([ref('a 1.jpg'), ref('c 3.jpg'), ref('d 4.jpg')]);
  });

  test('dragging an unselected photo carries only that photo', async () => {
    const user = userEvent.setup();
    render(<AssetPane activity={ACTIVITY} assets={assets} used={new Set()} />);
    await user.click(tile('a 1.jpg'));
    await user.keyboard('{Control>}');
    await user.click(tile('c 3.jpg'));
    await user.keyboard('{/Control}');
    expect(dragFrom(tile('b 2.jpg'))).toEqual([ref('b 2.jpg')]);
  });

  test('plain click selects one, Ctrl-click toggles, Shift-click selects a range skipping videos', async () => {
    const user = userEvent.setup();
    render(<AssetPane activity={ACTIVITY} assets={assets} used={new Set()} />);
    const pressed = () => ['a 1.jpg', 'b 2.jpg', 'c 3.jpg', 'd 4.jpg'].filter((n) => tile(n).getAttribute('aria-pressed') === 'true');

    await user.click(tile('b 2.jpg'));
    await user.keyboard('{Shift>}');
    await user.click(tile('d 4.jpg'));
    await user.keyboard('{/Shift}');
    expect(pressed()).toEqual(['b 2.jpg', 'c 3.jpg', 'd 4.jpg']);

    await user.keyboard('{Control>}');
    await user.click(tile('c 3.jpg'));
    await user.keyboard('{/Control}');
    expect(pressed()).toEqual(['b 2.jpg', 'd 4.jpg']);

    await user.click(tile('a 1.jpg'));
    expect(pressed()).toEqual(['a 1.jpg']);
  });

  test('keyboard: Space selects, Ctrl+Space toggles, Shift+Space selects a range', async () => {
    const user = userEvent.setup();
    render(<AssetPane activity={ACTIVITY} assets={assets} used={new Set()} />);
    tile('a 1.jpg').focus();
    await user.keyboard(' ');
    expect(tile('a 1.jpg').getAttribute('aria-pressed')).toBe('true');
    tile('c 3.jpg').focus();
    await user.keyboard('{Shift>} {/Shift}');
    expect(['a 1.jpg', 'b 2.jpg', 'c 3.jpg'].map((n) => tile(n).getAttribute('aria-pressed'))).toEqual(['true', 'true', 'true']);
    tile('b 2.jpg').focus();
    await user.keyboard('{Control>} {/Control}');
    expect(tile('b 2.jpg').getAttribute('aria-pressed')).toBe('false');
  });
});
