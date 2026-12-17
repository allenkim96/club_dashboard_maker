import { randomBytes } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import { z } from 'zod';
import { CommandError, CommandSchema } from '../core/commands';
import { RefusedError } from '../core/errors';
import { readClub, writeClub, type ClubData } from '../core/config';
import { copyDroppedFile, DROP_MAX_BYTES, DROP_TOO_BIG_MESSAGE as DROP_TOO_BIG } from '../core/dropin';
import { findFolder, folderId, listFolders, openFolder, removeFolder } from '../core/folders';
import { composeParts, ExportError, saveExport, shootStory, staleExports, type ExportPart } from '../core/export';
import { FFMPEG_MISSING, stopAllFfmpeg, VideoError } from '../core/ffmpeg';
import { gifFilePath, makeGif } from '../core/gif';
import { thumbnail } from '../core/images';
import { describeListed, listAssets, listedVideoPath } from '../core/library';
import { outputDir, PathError, resolveAsset, type Roots } from '../core/paths';
import { HISTORY_LIMIT, StoryStore, StoryVersionError } from '../core/store';
import { claudeRoutes } from './claude';
import { claudeSetup, TOOL_ROOT } from './claudeSetup';
import { findBlanks, findPlaceholders } from '../core/placeholders';
import { memeRoutes } from './memes';
import { templateRoutes } from './templates';
import type { AssetRef, Story } from '../core/types';
import { extractCuts, openVideo, previewFrame, videoPoster, videoSheet } from '../core/video';
import { API_VERSION, APP_NAME } from './discovery';
import { EXTENSION_ORIGIN } from './extension';
import {
  checkWorkFile, listWorkFiles, parseWorkFile, readWorkFileByName, WORK_CONTENT_LIMIT, writeWorkFile,
} from '../core/workfiles';

const PHOTO_EXT = new Set(['.jpg', '.jpeg', '.png', '.gif']);
const DEFAULT_POLL_MS = 1000;
const DEFAULT_HEARTBEAT_MS = 15_000;
const TOKEN_TTL_MS = 10 * 60 * 1000;
const MAX_TOKENS = 3;
const ALLOWED_HOSTNAMES = new Set(['127.0.0.1', 'localhost']);
const WINDOWS_RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)$/i;

/** 사용자에게 그대로 보여 줄 짧은 한국어 메시지를 담는 오류. */
class HttpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
    this.name = 'HttpError';
  }
}

/** Host 머리글을 URL로 읽는다. 읽지 못하면 null. */
const hostUrl = (value: string | undefined): URL | null => {
  if (!value) return null;
  try {
    return new URL(`http://${value}`);
  } catch {
    return null;
  }
};

const originOf = (value: string): string | null => {
  try {
    return new URL(value).origin;
  } catch {
    return null;
  }
};

/** 개발 서버(Vite) 주소처럼 따로 허용할 Origin 목록. 쉼표로 나눈다. */
const devOriginsFromEnv = (): Set<string> =>
  new Set((process.env.CLUB_POST_MAKER_DEV_ORIGINS ?? '').split(',').map((s) => originOf(s.trim())).filter((o): o is string => o !== null));

const ALLOWED_FETCH_SITES = new Set(['same-origin', 'none']);
/** 저장소의 확장(고정한 ID의 출처)이 부를 수 있는 길: 도구 찾기와 짤 받기뿐. "방식 + 라우터가 맞춘 길"로 견준다. */
const EXTENSION_ROUTES = new Set(['GET /api/hello', 'POST /api/memes/incoming']);
/** 확장의 요청에 크롬이 붙이는 Sec-Fetch-Site로 받는 값(없어도 받는다). */
const EXTENSION_FETCH_SITES = new Set(['none', 'cross-site', 'same-site']);
const DEFAULT_MEME_ACK_MS = 8000;
const DRIVE_PATH_MESSAGE = '이 PC의 드라이브 경로(예: D:\\동호회)만 쓸 수 있습니다';

/** 이 PC의 드라이브 문자로 시작하는 절대 경로인가. 네트워크 경로(\\host, //host)와 드라이브 없는 경로는 아니다. */
function isLocalDrivePath(p: string): boolean {
  if (p.includes('\0')) return false;
  if (process.platform === 'win32') return /^[A-Za-z]:[\\/]/.test(p);
  return p.startsWith('/') && !p.startsWith('//');
}

const FOLDER_NOT_FOUND = '폴더를 찾을 수 없습니다';
const isDir = (p: string) => fs.stat(p).then((s) => s.isDirectory(), () => false);

/** story: 준비한 때의 문서. 저장에 성공하면 이 문서를 'export' 버전으로 남긴다. */
type Prepared = { activityDir: string; story: Story; width: number; title: string; parts: ExportPart[]; expires: number };

