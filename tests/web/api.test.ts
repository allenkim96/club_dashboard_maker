import { afterEach, describe, expect, test, vi } from 'vitest';
import type { Story } from '../../src/core/types';
import { api, ApiError, NETWORK_MESSAGE } from '../../src/web/api';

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
    await expect(api.activities()).rejects.toMatchObject({ message: NETWORK_MESSAGE });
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

  test('dirs, setClubRoot and setMembers use the server routes', async () => {
    const listing = { path: 'C:\\내 폴더', parent: 'C:\\', dirs: ['가 나'] };
    const fetchFn = stubFetch(json(200, listing), json(200, { clubRoot: 'C:\\내 폴더', club: null }), json(200, { members: ['Theo'], logo: null }));
    await expect(api.dirs('C:\\내 폴더')).resolves.toEqual(listing);
    await api.setClubRoot('C:\\내 폴더');
    await api.setMembers(['Theo']);
    const [dirsUrl] = fetchFn.mock.calls[0]!;
    expect(dirsUrl).toBe(`/api/dirs?path=${encodeURIComponent('C:\\내 폴더')}`);
    const [cfgUrl, cfgInit] = fetchFn.mock.calls[1]!;
    expect([cfgUrl, cfgInit?.method, JSON.parse(String(cfgInit?.body))]).toEqual(['/api/config', 'PUT', { clubRoot: 'C:\\내 폴더' }]);
    const [clubUrl, clubInit] = fetchFn.mock.calls[2]!;
    expect([clubUrl, clubInit?.method, JSON.parse(String(clubInit?.body))]).toEqual(['/api/club', 'PUT', { members: ['Theo'] }]);
  });

  test('uploadLogo posts the file itself with its own content type', async () => {
    const fetchFn = stubFetch(json(200, { members: [], logo: 'logo.png' }));
    const file = new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' });
    await expect(api.uploadLogo(file)).resolves.toEqual({ members: [], logo: 'logo.png' });
    const [url, init] = fetchFn.mock.calls[0]!;
    expect(url).toBe('/api/club/logo');
    expect(init?.method).toBe('POST');
    expect(init?.body).toBe(file);
    expect(new Headers(init?.headers).get('Content-Type')).toBe('image/png');
  });

  test('imageUrl only builds the address', () => {
    const fetchFn = stubFetch();
    const url = api.imageUrl(ACTIVITY, { root: 'activity', path: '하위 폴더/사진 1.jpg' }, 320);
    expect(fetchFn).not.toHaveBeenCalled();
    const parsed = new URL(url, 'http://127.0.0.1');
    expect(parsed.pathname).toBe(`/api/activities/${ENCODED}/image`);
    expect(Object.fromEntries(parsed.searchParams)).toEqual({ root: 'activity', path: '하위 폴더/사진 1.jpg', size: '320' });
  });

  test('onRev listens to the events stream and the returned function closes it', () => {
    const made: FakeSource[] = [];
    class FakeSource {
      onmessage: ((e: { data: string }) => void) | null = null;
      closed = false;
      constructor(readonly url: string) { made.push(this); }
      close() { this.closed = true; }
    }
    vi.stubGlobal('EventSource', FakeSource);
    const revs: number[] = [];
    const stop = api.onRev(ACTIVITY, (rev) => revs.push(rev));
    expect(made).toHaveLength(1);
    expect(made[0]!.url).toBe(`/api/activities/${ENCODED}/events`);
    made[0]!.onmessage?.({ data: JSON.stringify({ rev: 7 }) });
    made[0]!.onmessage?.({ data: 'not json' });
    expect(revs).toEqual([7]);
    stop();
    expect(made[0]!.closed).toBe(true);
  });
});
