// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import type { AssetInfo } from '../../src/core/library';
import type { Block, Story } from '../../src/core/types';
import { Editor } from '../../src/web/App';
import { api, ApiError } from '../../src/web/api';

// 확장이 보낸 짤을 편집 화면이 받아 넣고 답하기(짤 설계 9장). jsdom에는 EventSource가 없다:
// 만든 연결을 모아 두는 가짜로 바꾸고(tests/web/api.test.ts와 같은 방식), 서버의 알림처럼 onopen·onmessage를 부른다.
const ACTIVITY = '20260524 베르힐 영종 CC';
const ENCODED = encodeURIComponent(ACTIVITY);
const FROZEN = '옛 버전을 보는 중이라 넣지 못했습니다. 최근 짤에는 넣었습니다';
const memeAsset = (name: string, width = 640, height = 360): AssetInfo => ({
  ref: { root: 'activity', path: `등록/_도구/짤/${name}.png` }, aliases: [], kind: 'meme', name: `${name}.png`,
  bytes: 100, width, height, takenAt: null, topLuma: null,
});
const text = (id: string, said = '첫 문단'): Block => ({ id, type: 'text', paragraphs: [said] });
const memeBlock = (id: string, ...memes: AssetInfo[]): Block => ({
  id, type: 'photos', layout: 'half', items: memes.map((m, i) => ({ id: `${id}-${i}`, src: m.ref, focus: { x: 0.5, y: 0.5 }, labels: [] })),
});
const storyOf = (rev: number, ...blocks: Block[]): Story => ({ version: 1, rev, title: ACTIVITY, width: 1200, exports: [], blocks });
const photoOf = (a: AssetInfo) => ({ src: a.ref, takenAt: null, aspect: a.width / a.height });