const OpenFolderBody = z.object({ path: z.string() });
const PutClubBody = z.object({ members: z.array(z.string()) });
const CommitBody = z.object({
  token: z.string(),
  format: z.enum(['png', 'jpg']),
  maxHeight: z.number().int().positive().nullable(),
});
const ImageQuery = z.object({
  root: z.enum(['activity', 'club']),
  path: z.string().min(1),
  size: z.enum(['320', '1600']),
});

const VIDEO_NOT_FOUND = '영상을 찾을 수 없습니다.';
const VIDEO_REQUEST = '영상 요청이 올바르지 않습니다. 화면을 새로 고친 뒤 다시 시도하세요.';
const CUTS_REQUEST = '컷 요청이 올바르지 않습니다. 화면을 새로 고친 뒤 다시 시도하세요.';
const VIDEO_FAILED = '영상을 처리하지 못했습니다. 잠시 뒤 다시 시도하세요.';
/** 미리보기 프레임은 영상이 바뀌면 key가 바뀌므로, 지금의 key로 부른 주소는 내용이 바뀌지 않는다. */
const IMMUTABLE = 'private, max-age=31536000, immutable';
/** 닫을 때 멈춘 영상 작업이 정리(임시 파일 지우기)를 마치기를 기다리는 가장 긴 시간. */
const VIDEO_SETTLE_MS = 5000;
const MAX_CUT_FRAMES = 64; // 몇 개까지 뽑는지는 extractCuts가 문장으로 알린다. 이것은 터무니없이 큰 본문만 막는다.
const VideoQuery = z.object({ path: z.string().min(1) });
const FrameQuery = z.object({ path: z.string().min(1), i: z.string().regex(/^\d{1,6}$/), k: z.string().optional() });
const CutsBody = z.object({ path: z.string().min(1), frames: z.array(z.number().int()).max(MAX_CUT_FRAMES) });
const GIF_REQUEST = '움짤 요청이 올바르지 않습니다. 화면을 새로 고친 뒤 다시 시도하세요.';
const GIF_NOT_FOUND = '움짤을 찾을 수 없습니다.';
const GifBody = z.object({ from: z.number().int(), to: z.number().int(), speed: z.union([z.literal(1), z.literal(0.5)]) });
const GifQuery = z.object({ path: z.string().min(1) });
const HISTORY_REQUEST = '기록 요청이 올바르지 않습니다';
const STEPS = z.number().int().min(1).max(HISTORY_LIMIT);
const JumpBody = z.union([z.object({ undo: STEPS }).strict(), z.object({ redo: STEPS }).strict()]);
const WORK_REQUEST = '작업 파일 요청이 올바르지 않습니다';
const WorkSaveBody = z.object({ name: z.string(), overwrite: z.boolean().optional() });
/** { name }(작업 폴더의 파일) 또는 { content }(화면이 고른 파일의 글자) 가운데 하나만. */
const WorkSourceBody = z.union([z.object({ name: z.string() }).strict(), z.object({ content: z.string() }).strict()]);
/** content는 WORK_CONTENT_LIMIT 글자까지 받는다. JSON 문자열로 감싸면 늘어나므로(따옴표, 줄바꿈 등) 본문은 넉넉히 받고 글자 수는 따로 센다. */
const WORK_BODY_LIMIT = 6 * WORK_CONTENT_LIMIT + 64 * 1024;

function parse<T>(schema: z.ZodType<T>, value: unknown, message: string): T {
  const r = schema.safeParse(value);
  if (!r.success) throw new HttpError(400, message);
  return r.data;
}

/** 파일 이름으로 쓸 수 없는 문자를 공백으로 바꾼다. */
function safeBaseName(title: string, fallback: string): string {
  const clean = (s: string) => s.replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ').trim().replace(/[. ]+$/, '');
  let name = clean(title) || clean(fallback) || 'story';
  if (WINDOWS_RESERVED.test(name)) name = `${name}_`;
  return name;
}

/**
 * now: 지금 시각(작업 기록·버전·작업 파일의 시각). 테스트가 기다리지 않고 시간을 옮기려고 바꾼다. maxUploadBytes: 끌어다 놓은 파일 하나의 최대 크기(기본 4 GB, 테스트가 줄인다).
 * memeAckMs: 확장이 보낸 짤을 편집 화면이 넣었다고 답하기를 기다리는 가장 긴 시간(기본 8초).
 */
export type BuildOptions = {
  webRoot?: string; pollMs?: number; heartbeatMs?: number; now?: () => Date; maxUploadBytes?: number; memeAckMs?: number;
};

