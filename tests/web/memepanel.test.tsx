// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, test, vi } from 'vitest';
import type { AssetInfo } from '../../src/core/library';
import type { LibraryMeme } from '../../src/core/memes';
import type { Block, Story } from '../../src/core/types';
import { Editor } from '../../src/web/App';
import { api, ApiError } from '../../src/web/api';
import { DRAG_TYPE } from '../../src/web/AssetPane';
import { MEME_DRAG_TYPE, MEMES_EMPTY, MemePanel } from '../../src/web/MemePanel';
import { StoryPane } from '../../src/web/StoryPane';

// 자료 칸의 "짤 찾기"와 "최근 짤"(짤 설계 7장, 8장).
const ACTIVITY = '20260524 베르힐 영종 CC';
const GOOGLE = 'https://www.google.com/search?tbm=isch&q=%EB%AC%B4%ED%95%9C%EB%8F%84%EC%A0%84%20%EC%A2%8C%EC%A0%88';
const NAVER = 'https://search.naver.com/search.naver?where=image&query=%EB%AC%B4%ED%95%9C%EB%8F%84%EC%A0%84%20%EC%A2%8C%EC%A0%88';
const PENDING = '짤을 넣는 중입니다';

const meme = (id: string, name: string, usedAt: number, width = 640, height = 360): LibraryMeme => ({
  id, name, width, height, bytes: 100, addedAt: 1, usedAt,
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.localStorage.clear();
});

function showPanel(list: LibraryMeme[], reloadKey = 0) {
  const memes = vi.spyOn(api, 'memes').mockResolvedValue(list);
  const onSearch = vi.fn();
  const onPlace = vi.fn(async (_id: string) => {});
  const view = render(<MemePanel reloadKey={reloadKey} onSearch={onSearch} onPlace={onPlace} />);
  return { memes, onSearch, onPlace, rerender: (key: number) => view.rerender(<MemePanel reloadKey={key} onSearch={onSearch} onPlace={onPlace} />) };
}
const search = () => screen.getByRole('textbox', { name: '짤 찾기' });
const button = (name: string) => screen.getByRole('button', { name });
const recent = () => screen.getByRole('list', { name: '최근 짤' });
/** 최근 짤 칸의 이름(화면에 놓인 순서) */
const tileNames = () => within(recent()).getAllByRole('button').map((b) => b.getAttribute('aria-label'));
const tile = (name: string) => within(recent()).getByRole('button', { name });

describe('짤 찾기', () => {
  test('the term opens Google or Naver image search in a new tab and becomes the paste name', async () => {
    const user = userEvent.setup();
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    const { onSearch } = showPanel([]);
    await user.type(search(), '무한도전 좌절');
    await user.click(button('구글'));
    expect(open).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenLastCalledWith(GOOGLE, '_blank', 'noopener');
    expect(onSearch).toHaveBeenLastCalledWith('무한도전 좌절');
    await user.click(button('네이버'));
    expect(open).toHaveBeenCalledTimes(2);
    expect(open).toHaveBeenLastCalledWith(NAVER, '_blank', 'noopener');
    expect(onSearch).toHaveBeenCalledTimes(2);
  });

  test('an empty or blank term leaves both buttons off, and Enter does nothing', async () => {
    const user = userEvent.setup();
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    const { onSearch } = showPanel([]);
    expect((button('구글') as HTMLButtonElement).disabled).toBe(true);
    expect((button('네이버') as HTMLButtonElement).disabled).toBe(true);
    await user.type(search(), '   {Enter}');
    expect((button('구글') as HTMLButtonElement).disabled).toBe(true);
    expect((button('네이버') as HTMLButtonElement).disabled).toBe(true);
    expect(open).not.toHaveBeenCalled();
    expect(onSearch).not.toHaveBeenCalled();
  });

  test('Enter in the search box opens Google; the term is trimmed', async () => {
    const user = userEvent.setup();
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    const { onSearch } = showPanel([]);
    await user.type(search(), '  무한도전 좌절 {Enter}');
    expect(open).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenLastCalledWith(GOOGLE, '_blank', 'noopener');
    expect(onSearch).toHaveBeenCalledTimes(1);
    expect(onSearch).toHaveBeenLastCalledWith('무한도전 좌절');
  });
});

