// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, test, vi } from 'vitest';
import type { AssetInfo } from '../../src/core/library';
import type { AssetRef, Story } from '../../src/core/types';
import { App, Editor } from '../../src/web/App';
import { api, ApiError, type ConfigView } from '../../src/web/api';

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
    vi.spyOn(api, 'onEvents').mockImplementation(() => () => {});
    render(<Editor activity={ACTIVITY} onBack={vi.fn()} onOpenSetup={vi.fn()} />);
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
    vi.spyOn(api, 'onEvents').mockImplementation(() => () => {});
    render(<Editor activity={ACTIVITY} onBack={vi.fn()} onOpenSetup={vi.fn()} />);
    await screen.findByRole('button', { name: /a\.jpg/ });
    expect(screen.queryByRole('button', { name: /새 사진\.jpg/ })).toBeNull();
    await act(async () => {
      window.dispatchEvent(new Event('focus'));
    });
    expect(await screen.findByRole('button', { name: /새 사진\.jpg/ })).toBeTruthy();
    expect(assets).toHaveBeenCalledTimes(2);
  });
});

describe('Editor follows claude', () => {
  test('reloads the asset list when the story shows a new cut', async () => {
    const CUT = '등록/_도구/컷/스윙-abcdef-f00045.jpg';
    const cut: AssetInfo = { ...photo('스윙-abcdef-f00045.jpg'), ref: ref(CUT), kind: 'cut', takenAt: null };
    const video: AssetInfo = { ...photo('스윙.mp4'), kind: 'video', takenAt: null };
    const empty: Story = { ...storyWith('a.jpg'), blocks: [] };
    const withCut: Story = {
      ...empty, rev: 2,
      blocks: [{ id: 's1', type: 'sequence', video: ref('스윙.mp4'), cuts: [{ id: 'c1', src: ref(CUT), t: 1.5 }] }],
    };
    const assets = vi.spyOn(api, 'assets')
      .mockResolvedValueOnce([photo('a.jpg'), video])
      .mockResolvedValue([photo('a.jpg'), video, cut]);
    const story = vi.spyOn(api, 'story').mockResolvedValue(empty);
    let notify: (rev: number) => void = () => {};
    vi.spyOn(api, 'onEvents').mockImplementation((_a, _e, on) => { notify = on.rev; return () => {}; });
    render(<Editor activity={ACTIVITY} onBack={vi.fn()} onOpenSetup={vi.fn()} />);
    await screen.findByRole('button', { name: /a\.jpg/ });
    expect(assets).toHaveBeenCalledTimes(1);

    story.mockResolvedValue(withCut);
    await act(async () => notify(2));
    await waitFor(() => expect(assets).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(document.querySelector('.paper img')).not.toBeNull());

    // 같은 문서가 다시 와도(그리고 빠진 자료가 없으니) 더 읽지 않는다.
    story.mockResolvedValue({ ...withCut, rev: 3 });
    await act(async () => notify(3));
    await waitFor(() => expect(story.mock.calls.length).toBeGreaterThanOrEqual(3));
    expect(assets).toHaveBeenCalledTimes(2);
  });
});

describe('Editor follows claude: a file that stays missing', () => {
  test('re-reads the asset list once, not in a loop, while the cut is still missing', async () => {
    const CUT = '등록/_도구/컷/스윙-abcdef-f00045.jpg';
    const empty: Story = { ...storyWith('a.jpg'), blocks: [] };
    const usesCut = (rev: number): Story => ({
      ...empty, rev,
      blocks: [{ id: 's1', type: 'sequence', video: ref('스윙.mp4'), cuts: [{ id: 'c1', src: ref(CUT), t: 1.5 }] }],
    });
    const assets = vi.spyOn(api, 'assets').mockImplementation(async () => [photo('a.jpg')]); // 컷은 끝내 목록에 없다
    const story = vi.spyOn(api, 'story').mockResolvedValue(empty);
    let notify: (rev: number) => void = () => {};
    vi.spyOn(api, 'onEvents').mockImplementation((_a, _e, on) => { notify = on.rev; return () => {}; });
    render(<Editor activity={ACTIVITY} onBack={vi.fn()} onOpenSetup={vi.fn()} />);
    await screen.findByRole('button', { name: /a\.jpg/ });
    expect(assets).toHaveBeenCalledTimes(1);

    story.mockResolvedValue(usesCut(2));
    await act(async () => notify(2));
    await waitFor(() => expect(assets).toHaveBeenCalledTimes(2));
    // 같은 빠진 자료를 담은 문서가 또 와도 더 읽지 않는다.
    story.mockResolvedValue(usesCut(3));
    await act(async () => notify(3));
    await waitFor(() => expect(story.mock.calls.length).toBeGreaterThanOrEqual(3));
    await act(async () => new Promise((r) => setTimeout(r, 200)));
    expect(assets).toHaveBeenCalledTimes(2);
  });
});

