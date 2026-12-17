// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import type { Command } from '../../src/core/commands';
import type { AssetInfo } from '../../src/core/library';
import type { AssetRef, Story } from '../../src/core/types';
import { assetKey, type RenderCtx } from '../../src/render/StoryView';
import { Editor } from '../../src/web/App';
import { api, ApiError, NETWORK_MESSAGE } from '../../src/web/api';
import { AssetPane, DRAG_TYPE } from '../../src/web/AssetPane';
import {
  carriesOutside, copyIntoFolder, KIND_MESSAGE, LINK_ONLY_MESSAGE, outsideIsVideo, refusalText,
} from '../../src/web/outsideDrop';
import { StoryPane } from '../../src/web/StoryPane';

// 사진 폴더 고르기와 끌어다 놓기(약속: docs/superpowers/specs/2026-12-12-photo-folder-design.md 2.4절, 7절)

const FOLDER = 'a1b2c3d4e5f6';
const ref = (p: string): AssetRef => ({ root: 'activity', path: p });
const photo = (name: string, w = 1600, h = 1200, takenAt: number | null = null): AssetInfo => ({
  ref: ref(name), aliases: [], kind: 'photo', name, bytes: 10, width: w, height: h, takenAt, topLuma: 0.5,
});
const video = (name: string): AssetInfo => ({ ...photo(name), kind: 'video', width: 0, height: 0, topLuma: null });
const file = (name: string, type = '', bytes = 3) => new File([new Uint8Array(bytes)], name, { type });

