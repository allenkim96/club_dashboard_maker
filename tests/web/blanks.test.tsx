// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { Command } from '../../src/core/commands';
import type { AssetInfo } from '../../src/core/library';
import type { AssetRef, Block, Story } from '../../src/core/types';
import { assetKey, type RenderCtx } from '../../src/render/StoryView';
import { Editor } from '../../src/web/App';
import { api } from '../../src/web/api';
import { DRAG_TYPE, VIDEO_DRAG_TYPE } from '../../src/web/AssetPane';
import { FILL_HERE, PICK_VIDEO, StoryPane, type Selection } from '../../src/web/StoryPane';

const ACTIVITY = '20261213 골프 라운드';
const ref = (p: string): AssetRef => ({ root: 'activity', path: p });
const photo = (name: string, w: number, h: number, takenAt: number | null): AssetInfo => ({
  ref: ref(name), aliases: [], kind: 'photo', name, bytes: 10, width: w, height: h, takenAt, topLuma: 0.5,
});
const VIDEO: AssetInfo = { ...photo('스윙 1.mp4', 0, 0, null), kind: 'video', topLuma: null };
const ASSETS = [photo('사진 1.jpg', 1600, 1200, 1000), photo('사진 2.jpg', 900, 1600, 2000), VIDEO];

const TEXT: Block = { id: 't1', type: 'text', paragraphs: ['첫 문단'] };
const PHOTO_BLANK: Block = { id: 'b1', type: 'blank', want: 'photos', layout: 'circles', hint: '조 편성' };
const SEQ_BLANK: Block = { id: 'b2', type: 'blank', want: 'sequence', hint: '', title: { text: 'Theo : ✍ 한 줄 평', color: 'auto', size: 34 } };
const END: Block = { id: 't2', type: 'text', paragraphs: ['끝 문단'] };
const story = (blocks: Block[] = [TEXT, PHOTO_BLANK, SEQ_BLANK, END], rev = 1): Story => ({
  version: 3, rev, title: ACTIVITY, width: 1200, exports: [], blocks,
});

const ctx: RenderCtx = {
  assets: new Map(ASSETS.map((a) => [assetKey(a.ref), a])),
  urlFor: (r) => `/img/${encodeURIComponent(r.path)}`,
  logoUrl: null,
};

/** 자료 칸이 싣는 그대로의 끌기: 사진들, 또는 영상 하나(영상 표시를 함께 싣는다). */
function carrying(refs: AssetRef[], video = false) {
  const data = JSON.stringify(refs);
  const types = video ? [DRAG_TYPE, VIDEO_DRAG_TYPE] : [DRAG_TYPE];
  return { getData: (t: string) => (t === DRAG_TYPE ? data : ''), types, dropEffect: 'none', effectAllowed: 'copy' };
}

const section = (id: string) => document.querySelector(`.paper section[data-block-id="${id}"]`) as HTMLElement;
const boxOf = (id: string) => section(id).querySelector('.blank-box') as HTMLElement;
const fillNote = () => document.querySelector('.mark-fill')?.textContent ?? null;