describe('Editor and cuts', () => {
  test('cuts are kept out of the asset pane', async () => {
    const cut: AssetInfo = { ...photo('스윙-abcdef-f00045.jpg'), ref: ref('등록/_도구/컷/스윙-abcdef-f00045.jpg'), kind: 'cut', takenAt: null };
    vi.spyOn(api, 'assets').mockResolvedValue([photo('a.jpg'), cut]);
    vi.spyOn(api, 'story').mockResolvedValue({ ...storyWith('a.jpg'), blocks: [] });
    vi.spyOn(api, 'onEvents').mockImplementation(() => () => {});
    render(<Editor activity={ACTIVITY} onBack={vi.fn()} onOpenSetup={vi.fn()} />);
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
    vi.spyOn(api, 'onEvents').mockImplementation(() => () => {});
  }
  async function show() {
    render(<Editor activity={ACTIVITY} onBack={vi.fn()} onOpenSetup={vi.fn()} />);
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

  const gifAsset: AssetInfo = { ref: gif.src, aliases: [], kind: 'gif', name: '스윙 1-abc123-f00020-00049-x1.gif', bytes: 3_200_000, width: 360, height: 640, takenAt: null, topLuma: null };

  test('a story with a gif block opens, and the block can be selected, moved and deleted', async () => {
    vi.spyOn(api, 'assets').mockResolvedValue([photo('a.jpg'), gifAsset]);
    vi.spyOn(api, 'story').mockResolvedValue(gifStory([text('t1'), gif, text('t2')]));
    vi.spyOn(api, 'onEvents').mockImplementation(() => () => {});
    const command = vi.spyOn(api, 'command').mockResolvedValue(gifStory([text('t1'), gif, text('t2')], 2));
    render(<Editor activity={ACTIVITY} onBack={vi.fn()} onOpenSetup={vi.fn()} />);
    await waitFor(() => expect(document.querySelector('.paper section[data-block-id="g1"] img')).not.toBeNull());

    // 움직이는 원본 파일을 그대로 받는다(사진처럼 줄인 정지 사본이 아니다)
    const img = document.querySelector('.paper section[data-block-id="g1"] img') as HTMLImageElement;
    const url = new URL(img.src);
    expect(url.pathname).toBe(`/api/activities/${encodeURIComponent(ACTIVITY)}/gif`);
    expect(url.searchParams.get('path')).toBe(gif.src.path);
    expect(img.src).toBe(new URL(api.gifUrl(ACTIVITY, gif.src), window.location.href).href);

    fireEvent.click(img);
    await screen.findByRole('toolbar', { name: '움짤 도구' });

    // 옮기기(Alt+↑)와 지우기(Delete)
    fireEvent.keyDown(document, { key: 'ArrowUp', altKey: true });
    await waitFor(() => expect(command).toHaveBeenLastCalledWith(ACTIVITY, { type: 'moveBlock', blockId: 'g1', to: 0 }));
    fireEvent.keyDown(document, { key: 'Delete' });
    await waitFor(() => expect(command).toHaveBeenLastCalledWith(ACTIVITY, { type: 'removeBlock', blockId: 'g1' }));
    fireEvent.click(within(screen.getByRole('toolbar', { name: '움짤 도구' })).getByRole('button', { name: '움짤 지우기' }));
    await waitFor(() => expect(command).toHaveBeenCalledTimes(3));
    expect(command).toHaveBeenLastCalledWith(ACTIVITY, { type: 'removeBlock', blockId: 'g1' });
  });

  test('a gif whose file is not in the asset list shows the missing placeholder and loads nothing', async () => {
    vi.spyOn(api, 'assets').mockResolvedValue([]);
    vi.spyOn(api, 'story').mockResolvedValue(gifStory([gif]));
    vi.spyOn(api, 'onEvents').mockImplementation(() => () => {});
    render(<Editor activity={ACTIVITY} onBack={vi.fn()} onOpenSetup={vi.fn()} />);
    await waitFor(() => expect(document.querySelector('.paper section[data-block-id="g1"] figure.missing')).not.toBeNull());
    const placeholder = document.querySelector('.paper section[data-block-id="g1"] figure.missing') as HTMLElement;
    expect(placeholder.textContent).toContain('스윙 1-abc123-f00020-00049-x1.gif');
    expect(placeholder.textContent).toContain('움짤을 찾을 수 없습니다');
    expect([placeholder.style.width, placeholder.style.height]).toEqual(['360px', '640px']);
    expect(document.querySelector('.paper section[data-block-id="g1"] img')).toBeNull();
  });
});

describe('Editor: the paper splits around gifs', () => {
  const base = (blocks: Story['blocks'], rev = 1): Story => ({ version: 1, rev, title: ACTIVITY, width: 1200, exports: [], blocks });
  const text = (id: string) => ({ id, type: 'text' as const, paragraphs: [`${id} 글`] });
  const gif = {
    id: 'g1', type: 'gif' as const, video: ref('스윙 1.mp4'), from: 20, to: 49, speed: 1 as const,
    src: ref('등록/_도구/움짤/스윙 1-abc123-f00020-00049-x1.gif'), width: 360, height: 640, bytes: Math.round(3.2 * 1024 * 1024),
  };
  const gifAsset: AssetInfo = { ref: gif.src, aliases: [], kind: 'gif', name: 'g.gif', bytes: gif.bytes, width: 360, height: 640, takenAt: null, topLuma: null };
  const tags = () => [...document.querySelectorAll('.piece-tag')].map((t) => t.textContent);
  const saveButton = () => document.querySelector('.bar-actions .btn-go') as HTMLButtonElement;

  async function show(story: Story, assets: AssetInfo[] = [gifAsset]) {
    vi.spyOn(api, 'assets').mockResolvedValue(assets);
    vi.spyOn(api, 'story').mockResolvedValue(story);
    vi.spyOn(api, 'onEvents').mockImplementation(() => () => {});
    render(<Editor activity={ACTIVITY} onBack={vi.fn()} onOpenSetup={vi.fn()} />);
    await waitFor(() => expect(document.querySelector('.paper section[data-block-id]')).not.toBeNull());
  }

  test('the paper is split around a gif block and each piece has its label', async () => {
    await show(base([text('t1'), gif, text('t2')]));
    expect(document.querySelector('.paper')!.classList.contains('pieces')).toBe(true);
    await waitFor(() => expect(tags()).toEqual(['1 이미지', '2 움짤 3.2MB', '3 이미지']));
    // 종이 조각: 이미지 둘(흰 종이)과 움짤 하나(어두운 틀), 조각마다 자기 블록
    const sheets = [...document.querySelectorAll<HTMLElement>('.paper-sheet')];
    expect(sheets.map((s) => [s.dataset.kind, s.dataset.blocks])).toEqual([['image', 't1'], ['gif', 'g1'], ['image', 't2']]);
    // 움짤 조각은 실제로 움직이는 파일을 그린다
    expect(document.querySelector('.paper section[data-block-id="g1"] img')).not.toBeNull();
  });

  test('the gap says 여기서 파일이 나뉩니다 and is not inside any paper piece', async () => {
    await show(base([text('t1'), gif, text('t2')]));
    const gaps = [...document.querySelectorAll<HTMLElement>('.paper-gap')];
    expect(gaps).toHaveLength(2);
    for (const g of gaps) {
      expect(g.textContent).toBe('여기서 파일이 나뉩니다');
      expect(g.getAttribute('aria-hidden')).toBe('true');
      // 틈은 저장되는 그림(.paper)에도, 어떤 종이 조각에도 들어 있지 않다
      expect(g.closest('.paper, .paper-sheet, section')).toBeNull();
      expect(g.querySelector('.icon')).not.toBeNull(); // 가위
    }
  });

  test('a story without gifs is still one paper with no labels', async () => {
    await show(base([text('t1'), text('t2')]), []);
    expect(document.querySelector('.paper')!.classList.contains('pieces')).toBe(false);
    expect(document.querySelector('.paper-box')!.classList.contains('is-split')).toBe(false);
    expect(document.querySelectorAll('.piece-tag, .paper-gap, .paper-sheet')).toHaveLength(0);
    expect(saveButton().textContent).toBe('긴 이미지로 저장');
  });

  test('the save button reads 파일 3개로 저장 when there is one gif in the middle', async () => {
    await show(base([text('t1'), gif, text('t2')]));
    await waitFor(() => expect(saveButton().textContent).toBe('파일 3개로 저장'));
    expect(saveButton().disabled).toBe(false);
  });

  test('a gif missing from the asset list still cuts the paper, but is not counted as a file', async () => {
    await show(base([text('t1'), gif, text('t2')]), []);
    await waitFor(() => expect(tags()).toEqual(['1 이미지', '움짤 파일 없음', '2 이미지']));
    expect(document.querySelectorAll('.paper-gap')).toHaveLength(2);
    expect(saveButton().textContent).toBe('파일 2개로 저장');
  });

  test('a club that registered a logo before gets no logo after the last block: a gif moved to the end makes two files', async () => {
    // 로고는 뺐다(사용자 요청): 예전에 등록해 둔 로고가 있어도 끝에 아무것도 붙지 않는다.
    vi.spyOn(api, 'config').mockResolvedValue({ club: { members: [], logo: 'logo.png' } } as ConfigView);
    vi.spyOn(api, 'folders').mockResolvedValue([{ id: ACTIVITY, name: ACTIVITY, path: `C:\\300야드 동호회\\${ACTIVITY}`, openedAt: 1, exists: true, hasStory: true }]);
    vi.spyOn(api, 'assets').mockResolvedValue([gifAsset]);
    vi.spyOn(api, 'story').mockResolvedValue(base([text('t1'), gif, text('t2')]));
    vi.spyOn(api, 'onEvents').mockImplementation(() => () => {});
    window.location.hash = `#/${encodeURIComponent(ACTIVITY)}`;
    try {
      render(<App />);
      await waitFor(() => expect(tags()).toEqual(['1 이미지', '2 움짤 3.2MB', '3 이미지']));
      const command = vi.spyOn(api, 'command').mockResolvedValue(base([text('t1'), text('t2'), gif], 2));
      fireEvent.click(screen.getByRole('button', { name: '2번째 블록, 끌어서 순서 바꾸기' }));
      await screen.findByRole('toolbar', { name: '움짤 도구' });
      fireEvent.keyDown(document, { key: 'ArrowDown', altKey: true });
      await waitFor(() => expect(command).toHaveBeenCalledWith(ACTIVITY, { type: 'moveBlock', blockId: 'g1', to: 2 }));
      await waitFor(() => expect(tags()).toEqual(['1 이미지', '2 움짤 3.2MB']));
      const sheets = [...document.querySelectorAll<HTMLElement>('.paper-sheet')];
      expect(sheets.map((s) => s.dataset.blocks)).toEqual(['t1 t2', 'g1']);
      expect(saveButton().textContent).toBe('파일 2개로 저장');
      expect(document.querySelector('.logo-block, img[src*="/api/club/logo"]')).toBeNull();
    } finally {
      window.location.hash = '';
    }
  });
});

describe('Editor and the film strip', () => {
  const VIDEO: AssetInfo = { ...photo('스윙 1.mp4'), kind: 'video', width: 0, height: 0, topLuma: null };
  const SHEET = {
    key: 'k1', frameCount: 300, fps: 30 as const, duration: 10, width: 1080, height: 1920, previewWidth: 270, previewHeight: 480,
    motion: new Array<number>(300).fill(0), candidates: [60, 90, 120, 150, 180],
  };
  const logo = { id: 'logo', type: 'logo' as const };
  const base = (blocks: Story['blocks'], rev = 1): Story => ({ version: 1, rev, title: ACTIVITY, width: 1200, exports: [], blocks });
  const text = { id: 't1', type: 'text' as const, paragraphs: ['첫 문단'] };

  test('연속 컷으로 넣기 puts the cuts at the end before the logo, closes the strip and selects the new block', async () => {
    HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
      this.setAttribute('open', '');
    };
    const user = userEvent.setup();
    const cutPath = (f: number) => `등록/_도구/컷/스윙 1-abcdef-f${String(f).padStart(5, '0')}.jpg`;
    const cuts = SHEET.candidates.map((f) => ({ src: ref(cutPath(f)), t: f / 30, width: 1080, height: 1920 }));
    const cutAssets = cuts.map((c): AssetInfo => ({ ...photo(c.src.path), ref: c.src, kind: 'cut', takenAt: null }));
    const assets = vi.spyOn(api, 'assets').mockResolvedValueOnce([photo('a.jpg'), VIDEO]).mockResolvedValue([photo('a.jpg'), VIDEO, ...cutAssets]);
    vi.spyOn(api, 'story').mockResolvedValue(base([text, logo]));
    vi.spyOn(api, 'onEvents').mockImplementation(() => () => {});
    vi.spyOn(api, 'videoSheet').mockResolvedValue(SHEET);
    vi.spyOn(api, 'extractCuts').mockResolvedValue(cuts);
    const seq = { id: 's1', type: 'sequence' as const, video: VIDEO.ref, cuts: cuts.map((c, k) => ({ id: `c${k}`, src: c.src, t: c.t })) };
    const command = vi.spyOn(api, 'command').mockResolvedValue(base([text, seq, logo], 2));
    render(<Editor activity={ACTIVITY} onBack={vi.fn()} onOpenSetup={vi.fn()} />);

    const videoTile = await screen.findByRole('button', { name: '스윙 1.mp4, 영상' });
    await user.click(videoTile);
    await screen.findAllByRole('slider');
    // 펼친 영상은 자료 칸에 길이를 적는다
    expect(within(videoTile).getByText('0:10')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: '연속 컷으로 넣기' }));

    await waitFor(() => expect(command).toHaveBeenCalledWith(ACTIVITY, {
      type: 'insertSequence', at: 2, video: VIDEO.ref, cuts: cuts.map((c) => ({ src: c.src, t: c.t })),
    }));
    expect(document.querySelector('dialog.film')).toBeNull();
    expect(assets).toHaveBeenCalledTimes(2); // 새 컷을 그리려고 자료 목록을 다시 읽었다
    await waitFor(() => expect(document.querySelector('.paper section[data-block-id="s1"]')).not.toBeNull());
    expect(document.querySelector('.paper section[data-block-id="s1"]')!.textContent).not.toContain('사진을 찾을 수 없습니다');
    expect(await screen.findByRole('toolbar', { name: /연속 컷/ })).toBeTruthy();
  });

  test('움짤로 넣기 sends insertGif with the video and the made file', async () => {
    HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
      this.setAttribute('open', '');
    };
    const user = userEvent.setup();
    vi.spyOn(api, 'assets').mockResolvedValue([VIDEO]);
    vi.spyOn(api, 'story').mockResolvedValue(base([text]));
    vi.spyOn(api, 'onEvents').mockImplementation(() => () => {});
    vi.spyOn(api, 'videoSheet').mockResolvedValue(SHEET);
    const made = { src: ref('등록/_도구/움짤/스윙 1-abcdef-f00051-00189-x1.gif'), from: 51, to: 189, speed: 1 as const, width: 360, height: 640, bytes: 3_000_000 };
    vi.spyOn(api, 'makeGif').mockResolvedValue(made);
    const command = vi.spyOn(api, 'command').mockResolvedValue(base([text, { id: 'g1', type: 'gif', video: VIDEO.ref, ...made }], 2));
    render(<Editor activity={ACTIVITY} onBack={vi.fn()} onOpenSetup={vi.fn()} />);
    await user.click(await screen.findByRole('button', { name: '스윙 1.mp4, 영상' }));
    await screen.findAllByRole('slider');
    await user.click(screen.getByRole('button', { name: '움짤' }));
    await user.click(screen.getByRole('button', { name: '움짤로 넣기' }));
    await waitFor(() => expect(command).toHaveBeenCalledWith(ACTIVITY, { type: 'insertGif', at: 1, gif: { video: VIDEO.ref, ...made } }));
    expect(await screen.findByRole('toolbar', { name: '움짤 도구' })).toBeTruthy();
  });
});

