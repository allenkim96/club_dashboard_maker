// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import type { AssetInfo } from '../../src/core/library';
import type { LibraryMeme } from '../../src/core/memes';
import type { Block, Story } from '../../src/core/types';
import { App, Editor } from '../../src/web/App';
import { api, ApiError, type ConfigView } from '../../src/web/api';
import { clipboardImage } from '../../src/web/memePaste';

// Ctrl+V로 짤 넣기(짤 설계 6장, 8장). jsdom에는 DataTransfer·ClipboardEvent가 없다: 붙여넣기 사건에 clipboardData를 얹어 보낸다.
const ACTIVITY = '20260524 베르힐 영종 CC';
const memeAsset = (name: string, width = 640, height = 360): AssetInfo => ({
  ref: { root: 'activity', path: `등록/_도구/짤/${name}.png` }, aliases: [], kind: 'meme', name: `${name}.png`,
  bytes: 100, width, height, takenAt: null, topLuma: null,
});
const libraryOf = (a: AssetInfo): LibraryMeme => ({ id: a.name, name: a.name, width: a.width, height: a.height, bytes: a.bytes, addedAt: 1, usedAt: 1 });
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

const pngFile = (name = '캡처.png', type = 'image/png') => new File([new Uint8Array([137, 80, 78, 71])], name, { type });

/** 붙여넣기 사건: 파일과 글(있으면)을 실은 clipboardData */
function pasteEvent(files: File[], plain?: string): Event {
  const ev = new Event('paste', { bubbles: true, cancelable: true });
  const items = [
    ...files.map((f) => ({ kind: 'file', type: f.type, getAsFile: () => f })),
    ...(plain === undefined ? [] : [{ kind: 'string', type: 'text/plain', getAsFile: () => null }]),
  ];
  const types = [...(files.length > 0 ? ['Files'] : []), ...(plain === undefined ? [] : ['text/plain'])];
  Object.defineProperty(ev, 'clipboardData', { value: { files, items, types, getData: (t: string) => (t.startsWith('text') ? plain ?? '' : '') } });
  return ev;
}
/** 초점이 있는 곳(없으면 body)에 붙여넣는다: 브라우저가 붙여넣기 사건을 보내는 곳이다 */
async function paste(ev: Event, target: EventTarget = document.activeElement ?? document.body): Promise<Event> {
  await act(async () => {
    target.dispatchEvent(ev);
  });
  return ev;
}

/** 편집 화면을 띄운다. known은 자료 목록(addMeme이 짤을 더한다). */
function showEditor(start: Story, known: AssetInfo[] = []) {
  const list = [...known];
  const assets = vi.spyOn(api, 'assets').mockImplementation(async () => [...list]);
  vi.spyOn(api, 'story').mockResolvedValue(start);
  vi.spyOn(api, 'onEvents').mockImplementation(() => () => {});
  const memes: AssetInfo[] = [];
  const addMeme = vi.spyOn(api, 'addMeme').mockImplementation(async () => {
    const a = memes.shift()!;
    list.push(a);
    return { asset: a, meme: libraryOf(a) };
  });
  const command = vi.spyOn(api, 'command');
  render(<Editor activity={ACTIVITY} onBack={vi.fn()} onOpenSetup={vi.fn()} />);
  return { assets, addMeme, command, memes };
}
const paperReady = () => waitFor(() => expect(document.querySelector('.paper-box')).not.toBeNull());

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.location.hash = '';
});