function renderPane(selected: Selection = null) {
  const run = vi.fn(async (_cmd: Command) => {});
  const onSelect = vi.fn();
  const onOpenVideo = vi.fn();
  const onFillVideo = vi.fn();
  const view = render(
    <StoryPane story={story()} ctx={ctx} selected={selected} onSelect={onSelect} run={run} onOpenVideo={onOpenVideo} onFillVideo={onFillVideo} />,
  );
  return { run, onSelect, onOpenVideo, onFillVideo, ...view };
}

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('빈 자리 채우기(설계 6.5)', () => {
  test('사진을 빈 사진 자리에 끌어 놓으면 fillBlank(photos)', () => {
    const { run } = renderPane();
    const dragged = carrying([ref('사진 1.jpg'), ref('없는 사진.jpg'), ref('사진 2.jpg')]);
    fireEvent.dragOver(boxOf('b1'), { dataTransfer: dragged });
    // 끄는 동안: 사진을 받는 자리는 밝아지고, 포인터 아래의 자리에는 "이 자리에 넣기"가 뜬다. 연속 컷 자리는 사진을 받지 않는다
    expect(section('b1').classList.contains('is-fillable')).toBe(true);
    expect(section('b1').classList.contains('is-filling')).toBe(true);
    expect(fillNote()).toBe(FILL_HERE);
    expect(section('b2').classList.contains('is-fillable')).toBe(false);
    expect(document.querySelector('.mark-drop')).toBeNull(); // 사진 묶음의 "이 묶음에 더하기"가 아니다

    fireEvent.drop(boxOf('b1'), { dataTransfer: dragged });
    expect(run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledWith({
      type: 'fillBlank', blockId: 'b1',
      photos: [
        { src: ref('사진 1.jpg'), takenAt: 1000, aspect: 1600 / 1200 },
        { src: ref('사진 2.jpg'), takenAt: 2000, aspect: 900 / 1600 },
      ],
    });
    // 놓으면 밝힌 것을 걷는다
    expect(section('b1').classList.contains('is-fillable')).toBe(false);
    expect(section('b1').classList.contains('is-filling')).toBe(false);
    expect(fillNote()).toBeNull();
  });

  test('영상을 빈 사진 자리에 놓으면 채우지 않는다', () => {
    const { run, onOpenVideo, onFillVideo } = renderPane();
    const dragged = carrying([VIDEO.ref], true);
    fireEvent.dragOver(boxOf('b1'), { dataTransfer: dragged });
    expect(section('b1').classList.contains('is-fillable')).toBe(false);
    expect(section('b1').classList.contains('is-filling')).toBe(false);
    expect(fillNote()).toBeNull();
    // 영상을 받는 연속 컷 자리는 밝아진다
    expect(section('b2').classList.contains('is-fillable')).toBe(true);
    fireEvent.drop(boxOf('b1'), { dataTransfer: dragged });
    expect(run).not.toHaveBeenCalled();
    expect(onFillVideo).not.toHaveBeenCalled();
    // 다른 블록 위에 놓은 영상처럼 가까운 넣기 자리에 넣을 필름 띠를 연다
    expect(onOpenVideo).toHaveBeenCalledWith(VIDEO, 1);
  });

  test('영상을 빈 연속 컷 자리에 놓으면 그 자리를 채울 필름 띠를 연다', () => {
    const { run, onOpenVideo, onFillVideo } = renderPane();
    const dragged = carrying([VIDEO.ref], true);
    fireEvent.dragOver(boxOf('b2'), { dataTransfer: dragged });
    expect(section('b2').classList.contains('is-filling')).toBe(true);
    expect(fillNote()).toBe(FILL_HERE);
    fireEvent.drop(boxOf('b2'), { dataTransfer: dragged });
    expect(onFillVideo).toHaveBeenCalledWith(VIDEO, 'b2');
    expect(onOpenVideo).not.toHaveBeenCalled();
    expect(run).not.toHaveBeenCalled();
    // 사진은 연속 컷 자리를 채우지 않는다: 그 곁에 새 묶음으로 들어간다
    fireEvent.drop(boxOf('b2'), { dataTransfer: carrying([ref('사진 1.jpg')]) });
    expect(run).toHaveBeenCalledWith({ type: 'insertPhotos', at: 2, photos: [{ src: ref('사진 1.jpg'), takenAt: 1000, aspect: 1600 / 1200 }] });
  });

  test('빈 자리도 고르고 옮기고 빼고 복제할 수 있다', () => {
    const { run, onSelect, rerender } = renderPane();
    // 고르기: 점선 칸을 누르면 그 블록을 고른다
    fireEvent.click(boxOf('b1'));
    expect(onSelect).toHaveBeenLastCalledWith({ blockId: 'b1' });
    fireEvent.click(boxOf('b2'));
    expect(onSelect).toHaveBeenLastCalledWith({ blockId: 'b2' });

    // 빈 사진 자리: 블록 손잡이가 눌린 채이고, Alt+↓로 옮기고, Delete로 뺀다. 띠는 Toolbar의 '빈 사진 자리 도구' 하나다(그 단추들은 blankbar.test.tsx)
    const pane = (sel: Selection) => <StoryPane story={story()} ctx={ctx} selected={sel} onSelect={onSelect} run={run} />;
    rerender(pane({ blockId: 'b1' }));
    expect(screen.getByRole('button', { name: '2번째 블록, 끌어서 순서 바꾸기' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.queryAllByRole('toolbar').map((t) => t.getAttribute('aria-label'))).toEqual(['빈 사진 자리 도구']);
    fireEvent.keyDown(document.body, { key: 'ArrowDown', altKey: true });
    expect(run).toHaveBeenLastCalledWith({ type: 'moveBlock', blockId: 'b1', to: 2 });
    fireEvent.keyDown(document.body, { key: 'Delete' });
    expect(run).toHaveBeenLastCalledWith({ type: 'removeBlock', blockId: 'b1' });

    // 빈 연속 컷 자리: 옮기기·빼기는 같고, 작은 띠가 영상 고르기를 알리며 복제와 지우기를 준다
    expect(section('b1').classList.contains('is-waiting')).toBe(false);
    rerender(pane({ blockId: 'b2' }));
    expect(section('b2').classList.contains('is-waiting')).toBe(true); // 영상을 기다리는 동안 점선이 밝다
    fireEvent.keyDown(document.body, { key: 'ArrowUp', altKey: true });
    expect(run).toHaveBeenLastCalledWith({ type: 'moveBlock', blockId: 'b2', to: 1 });
    const bar = screen.getByRole('toolbar', { name: '연속 컷 자리 도구' });
    expect(within(bar).getByText(PICK_VIDEO)).toBeTruthy();
    fireEvent.click(within(bar).getByRole('button', { name: /복제/ }));
    expect(run).toHaveBeenLastCalledWith({ type: 'duplicateBlock', blockId: 'b2' });
    fireEvent.click(within(bar).getByRole('button', { name: '빈 자리 지우기' }));
    expect(run).toHaveBeenLastCalledWith({ type: 'removeBlock', blockId: 'b2' });
  });

  test('복제한 빈 자리는 답이 오면 그 사본을 고른다', () => {
    const run = vi.fn(async (_cmd: Command) => {});
    const onSelect = vi.fn();
    const { rerender } = render(<StoryPane story={story()} ctx={ctx} selected={{ blockId: 'b2' }} onSelect={onSelect} run={run} />);
    fireEvent.click(screen.getByRole('button', { name: /복제/ }));
    const copy: Block = { ...SEQ_BLANK, id: 'b3' };
    rerender(<StoryPane story={story([TEXT, PHOTO_BLANK, SEQ_BLANK, copy, END], 2)} ctx={ctx} selected={{ blockId: 'b2' }} onSelect={onSelect} run={run} />);
    expect(onSelect).toHaveBeenLastCalledWith({ blockId: 'b3' });
  });
});

describe('Editor: 빈 자리 채우기', () => {
  const SHEET = {
    key: 'k1', frameCount: 300, fps: 30 as const, duration: 10, width: 1080, height: 1920, previewWidth: 270, previewHeight: 480,
    motion: new Array<number>(300).fill(0), candidates: [60, 90, 120, 150, 180],
  };
  const cutPath = (f: number) => `등록/_도구/컷/스윙 1-abcdef-f${String(f).padStart(5, '0')}.jpg`;
  const cutFile = (f: number) => ({ src: ref(cutPath(f)), t: Math.round((f / 30) * 1000) / 1000, width: 1080, height: 1920 });

  function setup(start: Story) {
    vi.spyOn(api, 'assets').mockResolvedValue(ASSETS);
    vi.spyOn(api, 'story').mockResolvedValue(start);
    vi.spyOn(api, 'onEvents').mockImplementation(() => () => {});
    render(<Editor activity={ACTIVITY} onBack={vi.fn()} onOpenSetup={vi.fn()} />);
  }

  test('빈 사진 자리를 고르고 자료 칸의 넣기를 누르면 그 자리를 채운다', async () => {
    const user = userEvent.setup();
    setup(story());
    const filled: Block = { id: 'b1', type: 'photos', layout: 'circles', items: [{ id: 'i1', src: ref('사진 2.jpg'), focus: { x: 0.5, y: 0.5 }, labels: [] }] };
    const command = vi.spyOn(api, 'command').mockResolvedValue(story([TEXT, filled, SEQ_BLANK, END], 2));
    const tile = await screen.findByRole('button', { name: '사진 2.jpg' });
    await user.click(tile);
    // 아무것도 고르지 않았으면 이야기 끝에 넣는다
    expect(screen.getByRole('button', { name: '이야기 끝에 넣기' })).toBeTruthy();
    fireEvent.click(boxOf('b1'));
    await user.click(await screen.findByRole('button', { name: FILL_HERE }));
    await waitFor(() => expect(command).toHaveBeenCalledWith(ACTIVITY, {
      type: 'fillBlank', blockId: 'b1', photos: [{ src: ref('사진 2.jpg'), takenAt: 2000, aspect: 900 / 1600 }],
    }));
    expect(command).toHaveBeenCalledTimes(1);
  });

  test('빈 사진 자리를 고른 채 시간 묶음의 "묶음으로 넣기"는 지금처럼 이야기 끝에 넣고, 고른 사진의 "이 자리에 넣기"만 그 자리를 채운다', async () => {
    const user = userEvent.setup();
    setup(story());
    const bundle: Block = {
      id: 'p9', type: 'photos', layout: 'row',
      items: [{ id: 'i1', src: ref('사진 1.jpg'), focus: { x: 0.5, y: 0.5 }, labels: [] }, { id: 'i2', src: ref('사진 2.jpg'), focus: { x: 0.5, y: 0.5 }, labels: [] }],
    };
    const command = vi.spyOn(api, 'command').mockResolvedValue(story([TEXT, PHOTO_BLANK, SEQ_BLANK, END, bundle], 2));
    await screen.findByRole('button', { name: '사진 2.jpg' });
    fireEvent.click(boxOf('b1'));
    // (a) 묶음 단추: 글도 하는 일도 그대로(이야기 끝, 빈 자리는 그대로)
    const add = screen.getAllByRole('button', { name: /묶음으로 넣기$/ })[0]!; // 사진 두 장의 묶음(시간 모르는 영상은 따로)
    expect(add.textContent).toBe('묶음으로 넣기');
    await user.click(add);
    await waitFor(() => expect(command).toHaveBeenCalledTimes(1));
    expect(command).toHaveBeenCalledWith(ACTIVITY, {
      type: 'insertPhotos', at: 4,
      photos: [{ src: ref('사진 1.jpg'), takenAt: 1000, aspect: 1600 / 1200 }, { src: ref('사진 2.jpg'), takenAt: 2000, aspect: 900 / 1600 }],
    });

    // (b) 고른 사진의 단추는 그 자리를 채운다
    fireEvent.click(boxOf('b1'));
    await user.click(screen.getByRole('button', { name: /^사진 2\.jpg/ })); // 이제 쓴 사진(사용됨)이어도 고를 수 있다
    await user.click(await screen.findByRole('button', { name: FILL_HERE }));
    await waitFor(() => expect(command).toHaveBeenCalledTimes(2));
    expect(command).toHaveBeenLastCalledWith(ACTIVITY, {
      type: 'fillBlank', blockId: 'b1', photos: [{ src: ref('사진 2.jpg'), takenAt: 2000, aspect: 900 / 1600 }],
    });
  });

  test('빈 연속 컷 자리를 고른 채 영상을 누르면 필름 띠가 "이 자리에 넣기"로 열리고 fillBlank(sequence)', async () => {
    const user = userEvent.setup();
    setup(story());
    vi.spyOn(api, 'videoSheet').mockResolvedValue(SHEET);
    const cuts = SHEET.candidates.map(cutFile);
    vi.spyOn(api, 'extractCuts').mockResolvedValue(cuts);
    const filled: Block = { id: 'b2', type: 'sequence', video: VIDEO.ref, title: SEQ_BLANK.title, cuts: cuts.map((c, k) => ({ id: `c${k}`, src: c.src, t: c.t })) };
    const command = vi.spyOn(api, 'command').mockResolvedValue(story([TEXT, PHOTO_BLANK, filled, END], 2));
    await screen.findByRole('button', { name: '스윙 1.mp4, 영상' });

    // 자료 칸을 닫아 두어도 연속 컷 자리를 고르면 영상을 고르도록 열린다
    await user.click(screen.getByRole('button', { name: '자료' }));
    expect(screen.queryByRole('button', { name: '스윙 1.mp4, 영상' })).toBeNull();
    fireEvent.click(boxOf('b2'));
    expect(await screen.findByText(PICK_VIDEO)).toBeTruthy();
    const videoTile = await screen.findByRole('button', { name: '스윙 1.mp4, 영상' });
    expect(document.querySelector('.assets')!.classList.contains('is-picking-video')).toBe(true);

    await user.click(videoTile);
    const dialog = await screen.findByRole('dialog', { name: /스윙 1\.mp4/ });
    await within(dialog).findAllByRole('slider');
    // 채우기에는 연속 컷만 된다: 움짤로 바꾸는 단추도, 한 컷만 사진으로 넣는 단추도 없다
    expect(within(dialog).queryByRole('button', { name: '움짤' })).toBeNull();
    expect(within(dialog).queryByRole('button', { name: '이 컷만 사진으로 넣기' })).toBeNull();
    await act(async () => {
      await user.click(within(dialog).getByRole('button', { name: FILL_HERE }));
    });
    await waitFor(() => expect(command).toHaveBeenCalledWith(ACTIVITY, {
      type: 'fillBlank', blockId: 'b2', sequence: { video: VIDEO.ref, cuts: cuts.map((c) => ({ src: c.src, t: c.t })) },
    }));
    expect(document.querySelector('dialog.film')).toBeNull();
    // 채운 자리는 연속 컷 블록이 되어 고른 채로 남는다(제목 판이 열린다)
    expect(await screen.findByRole('toolbar', { name: '연속 컷 도구' })).toBeTruthy();
  });

  test('다른 것을 고른 채 영상을 누르면 지금처럼 이야기 끝에 넣는 필름 띠가 열린다', async () => {
    const user = userEvent.setup();
    setup(story());
    vi.spyOn(api, 'videoSheet').mockResolvedValue(SHEET);
    await screen.findByRole('button', { name: '스윙 1.mp4, 영상' });
    fireEvent.click(boxOf('b1')); // 빈 사진 자리
    expect(screen.queryByText(PICK_VIDEO)).toBeNull();
    expect(document.querySelector('.assets')!.classList.contains('is-picking-video')).toBe(false);
    await user.click(screen.getByRole('button', { name: '스윙 1.mp4, 영상' }));
    const dialog = await screen.findByRole('dialog', { name: /스윙 1\.mp4/ });
    await within(dialog).findAllByRole('slider');
    expect(within(dialog).getByRole('button', { name: '연속 컷으로 넣기' })).toBeTruthy();
    expect(within(dialog).queryByRole('button', { name: FILL_HERE })).toBeNull();
  });
});
