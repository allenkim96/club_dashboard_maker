import type { Command } from '../core/commands';
import type { GifFile, GifSpeed } from '../core/gifRules';
import type { AssetInfo } from '../core/library';
import type { LibraryMeme } from '../core/memes';
import type { Blank, Placeholder } from '../core/placeholders';
import type { Template } from '../core/templates';
import type { TemplateSummary } from '../core/templateStore';
import type { AssetRef, Story } from '../core/types';
import type { CutFile, VideoSheet } from '../core/video';

/** 회원 이름은 이 PC의 도구 설정 폴더에 하나뿐이다(약속: docs/superpowers/specs/2026-12-12-photo-folder-design.md 6절). */
export type ClubView = { members: string[] };
export type ConfigView = { club: ClubView };
/** 설정의 "Claude와 연결"에 보일 것: 이 PC의 경로가 채워진 등록 내용(서버 src/server/claudeSetup.ts). */
export type ClaudeSetup = { mcpPath: string; nodePath: string; desktopConfig: string; claudeCode: string };
/**
 * 최근 연 사진 폴더. 고른 폴더 하나가 글 하나다. id는 경로로 정해지고(같은 폴더는 늘 같은 id) 편집 화면의 주소와 `/api/activities/:a`에 쓴다.
 * openedAt: 마지막으로 연 때(ms). exists: 지금 폴더가 있는가. hasStory: 만들던 글이 있는가(화면의 "만드는 중").
 */
export type Folder = { id: string; name: string; path: string; openedAt: number; exists: boolean; hasStory: boolean };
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
  /** 아직 채우지 않은 ✍ 안내. 저장을 막지 않고 알리기만 한다. */
  placeholders?: Placeholder[];
  /** 아직 채우지 않은 빈 자리(설계 6.7). 저장할 때 빠진다. 저장을 막지 않고 알리기만 한다. */
  blanks?: Blank[];
};
export type ExportOptions = { format: 'png' | 'jpg'; maxHeight: number | null };

/**
 * 작업 내역·버전 기록·작업 파일(약속: docs/superpowers/specs/2026-12-12-save-and-history-design.md 2절).
 * HistoryStep.label은 그 단계에서 한 일(되돌리면 없어질 일), at은 ISO 시각.
 */
export type HistoryStep = { label: string; at: string };
/** undo[0]: Ctrl+Z가 되돌릴 일(가장 최근). redo[0]: Ctrl+Y가 다시 할 일(가장 가까운 것). */
export type HistoryView = { undo: HistoryStep[]; redo: HistoryStep[] };
export type JumpTo = { undo: number } | { redo: number };
export type VersionReason = 'auto' | 'restore' | 'import' | 'export' | 'claude';
export type VersionInfo = { id: string; at: string; reason: VersionReason; blocks: number; photos: number };
/** name은 확장자(.cpm.json)를 뺀 이름. */
export type WorkFile = { name: string; savedAt: string; activity: string; blocks: number; photos: number };
export type WorkFileList = { dir: string; files: WorkFile[] };
/** 폴더의 작업 파일(name) 또는 화면에서 고른 파일의 글자(content). */
export type WorkSource = { name: string } | { content: string };
export type WorkCheck = { activity: string; savedAt: string; blocks: number; photos: number; sameActivity: boolean; missing: number };

/** 확장이 보낸 짤: 서버가 이미 활동 폴더와 최근 짤에 놓았다. 편집 화면은 넣은 뒤 ticket으로 답한다(ackMeme). */
export type IncomingMeme = { ticket: string; asset: AssetInfo };

export const NETWORK_MESSAGE = '서버에 연결할 수 없습니다. 도구가 실행 중인지 확인하세요.';
const UNKNOWN_MESSAGE = '알 수 없는 오류가 발생했습니다';

/** 서버가 거절한 요청. message는 서버가 보낸 한국어 문장 그대로다. */
export class ApiError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
    this.name = 'ApiError';
  }
}

/**
 * 화면에 띄울 한 문장: 무엇이 잘못됐는지(서버 문장) + 어떻게 하면 되는지(todo).
 * 서버 문장이 이미 두 문장이면(할 일까지 말한다, 예: 503 "작업 기록을 읽지 못했습니다. 잠시 뒤 다시 시도하세요.") 그대로 두고,
 * 한 문장이 마침표로 끝나면 마침표를 떼고 todo를 잇는다.
 */