describe('최근 짤', () => {
  test('memes show newest used first, as thumbnails that keep their shape', async () => {
    showPanel([meme('a', '박수', 1), meme('b', '무한도전 좌절', 3, 300, 600), meme('c', '좌절 금지', 2)]);
    await waitFor(() => expect(tileNames()).toEqual(['무한도전 좌절', '좌절 금지', '박수']));
    const tall = tile('무한도전 좌절');
    expect(tall.style.aspectRatio.replace(/\s/g, '')).toBe('300/600');
    expect(new URL((tall.querySelector('img') as HTMLImageElement).src).pathname).toBe('/api/memes/b/image');
    expect(screen.queryByText(MEMES_EMPTY)).toBeNull();
  });

  test('the name filter keeps only names that contain it, ignoring case', async () => {
    const user = userEvent.setup();
    showPanel([meme('a', '무한도전 좌절', 4), meme('b', '박수', 3), meme('c', '좌절 금지', 2), meme('d', 'OK Sign', 1)]);
    const filter = await screen.findByRole('textbox', { name: '이름으로 거르기' });
    await user.type(filter, '좌절');
    expect(tileNames()).toEqual(['무한도전 좌절', '좌절 금지']);
    await user.clear(filter);
    await user.type(filter, 'ok');
    expect(tileNames()).toEqual(['OK Sign']);
    await user.clear(filter);
    await user.type(filter, '없는 이름');
    expect(screen.queryByRole('list', { name: '최근 짤' })).toBeNull();
    expect(screen.getByText('이름에 ‘없는 이름’이 든 짤이 없습니다.')).toBeTruthy();
  });

  test('an empty list shows one line about how memes get here, and no name filter', async () => {
    const { memes } = showPanel([]);
    expect(await screen.findByText(MEMES_EMPTY)).toBeTruthy();
    expect(MEMES_EMPTY).toContain('Ctrl+V');
    expect(memes).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('textbox', { name: '이름으로 거르기' })).toBeNull();
  });

  test('a new reload key reads the list again (a paste or the extension added a meme)', async () => {
    const { memes, rerender } = showPanel([]);
    await screen.findByText(MEMES_EMPTY);
    memes.mockResolvedValue([meme('a', '박수', 1)]);
    rerender(1);
    await waitFor(() => expect(tileNames()).toEqual(['박수']));
    expect(memes).toHaveBeenCalledTimes(2);
  });

  test('pick one, then 이 자리에 넣기 hands its id over; the button rests while it goes in', async () => {
    const user = userEvent.setup();
    const { onPlace } = showPanel([meme('a', '무한도전 좌절', 2), meme('b', '박수', 1)]);
    await waitFor(() => expect(tileNames()).toHaveLength(2));
    expect(screen.queryByRole('button', { name: '이 자리에 넣기' })).toBeNull(); // 고르기 전에는 없다
    await user.click(tile('박수'));
    expect(tile('박수').getAttribute('aria-pressed')).toBe('true');
    expect(tile('무한도전 좌절').getAttribute('aria-pressed')).toBe('false');
    let finish!: () => void;
    onPlace.mockImplementationOnce(() => new Promise<void>((r) => { finish = r; }));
    await user.click(button('이 자리에 넣기'));
    expect(onPlace).toHaveBeenCalledWith('b');
    expect((button('이 자리에 넣기') as HTMLButtonElement).disabled).toBe(true);
    await act(async () => finish());
    expect((button('이 자리에 넣기') as HTMLButtonElement).disabled).toBe(false);
    // 다시 누르면 고른 것이 풀린다
    await user.click(tile('박수'));
    expect(tile('박수').getAttribute('aria-pressed')).toBe('false');
    expect(screen.queryByRole('button', { name: '이 자리에 넣기' })).toBeNull();
  });

  test('dragging a thumbnail carries its library id and nothing the photo drops would take', async () => {
    showPanel([meme('a', '박수', 1)]);
    await waitFor(() => expect(tileNames()).toEqual(['박수']));
    const store = new Map<string, string>();
    const dataTransfer = { setData: vi.fn((t: string, v: string) => store.set(t, v)), setDragImage: vi.fn(), effectAllowed: 'none', types: [] as string[] };
    fireEvent.dragStart(tile('박수'), { dataTransfer });
    expect([...store]).toEqual([[MEME_DRAG_TYPE, 'a']]);
    expect(store.has(DRAG_TYPE)).toBe(false);
    expect(dataTransfer.effectAllowed).toBe('copy');
  });

  test('the section folds away and remembers that', async () => {
    const user = userEvent.setup();
    showPanel([meme('a', '박수', 1)]);
    const toggle = button('짤');
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    await user.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('textbox', { name: '짤 찾기' })).toBeNull();
    cleanup();
    showPanel([meme('a', '박수', 1)]);
    expect(button('짤').getAttribute('aria-expanded')).toBe('false');
    expect(await screen.findByText('최근 1개')).toBeTruthy(); // 접혀도 몇 개인지는 보인다
  });
});

