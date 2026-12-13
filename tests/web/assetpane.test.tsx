// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, test, vi } from 'vitest';
import type { AssetInfo } from '../../src/core/library';
import type { AssetRef } from '../../src/core/types';
import { assetKey } from '../../src/render/StoryView';
import { AssetPane, DRAG_TYPE, VIDEO_DRAG_TYPE } from '../../src/web/AssetPane';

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
  // 영상만 영상 표시를 함께 싣는다
  const refs = raw === undefined ? [] : (JSON.parse(raw) as AssetRef[]);
  expect(store.has(VIDEO_DRAG_TYPE)).toBe(refs.length === 1 && refs[0]!.path.endsWith('.mp4'));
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
    const imgs = [...document.querySelectorAll('[data-kind="photo"] img')] as HTMLImageElement[];
    expect(imgs).toHaveLength(4);
    const paths = imgs.map((i) => new URL(i.src).searchParams.get('path'));
    expect(paths).toEqual(['a 1.jpg', 'b 2.jpg', 'c 3.jpg', 'd 4.jpg']);
    for (const i of imgs) expect(new URL(i.src).searchParams.get('size')).toBe('320');
  });

  test('a video tile shows a poster and opens the strip on click and on Enter', async () => {
    const user = userEvent.setup();
    const onOpenVideo = vi.fn();
    render(<AssetPane activity={ACTIVITY} assets={assets} used={new Set()} onOpenVideo={onOpenVideo} />);
    const v = screen.getByRole('button', { name: '스윙 1.mp4, 영상' });
    expect(v.getAttribute('data-kind')).toBe('video');
    // 대표 그림은 영상을 펼치지 않는 poster 주소에서 온다
    const poster = v.querySelector('img') as HTMLImageElement;
    const url = new URL(poster.src);
    expect(url.pathname).toBe(`/api/activities/${encodeURIComponent(ACTIVITY)}/video/poster`);
    expect(url.searchParams.get('path')).toBe('스윙 1.mp4');
    expect(v.querySelector('.asset-video-badge svg')).not.toBeNull(); // 왼쪽 위 영상 아이콘
    expect(screen.queryByText('영상 컷은 다음 단계에서 넣을 수 있습니다')).toBeNull();
    // 영상은 이야기의 넣기 자리로 끌 수 있다(놓은 자리에서 필름 띠가 열린다)
    expect(v.getAttribute('draggable')).toBe('true');

    await user.click(v);
    expect(onOpenVideo).toHaveBeenCalledTimes(1);
    expect(onOpenVideo).toHaveBeenLastCalledWith(assets[2]);
    expect(screen.queryByRole('status')).toBeNull();
    expect(v.getAttribute('aria-pressed')).toBeNull();
    expect(dragFrom(v)).toEqual([ref('스윙 1.mp4')]);

    v.focus();
    await user.keyboard('{Enter}');
    expect(onOpenVideo).toHaveBeenCalledTimes(2);
    await user.keyboard(' ');
    expect(onOpenVideo).toHaveBeenCalledTimes(3);
    expect(screen.queryByText(/골랐습니다/)).toBeNull(); // 영상은 고른 사진이 되지 않는다

    // 고른 사진이 있어도 영상은 혼자 끌려 간다
    await user.click(tile('a 1.jpg'));
    expect(dragFrom(v)).toEqual([ref('스윙 1.mp4')]);
  });

  test('a video tile shows its length only once the video has been opened', () => {
    const { rerender } = render(<AssetPane activity={ACTIVITY} assets={assets} used={new Set()} />);
    const v = () => screen.getByRole('button', { name: /스윙 1\.mp4, 영상/ });
    expect(v().querySelector('.asset-length')).toBeNull();
    rerender(<AssetPane activity={ACTIVITY} assets={assets} used={new Set()} videoSeconds={new Map([[assetKey(ref('스윙 1.mp4')), 12.4]])} />);
    expect(v().querySelector('.asset-length')?.textContent).toBe('0:12');
    expect(v().getAttribute('aria-label')).toBe('스윙 1.mp4, 영상, 0:12');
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

  test('photos keep their own aspect ratio', () => {
    const wide: AssetInfo = { ...photo('wide.jpg', 1), width: 1600, height: 900 };
    render(<AssetPane activity={ACTIVITY} assets={[wide]} used={new Set()} />);
    expect(tile('wide.jpg').style.aspectRatio.replace(/\s/g, '')).toBe('1600/900');
  });

  test('used photos carry a check and still read as 사용됨', () => {
    render(<AssetPane activity={ACTIVITY} assets={assets} used={new Set([assetKey(ref('b 2.jpg'))])} />);
    expect(tile('b 2.jpg').getAttribute('aria-label')).toBe('b 2.jpg, 사용됨');
    expect(tile('b 2.jpg').querySelector('.asset-used svg')).not.toBeNull();
  });

  test('filters: 안 쓴 것 hides used photos; 영상 shows only videos', async () => {
    const user = userEvent.setup();
    render(<AssetPane activity={ACTIVITY} assets={assets} used={new Set([assetKey(ref('b 2.jpg'))])} />);
    await user.click(screen.getByRole('button', { name: '안 쓴 것' }));
    expect(screen.queryByRole('button', { name: /b 2\.jpg/ })).toBeNull();
    expect(document.querySelectorAll('[data-kind="photo"]')).toHaveLength(3);
    expect(document.querySelectorAll('[data-kind="video"]')).toHaveLength(0);
    await user.click(screen.getByRole('button', { name: '영상' }));
    expect(document.querySelectorAll('[data-kind="photo"]')).toHaveLength(0);
    expect(document.querySelectorAll('[data-kind="video"]')).toHaveLength(1);
  });

  test('묶음으로 넣기 sends the unused photos of that group and is disabled when none are left', async () => {
    const user = userEvent.setup();
    const HOUR = 3600_000;
    const two = [photo('a 1.jpg', HOUR), photo('b 2.jpg', HOUR + 1000), video('스윙 1.mp4', HOUR + 2000), photo('c 3.jpg', 5 * HOUR)];
    const onInsert = vi.fn();
    render(<AssetPane activity={ACTIVITY} assets={two} used={new Set([assetKey(ref('a 1.jpg')), assetKey(ref('c 3.jpg'))])} onInsert={onInsert} />);
    const adds = screen.getAllByRole('button', { name: /묶음으로 넣기$/ });
    expect(adds).toHaveLength(2);
    await user.click(adds[0]!);
    expect(onInsert).toHaveBeenCalledWith([ref('b 2.jpg')]);
    expect((adds[1] as HTMLButtonElement).disabled).toBe(true);
  });

  test('picking photos shows "2장 골랐습니다" with 이야기 끝에 넣기', async () => {
    const user = userEvent.setup();
    const onInsert = vi.fn();
    render(<AssetPane activity={ACTIVITY} assets={assets} used={new Set()} onInsert={onInsert} />);
    expect(screen.queryByText(/골랐습니다/)).toBeNull();
    await user.click(tile('d 4.jpg'));
    await user.keyboard('{Control>}');
    await user.click(tile('a 1.jpg'));
    await user.keyboard('{/Control}');
    expect(screen.getByText('2장 골랐습니다')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: '이야기 끝에 넣기' }));
    expect(onInsert).toHaveBeenCalledWith([ref('a 1.jpg'), ref('d 4.jpg')]);
  });

  // 빈 사진 자리를 고른 동안(설계 6.5): 고른 사진의 단추만 그 자리를 채운다. 시간 묶음의 "묶음으로 넣기"는 그대로 이야기 끝에 넣는다
  test('with a blank to fill, only the picked-photos button fills it; 묶음으로 넣기 still inserts', async () => {
    const user = userEvent.setup();
    const onInsert = vi.fn();
    const onFill = vi.fn();
    render(<AssetPane activity={ACTIVITY} assets={assets} used={new Set()} onInsert={onInsert} fillPicked={{ label: '이 자리에 넣기', onFill }} />);
    const add = screen.getByRole('button', { name: /묶음으로 넣기$/ });
    expect(add.textContent).toBe('묶음으로 넣기');
    await user.click(add);
    expect(onInsert).toHaveBeenCalledWith([ref('a 1.jpg'), ref('b 2.jpg'), ref('c 3.jpg'), ref('d 4.jpg')]);
    expect(onFill).not.toHaveBeenCalled();

    await user.click(tile('b 2.jpg'));
    expect(screen.queryByRole('button', { name: '이야기 끝에 넣기' })).toBeNull();
    await user.click(screen.getByRole('button', { name: '이 자리에 넣기' }));
    expect(onFill).toHaveBeenCalledWith([ref('b 2.jpg')]);
    expect(onInsert).toHaveBeenCalledTimes(1);
  });
});