describe('clipboardImage', () => {
  test('no clipboard, no files, or only text → null; an image file (any image type) → that file', () => {
    expect(clipboardImage(null)).toBeNull();
    const data = (ev: Event) => (ev as ClipboardEvent).clipboardData;
    expect(clipboardImage(data(pasteEvent([])))).toBeNull();
    expect(clipboardImage(data(pasteEvent([], '아… 잘 안돼')))).toBeNull();
    expect(clipboardImage(data(pasteEvent([pngFile('메모.txt', 'text/plain')])))).toBeNull();
    const jpeg = pngFile('사진.jpg', 'image/jpeg');
    expect(clipboardImage(data(pasteEvent([pngFile('메모.txt', 'text/plain'), jpeg])))).toBe(jpeg);
  });

  test('an image that only comes as an item (no files list) is still found', () => {
    const f = pngFile();
    const dt = { files: [], items: [{ kind: 'file', type: 'image/png', getAsFile: () => f }], types: ['Files'] } as unknown as DataTransfer;
    expect(clipboardImage(dt)).toBe(f);
  });
});

describe('붙여넣기로 짤 넣기', () => {
  test('an image pasted with nothing picked goes to the end as a half bundle; pasted again with that bundle picked, it joins the row', async () => {
    const M1 = memeAsset('짤');
    const M2 = memeAsset('짤 (2)', 400, 400);
    const { assets, addMeme, command, memes } = showEditor(storyOf(1, text('t1')));
    memes.push(M1, M2);
    await paperReady();
    command.mockResolvedValueOnce(storyOf(2, text('t1'), memeBlock('m1', 'half', M1)));

    const file = pngFile();
    const ev = await paste(pasteEvent([file]));
    expect(ev.defaultPrevented).toBe(true);
    await waitFor(() => expect(command).toHaveBeenCalledTimes(1));
    expect(addMeme).toHaveBeenCalledTimes(1);
    expect(addMeme).toHaveBeenCalledWith(ACTIVITY, file, ''); // PNG는 그대로, 이름은 짤 찾기의 검색어(아직 없다)
    expect(command).toHaveBeenCalledWith(ACTIVITY, { type: 'insertPhotos', at: 1, photos: [photoOf(M1)], layout: 'half' });
    // 넣기 전에 자료 목록을 다시 받는다: 그림 비율과 작은 그림
    expect(assets).toHaveBeenCalledTimes(2);
    expect(assets.mock.invocationCallOrder[1]!).toBeLessThan(command.mock.invocationCallOrder[0]!);
    expect(await screen.findByText('짤을 넣었습니다')).toBeTruthy();
    // 넣은 묶음이 골라진다
    expect(await screen.findByRole('toolbar', { name: '사진 묶음 도구', hidden: true })).toBeTruthy();

    command.mockResolvedValueOnce(storyOf(3, text('t1'), memeBlock('m1', 'row', M1, M2)));
    await paste(pasteEvent([pngFile('캡처 2.png')]));
    await waitFor(() => expect(command).toHaveBeenCalledTimes(2));
    expect(command).toHaveBeenLastCalledWith(ACTIVITY, { type: 'addPhotosToBlock', blockId: 'm1', photos: [photoOf(M2)], layout: 'row' });
    expect(addMeme).toHaveBeenCalledTimes(2);
  });

  test('the open insert slot (pointer near a gap) is the spot; it is used once, so the next paste joins the new bundle', async () => {
    const M1 = memeAsset('짤');
    const M2 = memeAsset('짤 (2)');
    const { command, memes } = showEditor(storyOf(1, text('t1'), text('t2')));
    memes.push(M1, M2);
    await paperReady();
    // jsdom은 배치를 하지 않는다: 모든 경계가 y = 0이라 맨 위를 가리키면 0번째 사이 자리가 열린다
    fireEvent.pointerMove(document.querySelector('.paper-box')!, { clientY: 0, buttons: 0 });
    command.mockResolvedValueOnce(storyOf(2, memeBlock('m1', 'half', M1), text('t1'), text('t2')));
    await paste(pasteEvent([pngFile()]));
    await waitFor(() => expect(command).toHaveBeenCalledTimes(1));
    expect(command).toHaveBeenCalledWith(ACTIVITY, { type: 'insertPhotos', at: 0, photos: [photoOf(M1)], layout: 'half' });

    command.mockResolvedValueOnce(storyOf(3, memeBlock('m1', 'row', M1, M2), text('t1'), text('t2')));
    await paste(pasteEvent([pngFile('캡처 2.png')]));
    await waitFor(() => expect(command).toHaveBeenCalledTimes(2));
    expect(command).toHaveBeenLastCalledWith(ACTIVITY, { type: 'addPhotosToBlock', blockId: 'm1', photos: [photoOf(M2)], layout: 'row' });
  });

  test('when the pointer leaves the paper the slot is closed again: the paste goes to the end', async () => {
    const M1 = memeAsset('짤');
    const { command, memes } = showEditor(storyOf(1, text('t1'), text('t2')));
    memes.push(M1);
    await paperReady();
    const box = document.querySelector('.paper-box')!;
    fireEvent.pointerMove(box, { clientY: 0, buttons: 0 });
    fireEvent.pointerLeave(box);
    command.mockResolvedValueOnce(storyOf(2, text('t1'), text('t2'), memeBlock('m1', 'half', M1)));
    await paste(pasteEvent([pngFile()]));
    await waitFor(() => expect(command).toHaveBeenCalledTimes(1));
    expect(command).toHaveBeenCalledWith(ACTIVITY, { type: 'insertPhotos', at: 2, photos: [photoOf(M1)], layout: 'half' });
  });

  test('pasting only text does nothing: no API call, and the browser keeps its paste', async () => {
    const { assets, addMeme, command } = showEditor(storyOf(1, text('t1')));
    await paperReady();
    const ev = await paste(pasteEvent([], '아… 잘 안돼'));
    await act(async () => new Promise((r) => setTimeout(r, 50)));
    expect(ev.defaultPrevented).toBe(false);
    expect(addMeme).not.toHaveBeenCalled();
    expect(command).not.toHaveBeenCalled();
    expect(assets).toHaveBeenCalledTimes(1);
  });

  test('a refused upload (415) shows the reason and sends no command', async () => {
    const { addMeme, command } = showEditor(storyOf(1, text('t1')));
    await paperReady();
    addMeme.mockRejectedValue(new ApiError(415, '그림으로 읽을 수 없습니다'));
    await paste(pasteEvent([pngFile()]));
    const note = await screen.findByRole('alert');
    expect(note.textContent).toBe('그림으로 읽을 수 없습니다');
    expect(command).not.toHaveBeenCalled();
  });

  test('a picture over 20 MB is refused here, before uploading; exactly 20 MB still goes up', async () => {
    const M1 = memeAsset('짤');
    const { addMeme, command, memes } = showEditor(storyOf(1, text('t1')));
    memes.push(M1);
    await paperReady();
    const sized = (bytes: number) => {
      const f = pngFile();
      Object.defineProperty(f, 'size', { value: bytes });
      return f;
    };
    await paste(pasteEvent([sized(20 * 1024 * 1024 + 1)]));
    await act(async () => new Promise((r) => setTimeout(r, 50)));
    expect(addMeme).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toBe('그림이 너무 큽니다(20 MB까지)');
    expect(command).not.toHaveBeenCalled();
    expect(screen.queryByText('짤을 넣는 중입니다')).toBeNull();

    command.mockResolvedValueOnce(storyOf(2, text('t1'), memeBlock('m1', 'half', M1)));
    const exact = sized(20 * 1024 * 1024);
    await paste(pasteEvent([exact]));
    await waitFor(() => expect(command).toHaveBeenCalledTimes(1));
    expect(addMeme).toHaveBeenCalledWith(ACTIVITY, exact, '');
  });

  test('a refused command shows the reason run left and keeps the story', async () => {
    const M1 = memeAsset('짤');
    const { command, memes } = showEditor(storyOf(1, text('t1')));
    memes.push(M1);
    await paperReady();
    command.mockRejectedValue(new ApiError(422, '묶음이 너무 길어집니다. 사진을 나눠 넣으세요.'));
    await paste(pasteEvent([pngFile()]));
    await waitFor(() => expect(document.querySelector('.stage-notice.is-error')?.textContent).toBe('묶음이 너무 길어집니다. 사진을 나눠 넣으세요.'));
    expect(screen.queryByText('짤을 넣었습니다')).toBeNull();
  });
});

