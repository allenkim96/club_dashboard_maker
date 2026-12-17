import { afterEach, describe, expect, test, vi } from 'vitest';
import { findTool, parseToolAddress, PORTS, sendMeme, TOOL_OFF } from '../../extension/lib/tool.js';

const OURS = { app: 'club-post-maker', version: 1 };
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

type Reply = Response | 'refused' | 'hang';
/** 가짜 fetch: 주소마다 정한 답. 정하지 않은 주소는 닫힌 포트처럼 실패한다. 'hang'은 끊길 때까지 답하지 않는다. */
function fakeFetch(replies: Record<string, () => Reply>) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const impl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    const reply = replies[url]?.() ?? 'refused';
    if (reply === 'refused') throw new TypeError('Failed to fetch');
    if (reply === 'hang') {
      return new Promise<Response>((_, reject) => {
        const signal = init?.signal;
        if (!signal) return;
        signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
      });
    }
    return reply;
  }) as typeof fetch;
  return { impl, calls, urls: () => calls.map((c) => c.url) };
}
const hello = (base: string) => `${base}/api/hello`;
const port = (p: number) => `http://127.0.0.1:${p}`;

afterEach(() => {
  vi.useRealTimers();
});

describe('findTool', () => {
  test('PORTS are 4300 through 4320', () => {
    expect(PORTS).toEqual(Array.from({ length: 21 }, (_, i) => 4300 + i));
  });

  test('an address in the settings is the only one asked', async () => {
    const f = fakeFetch({ [hello('http://localhost:4400')]: () => json(200, OURS), [hello(port(4300))]: () => json(200, OURS) });
    expect(await findTool(f.impl, 'http://localhost:4400', port(4300))).toBe('http://localhost:4400');
    expect(f.urls()).toEqual([hello('http://localhost:4400')]);

    // 그 주소가 답하지 않으면 다른 곳을 찾지 않는다.
    const g = fakeFetch({ [hello(port(4300))]: () => json(200, OURS) });
    expect(await findTool(g.impl, 'http://127.0.0.1:4999/', port(4300))).toBeNull();
    expect(g.urls()).toEqual([hello(port(4999))]);
  });

  test('a saved address that is not this PC is never asked', async () => {
    const f = fakeFetch({});
    expect(await findTool(f.impl, 'https://example.com:4300', null)).toBeNull();
    expect(f.calls).toEqual([]);
  });

  test('without settings: the remembered address first; if it answers nothing else is asked', async () => {
    const f = fakeFetch({ [hello(port(4303))]: () => json(200, OURS) });
    expect(await findTool(f.impl, null, port(4303))).toBe(port(4303));
    expect(f.urls()).toEqual([hello(port(4303))]);
  });

  test('the remembered address gone: 4300 upward, the first that is the tool wins', async () => {
    const f = fakeFetch({
      [hello(port(4301))]: () => json(200, { app: 'something-else', version: 1 }), // 다른 프로그램
      [hello(port(4302))]: () => json(404, { error: 'Not Found' }),
      [hello(port(4305))]: () => json(200, OURS),
      [hello(port(4310))]: () => json(200, OURS),
    });
    expect(await findTool(f.impl, '', port(4319))).toBe(port(4305));
    const asked = f.urls();
    expect(asked[0]).toBe(hello(port(4319)));
    expect(asked.slice(1)).toEqual(PORTS.filter((p) => p !== 4319).map((p) => hello(port(p))));
    // 기억한 주소가 없으면 4300부터
    const g = fakeFetch({ [hello(port(4300))]: () => json(200, OURS) });
    expect(await findTool(g.impl, null, null)).toBe(port(4300));
    expect(g.urls()[0]).toBe(hello(port(4300)));
  });

  test('another program, a broken answer, or nobody: null', async () => {
    const f = fakeFetch({
      [hello(port(4300))]: () => json(200, { app: 'other' }),
      [hello(port(4301))]: () => new Response('<html>not json</html>', { status: 200 }),
      [hello(port(4302))]: () => json(200, { app: 'club-post-maker' }), // version 없음
    });
    expect(await findTool(f.impl, null, null)).toBeNull();
    expect(await findTool(fakeFetch({}).impl, null, null)).toBeNull();
  });

  test('every hello has an 800 ms limit, and the ports are asked together', async () => {
    const f = fakeFetch({ [hello(port(4300))]: () => 'hang' });
    const t0 = Date.now();
    expect(await findTool(f.impl, port(4300), null)).toBeNull();
    const one = Date.now() - t0;
    expect(one).toBeGreaterThanOrEqual(700);
    expect(one).toBeLessThan(2500);
    expect(f.calls[0]!.init?.signal).toBeInstanceOf(AbortSignal);

    // 아무 포트도 답하지 않아도 21 × 800 ms를 기다리지 않는다.
    const all = fakeFetch(Object.fromEntries(PORTS.map((p) => [hello(port(p)), () => 'hang' as const])));
    const t1 = Date.now();
    expect(await findTool(all.impl, null, null)).toBeNull();
    expect(Date.now() - t1).toBeLessThan(2500);
    expect(all.calls).toHaveLength(21);
  });
});

