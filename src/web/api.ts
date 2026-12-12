import type { Command } from '../core/commands';
import type { ClubData, UserConfig } from '../core/config';
import type { GifFile, GifSpeed } from '../core/gifRules';
import type { Activity, AssetInfo } from '../core/library';
import type { AssetRef, Story } from '../core/types';
import type { CutFile, VideoSheet } from '../core/video';

export type ConfigView = UserConfig & { club: ClubData | null };
/** parent: null이면 지금 드라이브 목록을 보는 중, ''이면 한 단계 위가 드라이브 목록이다. */
export type DirListing = { path: string; parent: string | null; dirs: string[] };
/** 높이 제한 없이 저장할 때의 파일 하나(올릴 순서). 이미지는 이어 붙인 블록과 높이, 움짤은 파일 그대로의 크기와 바이트 수. */
export type PlanPart =
  | { kind: 'image'; height: number; blockIds: string[] }
  | { kind: 'gif'; blockId: string; width: number; height: number; bytes: number };
/**
 * height: 이미지 블록 높이의 합. missing: 회색 칸으로 남는 사진·컷의 파일 이름. missingGifs: 읽지 못해 저장하지 않는 움짤의 파일 이름.
 * parts: 서버가 실제로 만들 파일 조각(빠진 움짤은 없다).
 */
export type ExportResult = { files: string[]; stale: string[] };

export type ExportPlan = {
  token: string; width: number; height: number; bytes: { png: number; jpg: number };
  missing: string[]; missingGifs: string[]; parts: PlanPart[];
};
export type ExportOptions = { format: 'png' | 'jpg'; maxHeight: number | null };

export const NETWORK_MESSAGE = '서버에 연결할 수 없습니다. 도구가 실행 중인지 확인하세요.';
const UNKNOWN_MESSAGE = '알 수 없는 오류가 발생했습니다';

/** 서버가 거절한 요청. message는 서버가 보낸 한국어 문장 그대로다. */
export class ApiError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
    this.name = 'ApiError';
  }
}

/** 화면에 띄울 한 문장: 무엇이 잘못됐는지(서버 문장) + 어떻게 하면 되는지(todo). */
export function explain(e: unknown, todo: string): string {
  if (e instanceof ApiError) return e.status === 0 ? e.message : `${e.message}. ${todo}`;
  return `${UNKNOWN_MESSAGE}. ${todo}`;
}

const activityPath =(a: string) => `/api/activities/${encodeURIComponent(a)}`;

async function send(url: string, init?: RequestInit): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(url, init);
  } catch {
    throw new ApiError(0, NETWORK_MESSAGE);
  }
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: unknown } | null;
    throw new ApiError(res.status, typeof body?.error === 'string' ? body.error : UNKNOWN_MESSAGE);
  }
  return res;
}

const get = async <T>(url: string): Promise<T> => (await send(url)).json() as Promise<T>;

const withJson = async <T>(method: 'POST' | 'PUT', url: string, body?: unknown): Promise<T> => {
  const res = await send(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body ?? {}),
  });
  return res.json() as Promise<T>;
};

async function step(a: string, kind: 'undo' | 'redo'): Promise<Story | null> {
  const res = await send(`${activityPath(a)}/${kind}`, { method: 'POST' });
  return res.status === 204 ? null : ((await res.json()) as Story);
}

/** 영상의 프레임 from~to(30fps 기준, 둘 다 포함)를 움짤로 만든다. 같은 구간·속도면 서버가 다시 만들지 않는다. */
export function makeGif(activity: string, ref: AssetRef, range: { from: number; to: number; speed: GifSpeed }): Promise<GifFile> {
  const q = new URLSearchParams({ path: ref.path });
  return withJson<GifFile>('POST', `${activityPath(activity)}/video/gif?${q.toString()}`, { from: range.from, to: range.to, speed: range.speed });
}