describe('Editor and sequence cuts in the story', () => {
  const VIDEO: AssetInfo = { ...photo('스윙 1.mp4'), kind: 'video', width: 0, height: 0, topLuma: null };
  const OTHER_VIDEO: AssetInfo = { ...VIDEO, ref: ref('퍼팅.mp4'), name: '퍼팅.mp4' };
  const SHEET = {
    key: 'k1', frameCount: 300, fps: 30 as const, duration: 10, width: 1080, height: 1920, previewWidth: 270, previewHeight: 480,
    motion: new Array<number>(300).fill(0), candidates: [60, 90, 120, 150, 180],
  };
  const base = (blocks: Story['blocks'], rev = 1): Story => ({ version: 1, rev, title: ACTIVITY, width: 1200, exports: [], blocks });
  const text = (id: string) => ({ id, type: 'text' as const, paragraphs: [`${id} 글`] });
  const cutPath = (f: number) => `등록/_도구/컷/스윙 1-abcdef-f${String(f).padStart(5, '0')}.jpg`;
  const cutFile = (f: number) => ({ src: ref(cutPath(f)), t: Math.round((f / 30) * 1000) / 1000, width: 1080, height: 1920 });
  const cutAsset = (f: number): AssetInfo => ({ ...photo(cutPath(f)), ref: ref(cutPath(f)), kind: 'cut', takenAt: null, width: 1080, height: 1920 });
  const sequence = (frames: number[], over: Partial<{ id: string; video: AssetRef }> = {}) => ({
    id: over.id ?? 's1', type: 'sequence' as const, video: over.video ?? VIDEO.ref,
    cuts: frames.map((f, k) => ({ id: `c${k}`, src: ref(cutPath(f)), t: Math.round((f / 30) * 1000) / 1000 })),
  });
  const VIDEO_DRAG = 'application/x-club-video';

  function setup(story: Story, assets: AssetInfo[] = [photo('a.jpg'), VIDEO], listen?: (cb: (rev: number) => void) => void) {
    HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
      this.setAttribute('open', '');
    };
    vi.spyOn(api, 'assets').mockResolvedValue(assets);
    vi.spyOn(api, 'story').mockResolvedValue(story);
    vi.spyOn(api, 'onEvents').mockImplementation((_a, _e, on) => {
      listen?.(on.rev);
      return () => {};
    });
    vi.spyOn(api, 'videoSheet').mockResolvedValue(SHEET);
    render(<Editor activity={ACTIVITY} onBack={vi.fn()} onOpenSetup={vi.fn()} />);
  }

  /** 자료 칸의 영상 칸을 끌어 종이의 넣기 자리에 놓는다(AssetPane이 싣는 그대로). */
  function dropVideo(target: HTMLElement, video: AssetInfo) {
    const tileEl = screen.getByRole('button', { name: new RegExp(`^${video.name.replace('.', '\\.')}, 영상`) });
    const store = new Map<string, string>();
    const start = { setData: (t: string, v: string) => store.set(t, v), getData: (t: string) => store.get(t) ?? '', effectAllowed: 'none', dropEffect: 'none', types: [] as string[] };
    fireEvent.dragStart(tileEl, { dataTransfer: start });
    const carried = { getData: (t: string) => store.get(t) ?? '', types: [...store.keys()], dropEffect: 'none', effectAllowed: 'copy' };
    expect(carried.types).toContain(VIDEO_DRAG);
    fireEvent.dragOver(target, { dataTransfer: carried });
    fireEvent.drop(target, { dataTransfer: carried });
  }

  const slot = (i: number) => document.querySelector(`[data-slot-index="${i}"]`) as HTMLElement;

  test('dropping a video on a slot opens the strip and inserts there', async () => {
    const user = userEvent.setup();
    const cuts = SHEET.candidates.map(cutFile);
    setup(base([text('t1'), text('t2')]));
    vi.spyOn(api, 'extractCuts').mockResolvedValue(cuts);
    const command = vi.spyOn(api, 'command').mockResolvedValue(base([text('t1'), sequence(SHEET.candidates), text('t2')], 2));
    await waitFor(() => expect(slot(1)).not.toBeNull());
    await screen.findByRole('button', { name: '스윙 1.mp4, 영상' });

    dropVideo(slot(1), VIDEO);
    const dialog = await screen.findByRole('dialog', { name: /스윙 1\.mp4/ });
    await within(dialog).findAllByRole('slider');
    expect(command).not.toHaveBeenCalled(); // 놓는 것만으로는 아무것도 넣지 않는다
    await user.click(within(dialog).getByRole('button', { name: '연속 컷으로 넣기' }));
    await waitFor(() => expect(command).toHaveBeenCalledWith(ACTIVITY, {
      type: 'insertSequence', at: 1, video: VIDEO.ref, cuts: cuts.map((c) => ({ src: c.src, t: c.t })),
    }));
    expect(command).toHaveBeenCalledTimes(1);
    expect(command.mock.calls.some(([, c]) => c.type === 'insertPhotos')).toBe(false);
    expect(document.querySelector('dialog.film')).toBeNull();
  });

  test('이 컷만 사진으로 넣기 inserts a one-photo bundle at the same place', async () => {
    const user = userEvent.setup();
    const cut = cutFile(60);
    setup(base([text('t1'), text('t2')]));
    const extract = vi.spyOn(api, 'extractCuts').mockResolvedValue([cut]);
    const single = { id: 'p9', type: 'photos' as const, layout: 'auto' as const, items: [{ id: 'i9', src: cut.src, focus: { x: 0.5, y: 0.5 }, labels: [] }] };
    const command = vi.spyOn(api, 'command').mockResolvedValue(base([text('t1'), single, text('t2')], 2));
    await waitFor(() => expect(slot(1)).not.toBeNull());
    await screen.findByRole('button', { name: '스윙 1.mp4, 영상' });
    // 첫 목록을 받은 뒤: 다시 읽으면 새로 뽑은 컷이 들어 있다
    const assets = vi.mocked(api.assets).mockResolvedValue([photo('a.jpg'), VIDEO, cutAsset(60)]);

    dropVideo(slot(1), VIDEO);
    const dialog = await screen.findByRole('dialog', { name: /스윙 1\.mp4/ });
    await within(dialog).findAllByRole('slider');
    await user.click(within(dialog).getByRole('button', { name: '이 컷만 사진으로 넣기' }));
    await waitFor(() => expect(assets).toHaveBeenCalledTimes(2));

    expect(extract).toHaveBeenCalledWith(ACTIVITY, VIDEO.ref, [60]); // 고른 표시(첫 컷) 하나
    await waitFor(() => expect(command).toHaveBeenCalledWith(ACTIVITY, {
      type: 'insertPhotos', at: 1, photos: [{ src: cut.src, takenAt: null, aspect: 1080 / 1920 }],
    }));
    expect(document.querySelector('dialog.film')).toBeNull();
    // 보통 사진 묶음이 되어 골라지고, 컷 그림이 그려진다
    expect(await screen.findByRole('toolbar', { name: '사진 묶음 도구' })).toBeTruthy();
    const figure = document.querySelector('.paper section[data-block-id="p9"] figure') as HTMLElement;
    expect(figure.textContent).not.toContain('사진을 찾을 수 없습니다');
    // 사진 한 장을 고르면 사진의 도구(글자 추가)가 된다
    fireEvent.click(figure);
    expect(await screen.findByRole('button', { name: '글자 추가' })).toBeTruthy();
  });

  test('after inserting a sequence the block is selected and its 제목 panel is open', async () => {
    const user = userEvent.setup();
    const cuts = SHEET.candidates.map(cutFile);
    setup(base([text('t1')]));
    vi.spyOn(api, 'extractCuts').mockResolvedValue(cuts);
    const command = vi.spyOn(api, 'command').mockResolvedValue(base([text('t1'), sequence(SHEET.candidates)], 2));
    await user.click(await screen.findByRole('button', { name: '스윙 1.mp4, 영상' }));
    const dialog = await screen.findByRole('dialog', { name: /스윙 1\.mp4/ });
    await within(dialog).findAllByRole('slider');
    await user.click(within(dialog).getByRole('button', { name: '연속 컷으로 넣기' }));
    await waitFor(() => expect(command).toHaveBeenCalledWith(ACTIVITY, expect.objectContaining({ type: 'insertSequence', at: 1 })));

    const bar = await screen.findByRole('toolbar', { name: '연속 컷 도구' });
    expect(within(bar).getByRole('button', { name: '제목' }).getAttribute('aria-expanded')).toBe('true');
    const field = await screen.findByRole('textbox', { name: '묶음 제목' }) as HTMLInputElement;
    expect(field.placeholder).toBe('이름 : 한 줄 평');
    await waitFor(() => expect(document.activeElement).toBe(field));
    await user.type(field, 'Allen : 드라이버 한 방{Enter}');
    expect(command).toHaveBeenLastCalledWith(ACTIVITY, {
      type: 'setTitle', blockId: 's1', title: { text: 'Allen : 드라이버 한 방', color: 'auto', size: 34 },
    });

    // 다른 것을 골랐다가 돌아오면 판은 닫혀 있다(넣은 직후에만 연다)
    fireEvent.click(document.querySelector('.paper section[data-block-id="t1"]')!);
    await screen.findByRole('toolbar', { name: '글 도구' });
    fireEvent.click(document.querySelector('.paper section[data-block-id="s1"]')!);
    const again = await screen.findByRole('toolbar', { name: '연속 컷 도구' });
    expect(within(again).getByRole('button', { name: '제목' }).getAttribute('aria-expanded')).toBe('false');
  });

  test('a failed insert does not select a block that turns up later', async () => {
    const user = userEvent.setup();
    let onRev!: (rev: number) => void;
    setup(base([text('t1')]), [photo('a.jpg'), VIDEO], (cb) => {
      onRev = cb;
    });
    vi.spyOn(api, 'extractCuts').mockResolvedValue(SHEET.candidates.map(cutFile));
    vi.spyOn(api, 'command').mockRejectedValue(new Error('끊김'));
    await user.click(await screen.findByRole('button', { name: '스윙 1.mp4, 영상' }));
    const dialog = await screen.findByRole('dialog', { name: /스윙 1\.mp4/ });
    await within(dialog).findAllByRole('slider');
    await user.click(within(dialog).getByRole('button', { name: '연속 컷으로 넣기' }));
    await waitFor(() => expect(document.querySelector('.save-state')!.getAttribute('role')).toBe('alert'));

    // 다른 창에서 연속 컷이 들어왔다: 고르지 않는다
    vi.mocked(api.story).mockResolvedValue(base([text('t1'), sequence(SHEET.candidates)], 5));
    await act(async () => onRev(5));
    await waitFor(() => expect(document.querySelector('.paper section[data-block-id="s1"]')).not.toBeNull());
    expect(screen.queryByRole('toolbar')).toBeNull();
  });

  test('컷 바꾸기 opens the strip with the block\'s frames and sends setSequenceCuts', async () => {
    const user = userEvent.setup();
    const frames = [60, 75, 90, 105];
    setup(base([text('t1'), { ...sequence(frames), title: { text: 'Allen : 굿샷', color: 'auto', size: 34 } }]));
    const next = [61, 75, 90, 105];
    const extract = vi.spyOn(api, 'extractCuts').mockResolvedValue(next.map(cutFile));
    const command = vi.spyOn(api, 'command').mockResolvedValue(base([text('t1'), sequence(next)], 2));
    await waitFor(() => expect(document.querySelector('.paper section[data-block-id="s1"]')).not.toBeNull());
    fireEvent.click(document.querySelector('.paper section[data-block-id="s1"]')!);
    const bar = await screen.findByRole('toolbar', { name: '연속 컷 도구' });
    expect(within(bar).getAllByRole('button').map((b) => b.getAttribute('aria-label') ?? b.textContent)).toEqual(['컷 바꾸기', '제목', '회원', '연속 컷 지우기']);
    await user.click(within(bar).getByRole('button', { name: '컷 바꾸기' }));

    const dialog = await screen.findByRole('dialog', { name: /스윙 1\.mp4/ });
    const sliders = await within(dialog).findAllByRole('slider');
    expect(sliders.map((s) => Number(s.getAttribute('aria-valuenow')))).toEqual(frames);
    expect(within(dialog).queryByRole('group', { name: '만들 것' })).toBeNull(); // 움짤로 바꿀 수 없다
    expect(within(dialog).queryByRole('button', { name: '이 컷만 사진으로 넣기' })).toBeNull();
    expect(within(dialog).queryByRole('button', { name: '연속 컷으로 넣기' })).toBeNull();

    sliders[0]!.focus();
    await user.keyboard('{ArrowRight}');
    await user.click(within(dialog).getByRole('button', { name: '컷 바꾸기' }));
    expect(extract).toHaveBeenCalledWith(ACTIVITY, VIDEO.ref, next);
    await waitFor(() => expect(command).toHaveBeenCalledWith(ACTIVITY, {
      type: 'setSequenceCuts', blockId: 's1', cuts: next.map(cutFile).map((c) => ({ src: c.src, t: c.t })),
    }));
    expect(command).toHaveBeenCalledTimes(1); // 제목·자리는 건드리지 않는다(새 블록도 없다)
    expect(document.querySelector('dialog.film')).toBeNull();
  });

  test('a video used by a sequence block is marked 사용됨', async () => {
    const gif = {
      id: 'g1', type: 'gif' as const, video: OTHER_VIDEO.ref, from: 20, to: 49, speed: 1 as const,
      src: ref('등록/_도구/움짤/퍼팅-abc123-f00020-00049-x1.gif'), width: 360, height: 640, bytes: 3_200_000,
    };
    const third: AssetInfo = { ...VIDEO, ref: ref('어프로치.mp4'), name: '어프로치.mp4' };
    setup(base([sequence([60, 75, 90, 105]), gif]), [photo('a.jpg'), VIDEO, OTHER_VIDEO, third]);
    const used = (name: string) => screen.getByRole('button', { name: new RegExp(`^${name.replace('.', '\\.')}, 영상`) });
    await waitFor(() => expect(used('스윙 1.mp4').getAttribute('aria-label')).toBe('스윙 1.mp4, 영상, 사용됨'));
    expect(used('스윙 1.mp4').classList.contains('is-used')).toBe(true);
    expect(within(used('스윙 1.mp4')).getByText('사용됨')).toBeTruthy();
    expect(used('퍼팅.mp4').getAttribute('aria-label')).toBe('퍼팅.mp4, 영상, 사용됨'); // 움짤에 쓴 영상도
    expect(used('어프로치.mp4').getAttribute('aria-label')).toBe('어프로치.mp4, 영상');
    expect(used('어프로치.mp4').classList.contains('is-used')).toBe(false);
  });

  test('a sequence block can be moved, deleted and brought back with undo', async () => {
    const seq = sequence([60, 75, 90, 105]);
    setup(base([text('t1'), seq, text('t2')]));
    const command = vi.spyOn(api, 'command')
      .mockResolvedValueOnce(base([seq, text('t1'), text('t2')], 2))
      .mockResolvedValueOnce(base([text('t1'), text('t2')], 3));
    const undo = vi.spyOn(api, 'undo').mockResolvedValue(base([seq, text('t1'), text('t2')], 4));
    await waitFor(() => expect(document.querySelector('.paper section[data-block-id="s1"]')).not.toBeNull());

    // 블록 손잡이로 고르고 Alt+↑로 옮긴다
    fireEvent.click(screen.getByRole('button', { name: '2번째 블록, 끌어서 순서 바꾸기' }));
    await screen.findByRole('toolbar', { name: '연속 컷 도구' });
    fireEvent.keyDown(document, { key: 'ArrowUp', altKey: true });
    await waitFor(() => expect(command).toHaveBeenLastCalledWith(ACTIVITY, { type: 'moveBlock', blockId: 's1', to: 0 }));
    await waitFor(() => expect(document.querySelector('.paper .story > section')!.getAttribute('data-block-id')).toBe('s1'));

    fireEvent.keyDown(document, { key: 'Delete' });
    await waitFor(() => expect(command).toHaveBeenLastCalledWith(ACTIVITY, { type: 'removeBlock', blockId: 's1' }));
    await waitFor(() => expect(document.querySelector('.paper section[data-block-id="s1"]')).toBeNull());
    expect(screen.queryByRole('toolbar')).toBeNull();

    fireEvent.keyDown(document, { key: 'z', ctrlKey: true });
    await waitFor(() => expect(undo).toHaveBeenCalledWith(ACTIVITY)); // undo waits a tick for any pending value (Task 12)
    await waitFor(() => expect(document.querySelector('.paper section[data-block-id="s1"]')).not.toBeNull());
    expect(document.querySelectorAll('.paper section[data-block-id="s1"] figure[data-cut-id]')).toHaveLength(4);
  });
  const made = (from: number, to: number, speed: 1 | 0.5) => ({
    src: ref(`등록/_도구/움짤/스윙 1-abcdef-f${String(from).padStart(5, '0')}-${String(to).padStart(5, '0')}-${speed === 1 ? 'x1' : 'x05'}.gif`),
    from, to, speed, width: 360, height: 640, bytes: 2_000_000 + from,
  });
  const gifBlock = (over: Partial<{ id: string; video: AssetRef; speed: 1 | 0.5 }> = {}) => ({
    id: over.id ?? 'g1', type: 'gif' as const, video: over.video ?? VIDEO.ref, ...made(20, 49, over.speed ?? 1),
  });
  const gifAssetOf = (g: { src: AssetRef; bytes: number }): AssetInfo => ({
    ref: g.src, aliases: [], kind: 'gif', name: g.src.path.split('/').pop()!, bytes: g.bytes, width: 360, height: 640, takenAt: null, topLuma: null,
  });

  test('구간 바꾸기 opens the strip locked to 움짤 with the block\'s range and sends setGifRange', async () => {
    const user = userEvent.setup();
    const g = gifBlock({ speed: 0.5 });
    setup(base([text('t1'), g]), [photo('a.jpg'), VIDEO, gifAssetOf(g)]);
    const next = made(21, 49, 0.5);
    const makeGif = vi.spyOn(api, 'makeGif').mockResolvedValue(next);
    const command = vi.spyOn(api, 'command').mockResolvedValue(base([text('t1'), { ...g, ...next }], 2));
    await waitFor(() => expect(document.querySelector('.paper section[data-block-id="g1"]')).not.toBeNull());
    fireEvent.click(document.querySelector('.paper section[data-block-id="g1"]')!);
    const bar = await screen.findByRole('toolbar', { name: '움짤 도구' });
    await user.click(within(bar).getByRole('button', { name: '구간 바꾸기' }));

    const dialog = await screen.findByRole('dialog', { name: /스윙 1\.mp4/ });
    const start = await within(dialog).findByRole('slider', { name: /^시작/ });
    expect(Number(start.getAttribute('aria-valuenow'))).toBe(20);
    expect(Number(within(dialog).getByRole('slider', { name: /^끝/ }).getAttribute('aria-valuenow'))).toBe(49);
    expect(within(dialog).queryByRole('group', { name: '만들 것' })).toBeNull(); // 연속 컷으로 바꿀 수 없다
    expect(within(dialog).getByRole('button', { name: '느리게' }).getAttribute('aria-pressed')).toBe('true');
    expect(within(dialog).queryByRole('button', { name: '움짤로 넣기' })).toBeNull();

    start.focus();
    await user.keyboard('{ArrowRight}');
    await user.click(within(dialog).getByRole('button', { name: '구간 바꾸기' }));
    expect(makeGif).toHaveBeenCalledWith(ACTIVITY, VIDEO.ref, { from: 21, to: 49, speed: 0.5 });
    await waitFor(() => expect(command).toHaveBeenCalledWith(ACTIVITY, { type: 'setGifRange', blockId: 'g1', gif: { video: VIDEO.ref, ...next } }));
    expect(command).toHaveBeenCalledTimes(1);
    expect(document.querySelector('dialog.film')).toBeNull();
  });

  test('the speed button remakes the gif for the same range and sends setGifRange', async () => {
    const user = userEvent.setup();
    const g = gifBlock();
    setup(base([text('t1'), g]), [photo('a.jpg'), VIDEO, gifAssetOf(g)]);
    // 속도 1의 파일은 구간의 한 장 건너 한 장이다(S15): 새 값은 서버가 돌려준 파일에서 온다
    const slow = { ...made(20, 49, 0.5), bytes: 4_100_000 };
    let finish!: (v: typeof slow) => void;
    const makeGif = vi.spyOn(api, 'makeGif').mockImplementation(() => new Promise((r) => { finish = r; }));
    const assets = vi.mocked(api.assets);
    const command = vi.spyOn(api, 'command').mockResolvedValue(base([text('t1'), { ...g, ...slow }], 2));
    await waitFor(() => expect(document.querySelector('.paper section[data-block-id="g1"]')).not.toBeNull());
    fireEvent.click(document.querySelector('.paper section[data-block-id="g1"]')!);
    const bar = await screen.findByRole('toolbar', { name: '움짤 도구' });
    expect(within(bar).getByRole('button', { name: '보통 속도' }).getAttribute('aria-pressed')).toBe('true');
    await user.click(within(bar).getByRole('button', { name: '느리게' }));

    expect(makeGif).toHaveBeenCalledWith(ACTIVITY, VIDEO.ref, { from: 20, to: 49, speed: 0.5 });
    expect(await screen.findByText('움짤을 만드는 중입니다')).toBeTruthy();
    const calls = assets.mock.calls.length;
    await act(async () => finish(slow));
    await waitFor(() => expect(command).toHaveBeenCalledWith(ACTIVITY, { type: 'setGifRange', blockId: 'g1', gif: { video: VIDEO.ref, ...slow } }));
    expect(assets.mock.calls.length).toBeGreaterThan(calls); // 새 파일을 그리려고 목록을 다시 읽었다
    expect(screen.queryByText('움짤을 만드는 중입니다')).toBeNull();
    // 같은 속도를 다시 누르면 아무것도 하지 않는다
    await user.click(within(screen.getByRole('toolbar', { name: '움짤 도구' })).getByRole('button', { name: '느리게' }));
    expect(makeGif).toHaveBeenCalledTimes(1);
  });

  test('a running speed remake keeps the gif buttons off across reselection, and does not overwrite a range that changed meanwhile', async () => {
    const user = userEvent.setup();
    const g = gifBlock();
    setup(base([text('t1'), g]), [photo('a.jpg'), VIDEO, gifAssetOf(g)]);
    let finish!: (v: ReturnType<typeof made>) => void;
    const makeGif = vi.spyOn(api, 'makeGif').mockImplementation(() => new Promise((r) => { finish = r; }));
    const command = vi.spyOn(api, 'command');
    await waitFor(() => expect(document.querySelector('.paper section[data-block-id="g1"]')).not.toBeNull());
    fireEvent.click(document.querySelector('.paper section[data-block-id="g1"]')!);
    await user.click(within(await screen.findByRole('toolbar', { name: '움짤 도구' })).getByRole('button', { name: '느리게' }));
    expect(makeGif).toHaveBeenCalledTimes(1);

    // 고르기를 풀었다가 다시 골라도(도구 띠가 새로 생겨도) 만드는 중이다: 구간·속도 단추는 꺼져 있다
    (document.activeElement as HTMLElement | null)?.blur();
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('toolbar')).toBeNull());
    fireEvent.click(document.querySelector('.paper section[data-block-id="g1"]')!);
    const bar = await screen.findByRole('toolbar', { name: '움짤 도구' });
    expect(within(bar).getByText('움짤을 만드는 중입니다')).toBeTruthy();
    for (const name of ['구간 바꾸기', '보통 속도', '느리게']) expect(within(bar).getByRole('button', { name }).getAttribute('aria-disabled'), name).toBe('true');
    await user.click(within(bar).getByRole('button', { name: '보통 속도' }));
    await user.click(within(bar).getByRole('button', { name: '구간 바꾸기' }));
    expect(makeGif).toHaveBeenCalledTimes(1);
    expect(document.querySelector('dialog.film')).toBeNull();

    // 그사이 블록의 구간이 바뀌었다(되돌리기): 늦게 끝난 속도 바꾸기는 새 구간을 덮어쓰지 않는다
    const newer = { ...g, ...made(30, 59, 1) };
    const undo = vi.spyOn(api, 'undo').mockResolvedValue(base([text('t1'), newer], 3));
    fireEvent.keyDown(document, { key: 'z', ctrlKey: true });
    await waitFor(() => expect(undo).toHaveBeenCalledTimes(1));
    await act(async () => {});
    await act(async () => finish(made(20, 49, 0.5)));
    await waitFor(() => expect(screen.queryByText('움짤을 만드는 중입니다')).toBeNull());
    expect(command).not.toHaveBeenCalled();
  });

  test('a failed remake shows the server\'s sentence when there is one, else one general sentence', async () => {
    const user = userEvent.setup();
    const g = gifBlock();
    setup(base([text('t1'), g]), [photo('a.jpg'), VIDEO, gifAssetOf(g)]);
    const FFMPEG_MISSING = '영상 기능에 필요한 ffmpeg을 찾지 못했습니다. npm install을 다시 실행하세요.';
    const makeGif = vi.spyOn(api, 'makeGif')
      .mockRejectedValueOnce(new ApiError(500, FFMPEG_MISSING))
      .mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await waitFor(() => expect(document.querySelector('.paper section[data-block-id="g1"]')).not.toBeNull());
    fireEvent.click(document.querySelector('.paper section[data-block-id="g1"]')!);
    const bar = await screen.findByRole('toolbar', { name: '움짤 도구' });
    await user.click(within(bar).getByRole('button', { name: '느리게' }));
    expect((await within(bar).findByRole('alert')).textContent).toBe(FFMPEG_MISSING);
    expect(within(bar).getByRole('button', { name: '느리게' }).getAttribute('aria-disabled')).toBeNull();
    await user.click(within(bar).getByRole('button', { name: '느리게' }));
    await waitFor(() => expect(within(bar).getByRole('alert').textContent).toBe('움짤을 만들지 못했습니다. 다시 시도하세요.'));
    expect(makeGif).toHaveBeenCalledTimes(2);
  });

  test('dropping a video on a slot and choosing 움짤 inserts the gif there', async () => {
    const user = userEvent.setup();
    setup(base([text('t1'), text('t2')]));
    const file = made(51, 189, 1);
    const makeGif = vi.spyOn(api, 'makeGif').mockResolvedValue(file);
    const added = { id: 'g9', type: 'gif' as const, video: VIDEO.ref, ...file };
    const command = vi.spyOn(api, 'command').mockResolvedValue(base([text('t1'), added, text('t2')], 2));
    await waitFor(() => expect(slot(1)).not.toBeNull());
    await screen.findByRole('button', { name: '스윙 1.mp4, 영상' });
    dropVideo(slot(1), VIDEO);
    const dialog = await screen.findByRole('dialog', { name: /스윙 1\.mp4/ });
    await within(dialog).findAllByRole('slider');
    await user.click(within(dialog).getByRole('button', { name: '움짤' }));
    await user.click(within(dialog).getByRole('button', { name: '움짤로 넣기' }));
    expect(makeGif).toHaveBeenCalledWith(ACTIVITY, VIDEO.ref, { from: 51, to: 189, speed: 1 });
    await waitFor(() => expect(command).toHaveBeenCalledWith(ACTIVITY, { type: 'insertGif', at: 1, gif: { video: VIDEO.ref, ...file } }));
    expect(command).toHaveBeenCalledTimes(1);
    expect(await screen.findByRole('toolbar', { name: '움짤 도구' })).toBeTruthy();
  });

  test('the slot of a dropped video follows its block when the story changes while the strip is open', async () => {
    const user = userEvent.setup();
    let onRev!: (rev: number) => void;
    setup(base([text('t1'), text('t2')]), [photo('a.jpg'), VIDEO], (cb) => { onRev = cb; });
    const cuts = SHEET.candidates.map(cutFile);
    vi.spyOn(api, 'extractCuts').mockResolvedValue(cuts);
    const command = vi.spyOn(api, 'command').mockResolvedValue(base([text('t0'), text('t1'), text('t2')], 6));
    await waitFor(() => expect(slot(1)).not.toBeNull());
    await screen.findByRole('button', { name: '스윙 1.mp4, 영상' });
    dropVideo(slot(1), VIDEO); // t2 앞
    const dialog = await screen.findByRole('dialog', { name: /스윙 1\.mp4/ });
    await within(dialog).findAllByRole('slider');
    // 띠가 열린 동안 다른 창에서 맨 앞에 글이 들어왔다: t2는 이제 세 번째다
    vi.mocked(api.story).mockResolvedValue(base([text('t0'), text('t1'), text('t2')], 5));
    await act(async () => onRev(5));
    await waitFor(() => expect(document.querySelector('.paper section[data-block-id="t0"]')).not.toBeNull());
    await user.click(within(dialog).getByRole('button', { name: '연속 컷으로 넣기' }));
    await waitFor(() => expect(command).toHaveBeenCalledWith(ACTIVITY, expect.objectContaining({ type: 'insertSequence', at: 2 })));
  });

  test.each(['sequence', 'photo', 'gif'] as const)('when the block after the slot is gone, the %s goes to the end', async (kind) => {
    const user = userEvent.setup();
    let onRev!: (rev: number) => void;
    setup(base([text('t1'), text('t2'), { id: 'logo', type: 'logo' }]), [photo('a.jpg'), VIDEO], (cb) => { onRev = cb; });
    vi.spyOn(api, 'extractCuts').mockResolvedValue(kind === 'photo' ? [cutFile(60)] : SHEET.candidates.map(cutFile));
    vi.spyOn(api, 'makeGif').mockResolvedValue(made(51, 189, 1));
    const command = vi.spyOn(api, 'command').mockResolvedValue(base([text('t1'), { id: 'logo', type: 'logo' }], 6));
    await waitFor(() => expect(slot(1)).not.toBeNull());
    await screen.findByRole('button', { name: '스윙 1.mp4, 영상' });
    dropVideo(slot(1), VIDEO); // t2 앞
    const dialog = await screen.findByRole('dialog', { name: /스윙 1\.mp4/ });
    await within(dialog).findAllByRole('slider');
    vi.mocked(api.story).mockResolvedValue(base([text('t1'), { id: 'logo', type: 'logo' }], 5)); // t2를 지웠다
    await act(async () => onRev(5));
    await waitFor(() => expect(document.querySelector('.paper section[data-block-id="t2"]')).toBeNull());
    if (kind === 'gif') await user.click(within(dialog).getByRole('button', { name: '움짤' }));
    const submit = { sequence: '연속 컷으로 넣기', photo: '이 컷만 사진으로 넣기', gif: '움짤로 넣기' }[kind];
    await user.click(within(dialog).getByRole('button', { name: submit }));
    const type = { sequence: 'insertSequence', photo: 'insertPhotos', gif: 'insertGif' }[kind];
    // 맨 끝(로고 앞): 서버가 로고 앞으로 놓는 자리 = 문서의 블록 수
    await waitFor(() => expect(command).toHaveBeenCalledWith(ACTIVITY, expect.objectContaining({ type, at: 2 })));
  });
});