describe('이름 바꾸기와 목록에서 빼기', () => {
  async function pick(name: string, list = [meme('a', '무한도전 좌절', 2), meme('b', '박수', 1)]) {
    const user = userEvent.setup();
    const shown = showPanel(list);
    await waitFor(() => expect(tileNames()).toHaveLength(list.length));
    await user.click(tile(name));
    return { user, ...shown };
  }
  const nameField = () => screen.getByRole('textbox', { name: '짤 이름' }) as HTMLInputElement;

  test('Enter saves a new name; the list shows it', async () => {
    const { user } = await pick('박수');
    const rename = vi.spyOn(api, 'renameMeme').mockResolvedValue(meme('b', '물개 박수', 1));
    await user.click(button('이름 바꾸기'));
    expect(nameField().value).toBe('박수');
    await user.clear(nameField());
    await user.type(nameField(), '물개 박수{Enter}');
    expect(rename).toHaveBeenCalledTimes(1);
    expect(rename).toHaveBeenCalledWith('b', '물개 박수');
    await waitFor(() => expect(screen.queryByRole('textbox', { name: '짤 이름' })).toBeNull());
    expect(tileNames()).toEqual(['무한도전 좌절', '물개 박수']);
  });

  test('leaving the field saves too', async () => {
    const { user } = await pick('박수');
    const rename = vi.spyOn(api, 'renameMeme').mockResolvedValue(meme('b', '물개 박수', 1));
    await user.click(button('이름 바꾸기'));
    await user.clear(nameField());
    await user.type(nameField(), '물개 박수');
    await user.click(search());
    await waitFor(() => expect(rename).toHaveBeenCalledWith('b', '물개 박수'));
    expect(rename).toHaveBeenCalledTimes(1);
  });

  test('Esc puts the name back without asking the server; an unchanged name is not sent', async () => {
    const { user } = await pick('박수');
    const rename = vi.spyOn(api, 'renameMeme');
    await user.click(button('이름 바꾸기'));
    await user.type(nameField(), '를 칩시다{Escape}');
    expect(screen.queryByRole('textbox', { name: '짤 이름' })).toBeNull();
    expect(tileNames()).toEqual(['무한도전 좌절', '박수']);
    await user.click(button('이름 바꾸기'));
    await user.type(nameField(), '{Enter}');
    expect(screen.queryByRole('textbox', { name: '짤 이름' })).toBeNull();
    expect(rename).not.toHaveBeenCalled();
  });

  test('an empty name gets the server\'s reason and keeps the field open', async () => {
    const { user } = await pick('박수');
    const rename = vi.spyOn(api, 'renameMeme').mockRejectedValue(new ApiError(400, '이름을 1~120자로 적어 주세요'));
    await user.click(button('이름 바꾸기'));
    await user.clear(nameField());
    await user.type(nameField(), '{Enter}');
    expect(rename).toHaveBeenCalledWith('b', '');
    expect((await screen.findByRole('alert')).textContent).toBe('이름을 1~120자로 적어 주세요');
    expect(nameField()).toBeTruthy();
  });

  test('목록에서 빼기 takes it off the list (the activity keeps its copy)', async () => {
    const { user } = await pick('박수');
    const remove = vi.spyOn(api, 'removeMeme').mockResolvedValue();
    await user.click(button('목록에서 빼기'));
    expect(remove).toHaveBeenCalledWith('b');
    await waitFor(() => expect(tileNames()).toEqual(['무한도전 좌절']));
    expect(screen.queryByRole('button', { name: '목록에서 빼기' })).toBeNull();
  });

  test('a refused removal says why and keeps the meme', async () => {
    const { user } = await pick('박수');
    vi.spyOn(api, 'removeMeme').mockRejectedValue(new ApiError(404, '최근 짤 목록에 없는 짤입니다'));
    await user.click(button('목록에서 빼기'));
    expect((await screen.findByRole('alert')).textContent).toContain('최근 짤 목록에 없는 짤입니다');
    expect(tileNames()).toEqual(['무한도전 좌절', '박수']);
  });
});