export function explain(e: unknown, todo: string): string {
  if (!(e instanceof ApiError)) return `${UNKNOWN_MESSAGE}. ${todo}`;
  if (e.status === 0 || /\.\s/.test(e.message)) return e.message;
  return `${e.message.replace(/\.$/, '')}. ${todo}`;
}

/** a: 연 폴더의 id(Folder.id). */
const activityPath = (a: string) => `/api/activities/${encodeURIComponent(a)}`;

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

const withJson = async <T>(method: 'POST' | 'PUT' | 'PATCH', url: string, body?: unknown): Promise<T> => {
  const res = await send(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body ?? {}),
  });
  return res.json() as Promise<T>;
};

/** JSON을 보내고 답의 본문(204)은 읽지 않는다. */
const post = async (url: string, body: unknown): Promise<void> => {
  await send(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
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
  dirs: (p: string) => get<DirListing>(`/api/dirs?path=${encodeURIComponent(p)}`),
  setMembers: (m: string[]) => withJson<ClubView>('PUT', '/api/club', { members: m }),
  claudeSetup: () => get<ClaudeSetup>('/api/claude/setup'),
  /** 최근 연 폴더(최근 것이 먼저, 최대 20개). */
  folders: () => get<Folder[]>('/api/folders'),
  /** 폴더를 연다: 최근 목록의 맨 위로 올린다. 없는 폴더면 400 `폴더를 찾을 수 없습니다`. */
  openFolder: (p: string) => withJson<Folder>('POST', '/api/folders', { path: p }),
  /** 최근 목록에서만 뺀다. 폴더와 파일은 그대로다. */
  async forgetFolder(id: string): Promise<void> {
    await send(`/api/folders/${encodeURIComponent(id)}`, { method: 'DELETE' });
  },
  /** 브라우저 밖에서 끌어 온 파일 하나를 연 폴더 바로 아래에 새 파일로 복사한다(같은 이름이 있으면 `이름 (2)`). 바이트는 그대로 흘려 보낸다. */
  async addFile(a: string, file: File): Promise<AssetInfo> {
    const res = await send(`${activityPath(a)}/files`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream', 'X-File-Name': encodeURIComponent(file.name) },
      body: file,
    });
    return ((await res.json()) as { asset: AssetInfo }).asset;
  },
  /** 짤(PNG 그대로)을 이 활동의 짤 폴더와 이 PC의 최근 짤에 넣는다. 같은 그림이면 같은 파일을 돌려준다. */
  async addMeme(a: string, png: Blob, name: string): Promise<{ asset: AssetInfo; meme: LibraryMeme }> {
    const res = await send(`${activityPath(a)}/memes`, {
      method: 'POST',
      headers: { 'Content-Type': 'image/png', 'X-Meme-Name': encodeURIComponent(name) },
      body: png,
    });
    return res.json() as Promise<{ asset: AssetInfo; meme: LibraryMeme }>;
  },
  memes: () => get<LibraryMeme[]>('/api/memes'),
  memeImageUrl: (id: string) => `/api/memes/${encodeURIComponent(id)}/image`,
  renameMeme: (id: string, name: string) => withJson<LibraryMeme>('PATCH', `/api/memes/${encodeURIComponent(id)}`, { name }),
  async removeMeme(id: string): Promise<void> {
    await send(`/api/memes/${encodeURIComponent(id)}`, { method: 'DELETE' });
  },
  memeFromLibrary: (a: string, id: string) =>
    withJson<{ asset: AssetInfo; meme: LibraryMeme }>('POST', `${activityPath(a)}/memes/from-library`, { id }),
  assets: (a: string) => get<AssetInfo[]>(`${activityPath(a)}/assets`),
  imageUrl(a: string, ref: AssetRef, size: 320 | 1600): string {
    const q = new URLSearchParams({ root: ref.root, path: ref.path, size: String(size) });
    return `${activityPath(a)}/image?${q.toString()}`;
  },
  // 영상은 자료 목록에 실린 연 폴더의 파일뿐이므로 ref.path만 보낸다.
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
  /**
   * 변경 알림(탭마다 연결 하나). 이야기가 바뀔 때마다 rev를 알려 준다. editor(이 탭의 편집 화면 이름)를 주면
   * 서버가 확장이 보낸 짤을 이 화면에 보낼 수 있다: meme. open은 연결이 열리거나 다시 열릴 때. 돌려받은 함수를 부르면 듣기를 멈춘다.
   */
  onEvents(a: string, editor: string | null, on: { rev(rev: number): void; meme(m: IncomingMeme): void; open?(): void }): () => void {
    const q = editor === null ? '' : `?${new URLSearchParams({ editor }).toString()}`;
    const source = new EventSource(`${activityPath(a)}/events${q}`);
    source.onopen = () => on.open?.();
    source.onmessage = (e: MessageEvent<string>) => {
      try {
        const { rev, meme } = JSON.parse(e.data) as { rev?: unknown; meme?: Partial<IncomingMeme> };
        if (typeof rev === 'number') on.rev(rev);
        else if (typeof meme?.ticket === 'string' && typeof meme.asset === 'object' && meme.asset !== null) on.meme(meme as IncomingMeme);
      } catch {
        // 알 수 없는 알림은 무시한다
      }
    };
    return () => source.close();
  },
  /** 이 편집 화면을 방금 썼다고 알린다: 확장이 보낸 짤은 가장 최근에 알린 화면 하나로 간다. */
  markActive: (a: string, editor: string) => post(`${activityPath(a)}/active`, { editor }),
  /** 받은 짤(onEvents의 meme)을 넣었는지 답한다. 서버가 이 답을 확장에 전한다. 까닭은 서버가 받는 500자까지. */
  ackMeme: (a: string, ticket: string, result: { ok: boolean; message?: string }) =>
    post(`${activityPath(a)}/memes/ack`, { ticket, ok: result.ok, message: result.message?.slice(0, 500) }),
  exportPrepare: (a: string) => withJson<ExportPlan>('POST', `${activityPath(a)}/export/prepare`),
  /** files: 저장한 파일(올릴 순서의 절대 경로). stale: 예전에 도구가 저장했고 아직 폴더에 남은 파일의 이름(지우지 않았다). */
  exportCommit: (a: string, token: string, opts: ExportOptions) =>
    withJson<ExportResult>('POST', `${activityPath(a)}/export/commit`, { token, ...opts }),
  history: (a: string) => get<HistoryView>(`${activityPath(a)}/history`),
  /** 여러 단계를 한 번에 되돌리거나 다시 한다. */
  jump: (a: string, to: JumpTo) => withJson<Story>('POST', `${activityPath(a)}/history/jump`, to),
  versions: (a: string) => get<VersionInfo[]>(`${activityPath(a)}/versions`),
  /** 그 판의 문서(보기만 한다). */
  version: (a: string, id: string) => get<Story>(`${activityPath(a)}/versions/${encodeURIComponent(id)}`),
  restoreVersion: (a: string, id: string) => withJson<Story>('POST', `${activityPath(a)}/versions/${encodeURIComponent(id)}/restore`),
  workFiles: (a: string) => get<WorkFileList>(`${activityPath(a)}/workfiles`),
  /** 같은 이름이 있으면 409(overwrite가 아닐 때). path: 저장한 파일의 절대 경로. */
  exportWork: (a: string, name: string, overwrite: boolean) =>
    withJson<{ path: string }>('POST', `${activityPath(a)}/workfiles`, { name, overwrite }),
  checkWork: (a: string, src: WorkSource) => withJson<WorkCheck>('POST', `${activityPath(a)}/workfiles/check`, src),
  loadWork: (a: string, src: WorkSource) => withJson<Story>('POST', `${activityPath(a)}/workfiles/load`, src),
  /** 틀 목록: 기본 틀이 먼저, 사용자 틀은 저장한 날짜가 새로운 것부터. */
  templates: () => get<TemplateSummary[]>('/api/templates'),
  template: (id: string) => get<Template>(`/api/templates/${encodeURIComponent(id)}`),
  /** 지금 이야기를 틀로 저장한다. 같은 이름이 있으면 409(replace가 아닐 때). */
  saveTemplate: (a: string, body: { name: string; keepText: boolean; replace?: boolean }) =>
    withJson<TemplateSummary>('POST', `${activityPath(a)}/templates`, body),
  renameTemplate: (id: string, name: string) => withJson<TemplateSummary>('PATCH', `/api/templates/${encodeURIComponent(id)}`, { name }),
  async deleteTemplate(id: string): Promise<void> {
    await send(`/api/templates/${encodeURIComponent(id)}`, { method: 'DELETE' });
  },
};