/** 브라우저 밖에서 끌어 온 것. 파일이 없으면 웹 페이지의 그림처럼 링크만 온다. */
function fromOutside(files: File[]) {
  return {
    types: files.length > 0 ? ['Files'] : ['text/uri-list', 'text/html'],
    files,
    items: files.map((f) => ({ kind: 'file', type: f.type })),
    getData: () => '',
    dropEffect: 'none',
    effectAllowed: 'all',
  };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('what came from outside', () => {
  const dt = (types: string[], items: { kind: string; type: string }[] = []) => ({ dataTransfer: { types, items } }) as never;

  test('files or links from outside count; the tool\'s own list drags do not', () => {
    expect(carriesOutside(dt(['Files']))).toBe(true);
    expect(carriesOutside(dt(['text/uri-list', 'text/html']))).toBe(true);
    expect(carriesOutside(dt([DRAG_TYPE]))).toBe(false);
    expect(carriesOutside(dt(['text/plain']))).toBe(false);
  });

  test('while dragging, only the kinds are known: all videos go to a slot, not into a photo group', () => {
    expect(outsideIsVideo(dt(['Files'], [{ kind: 'file', type: 'video/mp4' }, { kind: 'file', type: 'video/quicktime' }]))).toBe(true);
    expect(outsideIsVideo(dt(['Files'], [{ kind: 'file', type: 'video/mp4' }, { kind: 'file', type: 'image/jpeg' }]))).toBe(false);
    expect(outsideIsVideo(dt(['text/uri-list'], [{ kind: 'string', type: 'text/uri-list' }]))).toBe(false);
  });

  test('copyIntoFolder sends the files one by one in drop order and skips kinds the list does not show', async () => {
    const add = vi.spyOn(api, 'addFile').mockImplementation(async (_a, f) => {
      if (f.size === 0) throw new ApiError(400, '파일 내용이 비어 있습니다');
      return photo(f.name);
    });
    const steps: [number, number][] = [];
    const result = await copyIntoFolder(FOLDER, [file('b.JPG'), file('메모.txt'), file('빈 사진.png', '', 0), file('a.mov')], (d, t) => steps.push([d, t]));
    expect(add.mock.calls.map(([a, f]) => [a, f.name])).toEqual([[FOLDER, 'b.JPG'], [FOLDER, '빈 사진.png'], [FOLDER, 'a.mov']]);
    expect(result.added.map((a) => a.name)).toEqual(['b.JPG', 'a.mov']);
    expect(result.refused).toEqual([{ name: '메모.txt', reason: KIND_MESSAGE }, { name: '빈 사진.png', reason: '파일 내용이 비어 있습니다' }]);
    expect(steps.at(-1)).toEqual([4, 4]);
  });

  test('when the tool cannot be reached, the rest are not sent', async () => {
    const add = vi.spyOn(api, 'addFile').mockRejectedValue(new ApiError(0, NETWORK_MESSAGE));
    const result = await copyIntoFolder(FOLDER, [file('1.jpg'), file('2.jpg'), file('3.jpg')]);
    expect(add).toHaveBeenCalledTimes(1);
    expect(result.refused.map((r) => r.reason)).toEqual([NETWORK_MESSAGE, NETWORK_MESSAGE, NETWORK_MESSAGE]);
  });

  test('refused files are named, grouped by reason; long lists are cut short', () => {
    expect(refusalText([])).toBeNull();
    expect(refusalText([{ name: '메모.txt', reason: KIND_MESSAGE }, { name: '표.xlsx', reason: KIND_MESSAGE }, { name: '빈.jpg', reason: '파일 내용이 비어 있습니다' }]))
      .toBe(`넣지 못한 파일: 메모.txt, 표.xlsx. ${KIND_MESSAGE}. 넣지 못한 파일: 빈.jpg. 파일 내용이 비어 있습니다.`);
    const many = ['a', 'b', 'c', 'd', 'e'].map((n) => ({ name: `${n}.pdf`, reason: KIND_MESSAGE }));
    expect(refusalText(many)).toBe(`넣지 못한 파일: a.pdf, b.pdf, c.pdf 외 2개. ${KIND_MESSAGE}.`);
    expect(LINK_ONLY_MESSAGE).toBe('파일이 아니라 링크라서 넣을 수 없습니다. 먼저 내려받아 폴더에 넣어 주세요.');
    expect(KIND_MESSAGE).toBe('사진(jpg·jpeg·png·gif)과 영상(mp4·mov)만 넣을 수 있습니다');
  });
});

describe('StoryPane takes files from outside at every list drop spot', () => {
  const assets = [photo('사진 1.jpg'), photo('사진 2.jpg', 900, 1600)];
  const ctx: RenderCtx = { assets: new Map(assets.map((a) => [assetKey(a.ref), a])), urlFor: (r) => `/img/${encodeURIComponent(r.path)}`, logoUrl: null };
  const story: Story = {
    version: 1, rev: 3, title: 't', width: 1200, exports: [],
    blocks: [
      { id: 't1', type: 'text', paragraphs: ['첫 문단'] },
      { id: 'p1', type: 'photos', layout: 'auto', items: [{ id: 'i1', src: ref('사진 1.jpg'), focus: { x: 0.5, y: 0.5 }, labels: [] }] },
    ],
  };
  const slot = (i: number) => document.querySelector(`[data-slot-index="${i}"]`) as HTMLElement;
  /** 놓으면 화면(편집 화면)이 먼저 폴더에 복사하고, 받은 자료로 place를 부른다. */
  function renderPane(copied: AssetInfo[]) {
    const run = vi.fn(async (_cmd: Command) => {});
    const onOpenVideo = vi.fn();
    const onDropFiles = vi.fn((_drop: unknown, place: (a: AssetInfo[]) => void) => place(copied));
    render(<StoryPane story={story} ctx={ctx} selected={null} onSelect={vi.fn()} run={run} onDropFiles={onDropFiles} onOpenVideo={onOpenVideo} />);
    return { run, onDropFiles, onOpenVideo };
  }

  test('a slot lights up like a list drag, and the copied photos go in at that slot', () => {
    const fresh = photo('물놀이 (2).jpg', 1200, 1600, 5000);
    const { run, onDropFiles } = renderPane([fresh]);
    const files = [file('물놀이.jpg', 'image/jpeg')];
    fireEvent.dragOver(slot(1), { dataTransfer: fromOutside(files) });
    expect(slot(1).className).toContain('is-active');
    fireEvent.drop(slot(1), { dataTransfer: fromOutside(files) });
    expect(onDropFiles).toHaveBeenCalledWith({ files, linkOnly: false }, expect.any(Function));
    // 새 사진은 아직 화면의 자료 목록에 없지만, 받은 자료로 바로 넣는다.
    expect(run).toHaveBeenCalledWith({ type: 'insertPhotos', at: 1, photos: [{ src: fresh.ref, takenAt: 5000, aspect: 1200 / 1600 }] });
  });

  test('dropped on a photo group, the copied photos join that group', () => {
    const fresh = photo('새 사진.png', 1000, 1000);
    const { run } = renderPane([fresh]);
    const figure = document.querySelector('figure[data-item-id="i1"]') as HTMLElement;
    fireEvent.drop(figure, { dataTransfer: fromOutside([file('새 사진.png', 'image/png')]) });
    expect(run).toHaveBeenCalledWith({ type: 'addPhotosToBlock', blockId: 'p1', photos: [{ src: fresh.ref, takenAt: null, aspect: 1 }] });
  });

  test('a video from outside opens the film strip at that slot, like a list video', () => {
    const clip = video('스윙.mp4');
    const { run, onOpenVideo } = renderPane([clip]);
    fireEvent.drop(slot(2), { dataTransfer: fromOutside([file('스윙.mp4', 'video/mp4')]) });
    expect(onOpenVideo).toHaveBeenCalledWith(clip, 2);
    expect(run).not.toHaveBeenCalled();
  });

  test('a link without a file is still handed over, so the editor can say why it was not taken', () => {
    const { run, onDropFiles } = renderPane([]);
    fireEvent.drop(slot(0), { dataTransfer: fromOutside([]) });
    expect(onDropFiles).toHaveBeenCalledWith({ files: [], linkOnly: true }, expect.any(Function));
    expect(run).not.toHaveBeenCalled();
  });
});

describe('AssetPane takes files from outside', () => {
  test('dragging files over the list shows where they will go; dropping hands them over', () => {
    const onDropFiles = vi.fn();
    render(<AssetPane activity={FOLDER} assets={[photo('사진 1.jpg')]} used={new Set()} onDropFiles={onDropFiles} />);
    const pane = document.querySelector('.asset-pane') as HTMLElement;
    const files = [file('새 사진.jpg', 'image/jpeg')];
    fireEvent.dragOver(pane, { dataTransfer: fromOutside(files) });
    expect(pane.className).toContain('is-drop-target');
    expect(screen.getByText('놓으면 이 폴더에 복사합니다')).toBeTruthy();
    fireEvent.drop(pane, { dataTransfer: fromOutside(files) });
    expect(onDropFiles).toHaveBeenCalledWith({ files, linkOnly: false });
    expect(pane.className).not.toContain('is-drop-target');
  });

  test('the list\'s own photo drags are not taken by the list', () => {
    const onDropFiles = vi.fn();
    render(<AssetPane activity={FOLDER} assets={[photo('사진 1.jpg')]} used={new Set()} onDropFiles={onDropFiles} />);
    const pane = document.querySelector('.asset-pane') as HTMLElement;
    const own = { types: [DRAG_TYPE], getData: () => '[]', dropEffect: 'none' };
    fireEvent.dragOver(pane, { dataTransfer: own });
    expect(pane.className).not.toContain('is-drop-target');
    fireEvent.drop(pane, { dataTransfer: own });
    expect(onDropFiles).not.toHaveBeenCalled();
  });

  test('files that just came in are marked new', () => {
    const fresh = photo('물놀이 (2).jpg');
    render(<AssetPane activity={FOLDER} assets={[photo('사진 1.jpg'), fresh]} used={new Set()} fresh={new Set([assetKey(fresh.ref)])} />);
    const tile = screen.getByRole('button', { name: /물놀이 \(2\)\.jpg/ });
    expect(tile.getAttribute('aria-label')).toBe('물놀이 (2).jpg, 새로 넣음');
    expect(within(tile).getByText('새 파일')).toBeTruthy();
    expect(screen.getByRole('button', { name: '사진 1.jpg' })).toBeTruthy();
  });

  test('an empty folder invites a drop', () => {
    render(<AssetPane activity={FOLDER} assets={[]} used={new Set()} onDropFiles={vi.fn()} />);
    expect(screen.getByText('이 폴더에 사진이나 영상이 없습니다. 탐색기에서 사진을 이 칸에 끌어다 놓으면 폴더에 복사됩니다.')).toBeTruthy();
  });
});

describe('Editor copies dropped files into the folder first', () => {
  const base = (blocks: Story['blocks'], rev = 1): Story => ({ version: 1, rev, title: 't', width: 1200, exports: [], blocks });
  const text = { id: 't1', type: 'text' as const, paragraphs: ['첫 문단'] };

  function stub(initial: AssetInfo[]) {
    const list = vi.spyOn(api, 'assets').mockResolvedValue(initial);
    vi.spyOn(api, 'story').mockResolvedValue(base([text]));
    vi.spyOn(api, 'onEvents').mockImplementation(() => () => {});
    vi.spyOn(api, 'history').mockResolvedValue({ undo: [], redo: [] });
    return list;
  }

  test('dropped on the list: each file is copied in order, the list is read again, and the new ones are marked', async () => {
    const list = stub([photo('사진 1.jpg')]);
    const added = [photo('물놀이.jpg'), photo('물놀이 (2).jpg')];
    const add = vi.spyOn(api, 'addFile').mockImplementation(async (_a, f) => (f.name === '물놀이.jpg' ? added[0]! : added[1]!));
    render(<Editor activity={FOLDER} name="20261212 송년회" onBack={vi.fn()} onOpenSetup={vi.fn()} />);
    await screen.findByRole('button', { name: '사진 1.jpg' });
    list.mockResolvedValue([photo('사진 1.jpg'), ...added]);
    const pane = document.querySelector('.asset-pane') as HTMLElement;
    fireEvent.drop(pane, { dataTransfer: fromOutside([file('물놀이.jpg', 'image/jpeg'), file('메모.txt'), file('물놀이 2.jpg', 'image/jpeg')]) });
    await screen.findByRole('button', { name: '물놀이 (2).jpg, 새로 넣음' });
    expect(add.mock.calls.map(([a, f]) => [a, f.name])).toEqual([[FOLDER, '물놀이.jpg'], [FOLDER, '물놀이 2.jpg']]);
    expect(screen.getByRole('button', { name: '물놀이.jpg, 새로 넣음' })).toBeTruthy();
    expect((await screen.findByRole('alert')).textContent).toBe(`넣지 못한 파일: 메모.txt. ${KIND_MESSAGE}.`);
  });

  test('dropped on the paper: the copy goes in at that slot', async () => {
    stub([photo('사진 1.jpg')]);
    const fresh = photo('단체 사진.jpg', 1600, 900, 7000);
    vi.spyOn(api, 'addFile').mockResolvedValue(fresh);
    const command = vi.spyOn(api, 'command').mockResolvedValue(base([text], 2));
    render(<Editor activity={FOLDER} onBack={vi.fn()} onOpenSetup={vi.fn()} />);
    await screen.findByText('첫 문단');
    fireEvent.drop(document.querySelector('[data-slot-index="1"]')!, { dataTransfer: fromOutside([file('단체 사진.jpg', 'image/jpeg')]) });
    await waitFor(() => expect(command).toHaveBeenCalledWith(FOLDER, {
      type: 'insertPhotos', at: 1, photos: [{ src: fresh.ref, takenAt: 7000, aspect: 1600 / 900 }],
    }));
  });

  test('a link without a file is not taken, and the editor says what to do', async () => {
    stub([]);
    const add = vi.spyOn(api, 'addFile');
    render(<Editor activity={FOLDER} onBack={vi.fn()} onOpenSetup={vi.fn()} />);
    await screen.findByText('첫 문단');
    fireEvent.drop(document.querySelector('.asset-pane')!, { dataTransfer: fromOutside([]) });
    expect((await screen.findByRole('alert')).textContent).toBe(LINK_ONLY_MESSAGE);
    expect(add).not.toHaveBeenCalled();
  });
});