// ---------- 편집 화면 안에서 ----------
const memeAsset = (name: string, width = 640, height = 360): AssetInfo => ({
  ref: { root: 'activity', path: `등록/_도구/짤/${name}.png` }, aliases: [], kind: 'meme', name: `${name}.png`,
  bytes: 100, width, height, takenAt: null, topLuma: null,
});
const photoAsset: AssetInfo = {
  ref: { root: 'activity', path: 'a.jpg' }, aliases: [], kind: 'photo', name: 'a.jpg', bytes: 10, width: 400, height: 300, takenAt: 1, topLuma: 0.5,
};
const text = (id: string): Block => ({ id, type: 'text', paragraphs: ['첫 문단'] });
const photos: Block = { id: 'p1', type: 'photos', layout: 'auto', items: [{ id: 'i1', src: photoAsset.ref, focus: { x: 0.5, y: 0.5 }, labels: [] }] };
const memeBlock = (id: string, layout: 'half' | 'row', ...memes: AssetInfo[]): Block => ({
  id, type: 'photos', layout, items: memes.map((m, i) => ({ id: `${id}-${i}`, src: m.ref, focus: { x: 0.5, y: 0.5 }, labels: [] })),
});
const storyOf = (rev: number, ...blocks: Block[]): Story => ({ version: 1, rev, title: ACTIVITY, width: 1200, exports: [], blocks });
const photoOf = (a: AssetInfo) => ({ src: a.ref, takenAt: null, aspect: a.width / a.height });
const libraryOf = (id: string, a: AssetInfo): LibraryMeme => meme(id, a.name, 9, a.width, a.height);

function showEditor(start: Story, library: LibraryMeme[], known: AssetInfo[] = []) {
  const list = [...known];
  vi.spyOn(api, 'assets').mockImplementation(async () => [...list]);
  vi.spyOn(api, 'story').mockResolvedValue(start);
  vi.spyOn(api, 'onEvents').mockImplementation(() => () => {});
  const memes = vi.spyOn(api, 'memes').mockResolvedValue(library);
  const command = vi.spyOn(api, 'command');
  /** 보관함에서 꺼낼 짤: id → 활동 폴더에 놓인 자료 */
  const copies = new Map<string, AssetInfo>();
  const fromLibrary = vi.spyOn(api, 'memeFromLibrary').mockImplementation(async (_a, id) => {
    const asset = copies.get(id)!;
    list.push(asset);
    return { asset, meme: libraryOf(id, asset) };
  });
  render(<Editor activity={ACTIVITY} onBack={vi.fn()} onOpenSetup={vi.fn()} />);
  return { memes, command, fromLibrary, copies, list };
}
const paperReady = () => waitFor(() => expect(document.querySelector('.paper-box')).not.toBeNull());
const pngFile = () => new File([new Uint8Array([137, 80, 78, 71])], '캡처.png', { type: 'image/png' });
function pasteImage(file: File): Event {
  const ev = new Event('paste', { bubbles: true, cancelable: true });
  Object.defineProperty(ev, 'clipboardData', {
    value: { files: [file], items: [{ kind: 'file', type: file.type, getAsFile: () => file }], types: ['Files'], getData: () => '' },
  });
  return ev;
}