/** 움짤 파일 그대로의 주소(줄이지 않으므로 화면에서 움직인다). */
export function gifUrl(activity: string, src: AssetRef): string {
  return `${activityPath(activity)}/gif?${new URLSearchParams({ path: src.path }).toString()}`;
}

export const api = {
  config: () => get<ConfigView>('/api/config'),
  setClubRoot: (p: string) => withJson<ConfigView>('PUT', '/api/config', { clubRoot: p }),
  dirs: (p: string) => get<DirListing>(`/api/dirs?path=${encodeURIComponent(p)}`),
  setMembers: (m: string[]) => withJson<ClubData>('PUT', '/api/club', { members: m }),
  async uploadLogo(f: Blob): Promise<ClubData> {
    const res = await send('/api/club/logo', {
      method: 'POST',
      headers: { 'Content-Type': f.type || 'application/octet-stream' },
      body: f,
    });
    return res.json() as Promise<ClubData>;
  },
  /** 로고 주소. 바꾼 뒤 새로 읽히도록 version을 붙인다. */
  logoUrl: (version = 0) => `/api/club/logo?v=${version}`,
  activities: () => get<Activity[]>('/api/activities'),
  assets: (a: string) => get<AssetInfo[]>(`${activityPath(a)}/assets`),
  imageUrl(a: string, ref: AssetRef, size: 320 | 1600): string {
    const q = new URLSearchParams({ root: ref.root, path: ref.path, size: String(size) });
    return `${activityPath(a)}/image?${q.toString()}`;
  },
  // 영상은 자료 목록에 실린 활동 폴더의 파일뿐이므로 ref.path만 보낸다.
  videoPosterUrl: (a: string, ref: AssetRef) => `${activityPath(a)}/video/poster?${new URLSearchParams({ path: ref.path }).toString()}`,
  /** 처음 펼치는 영상은 몇 초 걸린다. */
  videoSheet: (a: string, ref: AssetRef) =>
    get<VideoSheet>(`${activityPath(a)}/video/sheet?${new URLSearchParams({ path: ref.path }).toString()}`),
  /** key(sheet.key)가 영상의 지금 판과 같으면 브라우저가 오래 보관한다. */
  videoFrameUrl(a: string, ref: AssetRef, key: string, i: number): string {
    const q = new URLSearchParams({ path: ref.path, i: String(i), k: key });
    return `${activityPath(a)}/video/frame?${q.toString()}`;
  },
  extractCuts: (a: string, ref: AssetRef, frames: number[]) =>
    withJson<CutFile[]>('POST', `${activityPath(a)}/video/cuts`, { path: ref.path, frames }),
  makeGif,
  gifUrl,
  story: (a: string) => get<Story>(`${activityPath(a)}/story`),
  command: (a: string, cmd: Command) => withJson<Story>('POST', `${activityPath(a)}/commands`, cmd),
  undo: (a: string) => step(a, 'undo'),
  redo: (a: string) => step(a, 'redo'),
  /** 이야기가 바뀔 때마다 rev를 알려 준다. 돌려받은 함수를 부르면 듣기를 멈춘다. */
  onRev(a: string, cb: (rev: number) => void): () => void {
    const source = new EventSource(`${activityPath(a)}/events`);
    source.onmessage = (e: MessageEvent<string>) => {
      try {
        const { rev } = JSON.parse(e.data) as { rev?: unknown };
        if (typeof rev === 'number') cb(rev);
      } catch {
        // 알 수 없는 알림은 무시한다
      }
    };
    return () => source.close();
  },
  exportPrepare: (a: string) => withJson<ExportPlan>('POST', `${activityPath(a)}/export/prepare`),
  /** files: 저장한 파일(올릴 순서의 절대 경로). stale: 예전에 도구가 저장했고 아직 폴더에 남은 파일의 이름(지우지 않았다). */
  exportCommit: (a: string, token: string, opts: ExportOptions) =>
    withJson<ExportResult>('POST', `${activityPath(a)}/export/commit`, { token, ...opts }),
};