export async function buildApp(options: BuildOptions = {}): Promise<FastifyInstance> {
  const app = Fastify({ logger: { level: 'error' }, forceCloseConnections: true });
  const stores = new Map<string, StoryStore>();
  const prepared = new Map<string, Prepared>();
  const closers = new Set<() => void>();
  const videoJobs = new Set<Promise<unknown>>();
  const pollMs = options.pollMs ?? DEFAULT_POLL_MS;
  const heartbeatMs = options.heartbeatMs ?? DEFAULT_HEARTBEAT_MS;
  const now = options.now ?? (() => new Date());

  app.addHook('onClose', async () => {
    for (const close of [...closers]) close();
    prepared.clear();
    await stopAllFfmpeg();
    // 멈춘 작업은 곧 자기 임시 파일(등록\_도구\컷, 움짤의 .tmp-*)을 지우고 끝난다. 그것을 기다린 뒤에 닫혔다고 알린다.
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([
      Promise.allSettled([...videoJobs]),
      new Promise<void>((resolve) => { timer = setTimeout(resolve, VIDEO_SETTLE_MS); }),
    ]);
    clearTimeout(timer);
  });

  // ---------- 요청 검사: 이 PC의 이 도구 화면만 허용한다 ----------
  // 주소 모양과 상관없이 모든 요청에 한다(라우터는 %61pi처럼 인코딩된 경로도 풀어서 맞춘다).
  const devOrigins = devOriginsFromEnv();
  app.addHook('onRequest', async (req) => {
    // 본문 없는 DELETE는 JSON 형식 머리글이 붙어 와도 받는다(빈 JSON 본문은 Fastify가 거절한다).
    if (req.method === 'DELETE' && (req.headers['content-length'] ?? '0') === '0') delete req.headers['content-type'];
    const refuse = () => new HttpError(403, '허용되지 않은 접근입니다');
    const host = hostUrl(req.headers.host);
    if (host === null || !ALLOWED_HOSTNAMES.has(host.hostname)) throw refuse();
    const origin = req.headers.origin;
    // 저장소의 확장은 두 길만, 그 확장의 Sec-Fetch-Site로만. 길은 인코딩을 푼 뒤 라우터가 맞춘 길이라 %61pi 같은 모양에 속지 않는다.
    if (origin === EXTENSION_ORIGIN) {
      if (!EXTENSION_ROUTES.has(`${req.method} ${req.routeOptions.url}`)) throw refuse();
      const extSite = req.headers['sec-fetch-site'];
      if (extSite !== undefined && !EXTENSION_FETCH_SITES.has(String(extSite))) throw refuse();
      return;
    }
    if (origin !== undefined) {
      const o = originOf(origin);
      if (o === null || (o !== host.origin && !devOrigins.has(o))) throw refuse();
    }
    const site = req.headers['sec-fetch-site'];
    if (site !== undefined && !ALLOWED_FETCH_SITES.has(String(site))) throw refuse();
  });

  app.setErrorHandler((err: Error & { statusCode?: number }, req, reply) => {
    if (err instanceof HttpError) return reply.code(err.status).send({ error: err.message });
    if (err instanceof RefusedError) return reply.code(err.status).send({ error: err.message });
    if (err instanceof StoryVersionError) return reply.code(409).send({ error: err.message });
    if (err instanceof ExportError || err instanceof CommandError || err instanceof PathError) {
      return reply.code(400).send({ error: err.message });
    }
    const status = err.statusCode;
    if (status === 413) return reply.code(413).send({ error: '파일이 너무 큽니다' });
    if (status !== undefined && status >= 400 && status < 500) {
      return reply.code(status).send({ error: '요청 형식이 올바르지 않습니다' });
    }
    req.log.error(err);
    return reply.code(500).send({ error: '알 수 없는 오류가 발생했습니다' });
  });

  // ---------- 도우미 ----------
  /** :a는 최근 목록의 폴더 id다. 목록에 없거나 폴더가 없어졌으면 404. clubRoot도 그 폴더 자신이다: 옛 root: 'club' 참조가 옆 폴더에 닿지 못하게. */
  async function activityRoots(req: FastifyRequest): Promise<Roots> {
    const id = (req.params as { a: string }).a;
    const folder = await findFolder(id);
    if (!folder) throw new HttpError(404, '최근 목록에 없는 폴더입니다. 폴더를 다시 열어 주세요');
    if (!folder.exists) throw new HttpError(404, FOLDER_NOT_FOUND);
    return { clubRoot: folder.path, activityDir: folder.path };
  }

  // 폴더 하나에 저장소 하나: Windows는 경로의 대소문자를 가리지 않으므로 키도 가리지 않는다.
  const folderKey = (roots: Roots): string => {
    const resolved = path.resolve(roots.activityDir);
    return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
  };
  const storeFor = (roots: Roots): StoryStore => {
    const key = folderKey(roots);
    let s = stores.get(key);
    if (!s) {
      s = new StoryStore(roots, { now, log: (e) => app.log.error(e) });
      stores.set(key, s);
    }
    return s;
  };

  // 폴더별로 열려 있는 변경 알림(/events) 연결 수. 편집 화면이 열려 있는지 Claude 쪽이 알아볼 때 쓴다.
  const watching = new Map<string, number>();
  claudeRoutes(app, { activityRoots, storeFor, watchers: (roots) => watching.get(folderKey(roots)) ?? 0, listedVideo, videoWork });

  templateRoutes(app, { activityRoots, storeFor });
  const memes = await memeRoutes(app, { activityRoots, folderKey, ackMs: options.memeAckMs ?? DEFAULT_MEME_ACK_MS });
  closers.add(() => memes.closeAll());

  // 한 PC에 하나만 켜기 위한 신분 확인: 켜져 있는 도구가 이 도구이고 어느 판인지 알려 준다.
  app.get('/api/hello', async () => ({ app: APP_NAME, version: API_VERSION }));

  // ---------- 설정 ----------
  app.get('/api/config', async () => ({ club: await readClub() }));
  // 설정 화면의 "Claude와 연결": 이 PC의 도구 폴더 경로가 채워진 등록 내용
  app.get('/api/claude/setup', async () => claudeSetup(TOOL_ROOT, process.execPath));

  // ---------- 최근 연 폴더 ----------
  app.get('/api/folders', async () => listFolders());

  app.post('/api/folders', async (req) => {
    const { path: wanted } = parse(OpenFolderBody, req.body, '폴더 경로가 올바르지 않습니다');
    if (!isLocalDrivePath(wanted)) throw new HttpError(400, DRIVE_PATH_MESSAGE);
    if (!(await isDir(wanted))) throw new HttpError(400, FOLDER_NOT_FOUND);
    return openFolder(wanted, now().getTime());
  });

  app.delete('/api/folders/:id', async (req, reply) => {
    await removeFolder((req.params as { id: string }).id);
    return reply.code(204).send();
  });

  app.get('/api/dirs', async (req) => {
    const wanted = (req.query as { path?: unknown }).path;
    const p = typeof wanted === 'string' ? wanted : '';
    if (p === '') {
      if (process.platform !== 'win32') return { path: '', parent: null, dirs: ['/'] };
      const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');
      const found = await Promise.all(letters.map(async (l) => ((await isDir(`${l}:\\`)) ? `${l}:\\` : null)));
      return { path: '', parent: null, dirs: found.filter((d): d is string => d !== null) };
    }
    if (!isLocalDrivePath(p)) throw new HttpError(400, DRIVE_PATH_MESSAGE);
    let entries;
    try {
      entries = await fs.readdir(p, { withFileTypes: true });
    } catch {
      throw new HttpError(400, '이 폴더를 열 수 없습니다');
    }
    const dirs = entries
      .filter((e) => e.isDirectory() && !e.name.startsWith('.') && !e.name.startsWith('$'))
      .map((e) => e.name)
      .sort((a, b) => a.localeCompare(b, 'ko'));
    const resolved = path.resolve(p);
    const up = path.dirname(resolved);
    return { path: resolved, parent: up === resolved ? '' : up, dirs }; // 드라이브 맨 위의 parent는 ''(드라이브 목록)
  });

  // ---------- 회원 이름 (이 PC의 도구 설정 폴더) ----------
  app.put('/api/club', async (req): Promise<ClubData> => {
    const { members } = parse(PutClubBody, req.body, '회원 목록이 올바르지 않습니다');
    const next = { ...(await readClub()), members: [...new Set(members.map((m) => m.trim()).filter((m) => m !== ''))] };
    await writeClub(next);
    return next;
  });

  // ---------- 활동(연 폴더) ----------
  app.get('/api/activities/:a/assets', async (req) => listAssets((await activityRoots(req)).activityDir));

  app.get('/api/activities/:a/image', async (req, reply) => {
    const roots = await activityRoots(req);
    const q = parse(ImageQuery, req.query, '이미지 요청이 올바르지 않습니다');
    const ref: AssetRef = { root: q.root, path: q.path };
    const abs = resolveAsset(ref, roots);
    if (!PHOTO_EXT.has(path.extname(abs).toLowerCase())) throw new HttpError(400, '사진 파일만 볼 수 있습니다');
    const isFile = await fs.stat(abs).then((s) => s.isFile(), () => false);
    if (!isFile) throw new HttpError(404, '사진을 찾을 수 없습니다');
    let body: Buffer;
    try {
      body = await thumbnail(abs, q.size === '320' ? 320 : 1600);
    } catch {
      throw new HttpError(400, '사진을 읽을 수 없습니다');
    }
    return reply.type('image/jpeg').header('Cache-Control', 'private, max-age=3600').send(body);
  });

  // ---------- 끌어다 놓은 파일 ----------
  // 본문(파일 바이트)을 흘려서 쓰려고 이 길에서만 모든 본문 형식을 '그대로 흐르는 본문'으로 받는다. 다른 길은 지금처럼 JSON만 받는다.
  const uploadLimit = options.maxUploadBytes ?? DROP_MAX_BYTES;
  await app.register(async (scope) => {
    scope.removeAllContentTypeParsers();
    scope.addContentTypeParser('*', (_req, payload, done) => done(null, payload));
    scope.post('/api/activities/:a/files', async (req) => {
      const roots = await activityRoots(req);
      const header = req.headers['x-file-name'];
      let name = '';
      try {
        name = typeof header === 'string' ? decodeURIComponent(header) : '';
      } catch {
        throw new HttpError(400, '파일 이름이 올바르지 않습니다');
      }
      const length = Number(req.headers['content-length']);
      if (length > uploadLimit) throw new HttpError(413, DROP_TOO_BIG);
      const saved = await copyDroppedFile(roots.activityDir, name, req.raw, { maxBytes: uploadLimit });
      const asset = await describeListed(roots.activityDir, saved.rel);
      if (!asset) {
        await fs.rm(saved.abs, { force: true }).catch(() => undefined); // 다시 넣어도 (2)가 생기지 않게
        throw new HttpError(400, '넣은 파일을 읽을 수 없습니다. 사진이나 영상이 맞는지 확인해 주세요');
      }
      return { asset };
    });
  });

  // ---------- 영상 ----------
  /** 자료 목록에 영상으로 실린(별칭 포함) 활동 폴더 안의 파일만 받는다. 아니면 404. */
  async function listedVideo(req: FastifyRequest, rel: string): Promise<{ roots: Roots; ref: AssetRef; abs: string }> {
    const roots = await activityRoots(req);
    const ref: AssetRef = { root: 'activity', path: rel };
    try {
      resolveAsset(ref, roots);
    } catch {
      throw new HttpError(404, VIDEO_NOT_FOUND);
    }
    const abs = await listedVideoPath(roots.activityDir, rel);
    if (!abs) throw new HttpError(404, VIDEO_NOT_FOUND);
    return { roots, ref, abs };
  }

  /**
   * 영상 함수의 실패를 화면에 보여 줄 문장으로 바꾼다. VideoError는 그 문장 그대로(ffmpeg이 없으면 500, 나머지는 400),
   * 그사이 영상이 사라졌으면 404, 그 밖의 것(영어 Node 오류 등)은 서버에 적어 두고 일반 문장으로 500.
   */
  async function videoWork<T>(req: FastifyRequest, abs: string, work: () => Promise<T>): Promise<T> {
    const job = work();
    videoJobs.add(job);
    try {
      return await job;
    } catch (e) {
      if (e instanceof VideoError) throw new HttpError(e.message === FFMPEG_MISSING ? 500 : 400, e.message);
      if (!(await fs.stat(abs).then((s) => s.isFile(), () => false))) throw new HttpError(404, VIDEO_NOT_FOUND);
      req.log.error(e);
      throw new HttpError(500, VIDEO_FAILED);
    } finally {
      videoJobs.delete(job);
    }
  }

  app.get('/api/activities/:a/video/sheet', async (req) => {
    const q = parse(VideoQuery, req.query, VIDEO_REQUEST);
    const { abs } = await listedVideo(req, q.path);
    return videoWork(req, abs, () => openVideo(abs));
  });

  // 포스터 주소에는 영상의 판(key)이 없다: 크기와 고친 시각으로 만든 ETag로 매번 확인받는다.
  app.get('/api/activities/:a/video/poster', async (req, reply) => {
    const q = parse(VideoQuery, req.query, VIDEO_REQUEST);
    const { abs } = await listedVideo(req, q.path);
    const st = await fs.stat(abs).catch(() => null);
    if (!st) throw new HttpError(404, VIDEO_NOT_FOUND);
    const etag = `"${st.size}-${st.mtimeMs}"`;
    // 머리글은 성공한 답에만 붙인다: 오류 답에 붙으면 브라우저가 그 오류를 보관했다가 304로 되살린다.
    const cacheHeaders = { ETag: etag, 'Cache-Control': 'private, no-cache' };
    const asked = req.headers['if-none-match'];
    if (typeof asked === 'string' && asked.split(',').some((t) => t.trim() === etag)) return reply.code(304).headers(cacheHeaders).send();
    const body = await videoWork(req, abs, () => videoPoster(abs));
    return reply.type('image/jpeg').headers(cacheHeaders).send(body);
  });

  app.get('/api/activities/:a/video/frame', async (req, reply) => {
    const q = parse(FrameQuery, req.query, VIDEO_REQUEST);
    const { abs } = await listedVideo(req, q.path);
    const { key, body } = await videoWork(req, abs, async () => {
      // 이번 실행에서 펼친 영상이면 기억해 둔 시트를 쓴다(프레임마다 시트 파일을 다시 읽지 않는다).
      // 아직 펼치지 않은 영상에 몰려온 요청은 openVideo의 한 번의 풀기를 함께 기다린다.
      const sheet = await videoSheet(abs);
      return { key: sheet.key, body: await previewFrame(abs, Number(q.i)) };
    });
    return reply.type('image/jpeg').header('Cache-Control', q.k === key ? IMMUTABLE : 'private, no-cache').send(body);
  });

  app.post('/api/activities/:a/video/cuts', async (req) => {
    const body = parse(CutsBody, req.body, CUTS_REQUEST);
    const { roots, ref, abs } = await listedVideo(req, body.path);
    return videoWork(req, abs, () => extractCuts(roots, ref, body.frames));
  });

  // 본문과 주소를 먼저 검사하고, 목록에 실린 영상인지 본 뒤에야 만든다.
  app.post('/api/activities/:a/video/gif', async (req) => {
    const q = parse(VideoQuery, req.query, VIDEO_REQUEST);
    const body = parse(GifBody, req.body, GIF_REQUEST);
    const { roots, ref, abs } = await listedVideo(req, q.path);
    return videoWork(req, abs, () => makeGif(roots, ref, body.from, body.to, body.speed));
  });

  // 움짤 폴더 바로 아래의 .gif만 바이트 그대로 준다(줄이면 움직이지 않는다). 크기와 고친 시각으로 만든 ETag로 매번 확인받는다.
  app.get('/api/activities/:a/gif', async (req, reply) => {
    const q = parse(GifQuery, req.query, GIF_REQUEST);
    const roots = await activityRoots(req);
    const abs = await gifFilePath(roots.activityDir, q.path);
    const st = abs ? await fs.stat(abs).catch(() => null) : null;
    if (!abs || !st) throw new HttpError(404, GIF_NOT_FOUND);
    const etag = `"${st.size}-${st.mtimeMs}"`;
    const asked = req.headers['if-none-match'];
    const cacheHeaders = { ETag: etag, 'Cache-Control': 'private, no-cache' };
    if (typeof asked === 'string' && asked.split(',').some((t) => t.trim() === etag)) return reply.code(304).headers(cacheHeaders).send();
    let data: Buffer;
    try {
      data = await fs.readFile(abs);
    } catch {
      throw new HttpError(404, GIF_NOT_FOUND);
    }
    // 머리글은 성공한 답에만 붙인다(오류 답에 붙으면 브라우저가 그 오류를 보관했다가 304로 되살린다).
    return reply.type('image/gif').headers(cacheHeaders).send(data);
  });

  app.get('/api/activities/:a/story', async (req) => storeFor(await activityRoots(req)).load());

  app.post('/api/activities/:a/commands', async (req) => {
    const store = storeFor(await activityRoots(req));
    const cmd = parse(CommandSchema, req.body, '명령 형식이 올바르지 않습니다');
    return store.apply(cmd);
  });

  const stepRoute = (kind: 'undo' | 'redo') => async (req: FastifyRequest, reply: FastifyReply) => {
    const story = await storeFor(await activityRoots(req))[kind]();
    return story ?? reply.code(204).send();
  };
  app.post('/api/activities/:a/undo', stepRoute('undo'));
  app.post('/api/activities/:a/redo', stepRoute('redo'));

  // ---------- 작업 기록 ----------
  app.get('/api/activities/:a/history', async (req) => storeFor(await activityRoots(req)).history());

  // 여러 단계를 한 번에(rev 한 번) 간다. 남은 단계보다 많으면 400.
  app.post('/api/activities/:a/history/jump', async (req) => {
    const store = storeFor(await activityRoots(req));
    const body = parse(JumpBody, req.body, HISTORY_REQUEST);
    return 'undo' in body ? store.jump('undo', body.undo) : store.jump('redo', body.redo);
  });

  // ---------- 버전 기록 ----------
  const versionId = (req: FastifyRequest) => (req.params as { id: string }).id;
  app.get('/api/activities/:a/versions', async (req) => storeFor(await activityRoots(req)).versions());
  app.get('/api/activities/:a/versions/:id', async (req) => storeFor(await activityRoots(req)).version(versionId(req)));
  app.post('/api/activities/:a/versions/:id/restore', async (req) => storeFor(await activityRoots(req)).restoreVersion(versionId(req)));

  // ---------- 작업 파일 ----------
  app.get('/api/activities/:a/workfiles', async (req) => listWorkFiles(await activityRoots(req)));

  app.post('/api/activities/:a/workfiles', async (req) => {
    const roots = await activityRoots(req);
    const body = parse(WorkSaveBody, req.body, WORK_REQUEST);
    return { path: await writeWorkFile(roots, storeFor(roots), body.name, body.overwrite === true, now) };
  });

  /** 본문이 가리키는 작업 파일을 읽어 검사한다: 작업 폴더의 이름이면 폴더 목록에서 찾고, 글자면 그대로 쓴다. */
  async function workSource(req: FastifyRequest) {
    const roots = await activityRoots(req);
    const body = parse(WorkSourceBody, req.body, WORK_REQUEST);
    const text = 'name' in body ? await readWorkFileByName(roots, body.name) : body.content;
    return { roots, parsed: parseWorkFile(text, roots) };
  }

  app.post('/api/activities/:a/workfiles/check', { bodyLimit: WORK_BODY_LIMIT }, async (req) => {
    const { roots, parsed } = await workSource(req);
    return checkWorkFile(roots, parsed);
  });

  app.post('/api/activities/:a/workfiles/load', { bodyLimit: WORK_BODY_LIMIT }, async (req) => {
    const { roots, parsed } = await workSource(req);
    return storeFor(roots).importStory(parsed.story);
  });

  // ---------- 변경 알림 (SSE) ----------
  app.get('/api/activities/:a/events', async (req, reply) => {
    let closed = false;
    let cleanup = () => { closed = true; };
    req.raw.on('close', () => cleanup());
    const roots = await activityRoots(req);
    const store = storeFor(roots);
    const first = await store.rev();
    reply.hijack();
    const res = reply.raw;
    if (closed || req.raw.destroyed) return; // 기다리는 사이 연결이 끊겼다
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
    let last = first;
    let poll: NodeJS.Timeout | undefined;
    let beat: NodeJS.Timeout | undefined;
    const watchKey = folderKey(roots);
    watching.set(watchKey, (watching.get(watchKey) ?? 0) + 1);
    let leave = () => {};
    const close = () => {
      closed = true;
      const left = (watching.get(watchKey) ?? 1) - 1;
      if (left > 0) watching.set(watchKey, left);
      else watching.delete(watchKey);
      leave();
      clearInterval(poll);
      clearInterval(beat);
      closers.delete(close);
      res.end();
    };
    const send = (text: string) => {
      if (closed) return;
      try {
        res.write(text);
      } catch {
        close();
      }
    };
    cleanup = () => { if (!closed) close(); };
    res.on('error', cleanup);
    closers.add(close);
    // ?editor=<이름>이면 이 연결을 확장의 짤을 받을 편집 화면으로 올린다(close가 뺀다).
    const editor = (req.query as { editor?: unknown }).editor;
    leave = memes.join({ id: editor, key: watchKey, activityDir: roots.activityDir, send: (data) => send(`data: ${JSON.stringify(data)}\n\n`) });
    send(`data: ${JSON.stringify({ rev: first })}\n\n`);
    poll = setInterval(() => {
      store.rev().then((rev) => {
        if (closed || rev === last) return;
        last = rev;
        send(`data: ${JSON.stringify({ rev })}\n\n`);
      }, () => undefined);
    }, pollMs);
    beat = setInterval(() => send(': ping\n\n'), heartbeatMs);
  });

  // ---------- 내보내기 ----------
  const pruneTokens = () => {
    const now = Date.now();
    for (const [t, p] of prepared) if (p.expires <= now) prepared.delete(t);
    // Map은 넣은 순서를 지키므로 앞쪽이 가장 오래된 것이다.
    for (const t of [...prepared.keys()].slice(0, Math.max(0, prepared.size - MAX_TOKENS))) prepared.delete(t);
  };

  app.post('/api/activities/:a/export/prepare', async (req) => {
    const roots = await activityRoots(req);
    const story = await storeFor(roots).load();
    const { shots, missing, parts } = await shootStory(story, roots);
    const png = await composeParts(parts, story.width, 'preview', { format: 'png', maxHeight: null });
    const jpg = await composeParts(parts, story.width, 'preview', { format: 'jpg', maxHeight: null });
    // 형식(PNG/JPG)에 따라 달라지는 이미지 파일만 센다: 움짤은 목록에 제 크기로 따로 적힌다.
    const sum = (files: { name: string; buffer: Buffer }[]) =>
      files.filter((f) => !f.name.toLowerCase().endsWith('.gif')).reduce((n, f) => n + f.buffer.length, 0);
    const token = randomBytes(16).toString('hex');
    prepared.set(token, {
      activityDir: roots.activityDir, story, width: story.width, title: story.title, parts, expires: Date.now() + TOKEN_TTL_MS,
    });
    pruneTokens();
    const fileName = (r: AssetRef) => r.path.split('/').pop() ?? r.path;
    const gifKeys = new Set(story.blocks.flatMap((b) => (b.type === 'gif' ? [`${b.src.root}:${b.src.path}`] : [])));
    const isGif = (r: AssetRef) => gifKeys.has(`${r.root}:${r.path}`);
    return {
      token,
      width: story.width,
      height: shots.reduce((n, s) => n + s.height, 0), // 이미지 블록 높이의 합(움짤은 찍지 않는다)
      bytes: { png: sum(png), jpg: sum(jpg) },
      // 화면과 다르게 저장될 것의 파일 이름: 회색 칸으로 남는 사진·컷, 저장하지 않는 움짤
      missing: missing.filter((r) => !isGif(r)).map(fileName),
      missingGifs: missing.filter(isGif).map(fileName),
      // 아직 채우지 않은 ✍ 안내: 저장 창이 알리기만 하고 저장은 막지 않는다.
      // 빈 자리는 통째로 빠지므로(아래 blanks) 그 제목의 ✍는 세지 않는다. 블록 번호가 그대로이게 제목만 지운 문서에서 찾는다.
      placeholders: findPlaceholders({ ...story, blocks: story.blocks.map((b) => (b.type === 'blank' ? { ...b, title: undefined } : b)) }),
      // 채우지 않은 빈 자리: 저장할 때 빠진다고 알리기만 한다
      blanks: findBlanks(story),
      // 높이 제한 없이 저장할 때의 파일 조각(올릴 순서). 화면은 이것으로 조각 모양과 크기를 말한다.
      parts: parts.map((p) => (p.kind === 'image'
        ? { kind: 'image' as const, height: p.shots.reduce((n, s) => n + s.height, 0), blockIds: p.shots.map((s) => s.blockId) }
        : { kind: 'gif' as const, blockId: p.blockId, width: p.width, height: p.height, bytes: p.data.length })),
    };
  });

  app.post('/api/activities/:a/export/commit', async (req) => {
    const roots = await activityRoots(req);
    const body = parse(CommitBody, req.body, '내보내기 요청이 올바르지 않습니다');
    pruneTokens();
    const job = prepared.get(body.token);
    if (!job || path.resolve(job.activityDir) !== path.resolve(roots.activityDir)) {
      throw new HttpError(400, '미리 준비한 내용이 없거나 시간이 지났습니다. 다시 시도해 주세요');
    }
    const store = storeFor(roots);
    // 작업 기록을 읽을 수 없으면 파일을 하나도 쓰기 전에 멈춘다(저장 중간에 멈춰 일부만 남지 않게).
    await store.checkHistory();
    const base = safeBaseName(job.title, path.basename(roots.activityDir));
    // 움짤이 있으면 올릴 순서대로 이미지, GIF, 이미지, … 파일이 된다. 각각 도구가 만든 파일로 기록된다.
    const files = await composeParts(job.parts, job.width, base, { format: body.format, maxHeight: body.maxHeight });
    const names = await saveExport(files, roots, store);
    // 예전에 저장한 도구의 파일이 남아 있으면 이름을 알린다(지우지 않는다): 올릴 때 섞이지 않게.
    const stale = await staleExports(roots, store, names).catch(() => [] as string[]);
    // 올린 판을 찾기 쉽게 내보낸 문서를 버전으로 남긴다. 파일은 이미 저장했으므로 실패해도 저장은 성공으로 답한다.
    await store.saveVersion('export', job.story).catch((e: unknown) => req.log.error(e));
    return { files: names.map((n) => path.join(outputDir(roots.activityDir), n)), stale };
  });

  // ---------- 화면 파일 ----------
  const webRoot = options.webRoot;
  if (webRoot) {
    await app.register(fastifyStatic, { root: webRoot });
  }
  app.setNotFoundHandler((req, reply) => {
    if (webRoot && req.method === 'GET' && !req.raw.url?.startsWith('/api')) return reply.sendFile('index.html');
    return reply.code(404).send({ error: '찾을 수 없습니다' });
  });

  return app;
}
