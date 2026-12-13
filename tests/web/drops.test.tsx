// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import type { Command } from '../../src/core/commands';
import type { AssetInfo } from '../../src/core/library';
import type { AssetRef, Story } from '../../src/core/types';
import { assetKey, type RenderCtx } from '../../src/render/StoryView';
import { App } from '../../src/web/App';
import { api } from '../../src/web/api';
import { DRAG_TYPE } from '../../src/web/AssetPane';
import { blankTakes, dropFor, nextPlace } from '../../src/web/photoDrag';
import { StoryPane } from '../../src/web/StoryPane';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

/** jsdom에는 DragEvent가 없다: 취소할 수 있는 이벤트에 dataTransfer를 붙여 보낸다. */
function drag(type: 'dragover' | 'drop', types: string[], target: EventTarget = document.body) {
  const e = new Event(type, { bubbles: true, cancelable: true });
  const dataTransfer = { types, dropEffect: 'copy', getData: () => '' };
  Object.defineProperty(e, 'dataTransfer', { value: dataTransfer });
  target.dispatchEvent(e);
  return { prevented: e.defaultPrevented, dropEffect: dataTransfer.dropEffect };
}

describe('files dragged in from Explorer', () => {
  test('are refused anywhere on the page so the tab does not navigate away', () => {
    vi.spyOn(api, 'config').mockReturnValue(new Promise(() => {}));
    render(<App />);
    const over = drag('dragover', ['Files']);
    expect(over.prevented).toBe(true);
    expect(over.dropEffect).toBe('none');
    expect(drag('drop', ['Files']).prevented).toBe(true);
    // 글 조각이나 주소를 끌어 와도 같다
    expect(drag('drop', ['text/uri-list']).prevented).toBe(true);
  });

  test('the tool\'s own photo drags are left to the drop targets', () => {
    vi.spyOn(api, 'config').mockReturnValue(new Promise(() => {}));
    render(<App />);
    expect(drag('dragover', [DRAG_TYPE]).prevented).toBe(false);
  });

  test('the guard goes away with the page', () => {
    vi.spyOn(api, 'config').mockReturnValue(new Promise(() => {}));
    const { unmount } = render(<App />);
    unmount();
    expect(drag('drop', ['Files']).prevented).toBe(false);
  });
});

describe('blank places as drop targets (설계 6.5)', () => {
  const ref = (p: string): AssetRef => ({ root: 'activity', path: p });
  const photo = (name: string, w = 1600, h = 1200, takenAt: number | null = null): AssetInfo => ({
    ref: ref(name), aliases: [], kind: 'photo', name, bytes: 10, width: w, height: h, takenAt, topLuma: 0.5,
  });
  const video = (name: string): AssetInfo => ({ ...photo(name), kind: 'video', width: 0, height: 0, topLuma: null });
  const ctx: RenderCtx = { assets: new Map([photo('사진 1.jpg')].map((a) => [assetKey(a.ref), a])), urlFor: () => '', logoUrl: null };
  const story: Story = {
    version: 3, rev: 1, title: 't', width: 1200, exports: [],
    blocks: [
      { id: 'p1', type: 'photos', layout: 'auto', items: [{ id: 'i1', src: ref('사진 1.jpg'), focus: { x: 0.5, y: 0.5 }, labels: [] }] },
      { id: 'b1', type: 'blank', want: 'photos', layout: 'grid', hint: '' },
      { id: 'b2', type: 'blank', want: 'sequence', hint: '' },
    ],
  };
  const file = (name: string, type: string) => new File([new Uint8Array(3)], name, { type });
  const fromOutside = (files: File[]) => ({
    types: ['Files'], files, items: files.map((f) => ({ kind: 'file', type: f.type })), getData: () => '', dropEffect: 'none', effectAllowed: 'all',
  });
  const box = (id: string) => document.querySelector(`section[data-block-id="${id}"] .blank-box`) as HTMLElement;

  function renderPane(copied: AssetInfo[]) {
    const run = vi.fn(async (_cmd: Command) => {});
    const onOpenVideo = vi.fn();
    const onFillVideo = vi.fn();
    const onDropFiles = vi.fn((_drop: unknown, place: (a: AssetInfo[]) => void) => place(copied));
    render(<StoryPane story={story} ctx={ctx} selected={null} onSelect={vi.fn()} run={run} onDropFiles={onDropFiles} onOpenVideo={onOpenVideo} onFillVideo={onFillVideo} />);
    return { run, onOpenVideo, onFillVideo };
  }

  test('photo files from outside dropped on a photo blank are copied, then fill it', () => {
    const fresh = photo('물놀이 (2).jpg', 1200, 1600, 5000);
    const { run } = renderPane([fresh]);
    const files = [file('물놀이.jpg', 'image/jpeg')];
    fireEvent.dragOver(box('b1'), { dataTransfer: fromOutside(files) });
    expect(box('b1').closest('section')!.classList.contains('is-filling')).toBe(true);
    fireEvent.drop(box('b1'), { dataTransfer: fromOutside(files) });
    expect(run).toHaveBeenCalledWith({ type: 'fillBlank', blockId: 'b1', photos: [{ src: fresh.ref, takenAt: 5000, aspect: 1200 / 1600 }] });
  });

  test('a video file from outside dropped on a sequence blank opens the strip that fills it', () => {
    const clip = video('스윙 (2).mp4');
    const { run, onFillVideo, onOpenVideo } = renderPane([clip]);
    fireEvent.drop(box('b2'), { dataTransfer: fromOutside([file('스윙.mp4', 'video/mp4')]) });
    expect(onFillVideo).toHaveBeenCalledWith(clip, 'b2');
    expect(onOpenVideo).not.toHaveBeenCalled();
    expect(run).not.toHaveBeenCalled();
  });

  test('which blank takes which drag: photo blanks take photos, sequence blanks take a video', () => {
    const [, photos, sequence] = story.blocks;
    expect(blankTakes(photos!, 'photos')).toBe(true);
    expect(blankTakes(photos!, 'video')).toBe(false);
    expect(blankTakes(sequence!, 'video')).toBe(true);
    expect(blankTakes(sequence!, 'photos')).toBe(false);
    expect(blankTakes(story.blocks[0]!, 'photos')).toBe(false); // 사진 묶음은 빈 자리가 아니다
  });

  test('a photo already in the story is not moved into a blank (dropFor offers no blank, and Alt+Shift+arrows pass it)', () => {
    expect(dropFor(story, { blockId: 'p1', itemId: 'i1' }, { kind: 'blank', blockId: 'b1' })).toBeNull();
    // 아래로: 한 장 묶음의 바로 아래 경계는 옮겨도 같은 곳이다. 그다음 만나는 빈 사진 자리는 놓을 곳이 아니라 그냥 지나, 그 아래 경계로 간다
    expect(nextPlace(story, 'p1', 1)).toEqual({ target: { kind: 'slot', index: 2 }, passedFull: false });
  });
});