describe('넣는 동안의 알림 (설계 8장)', () => {
  const PENDING = '짤을 넣는 중입니다';
  /** 손으로 끝내는 addMeme 답 */
  const held = () => {
    let resolve!: (v: { asset: AssetInfo; meme: LibraryMeme }) => void;
    let reject!: (e: unknown) => void;
    const promise = new Promise<{ asset: AssetInfo; meme: LibraryMeme }>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise, resolve, reject };
  };

  test('the status line shows from the paste until the meme is in, then the done notice replaces it', async () => {
    const M1 = memeAsset('짤');
    const { addMeme, command } = showEditor(storyOf(1, text('t1')));
    await paperReady();
    const answer = held();
    addMeme.mockReturnValueOnce(answer.promise);
    command.mockResolvedValueOnce(storyOf(2, text('t1'), memeBlock('m1', 'half', M1)));
    await paste(pasteEvent([pngFile()]));
    expect((await screen.findByText(PENDING)).getAttribute('role')).toBe('status');
    expect(command).not.toHaveBeenCalled();
    await act(async () => answer.resolve({ asset: M1, meme: libraryOf(M1) }));
    expect(await screen.findByText('짤을 넣었습니다')).toBeTruthy();
    expect(screen.queryByText(PENDING)).toBeNull();
  });

  test('a refused upload replaces the status line with the reason', async () => {
    const { addMeme, command } = showEditor(storyOf(1, text('t1')));
    await paperReady();
    const answer = held();
    addMeme.mockReturnValueOnce(answer.promise);
    await paste(pasteEvent([pngFile()]));
    expect(await screen.findByText(PENDING)).toBeTruthy();
    await act(async () => answer.reject(new ApiError(413, '그림이 너무 큽니다(20 MB까지)')));
    expect((await screen.findByRole('alert')).textContent).toBe('그림이 너무 큽니다(20 MB까지)');
    expect(screen.queryByText(PENDING)).toBeNull();
    expect(command).not.toHaveBeenCalled();
  });

  test('back-to-back pastes keep one status line up until the last one is in', async () => {
    const M1 = memeAsset('짤');
    const M2 = memeAsset('짤 (2)');
    const { addMeme, command } = showEditor(storyOf(1, text('t1')));
    await paperReady();
    const first = held();
    const second = held();
    addMeme.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    command
      .mockResolvedValueOnce(storyOf(2, text('t1'), memeBlock('m1', 'half', M1)))
      .mockResolvedValueOnce(storyOf(3, text('t1'), memeBlock('m1', 'row', M1, M2)));
    await paste(pasteEvent([pngFile()]));
    await paste(pasteEvent([pngFile('캡처 2.png')]));
    expect(await screen.findByText(PENDING)).toBeTruthy();
    await act(async () => first.resolve({ asset: M1, meme: libraryOf(M1) }));
    await waitFor(() => expect(command).toHaveBeenCalledTimes(1));
    expect(screen.getByText(PENDING)).toBeTruthy(); // 둘째가 아직 오는 중: 알림이 그대로다
    await act(async () => second.resolve({ asset: M2, meme: libraryOf(M2) }));
    await waitFor(() => expect(command).toHaveBeenCalledTimes(2));
    expect(command).toHaveBeenLastCalledWith(ACTIVITY, { type: 'addPhotosToBlock', blockId: 'm1', photos: [photoOf(M2)], layout: 'row' });
    expect(await screen.findByText('짤을 넣었습니다')).toBeTruthy();
    expect(screen.queryByText(PENDING)).toBeNull();
  });
});