class FakeSource {
  static made: FakeSource[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  closed = false;
  constructor(readonly url: string) {
    FakeSource.made.push(this);
  }
  close() {
    this.closed = true;
  }
}

/** 편집 화면을 띄운다. known은 자료 목록(서버가 활동 폴더에 짤을 놓으면 그 목록에 더한다). */
function showEditor(start: Story, known: AssetInfo[] = []) {
  FakeSource.made = [];
  vi.stubGlobal('EventSource', FakeSource);
  const list = [...known];
  const assets = vi.spyOn(api, 'assets').mockImplementation(async () => [...list]);
  const story = vi.spyOn(api, 'story').mockResolvedValue(start);
  const memes = vi.spyOn(api, 'memes').mockResolvedValue([]);
  const markActive = vi.spyOn(api, 'markActive').mockResolvedValue(undefined);
  const ackMeme = vi.spyOn(api, 'ackMeme').mockResolvedValue(undefined);
  const command = vi.spyOn(api, 'command');
  const view = render(<Editor activity={ACTIVITY} onBack={vi.fn()} onOpenSetup={vi.fn()} />);
  const source = () => {
    expect(FakeSource.made).toHaveLength(1); // 탭 하나에 연결 하나
    return FakeSource.made[0]!;
  };
  /** 서버가 이 편집 화면에 보내는 알림 하나 */
  const notify = (data: unknown) => act(async () => source().onmessage?.({ data: JSON.stringify(data) }));
  /** 서버가 짤을 활동 폴더에 놓고 이 편집 화면에 알린다 */
  const sendMeme = (ticket: string, asset: AssetInfo) => {
    if (!list.includes(asset)) list.push(asset);
    return notify({ meme: { ticket, asset } });
  };
  return { view, assets, story, memes, markActive, ackMeme, command, source, notify, sendMeme };
}
const paperReady = () => waitFor(() => expect(document.querySelector('.paper-box')).not.toBeNull());
/** 연결에 실린 편집 화면 이름 */
const editorOf = (s: FakeSource) => new URL(s.url, 'http://127.0.0.1').searchParams.get('editor');

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('편집 화면이 가장 최근에 쓴 화면임을 알린다', () => {
  test('it listens once with its own name; it tells the server when the connection opens with focus, on window focus and when shown again', async () => {
    vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    const { source, markActive } = showEditor(storyOf(1, text('t1')));
    await paperReady();
    const s = source();
    const name = editorOf(s);
    expect(s.url).toBe(`/api/activities/${ENCODED}/events?editor=${name}`);
    expect(name).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    // 화면을 그리는 것만으로는 알리지 않는다: 연결이 열린 때 알린다
    expect(markActive).not.toHaveBeenCalled();

    await act(async () => s.onopen?.());
    expect(markActive).toHaveBeenCalledTimes(1);
    expect(markActive).toHaveBeenLastCalledWith(ACTIVITY, name);

    fireEvent.focus(window);
    expect(markActive).toHaveBeenCalledTimes(2);

    visibility.mockReturnValue('hidden');
    fireEvent(document, new Event('visibilitychange'));
    expect(markActive).toHaveBeenCalledTimes(2);
    visibility.mockReturnValue('visible');
    fireEvent(document, new Event('visibilitychange'));
    expect(markActive).toHaveBeenCalledTimes(3);
    expect(markActive.mock.calls.every(([a, e]) => a === ACTIVITY && e === name)).toBe(true);
  });

  test('a tab opened in the background (no focus) does not claim the memes until it is used', async () => {
    vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    const { source, markActive } = showEditor(storyOf(1, text('t1')));
    await paperReady();
    await act(async () => source().onopen?.());
    expect(markActive).not.toHaveBeenCalled();
    fireEvent.pointerDown(document.querySelector('.stage')!);
    expect(markActive).toHaveBeenCalledTimes(1);
  });

  test('pointer and key use inside the editor tells it at most once every 2 seconds', async () => {
    vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    const now = vi.spyOn(Date, 'now').mockReturnValue(100_000);
    const { markActive } = showEditor(storyOf(1, text('t1')));
    await paperReady();
    fireEvent.keyDown(document.body, { key: 'a' });
    fireEvent.keyDown(document.body, { key: 'b' });
    fireEvent.pointerDown(document.querySelector('.stage')!);
    expect(markActive).toHaveBeenCalledTimes(1);
    now.mockReturnValue(101_999);
    fireEvent.keyDown(document.body, { key: 'c' });
    expect(markActive).toHaveBeenCalledTimes(1);
    now.mockReturnValue(102_000);
    fireEvent.keyDown(document.body, { key: 'd' });
    fireEvent.keyDown(document.body, { key: 'e' });
    expect(markActive).toHaveBeenCalledTimes(2);
  });

  test('a failed notice is swallowed: no message on the screen', async () => {
    vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    const { markActive } = showEditor(storyOf(1, text('t1')));
    markActive.mockRejectedValue(new ApiError(0, '서버에 연결할 수 없습니다. 도구가 실행 중인지 확인하세요.'));
    await paperReady();
    fireEvent.focus(window);
    await act(async () => new Promise((r) => setTimeout(r, 20)));
    expect(markActive).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('짤 알림을 받아 넣고 답한다', () => {
  test('a meme for this editor goes in at the current spot like a paste, and the editor answers placed', async () => {
    const M1 = memeAsset('무한도전 좌절');
    const { assets, memes, command, ackMeme, sendMeme } = showEditor(storyOf(1, text('t1')));
    await paperReady();
    expect(memes).toHaveBeenCalledTimes(1);
    let answer!: (s: Story) => void;
    command.mockReturnValueOnce(new Promise<Story>((r) => { answer = r; }));

    await sendMeme('t1', M1);
    await waitFor(() => expect(command).toHaveBeenCalledTimes(1));
    expect(command).toHaveBeenCalledWith(ACTIVITY, { type: 'insertPhotos', at: 1, photos: [photoOf(M1)], layout: 'half' });
    // 넣기 전에 자료 목록을 다시 받는다(그림 비율과 작은 그림). 최근 짤도 다시 받는다.
    expect(assets).toHaveBeenCalledTimes(2);
    expect(assets.mock.invocationCallOrder[1]!).toBeLessThan(command.mock.invocationCallOrder[0]!);
    await waitFor(() => expect(memes).toHaveBeenCalledTimes(2));
    // 넣는 동안은 붙여넣기와 같은 줄
    expect(screen.getByText('짤을 넣는 중입니다')).toBeTruthy();
    expect(ackMeme).not.toHaveBeenCalled();

    await act(async () => answer(storyOf(2, text('t1'), memeBlock('m1', M1))));
    await waitFor(() => expect(ackMeme).toHaveBeenCalledTimes(1));
    expect(ackMeme).toHaveBeenCalledWith(ACTIVITY, 't1', { ok: true });
    expect(await screen.findByText('짤을 넣었습니다')).toBeTruthy();
    expect(screen.queryByText('짤을 넣는 중입니다')).toBeNull();
    // 넣은 묶음이 골라진다
    expect(await screen.findByRole('toolbar', { name: '사진 묶음 도구', hidden: true })).toBeTruthy();
  });

  test('when the command is refused, the editor answers not placed with the refusal and shows it', async () => {
    const M1 = memeAsset('무한도전 좌절');
    const { command, ackMeme, sendMeme } = showEditor(storyOf(1, text('t1')));
    await paperReady();
    command.mockRejectedValueOnce(new ApiError(400, '묶음이 너무 길어집니다. 사진을 다른 묶음으로 나누세요'));

    await sendMeme('t1', M1);
    await waitFor(() => expect(ackMeme).toHaveBeenCalledTimes(1));
    expect(ackMeme).toHaveBeenCalledWith(ACTIVITY, 't1', { ok: false, message: '묶음이 너무 길어집니다. 사진을 다른 묶음으로 나누세요' });
    expect(screen.getAllByRole('alert').some((el) => el.textContent === '묶음이 너무 길어집니다. 사진을 다른 묶음으로 나누세요')).toBe(true);
  });

  test('the same ticket twice is placed and answered once; a failed answer is swallowed', async () => {
    const M1 = memeAsset('무한도전 좌절');
    const { command, ackMeme, sendMeme } = showEditor(storyOf(1, text('t1')));
    ackMeme.mockRejectedValue(new ApiError(0, '서버에 연결할 수 없습니다. 도구가 실행 중인지 확인하세요.'));
    await paperReady();
    command.mockResolvedValueOnce(storyOf(2, text('t1'), memeBlock('m1', M1)));

    await sendMeme('t1', M1);
    await sendMeme('t1', M1);
    await waitFor(() => expect(ackMeme).toHaveBeenCalledTimes(1));
    await screen.findByText('짤을 넣었습니다');
    await act(async () => new Promise((r) => setTimeout(r, 20)));
    expect(command).toHaveBeenCalledTimes(1);
    expect(ackMeme).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  test('while an old version is open, the editor does not place it and says why', async () => {
    const M1 = memeAsset('무한도전 좌절');
    const { command, ackMeme, memes, sendMeme } = showEditor(storyOf(7, text('t1', '지금 글')));
    vi.spyOn(api, 'versions').mockResolvedValue([{ id: 'v1', at: new Date().toISOString(), reason: 'auto', blocks: 1, photos: 0 }]);
    vi.spyOn(api, 'version').mockResolvedValue(storyOf(3, text('t1', '옛 글')));
    await paperReady();
    fireEvent.click(screen.getByRole('button', { name: '버전 기록' }));
    const panel = await screen.findByRole('complementary', { name: '버전 기록' });
    fireEvent.click(await within(panel).findByRole('button', { name: /버전, 블록 1개/ }));
    await screen.findByText('옛 글');

    await sendMeme('t1', M1);
    await waitFor(() => expect(ackMeme).toHaveBeenCalledTimes(1));
    expect(ackMeme).toHaveBeenCalledWith(ACTIVITY, 't1', { ok: false, message: FROZEN });
    expect(command).not.toHaveBeenCalled();
    await waitFor(() => expect(memes).toHaveBeenCalledTimes(2)); // 최근 짤에는 들어왔다
  });
});

describe('하나뿐인 변경 알림', () => {
  test('{rev} reads the story again as before (the same rev does not); leaving closes the connection', async () => {
    const { story, notify, source, view } = showEditor(storyOf(1, text('t1')));
    await paperReady();
    expect(story).toHaveBeenCalledTimes(1);
    await notify({ rev: 1 });
    expect(story).toHaveBeenCalledTimes(1);
    story.mockResolvedValue(storyOf(2, text('t1', '다른 창에서 고친 글')));
    await notify({ rev: 2 });
    expect(await screen.findByText('다른 창에서 고친 글')).toBeTruthy();
    expect(story).toHaveBeenCalledTimes(2);
    // 알 수 없는 알림은 넘긴다
    await act(async () => source().onmessage?.({ data: 'not json' }));
    await notify({ meme: { ticket: 7 } });
    expect(story).toHaveBeenCalledTimes(2);
    expect(api.ackMeme).not.toHaveBeenCalled();
    const s = source();
    view.unmount();
    expect(s.closed).toBe(true);
  });
});
