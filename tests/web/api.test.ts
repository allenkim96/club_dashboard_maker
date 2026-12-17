import { afterEach, describe, expect, test, vi } from 'vitest';
import type { Story } from '../../src/core/types';
import { api, ApiError, explain, gifUrl, makeGif, NETWORK_MESSAGE } from '../../src/web/api';

const ACTIVITY = '20260524 베르힐 영종 CC';
const ENCODED = encodeURIComponent(ACTIVITY);
const story: Story = { version: 1, rev: 3, title: ACTIVITY, width: 1200, blocks: [], exports: [] };

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

function stubFetch(...answers: (Response | Error)[]) {
  const fn = vi.fn(async (_url: string, _init?: RequestInit) => {
    const next = answers.shift();
    if (!next) throw new Error('예상하지 못한 요청');
    if (next instanceof Error) throw next;
    return next;
  });
  vi.stubGlobal('fetch', fn);
  return fn;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('api', () => {
  test('api.command posts JSON and returns story; 400 surfaces server message', async () => {
    const fetchFn = stubFetch(json(200, story), json(400, { error: '블록을 찾을 수 없습니다' }));
    const cmd = { type: 'insertText', at: 0, text: '안녕하세요' } as const;

    await expect(api.command(ACTIVITY, cmd)).resolves.toEqual(story);
    const [url, init] = fetchFn.mock.calls[0]!;
    expect(url).toBe(`/api/activities/${ENCODED}/commands`);
    expect(init?.method).toBe('POST');
    expect(new Headers(init?.headers).get('Content-Type')).toBe('application/json');
    expect(JSON.parse(String(init?.body))).toEqual(cmd);

    const failure = api.command(ACTIVITY, { type: 'removeBlock', blockId: 'x' });
    await expect(failure).rejects.toBeInstanceOf(ApiError);
    await expect(failure).rejects.toMatchObject({ status: 400, message: '블록을 찾을 수 없습니다' });
  });

  test('a network failure becomes a Korean message saying the tool may not be running', async () => {
    stubFetch(new TypeError('Failed to fetch'));
    await expect(api.folders()).rejects.toMatchObject({ message: NETWORK_MESSAGE });
    expect(NETWORK_MESSAGE).toBe('서버에 연결할 수 없습니다. 도구가 실행 중인지 확인하세요.');
  });

  test('undo resolves to null on 204 and to the story otherwise', async () => {
    const fetchFn = stubFetch(new Response(null, { status: 204 }), json(200, story));
    await expect(api.undo(ACTIVITY)).resolves.toBeNull();
    await expect(api.redo(ACTIVITY)).resolves.toEqual(story);
    expect(fetchFn.mock.calls.map(([u, i]) => [u, i?.method])).toEqual([
      [`/api/activities/${ENCODED}/undo`, 'POST'],
      [`/api/activities/${ENCODED}/redo`, 'POST'],
    ]);
  });

  test('dirs, config and setMembers use the server routes', async () => {
    const listing = { path: 'C:\\내 폴더', parent: 'C:\\', dirs: ['가 나'] };
    const fetchFn = stubFetch(json(200, listing), json(200, { club: { members: [] } }), json(200, { members: ['Theo'] }));
    await expect(api.dirs('C:\\내 폴더')).resolves.toEqual(listing);
    await expect(api.config()).resolves.toEqual({ club: { members: [] } });
    await expect(api.setMembers(['Theo'])).resolves.toEqual({ members: ['Theo'] });
    const [dirsUrl] = fetchFn.mock.calls[0]!;
    expect(dirsUrl).toBe(`/api/dirs?path=${encodeURIComponent('C:\\내 폴더')}`);
    expect(fetchFn.mock.calls[1]![0]).toBe('/api/config');
    const [clubUrl, clubInit] = fetchFn.mock.calls[2]!;
    expect([clubUrl, clubInit?.method, JSON.parse(String(clubInit?.body))]).toEqual(['/api/club', 'PUT', { members: ['Theo'] }]);
  });

  test('recent folders: list, open by path, and take one off the list (contract: photo-folder design 6절)', async () => {
    const folder = { id: '0a1b2c3d4e5f', name: '20261212 송년회', path: 'G:\\내 드라이브\\20261212 송년회', openedAt: 1, exists: true, hasStory: false };
    const fetchFn = stubFetch(json(200, [folder]), json(200, folder), new Response(null, { status: 204 }), json(400, { error: '폴더를 찾을 수 없습니다' }));
    await expect(api.folders()).resolves.toEqual([folder]);
    await expect(api.openFolder(folder.path)).resolves.toEqual(folder);
    await expect(api.forgetFolder('0a1b 2c')).resolves.toBeUndefined();
    await expect(api.openFolder('G:\\없는 폴더')).rejects.toMatchObject({ status: 400, message: '폴더를 찾을 수 없습니다' });
    expect(fetchFn.mock.calls.slice(0, 3).map(([u, i]) => [u, i?.method ?? 'GET', i?.body === undefined ? undefined : JSON.parse(String(i.body))])).toEqual([
      ['/api/folders', 'GET', undefined],
      ['/api/folders', 'POST', { path: folder.path }],
      [`/api/folders/${encodeURIComponent('0a1b 2c')}`, 'DELETE', undefined],
    ]);
  });

  test('addFile sends the file bytes as they are, with its name in X-File-Name, and returns the new asset', async () => {
    const asset = { ref: { root: 'activity', path: '물놀이 (2).jpg' }, kind: 'photo', name: '물놀이 (2).jpg', width: 4, height: 3, takenAt: null };
    const fetchFn = stubFetch(json(200, { asset }), json(415, { error: '사진(jpg·jpeg·png·gif)과 영상(mp4·mov)만 넣을 수 있습니다' }));
    const file = new File([new Uint8Array([1, 2, 3])], '물놀이 #1.jpg', { type: 'image/jpeg' });
    await expect(api.addFile(ACTIVITY, file)).resolves.toEqual(asset);
    const [url, init] = fetchFn.mock.calls[0]!;
    expect(url).toBe(`/api/activities/${ENCODED}/files`);
    expect(init?.method).toBe('POST');
    expect(init?.body).toBe(file);
    const headers = new Headers(init?.headers);
    expect(headers.get('X-File-Name')).toBe(encodeURIComponent('물놀이 #1.jpg'));
    expect(headers.get('Content-Type')).toBe('application/octet-stream');
    await expect(api.addFile(ACTIVITY, new File(['x'], '메모.txt'))).rejects.toMatchObject({ status: 415 });
  });

  test('meme calls: addMeme sends image/png with the encoded name; the rest use /api/memes', async () => {
    const asset = { ref: { root: 'activity', path: '등록/_도구/짤/좌절.png' }, kind: 'meme', name: '좌절.png' };
    const meme = { id: 'abc', name: '좌절', width: 4, height: 3, bytes: 9, addedAt: 1, usedAt: 1 };
    const fetchFn = stubFetch(
      json(200, { asset, meme }), json(200, [meme]), json(200, { ...meme, name: '새' }), new Response(null, { status: 204 }),
      json(200, { asset, meme }), json(404, { error: '최근 짤 목록에 없는 짤입니다' }),
    );
    const blob = new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' });
    await expect(api.addMeme(ACTIVITY, blob, '무한도전 #1')).resolves.toEqual({ asset, meme });
    const [url, init] = fetchFn.mock.calls[0]!;
    expect(url).toBe(`/api/activities/${ENCODED}/memes`);
    expect(init?.method).toBe('POST');
    expect(init?.body).toBe(blob);
    const headers = new Headers(init?.headers);
    expect(headers.get('Content-Type')).toBe('image/png');
    expect(headers.get('X-Meme-Name')).toBe(encodeURIComponent('무한도전 #1'));
    await expect(api.memes()).resolves.toEqual([meme]);
    expect(fetchFn.mock.calls[1]![0]).toBe('/api/memes');
    await expect(api.renameMeme('abc', '새')).resolves.toMatchObject({ name: '새' });
    expect(fetchFn.mock.calls[2]![0]).toBe('/api/memes/abc');
    expect(fetchFn.mock.calls[2]![1]?.method).toBe('PATCH');
    await api.removeMeme('abc');
    expect(fetchFn.mock.calls[3]![1]?.method).toBe('DELETE');
    await api.memeFromLibrary(ACTIVITY, 'abc');
    expect(fetchFn.mock.calls[4]![0]).toBe(`/api/activities/${ENCODED}/memes/from-library`);
    expect(JSON.parse(String(fetchFn.mock.calls[4]![1]?.body))).toEqual({ id: 'abc' });
    expect(api.memeImageUrl('a b')).toBe('/api/memes/a%20b/image');
    await expect(api.memeFromLibrary(ACTIVITY, 'x')).rejects.toMatchObject({ status: 404, message: '최근 짤 목록에 없는 짤입니다' });
  });

  test('imageUrl only builds the address', () => {
    const fetchFn = stubFetch();
    const url = api.imageUrl(ACTIVITY, { root: 'activity', path: '하위 폴더/사진 1.jpg' }, 320);
    expect(fetchFn).not.toHaveBeenCalled();
    const parsed = new URL(url, 'http://127.0.0.1');
    expect(parsed.pathname).toBe(`/api/activities/${ENCODED}/image`);
    expect(Object.fromEntries(parsed.searchParams)).toEqual({ root: 'activity', path: '하위 폴더/사진 1.jpg', size: '320' });
  });

  test('video addresses carry the path, and the frame address the frame and the sheet key', () => {
    const fetchFn = stubFetch();
    const ref = { root: 'activity', path: '영상 모음/스윙 #1 & 2.mp4' } as const;
    const poster = new URL(api.videoPosterUrl(ACTIVITY, ref), 'http://127.0.0.1');
    expect(poster.pathname).toBe(`/api/activities/${ENCODED}/video/poster`);
    expect(Object.fromEntries(poster.searchParams)).toEqual({ path: ref.path });
    const frame = new URL(api.videoFrameUrl(ACTIVITY, ref, 'abc123', 45), 'http://127.0.0.1');
    expect(frame.pathname).toBe(`/api/activities/${ENCODED}/video/frame`);
    expect(Object.fromEntries(frame.searchParams)).toEqual({ path: ref.path, i: '45', k: 'abc123' });
    expect(fetchFn).not.toHaveBeenCalled();
  });

  test('videoSheet and extractCuts use the video routes; errors carry the server sentence', async () => {
    const sheet = { key: 'k', frameCount: 90, fps: 30, duration: 3, width: 180, height: 320, previewWidth: 270, previewHeight: 480, motion: [], candidates: [] };
    const cuts = [{ src: { root: 'activity', path: '등록/_도구/컷/a-000000-f00010.jpg' }, t: 0.333, width: 180, height: 320 }];
    const fetchFn = stubFetch(json(200, sheet), json(200, cuts), json(404, { error: '영상을 찾을 수 없습니다.' }));
    const ref = { root: 'activity', path: '영상 모음/스윙.mp4' } as const;
    await expect(api.videoSheet(ACTIVITY, ref)).resolves.toEqual(sheet);
    await expect(api.extractCuts(ACTIVITY, ref, [10])).resolves.toEqual(cuts);
    await expect(api.videoSheet(ACTIVITY, ref)).rejects.toMatchObject({ status: 404, message: '영상을 찾을 수 없습니다.' });

    const [sheetUrl, sheetInit] = fetchFn.mock.calls[0]!;
    const parsed = new URL(sheetUrl, 'http://127.0.0.1');
    expect(parsed.pathname).toBe(`/api/activities/${ENCODED}/video/sheet`);
    expect(Object.fromEntries(parsed.searchParams)).toEqual({ path: ref.path });
    expect(sheetInit?.method ?? 'GET').toBe('GET');
    const [cutsUrl, cutsInit] = fetchFn.mock.calls[1]!;
    expect([cutsUrl, cutsInit?.method, JSON.parse(String(cutsInit?.body))])
      .toEqual([`/api/activities/${ENCODED}/video/cuts`, 'POST', { path: ref.path, frames: [10] }]);
  });

  test('makeGif posts the range to the video gif route; gifUrl only builds the address', async () => {
    const ref = { root: 'activity', path: '영상 모음/스윙 #1 & 2.mp4' } as const;
    const made = { src: { root: 'activity', path: '등록/_도구/움짤/스윙 #1 & 2-abcdef-f00020-00049-x1.gif' }, from: 20, to: 49, speed: 1, width: 360, height: 640, bytes: 1234 };
    const fetchFn = stubFetch(json(200, made), json(400, { error: '움짤은 0.5초에서 10초 사이로 고르세요.' }));
    await expect(makeGif(ACTIVITY, ref, { from: 20, to: 49, speed: 1 })).resolves.toEqual(made);
    const [url, init] = fetchFn.mock.calls[0]!;
    const parsed = new URL(url, 'http://127.0.0.1');
    expect(parsed.pathname).toBe(`/api/activities/${ENCODED}/video/gif`);
    expect(Object.fromEntries(parsed.searchParams)).toEqual({ path: ref.path });
    expect(init?.method).toBe('POST');
    expect(JSON.parse(String(init?.body))).toEqual({ from: 20, to: 49, speed: 1 });
    await expect(api.makeGif(ACTIVITY, ref, { from: 0, to: 5, speed: 0.5 })).rejects.toMatchObject({ status: 400, message: '움짤은 0.5초에서 10초 사이로 고르세요.' });

    const address = new URL(gifUrl(ACTIVITY, made.src as never), 'http://127.0.0.1');
    expect(address.pathname).toBe(`/api/activities/${ENCODED}/gif`);
    expect(Object.fromEntries(address.searchParams)).toEqual({ path: made.src.path });
    expect(api.gifUrl(ACTIVITY, made.src as never)).toBe(gifUrl(ACTIVITY, made.src as never));
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  test('onEvents listens to one events stream (with the editor name) for revs and memes; the returned function closes it', () => {
    const made: FakeSource[] = [];
    class FakeSource {
      onopen: (() => void) | null = null;
      onmessage: ((e: { data: string }) => void) | null = null;
      closed = false;
      constructor(readonly url: string) { made.push(this); }
      close() { this.closed = true; }
    }
    vi.stubGlobal('EventSource', FakeSource);
    const revs: number[] = [];
    const memes: unknown[] = [];
    const open = vi.fn();
    const stop = api.onEvents(ACTIVITY, 'a1b2-c3', { rev: (rev) => revs.push(rev), meme: (m) => memes.push(m), open });
    expect(made).toHaveLength(1);
    expect(made[0]!.url).toBe(`/api/activities/${ENCODED}/events?editor=a1b2-c3`);
    made[0]!.onopen?.();
    expect(open).toHaveBeenCalledTimes(1);
    const asset = { ref: { root: 'activity', path: '등록/_도구/짤/짤.png' }, kind: 'meme' };
    made[0]!.onmessage?.({ data: JSON.stringify({ rev: 7 }) });
    made[0]!.onmessage?.({ data: JSON.stringify({ meme: { ticket: 't1', asset } }) });
    made[0]!.onmessage?.({ data: 'not json' });
    made[0]!.onmessage?.({ data: 'null' });
    made[0]!.onmessage?.({ data: JSON.stringify({ meme: { ticket: 7, asset } }) });
    made[0]!.onmessage?.({ data: JSON.stringify({ meme: { ticket: 't2' } }) });
    expect(revs).toEqual([7]);
    expect(memes).toEqual([{ ticket: 't1', asset }]);
    stop();
    expect(made[0]!.closed).toBe(true);

    // 이름이 없으면 바뀜만 듣는다(짤을 받을 편집 화면으로 올라가지 않는다)
    api.onEvents(ACTIVITY, null, { rev: () => {}, meme: () => {} });
    expect(made[1]!.url).toBe(`/api/activities/${ENCODED}/events`);
  });

  test('markActive and ackMeme post the editor name and the answer (204, no body)', async () => {
    const fetchFn = stubFetch(new Response(null, { status: 204 }), new Response(null, { status: 204 }), new Response(null, { status: 204 }));
    await expect(api.markActive(ACTIVITY, 'a1b2-c3')).resolves.toBeUndefined();
    await expect(api.ackMeme(ACTIVITY, 't1', { ok: true })).resolves.toBeUndefined();
    await expect(api.ackMeme(ACTIVITY, 't2', { ok: false, message: '가'.repeat(600) })).resolves.toBeUndefined();
    const base = `/api/activities/${ENCODED}`;
    expect(fetchFn.mock.calls.map(([u, i]) => [u, i?.method, new Headers(i?.headers).get('Content-Type'), JSON.parse(String(i?.body))])).toEqual([
      [`${base}/active`, 'POST', 'application/json', { editor: 'a1b2-c3' }],
      [`${base}/memes/ack`, 'POST', 'application/json', { ticket: 't1', ok: true }],
      // 서버가 받는 까닭은 500자까지
      [`${base}/memes/ack`, 'POST', 'application/json', { ticket: 't2', ok: false, message: '가'.repeat(500) }],
    ]);
  });
});

describe('history, versions and work files (contract: docs/superpowers/specs/2026-12-12-save-and-history-design.md 2절)', () => {
  test('each call uses its route, method and body', async () => {
    const view = { undo: [{ label: '글 넣음', at: '2026-12-12T05:00:00.000Z' }], redo: [] };
    const versions = [{ id: 'v1', at: '2026-12-12T05:00:00.000Z', reason: 'auto', blocks: 1, photos: 0 }];
    const list = { dir: 'D:\\동호회\\활동\\등록\\작업 파일', files: [] };
    const check = { activity: ACTIVITY, savedAt: '2026-12-12T05:00:00.000Z', blocks: 1, photos: 0, sameActivity: true, missing: 0 };
    const fetchFn = stubFetch(
      json(200, view), json(200, story), json(200, story), json(200, versions), json(200, story), json(200, story),
      json(200, list), json(200, { path: 'x' }), json(200, check), json(200, check), json(200, story),
    );
    await expect(api.history(ACTIVITY)).resolves.toEqual(view);
    await expect(api.jump(ACTIVITY, { undo: 3 })).resolves.toEqual(story);
    await expect(api.jump(ACTIVITY, { redo: 1 })).resolves.toEqual(story);
    await expect(api.versions(ACTIVITY)).resolves.toEqual(versions);
    await expect(api.version(ACTIVITY, 'v 1')).resolves.toEqual(story);
    await expect(api.restoreVersion(ACTIVITY, 'v1')).resolves.toEqual(story);
    await expect(api.workFiles(ACTIVITY)).resolves.toEqual(list);
    await expect(api.exportWork(ACTIVITY, '1차 정리', false)).resolves.toEqual({ path: 'x' });
    await expect(api.checkWork(ACTIVITY, { name: '1차 정리' })).resolves.toEqual(check);
    await expect(api.checkWork(ACTIVITY, { content: '{}' })).resolves.toEqual(check);
    await expect(api.loadWork(ACTIVITY, { name: '1차 정리' })).resolves.toEqual(story);

    const base = `/api/activities/${ENCODED}`;
    expect(fetchFn.mock.calls.map(([u, i]) => [u, i?.method ?? 'GET', i?.body === undefined ? undefined : JSON.parse(String(i.body))])).toEqual([
      [`${base}/history`, 'GET', undefined],
      [`${base}/history/jump`, 'POST', { undo: 3 }],
      [`${base}/history/jump`, 'POST', { redo: 1 }],
      [`${base}/versions`, 'GET', undefined],
      [`${base}/versions/${encodeURIComponent('v 1')}`, 'GET', undefined],
      [`${base}/versions/v1/restore`, 'POST', {}],
      [`${base}/workfiles`, 'GET', undefined],
      [`${base}/workfiles`, 'POST', { name: '1차 정리', overwrite: false }],
      [`${base}/workfiles/check`, 'POST', { name: '1차 정리' }],
      [`${base}/workfiles/check`, 'POST', { content: '{}' }],
      [`${base}/workfiles/load`, 'POST', { name: '1차 정리' }],
    ]);
  });

  test('template calls hit the template routes with the right method and body', async () => {
    const summary = { id: 'abcdefghij12', name: '봄 모임', builtIn: false, savedAt: '2026-12-13T00:00:00.000Z', outline: '글' };
    const fetchFn = stubFetch(json(200, [summary]), json(200, { ...summary, blocks: [] }), json(200, summary), json(200, summary), json(200, { ok: true }));
    await expect(api.templates()).resolves.toEqual([summary]);
    await expect(api.template('abcdefghij12')).resolves.toEqual({ ...summary, blocks: [] });
    await expect(api.saveTemplate(ACTIVITY, { name: '봄 모임', keepText: false })).resolves.toEqual(summary);
    await expect(api.renameTemplate('abcdefghij12', '여름 모임')).resolves.toEqual(summary);
    await expect(api.deleteTemplate('abcdefghij12')).resolves.toBeUndefined();
    expect(fetchFn.mock.calls.map(([u, i]) => [u, i?.method ?? 'GET', i?.body === undefined ? undefined : JSON.parse(String(i.body))])).toEqual([
      ['/api/templates', 'GET', undefined],
      ['/api/templates/abcdefghij12', 'GET', undefined],
      [`/api/activities/${ENCODED}/templates`, 'POST', { name: '봄 모임', keepText: false }],
      ['/api/templates/abcdefghij12', 'PATCH', { name: '여름 모임' }],
      ['/api/templates/abcdefghij12', 'DELETE', undefined],
    ]);
  });

  test('a server sentence that already says what to do is shown as it is, without a second todo', () => {
    expect(explain(new ApiError(503, '작업 기록을 읽지 못했습니다. 잠시 뒤 다시 시도하세요.'), '다시 해 보세요')).toBe('작업 기록을 읽지 못했습니다. 잠시 뒤 다시 시도하세요.');
    expect(explain(new ApiError(409, '같은 이름의 다른 파일이 있어 덮어쓰지 않았습니다. 다른 이름을 적어 주세요'), '다시 해 보세요'))
      .toBe('같은 이름의 다른 파일이 있어 덮어쓰지 않았습니다. 다른 이름을 적어 주세요');
    expect(explain(new ApiError(404, '버전을 찾을 수 없습니다'), '다른 버전을 골라 보세요')).toBe('버전을 찾을 수 없습니다. 다른 버전을 골라 보세요');
    expect(explain(new ApiError(400, 'IMG_0001.jpg 파일이 없습니다'), '다시 해 보세요')).toBe('IMG_0001.jpg 파일이 없습니다. 다시 해 보세요');
    expect(explain(new ApiError(400, '연속 컷은 4~6컷이어야 합니다.'), '다시 해 보세요')).toBe('연속 컷은 4~6컷이어야 합니다. 다시 해 보세요');
  });

  test('a 409 on export keeps its status so the screen can offer to overwrite', async () => {
    stubFetch(json(409, { error: '같은 이름의 작업 파일이 있습니다' }));
    await expect(api.exportWork(ACTIVITY, '1차 정리', false)).rejects.toMatchObject({ status: 409, message: '같은 이름의 작업 파일이 있습니다' });
  });
});