describe('붙여넣기를 가로채지 않는 곳 (Review Focus 1)', () => {
  const start = () => storyOf(1, text('t1'), photos);
  const pasteInto = async (field: HTMLElement) => {
    field.focus();
    expect(document.activeElement).toBe(field);
    const ev = await paste(pasteEvent([pngFile()]), field);
    await act(async () => new Promise((r) => setTimeout(r, 50)));
    return ev;
  };

  test('typing a text paragraph', async () => {
    const { addMeme } = showEditor(start(), [photoAsset]);
    await paperReady();
    fireEvent.click(screen.getByRole('button', { name: '글' }));
    const ev = await pasteInto(await screen.findByRole('textbox', { name: '넣을 글' }));
    expect(ev.defaultPrevented).toBe(false);
    expect(addMeme).not.toHaveBeenCalled();
  });

  test('typing a note on a photo bundle', async () => {
    const { addMeme } = showEditor(start(), [photoAsset]);
    await paperReady();
    fireEvent.click(screen.getByRole('button', { name: '2번째 블록, 끌어서 순서 바꾸기' }));
    fireEvent.click(await screen.findByRole('button', { name: '글 상자', hidden: true }));
    const ev = await pasteInto(await screen.findByRole('textbox', { name: '넣을 글' }));
    expect(ev.defaultPrevented).toBe(false);
    expect(addMeme).not.toHaveBeenCalled();
  });

  test('typing a bundle title', async () => {
    const { addMeme } = showEditor(start(), [photoAsset]);
    await paperReady();
    fireEvent.click(screen.getByRole('button', { name: '2번째 블록, 끌어서 순서 바꾸기' }));
    fireEvent.click(await screen.findByRole('button', { name: '제목', hidden: true }));
    const ev = await pasteInto(await screen.findByRole('textbox', { name: '묶음 제목', hidden: true }));
    expect(ev.defaultPrevented).toBe(false);
    expect(addMeme).not.toHaveBeenCalled();
  });

  test('typing in the settings (member names)', async () => {
    vi.spyOn(api, 'config').mockResolvedValue({ club: { members: [] } } as ConfigView);
    vi.spyOn(api, 'folders').mockResolvedValue([{ id: ACTIVITY, name: ACTIVITY, path: `C:\\300야드 동호회\\${ACTIVITY}`, openedAt: 1, exists: true, hasStory: true }]);
    vi.spyOn(api, 'templates').mockResolvedValue([]);
    vi.spyOn(api, 'claudeSetup').mockResolvedValue({ mcpPath: 'C:/tool/bin/mcp.mjs', nodePath: 'C:/node.exe', desktopConfig: '{}', claudeCode: 'claude mcp add' });
    vi.spyOn(api, 'assets').mockResolvedValue([]);
    vi.spyOn(api, 'story').mockResolvedValue(storyOf(1, text('t1')));
    vi.spyOn(api, 'onEvents').mockImplementation(() => () => {});
    const addMeme = vi.spyOn(api, 'addMeme');
    window.location.hash = `#/${encodeURIComponent(ACTIVITY)}`;
    render(<App />);
    await paperReady();
    fireEvent.click(screen.getByRole('button', { name: '설정' }));
    const ev = await pasteInto(await screen.findByRole('textbox', { name: '회원 이름 더하기' }));
    expect(ev.defaultPrevented).toBe(false);
    expect(addMeme).not.toHaveBeenCalled();
  });

  test('the start screen (no activity open)', async () => {
    vi.spyOn(api, 'config').mockResolvedValue({ club: { members: [] } } as ConfigView);
    vi.spyOn(api, 'folders').mockResolvedValue([]);
    const addMeme = vi.spyOn(api, 'addMeme');
    const command = vi.spyOn(api, 'command');
    render(<App />);
    await waitFor(() => expect(api.folders).toHaveBeenCalled());
    const ev = await paste(pasteEvent([pngFile()]));
    await act(async () => new Promise((r) => setTimeout(r, 50)));
    expect(ev.defaultPrevented).toBe(false);
    expect(addMeme).not.toHaveBeenCalled();
    expect(command).not.toHaveBeenCalled();
  });
});
