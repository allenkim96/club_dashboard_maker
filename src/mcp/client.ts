export const TOOL_GONE = '도구와 연결이 끊겼습니다. 다시 시도해 주세요.';

/** gone이 true면 도구가 사라진 것이다. 부른 쪽은 도구를 다시 찾아야 한다. */
export class ToolError extends Error {
  constructor(message: string, readonly gone = false) {
    super(message);
    this.name = 'ToolError';
  }
}

/** 켜진 도구 서버에 HTTP로만 말한다. Origin 머리글은 보내지 않는다. */
export class ToolClient {
  constructor(readonly base: string, private readonly fetchImpl: typeof fetch = fetch) {}

  private async request(path: string, init?: RequestInit): Promise<Response> {
    let res: Response;
    try {
      res = await this.fetchImpl(this.base + path, init);
    } catch {
      throw new ToolError(TOOL_GONE, true);
    }
    if (res.ok) return res;
    let sentence: string | undefined;
    try {
      const body = (await res.json()) as { error?: unknown };
      if (typeof body.error === 'string') sentence = body.error;
    } catch {
      // 본문이 JSON이 아니면 상태 번호로 알린다.
    }
    throw new ToolError(sentence ?? `도구가 ${res.status}로 답했습니다`);
  }

  /** 본문이 없으면 JSON 머리글도 보내지 않는다: 머리글만 있고 본문이 비면 서버(Fastify)가 400으로 거절한다. */
  private static post(body?: unknown): RequestInit {
    if (body === undefined) return { method: 'POST' };
    return { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) };
  }

  async get<T>(path: string): Promise<T> {
    return (await (await this.request(path)).json()) as T;
  }

  async post<T>(path: string, body?: unknown): Promise<T> {
    return (await (await this.request(path, ToolClient.post(body))).json()) as T;
  }

  /** body가 있으면 POST, 없으면 GET. */
  async image(path: string, body?: unknown): Promise<Buffer> {
    const res = await this.request(path, body === undefined ? undefined : ToolClient.post(body));
    return Buffer.from(await res.arrayBuffer());
  }
}