describe('sendMeme', () => {
  const BASE = port(4300);
  const INCOMING = `${BASE}/api/memes/incoming`;
  const png = new Blob([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])], { type: 'image/png' });

  test('posts the PNG with its name and returns the answer', async () => {
    const f = fakeFetch({ [INCOMING]: () => json(200, { placed: true, message: '도구에 넣었습니다: 20260524 베르힐 영종 CC' }) });
    expect(await sendMeme(f.impl, BASE, png, '무한도전 좌절')).toEqual({ placed: true, message: '도구에 넣었습니다: 20260524 베르힐 영종 CC' });
    expect(f.calls).toHaveLength(1);
    const { url, init } = f.calls[0]!;
    expect(url).toBe(INCOMING);
    expect(init?.method).toBe('POST');
    const headers = new Headers(init?.headers);
    expect(headers.get('content-type')).toBe('image/png');
    expect(headers.get('x-meme-name')).toBe(encodeURIComponent('무한도전 좌절'));
    expect(init?.body).toBe(png);
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });

  test('a not-placed answer is passed on as it is', async () => {
    const f = fakeFetch({ [INCOMING]: () => json(200, { placed: false, message: '열린 활동이 없어 최근 짤에만 넣었습니다' }) });
    expect(await sendMeme(f.impl, BASE, png, '짤')).toEqual({ placed: false, message: '열린 활동이 없어 최근 짤에만 넣었습니다' });
  });

  test('413 and 415 { error } become { placed: false, message: error }', async () => {
    const big = fakeFetch({ [INCOMING]: () => json(413, { error: '그림이 너무 큽니다(20 MB까지)' }) });
    expect(await sendMeme(big.impl, BASE, png, '짤')).toEqual({ placed: false, message: '그림이 너무 큽니다(20 MB까지)' });
    const bad = fakeFetch({ [INCOMING]: () => json(415, { error: '그림으로 읽을 수 없습니다' }) });
    expect(await sendMeme(bad.impl, BASE, png, '짤')).toEqual({ placed: false, message: '그림으로 읽을 수 없습니다' });
  });

  test('a picture over 20 MB is not sent at all', async () => {
    const f = fakeFetch({ [INCOMING]: () => json(200, { placed: true, message: 'x' }) });
    const huge = new Blob([new Uint8Array(20 * 1024 * 1024 + 1)], { type: 'image/png' });
    expect(await sendMeme(f.impl, BASE, huge, '짤')).toEqual({ placed: false, message: '그림이 너무 큽니다(20 MB까지)' });
    expect(f.calls).toEqual([]);
  });

  test('the tool gone between finding and sending: TOOL_OFF', async () => {
    expect(TOOL_OFF).toBe('도구가 꺼져 있습니다. 도구를 켠 뒤 다시 끌어 주세요.');
    expect(await sendMeme(fakeFetch({}).impl, BASE, png, '짤')).toEqual({ placed: false, message: TOOL_OFF });
  });

  test('an answer that is not the tool\'s gives a plain failure', async () => {
    const f = fakeFetch({ [INCOMING]: () => new Response('oops', { status: 500 }) });
    const answer = await sendMeme(f.impl, BASE, png, '짤');
    expect(answer.placed).toBe(false);
    expect(answer.message).toBe('도구가 짤을 받지 못했습니다');
  });

  test('no answer in 20 seconds: given up, and said so', async () => {
    vi.useFakeTimers();
    const f = fakeFetch({ [INCOMING]: () => 'hang' });
    const pending = sendMeme(f.impl, BASE, png, '짤');
    await vi.advanceTimersByTimeAsync(19_000);
    let done = false;
    void pending.then(() => { done = true; });
    await vi.advanceTimersByTimeAsync(0);
    expect(done).toBe(false); // 서버는 편집 화면의 답을 8초까지 기다린다: 그보다 넉넉히
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await pending).toEqual({ placed: false, message: '도구가 답하지 않았습니다. 잠시 뒤 다시 끌어 주세요.' });
  });
});

describe('parseToolAddress (the settings field)', () => {
  test('empty means automatic', () => {
    expect(parseToolAddress('')).toBe('');
    expect(parseToolAddress('   ')).toBe('');
  });

  test('only http on 127.0.0.1 or localhost with a port; written the one way', () => {
    expect(parseToolAddress('http://127.0.0.1:4300')).toBe('http://127.0.0.1:4300');
    expect(parseToolAddress('  http://localhost:4301/ ')).toBe('http://localhost:4301');
    expect(parseToolAddress('HTTP://LocalHost:4302')).toBe('http://localhost:4302');
    for (const bad of [
      'https://127.0.0.1:4300', 'http://example.com:4300', 'http://127.0.0.1', 'http://127.0.0.1:4300/api', 'http://127.0.0.1:0',
      'http://127.0.0.1:70000', 'http://user@127.0.0.1:4300', '127.0.0.1:4300', 'http://127.0.0.2:4300', 'http://[::1]:4300',
      'http://127.0.0.1:4300?x=1', 'http://127.0.0.1:4300#a',
    ]) {
      expect(parseToolAddress(bad), bad).toBeNull();
    }
  });
});