describe('편집 화면의 짤 칸', () => {
  test('it sits in the asset pane; the last search names the next paste, and a paste reads the list again', async () => {
    const user = userEvent.setup();
    vi.spyOn(window, 'open').mockReturnValue(null);
    const M1 = memeAsset('무한도전 좌절');
    const { memes, command } = showEditor(storyOf(1, text('t1')), []);
    const addMeme = vi.spyOn(api, 'addMeme').mockResolvedValue({ asset: M1, meme: libraryOf('m', M1) });
    command.mockResolvedValueOnce(storyOf(2, text('t1'), memeBlock('n1', 'half', M1)));
    await paperReady();
    const pane = document.querySelector('.assets') as HTMLElement;
    await user.type(within(pane).getByRole('textbox', { name: '짤 찾기' }), '무한도전 좌절');
    await user.click(within(pane).getByRole('button', { name: '구글' }));
    expect(memes).toHaveBeenCalledTimes(1);

    memes.mockResolvedValue([libraryOf('m', M1)]);
    const file = pngFile();
    document.body.focus();
    await act(async () => {
      document.body.dispatchEvent(pasteImage(file));
    });
    await waitFor(() => expect(command).toHaveBeenCalledTimes(1));
    expect(addMeme).toHaveBeenCalledWith(ACTIVITY, file, '무한도전 좌절');
    await waitFor(() => expect(memes).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(tileNames()).toEqual(['무한도전 좌절.png']));
  });

  test('이 자리에 넣기 copies the meme into the activity, then places it at the current spot', async () => {
    const user = userEvent.setup();
    const M1 = memeAsset('박수');
    const { memes, command, fromLibrary, copies } = showEditor(storyOf(1, text('t1')), [libraryOf('lib-1', M1)]);
    copies.set('lib-1', M1);
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    fromLibrary.mockImplementationOnce(async (_a, id) => {
      await gate;
      return { asset: copies.get(id)!, meme: libraryOf(id, M1) };
    });
    command.mockResolvedValueOnce(storyOf(2, text('t1'), memeBlock('n1', 'half', M1)));
    await paperReady();
    await user.click(await within(await screen.findByRole('list', { name: '최근 짤' })).findByRole('button', { name: '박수.png' }));
    await user.click(screen.getByRole('button', { name: '이 자리에 넣기' }));
    expect((await screen.findByText(PENDING)).getAttribute('role')).toBe('status');
    expect(fromLibrary).toHaveBeenCalledWith(ACTIVITY, 'lib-1');
    expect(command).not.toHaveBeenCalled();
    await act(async () => release());
    await waitFor(() => expect(command).toHaveBeenCalledTimes(1));
    expect(command).toHaveBeenCalledWith(ACTIVITY, { type: 'insertPhotos', at: 1, photos: [photoOf(M1)], layout: 'half' });
    expect(await screen.findByText('짤을 넣었습니다')).toBeTruthy();
    expect(screen.queryByText(PENDING)).toBeNull();
    // 쓴 짤은 목록 맨 앞으로 온다: 목록을 다시 받는다
    await waitFor(() => expect(memes).toHaveBeenCalledTimes(2));
  });

  test('a meme that is no longer on the list says so at the bottom of the stage', async () => {
    const user = userEvent.setup();
    const M1 = memeAsset('박수');
    const { command, fromLibrary } = showEditor(storyOf(1, text('t1')), [libraryOf('lib-1', M1)]);
    fromLibrary.mockRejectedValueOnce(new ApiError(404, '최근 짤 목록에 없는 짤입니다'));
    await paperReady();
    await user.click(await within(await screen.findByRole('list', { name: '최근 짤' })).findByRole('button', { name: '박수.png' }));
    await user.click(screen.getByRole('button', { name: '이 자리에 넣기' }));
    await waitFor(() => expect(document.querySelector('.stage-notice.is-error')?.textContent).toBe('최근 짤 목록에 없는 짤입니다'));
    expect(command).not.toHaveBeenCalled();
  });

  describe('dragging a recent meme onto the paper', () => {
    /** jsdom에는 DragEvent가 없다: 끌어 놓는 사건에 dataTransfer를 붙여 보낸다 */
    const memeDrag = (id: string) => ({ types: [MEME_DRAG_TYPE], getData: (t: string) => (t === MEME_DRAG_TYPE ? id : ''), dropEffect: 'none' });
    const M0 = memeAsset('짤');
    const M1 = memeAsset('박수', 400, 400);
    const start = () => storyOf(1, text('t1'), memeBlock('m1', 'half', M0), photos);

    async function dropOn(target: Element) {
      fireEvent.dragOver(target, { dataTransfer: memeDrag('lib-1') });
      fireEvent.drop(target, { dataTransfer: memeDrag('lib-1') });
    }

    test('on a gap: a new half bundle in that gap', async () => {
      const { command, fromLibrary, copies } = showEditor(start(), [libraryOf('lib-1', M1)], [M0, photoAsset]);
      copies.set('lib-1', M1);
      command.mockResolvedValueOnce(storyOf(2, text('t1'), memeBlock('n1', 'half', M1), memeBlock('m1', 'half', M0), photos));
      await paperReady();
      await dropOn(document.querySelector('[data-slot-index="1"]')!);
      await waitFor(() => expect(command).toHaveBeenCalledTimes(1));
      expect(fromLibrary).toHaveBeenCalledWith(ACTIVITY, 'lib-1');
      expect(command).toHaveBeenCalledWith(ACTIVITY, { type: 'insertPhotos', at: 1, photos: [photoOf(M1)], layout: 'half' });
    });

    test('on a meme-only bundle: it joins that row', async () => {
      const { command, copies } = showEditor(start(), [libraryOf('lib-1', M1)], [M0, photoAsset]);
      copies.set('lib-1', M1);
      command.mockResolvedValueOnce(storyOf(2, text('t1'), memeBlock('m1', 'row', M0, M1), photos));
      await paperReady();
      await dropOn(document.querySelector('section[data-block-id="m1"]')!);
      await waitFor(() => expect(command).toHaveBeenCalledTimes(1));
      expect(command).toHaveBeenCalledWith(ACTIVITY, { type: 'addPhotosToBlock', blockId: 'm1', photos: [photoOf(M1)], layout: 'row' });
    });

    test('on any other bundle: a new bundle right below it', async () => {
      const { command, copies } = showEditor(start(), [libraryOf('lib-1', M1)], [M0, photoAsset]);
      copies.set('lib-1', M1);
      command.mockResolvedValueOnce(storyOf(2, text('t1'), memeBlock('m1', 'half', M0), photos, memeBlock('n1', 'half', M1)));
      await paperReady();
      await dropOn(document.querySelector('section[data-block-id="p1"]')!);
      await waitFor(() => expect(command).toHaveBeenCalledTimes(1));
      expect(command).toHaveBeenCalledWith(ACTIVITY, { type: 'insertPhotos', at: 3, photos: [photoOf(M1)], layout: 'half' });
    });

    test('while an old version is open, nothing is placed', async () => {
      const { command, fromLibrary, copies } = showEditor(start(), [libraryOf('lib-1', M1)], [M0, photoAsset]);
      copies.set('lib-1', M1);
      vi.spyOn(api, 'versions').mockResolvedValue([{ id: 'v1', at: new Date().toISOString(), reason: 'auto', blocks: 1, photos: 0 }]);
      vi.spyOn(api, 'version').mockResolvedValue(storyOf(0, { id: 't0', type: 'text', paragraphs: ['옛 글'] }));
      await paperReady();
      fireEvent.click(screen.getByRole('button', { name: '버전 기록' }));
      const panel = await screen.findByRole('complementary', { name: '버전 기록' });
      fireEvent.click(await within(panel).findByRole('button', { name: /버전, 블록 1개/ }));
      await screen.findByText('옛 글');
      await dropOn(screen.getByRole('main', { name: '이야기' }));
      await act(async () => new Promise((r) => setTimeout(r, 50)));
      expect(fromLibrary).not.toHaveBeenCalled();
      expect(command).not.toHaveBeenCalled();
    });
  });
});

describe('StoryPane and the meme drag', () => {
  const ctx = { assets: new Map(), urlFor: () => '', logoUrl: null };
  const memeOnly = memeBlock('m1', 'half', memeAsset('짤'));
  const story = storyOf(1, text('t1'), memeOnly, photos, { id: 'b1', type: 'blank', want: 'photos', layout: 'grid', hint: '' });
  const drag = (id: string) => ({ types: [MEME_DRAG_TYPE], getData: (t: string) => (t === MEME_DRAG_TYPE ? id : ''), dropEffect: 'none' });

  function renderPane() {
    const onDropMeme = vi.fn();
    const onDropFiles = vi.fn();
    const run = vi.fn(async () => {});
    render(<StoryPane story={story} ctx={ctx} selected={null} onSelect={vi.fn()} run={run} onDropMeme={onDropMeme} onDropFiles={onDropFiles} />);
    return { onDropMeme, onDropFiles, run };
  }

  test('is taken on the paper as a meme, not as photos or outside files', () => {
    const { onDropMeme, onDropFiles, run } = renderPane();
    const slot = document.querySelector('[data-slot-index="2"]')!;
    const over = fireEvent.dragOver(slot, { dataTransfer: drag('lib-9') });
    expect(over).toBe(false); // preventDefault: 놓을 수 있다
    fireEvent.drop(slot, { dataTransfer: drag('lib-9') });
    expect(onDropMeme).toHaveBeenCalledWith('lib-9', { blockId: null, slot: 2 });
    expect(onDropFiles).not.toHaveBeenCalled();
    expect(run).not.toHaveBeenCalled();
  });

  test('a photo blank does not light up for it: the meme goes into the gap beside the blank', () => {
    const { onDropMeme } = renderPane();
    const blank = document.querySelector('section[data-block-id="b1"]')!;
    fireEvent.dragOver(blank, { dataTransfer: drag('lib-9') });
    expect(blank.classList.contains('is-fillable')).toBe(false);
    expect(blank.classList.contains('is-filling')).toBe(false);
    fireEvent.drop(blank, { dataTransfer: drag('lib-9') });
    expect(onDropMeme).toHaveBeenCalledWith('lib-9', { blockId: null, slot: 3 });
  });

  test('over a meme-only bundle the bundle is the target; over another bundle, the gap below it', () => {
    const { onDropMeme } = renderPane();
    fireEvent.drop(document.querySelector('section[data-block-id="m1"]')!, { dataTransfer: drag('lib-9') });
    expect(onDropMeme).toHaveBeenLastCalledWith('lib-9', { blockId: 'm1', slot: null });
    fireEvent.drop(document.querySelector('section[data-block-id="p1"]')!, { dataTransfer: drag('lib-9') });
    expect(onDropMeme).toHaveBeenLastCalledWith('lib-9', { blockId: null, slot: 3 });
  });
});
