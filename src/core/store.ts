import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { applyCommand, type Command } from './commands';
import { RefusedError } from './errors';
import { commandLabel, IMPORT_LABEL, restoreLabel } from './labels';
import { assertWritable, toolDir, versionsDir, type Roots } from './paths';
import { renameWithRetry } from './rename';
import { docVersion, emptyStory, StorySchema, type Story } from './types';
import {
  freeVersionId, readVersionFile, sameContent, storyCounts, versionContent, versionIds, versionTime,
  type Version, type VersionReason,
} from './versions';

/** 되돌리기와 다시 하기는 각각 이만큼까지 남긴다. */
export const HISTORY_LIMIT = 10;
/** 명령을 받았을 때 마지막 버전이 이보다 오래되었으면(또는 버전이 없으면) 지금 문서를 버전으로 남긴다. */
export const VERSION_INTERVAL_MS = 10 * 60 * 1000;
/** 버전은 이만큼까지 남기고, 넘으면 가장 오래된 것부터 지운다. */
export const VERSION_LIMIT = 100;

/** Claude 단계의 기록 이름 앞말. */
export const CLAUDE_PREFIX = 'Claude: ';
/** Claude가 준 이름(label)은 이 글자 수(코드 포인트)까지만 쓴다. */
export const LABEL_MAX = 40;
/** Claude가 읽은 뒤 문서 판(rev)이 바뀌었다. */
export const STALE_STORY = '그사이 화면에서 이야기가 바뀌었습니다. read_story로 다시 읽고 고쳐 주세요.';
/** Claude의 되돌리기: 가장 최근 단계가 사람의 것이다. */
export const NOT_CLAUDE_STEP = '가장 최근 고침은 화면에서 한 것입니다. 되돌리려면 화면에서 Ctrl+Z를 눌러 주세요.';
/** Claude의 되돌리기: 되돌릴 단계가 하나도 없다. */
export const NOTHING_TO_UNDO = '되돌릴 단계가 없습니다.';

/**
 * Claude가 보낸 명령 묶음의 머리. label: 기록 이름(앞말 없이). rev: Claude가 마지막으로 읽거나 고친 문서 판.
 * continue: 같은 시킴을 마무리하는 고침이면 true(가장 최근 단계가 Claude의 것이면 거기에 합친다).
 */
export type BatchRequest = { label: string; rev: number; continue: boolean };

/**
 * 기록 한 칸: 그 칸의 문서, 그 문서에서 다음 상태로 간 일의 이름, 그 일을 받은 시각(ISO).
 * by: 그 일을 Claude가 했으면 'claude'. 없으면 사람(화면)이 한 일이다.
 */
type Step = { story: Story; label: string; at: string; by?: 'claude' };
/** 화면에 주는 기록 한 칸. */
export type StepInfo = { label: string; at: string };
/**
 * rev: story.json에 쓴 가장 높은 rev. exports: 문서의 exports 목록을 따라간다. undo·redo는 오래된 것부터.
 * claudeRev: 마지막 Claude 묶음이 쓴 문서 판. 지금 문서의 판과 같아야 다음 묶음이 그 단계에 합쳐진다.
 * 사람의 고침·되돌리기·다시 하기는 판을 올리고 이 값을 쓰지 않는다(빠지면 합치지 않을 뿐이다). 저장 파일 기록은 둘 다 그대로 둔다.
 */
type History = { rev: number; exports: string[]; undo: Step[]; redo: Step[]; claudeRev?: number };
type Side = 'undo' | 'redo';

/** by가 없는 옛 기록 칸도 그대로 읽힌다. */
const StepSchema = z.object({ story: StorySchema, label: z.string(), at: z.string(), by: z.literal('claude').optional() });
/** 이름 없는 옛 기록 칸의 이름. */
const OLD_STEP_LABEL = '고침';
/** Claude가 이름을 비워 보냈을 때 앞말 뒤에 붙이는 이름. */
const BLANK_CLAUDE_LABEL = '고침';

export type StoreOptions = {
  /** 지금 시각. 테스트가 기다리지 않고 시간을 옮기려고 바꾼다. */
  now?: () => Date;
  /** 명령을 막지 않는 실패(자동 버전을 남기지 못함)를 적는다. */
  log?: (e: unknown) => void;
};

/** 더 새로운 도구로 만든 문서. 이 도구는 읽지도 덮어쓰지도 않는다. message는 사용자에게 그대로 보여 준다. */
export class StoryVersionError extends Error {
  constructor() {
    super('이 문서는 더 새로운 도구로 만든 것입니다. 도구를 업데이트한 뒤 다시 여세요.');
    this.name = 'StoryVersionError';
  }
}

const KNOWN_VERSION = 3;
const KNOWN_BLOCK_TYPES = new Set(['text', 'photos', 'sequence', 'gif', 'logo', 'blank']);
const CORRUPT_PREFIX = 'story.corrupt-';
const VERSION_NOT_FOUND = '버전을 찾을 수 없습니다';
const HISTORY_UNREADABLE = '작업 기록을 읽지 못했습니다. 잠시 뒤 다시 시도하세요.';
const HISTORY_NOT_FILE = '작업 기록 파일(등록\\_도구\\story.history.json) 자리에 폴더가 있어 기록을 쓸 수 없습니다. 그 폴더를 옮기거나 지운 뒤 다시 시도하세요.';
/** 다른 프로그램(백신, 색인, 드라이브 동기화)이 잠깐 잡고 있을 때 나는 오류: 다시 하면 풀릴 수 있다. */
const PASSING_CODES = new Set(['EBUSY', 'EPERM', 'EACCES', 'EIO']);

/** JSON으로는 읽히는데 version이 더 크거나, 이 도구가 모르는 블록 종류가 있는가. */
export function isNewerDocument(json: unknown): boolean {
  if (typeof json !== 'object' || json === null) return false;
  const { version, blocks } = json as { version?: unknown; blocks?: unknown };
  if (typeof version === 'number' && version > KNOWN_VERSION) return true;
  if (!Array.isArray(blocks)) return false;
  return blocks.some((b) => {
    const type = (b as { type?: unknown } | null)?.type;
    return typeof type === 'string' && !KNOWN_BLOCK_TYPES.has(type);
  });
}

const pad2 = (n: number) => String(n).padStart(2, '0');
/** 로컬 시각 YYYYMMDD-HHMMSS */
const timeStamp = (d: Date) =>
  `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}-${pad2(d.getHours())}${pad2(d.getMinutes())}${pad2(d.getSeconds())}`;

const isMissing = (e: unknown) => (e as NodeJS.ErrnoException)?.code === 'ENOENT';
const capped = (list: Step[]) => list.slice(-HISTORY_LIMIT);
const info = (s: Step): StepInfo => ({ label: s.label, at: s.at });

/**
 * 파일 기반 문서 저장소. 모든 작업은 파일을 새로 읽고, 되돌리기 기록과 버전도 파일에 둔다.
 * 작업은 인스턴스 하나 안에서만 하나씩 실행된다(명령, 되돌리기, 버전 남기기·되돌리기, 작업 파일 불러오기·내보내기 모두).
 * 같은 폴더에 인스턴스(또는 프로세스)가 둘이면 읽기→쓰기 사이에 서로 끼어들어 한쪽의 변경을 잃을 수 있으므로,
 * 폴더 하나에는 인스턴스 하나만 쓴다.
 */
export class StoryStore {
  private queue: Promise<unknown> = Promise.resolve();
  private readonly now: () => Date;
  private readonly log: (e: unknown) => void;

  constructor(private readonly roots: Roots, options: StoreOptions = {}) {
    this.now = options.now ?? (() => new Date());
    this.log = options.log ?? (() => undefined);
  }

  private get dir() { return toolDir(this.roots.activityDir); }
  private get storyPath() { return path.join(this.dir, 'story.json'); }
  private get historyPath() { return path.join(this.dir, 'story.history.json'); }
  private get versionDir() { return versionsDir(this.roots.activityDir); }

  /** 한 인스턴스의 작업을 하나씩 실행한다. */
  private enqueue<T>(job: () => Promise<T>): Promise<T> {
    const run = this.queue.then(job, job);
    this.queue = run.catch(() => undefined);
    return run;
  }

  load(): Promise<Story> { return this.enqueue(() => this.read()); }
  async rev(): Promise<number> { return (await this.load()).rev; }

  /** 지금 문서로 fn을 다른 작업과 겹치지 않게 실행한다(작업 파일 내보내기). */
  withCurrent<T>(fn: (story: Story) => Promise<T>): Promise<T> {
    return this.enqueue(async () => fn(await this.read()));
  }

  apply(cmd: Command): Promise<Story> {
    return this.enqueue(async () => {
      const at = this.now();
      const current = await this.read();
      const history = await this.readHistory();
      const changed = applyCommand(current, cmd, randomUUID); // 실패하면 아무것도 쓰지 않는다
      const label = commandLabel(current, cmd);
      await this.autoVersion(current, at);
      const rev = Math.max(current.rev, history.rev) + 1;
      const next = { ...changed, rev };
      const undo = capped([...history.undo, { story: current, label, at: at.toISOString() }]);
      await this.writeHistory({ rev, exports: next.exports, undo, redo: [] });
      await this.writeStory(next);
      return next;
    });
  }

  /**
   * Claude의 명령 묶음을 기록 한 단계로 적용한다. run은 지금 문서에 묶음을 적용한 결과를 준다(runBatch).
   * 판이 다르거나 run이 거절하면 아무것도 쓰지 않는다.
   * continue이고, 가장 최근 단계가 Claude의 것이고, 그 뒤에 사람이 아무것도 하지 않았으면(문서 판이 마지막 Claude 묶음의 판 그대로)
   * 그 단계에 합친다: 되돌리면 돌아갈 문서는 그대로, 이름과 시각만 새것이다.
   * 그 밖에는 새 단계이고, 그 전에 지금 문서를 'claude' 버전으로 남긴다(합칠 때는 남기지 않는다).
   */
  applyBatch(
    req: BatchRequest, run: (current: Story) => { story: Story; created: string[][] },
  ): Promise<{ story: Story; created: string[][] }> {
    return this.enqueue(async () => {
      const at = this.now();
      const current = await this.read();
      // 그사이 화면에서 고쳤다: Claude의 고침이 사람의 고침을 덮지 않게 run도 부르지 않는다
      if (current.rev !== req.rev) throw new RefusedError(409, STALE_STORY);
      const history = await this.readHistory();
      const result = run(current); // 실패하면 아무것도 쓰지 않는다
      const name = Array.from(req.label.trim()).slice(0, LABEL_MAX).join('');
      const label = CLAUDE_PREFIX + (name || BLANK_CLAUDE_LABEL);
      const last = history.undo.at(-1);
      let undo: Step[];
      // 사람이 Ctrl+Z로 Claude 단계를 되돌리면 그 앞의 다른 Claude 단계가 맨 끝에 드러난다: 판이 달라 합치지 않는다
      if (req.continue && last?.by === 'claude' && history.claudeRev === current.rev) {
        undo = [...history.undo.slice(0, -1), { ...last, label, at: at.toISOString() }];
      } else {
        // 버전을 남기지 못해도 고침은 막지 않는다(autoVersion과 같다)
        try {
          await this.writeVersion('claude', current);
        } catch (e) {
          this.log(e);
        }
        undo = capped([...history.undo, { story: current, label, at: at.toISOString(), by: 'claude' }]);
      }
      const rev = Math.max(current.rev, history.rev) + 1;
      const next = { ...result.story, rev };
      await this.writeHistory({ rev, exports: next.exports, undo, redo: [], claudeRev: rev });
      await this.writeStory(next);
      return { story: next, created: result.created };
    });
  }

  undo(): Promise<Story | null> { return this.enqueue(() => this.move('undo', 1)); }
  redo(): Promise<Story | null> { return this.enqueue(() => this.move('redo', 1)); }

  /**
   * Claude의 되돌리기: 가장 최근 단계가 Claude의 것일 때만 한 단계 되돌린다.
   * 사람의 단계를 되돌려 다시 하기 목록으로 보냈다가 다음 고침이 지워 버리는 일을 막는다.
   */
  undoClaude(): Promise<Story> {
    return this.enqueue(async () => {
      const current = await this.read(); // 깨진 문서는 여기서 기록으로 복구된다: 그 뒤의 기록을 본다
      const history = await this.readHistory();
      const last = history.undo.at(-1);
      if (!last) throw new RefusedError(409, NOTHING_TO_UNDO);
      if (last.by !== 'claude') throw new RefusedError(409, NOT_CLAUDE_STEP);
      return (await this.shift(current, history, 'undo', 1))!;
    });
  }

  /** n단계를 한 번에 되돌리거나 다시 한다(rev는 한 번 오른다). 남은 단계보다 많으면 거절하고 아무것도 쓰지 않는다. */
  jump(side: Side, n: number): Promise<Story> {
    return this.enqueue(async () => {
      const next = Number.isInteger(n) && n >= 1 ? await this.move(side, n) : null;
      if (!next) throw new RefusedError(400, side === 'undo' ? '되돌릴 단계가 그만큼 없습니다' : '다시 할 단계가 그만큼 없습니다');
      return next;
    });
  }

  /** 작업 기록. 둘 다 가장 가까운 것부터: undo[0]은 Ctrl+Z가, redo[0]은 Ctrl+Y가 할 일. */
  history(): Promise<{ undo: StepInfo[]; redo: StepInfo[] }> {
    return this.enqueue(async () => {
      const h = await this.readHistory();
      return { undo: h.undo.map(info).reverse(), redo: h.redo.map(info).reverse() };
    });
  }

  /** 작업 기록을 읽을 수 있는지 본다. 읽을 수 없으면 readHistory와 같은 거절(503/409). 내보내기가 파일을 쓰기 전에 부른다. */
  checkHistory(): Promise<void> {
    return this.enqueue(async () => { await this.readHistory(); });
  }

  recordExport(fileName: string): Promise<Story> {
    return this.enqueue(async () => {
      const current = await this.read();
      if (current.exports.includes(fileName)) return current;
      const next = { ...current, exports: [...current.exports, fileName] };
      const history = await this.readHistory();
      await this.writeHistory({ ...history, exports: next.exports });
      await this.writeStory(next);
      return next;
    });
  }

  // ---------- 버전 ----------

  /** 버전 목록(새것부터). 깨진 파일은 뺀다. */
  versions(): Promise<Version[]> {
    return this.enqueue(async () => {
      const out: Version[] = [];
      for (const id of (await versionIds(this.versionDir)).reverse()) {
        const file = await readVersionFile(this.versionDir, id);
        if (file) out.push({ id, at: file.at, reason: file.reason, ...storyCounts(file.story) });
      }
      return out;
    });
  }

  /** 그 버전의 문서(미리 보기). 없거나 깨졌으면 404. */
  version(id: string): Promise<Story> {
    return this.enqueue(async () => (await this.readVersion(id)).story);
  }

  /** 지금 문서(또는 주어진 문서)를 버전으로 남긴다. 마지막 버전과 내용이 같으면 남기지 않는다. */
  saveVersion(reason: VersionReason, story?: Story): Promise<void> {
    return this.enqueue(async () => {
      await this.writeVersion(reason, story ?? (await this.read()));
    });
  }

  /** 지금 문서를 'restore' 버전으로 남기고 그 버전으로 되돌린다. 되돌리기는 기록 한 칸이다. */
  restoreVersion(id: string): Promise<Story> {
    return this.enqueue(async () => {
      const target = await this.readVersion(id);
      const current = await this.read();
      const history = await this.readHistory(); // 거절되면 아무것도 남기지 않는다: 안전 버전보다 먼저 읽는다
      await this.writeVersion('restore', current);
      const at = new Date(target.at);
      return this.replace(current, history, target.story, restoreLabel(Number.isNaN(at.getTime()) ? new Date(versionTime(id)) : at));
    });
  }

  /** 지금 문서를 'import' 버전으로 남기고 불러온 문서로 바꾼다. exports는 지금 문서의 것을 이어 간다. */
  importStory(story: Story): Promise<Story> {
    return this.enqueue(async () => {
      const current = await this.read();
      const history = await this.readHistory();
      await this.writeVersion('import', current);
      return this.replace(current, history, story, IMPORT_LABEL);
    });
  }

  private async readVersion(id: string) {
    const file = await readVersionFile(this.versionDir, id);
    if (!file) throw new RefusedError(404, VERSION_NOT_FOUND);
    return file;
  }

  /** 명령 전: 마지막 버전이 VERSION_INTERVAL_MS보다 오래되었거나 없으면 남긴다. 실패해도 명령은 막지 않는다. */
  private async autoVersion(current: Story, at: Date): Promise<void> {
    try {
      const last = (await versionIds(this.versionDir)).at(-1);
      // 차이는 마지막 버전에 적힌 실제 시각(at)에서 잰다. id는 순서를 지키려고 가장 새 id 뒤로 밀릴 수 있어 시각과 다를 수 있다.
      // 시계가 뒤로 갔으면(차이가 음수) 한 번 남긴다: 그 버전의 at이 지금 시각이므로 다음부터는 다시 10분 규칙이다.
      const lastAt = last === undefined ? NaN : Date.parse((await readVersionFile(this.versionDir, last))?.at ?? '');
      const lastMs = last === undefined ? NaN : Number.isNaN(lastAt) ? versionTime(last) : lastAt;
      const since = last === undefined ? Infinity : at.getTime() - lastMs;
      if (since >= 0 && since <= VERSION_INTERVAL_MS) return;
      await this.writeVersion('auto', current);
    } catch (e) {
      this.log(e);
    }
  }

  /**
   * 문서를 버전으로 남긴다. 블록이 없는 문서(끝 로고 빼고)는 남기지 않는다(잃을 것이 없다).
   * 마지막 버전과 내용이 같으면 새로 남기지 않되, 내보내기라면 그 버전의 이유를 'export'로 바꾼다(올린 판 딱지).
   * 새 id는 늘 가장 새 id보다 뒤다(시계가 뒤로 가도): 그래서 방금 쓴 버전은 지우는 쪽에 들지 않는다.
   */
  private async writeVersion(reason: VersionReason, story: Story): Promise<void> {
    if (storyCounts(story).blocks === 0) return;
    const ids = await versionIds(this.versionDir);
    const last = ids.at(-1);
    if (last !== undefined) {
      const file = await readVersionFile(this.versionDir, last);
      if (file && sameContent(file.story, story)) {
        if (reason === 'export' && file.reason !== 'export') {
          await this.atomicWrite(path.join(this.versionDir, `${last}.json`), versionContent(file.at, 'export', file.story), { compact: true });
        }
        return;
      }
    }
    const at = this.now();
    const floor = last === undefined ? at.getTime() : Math.max(at.getTime(), versionTime(last) + 1);
    const id = freeVersionId(floor, new Set(ids));
    await this.atomicWrite(path.join(this.versionDir, `${id}.json`), versionContent(at.toISOString(), reason, story), { compact: true });
    // 가장 오래된 것부터 지운다. 이 폴더에서 버전 이름 모양인 파일(도구가 쓴 것)만 센다.
    // 지우지 못한 것(드라이브 동기화가 잡고 있음 등)은 적어 두고 다음에 다시 지운다: 이 일을 막지 않는다.
    const all = [...ids, id].sort();
    for (const old of all.slice(0, Math.max(0, all.length - VERSION_LIMIT))) {
      try {
        const file = path.join(this.versionDir, `${old}.json`);
        assertWritable(file, this.roots);
        await fs.rm(file, { force: true });
      } catch (e) {
        this.log(e);
      }
    }
  }

  // ---------- 기록 ----------

  /** n단계를 옮긴다. 남은 단계가 모자라면 아무것도 쓰지 않고 null. */
  private async move(side: Side, n: number): Promise<Story | null> {
    const current = await this.read();
    const history = await this.readHistory();
    return this.shift(current, history, side, n);
  }

  /** 이미 읽은 문서와 기록에서 n단계를 옮긴다(move). 남은 단계가 모자라면 아무것도 쓰지 않고 null. */
  private async shift(current: Story, history: History, side: Side, n: number): Promise<Story | null> {
    const other: Side = side === 'undo' ? 'redo' : 'undo';
    if (n > history[side].length) return null;
    const from = [...history[side]];
    const to = [...history[other]];
    let story = current;
    for (let i = 0; i < n; i++) {
      const step = from.pop()!;
      // 이름과 시각, 누가 했는지(by)는 일을 따라 반대쪽으로 간다
      to.push({ story, label: step.label, at: step.at, ...(step.by ? { by: step.by } : {}) });
      story = step.story;
    }
    const rev = Math.max(current.rev, history.rev) + 1;
    const next = { ...story, version: docVersion(story), rev, exports: current.exports };
    const sides = side === 'undo' ? { undo: from, redo: capped(to) } : { undo: capped(to), redo: from };
    await this.writeHistory({ rev, exports: current.exports, ...sides });
    await this.writeStory(next);
    return next;
  }

  /** 문서를 통째로 바꾸는 일(버전으로 되돌리기, 작업 파일 불러오기)을 기록 한 칸으로 남긴다. */
  private async replace(current: Story, history: History, incoming: Story, label: string): Promise<Story> {
    const rev = Math.max(current.rev, history.rev) + 1;
    const next: Story = { ...incoming, version: docVersion(incoming), rev, exports: current.exports };
    const undo = capped([...history.undo, { story: current, label, at: this.now().toISOString() }]);
    await this.writeHistory({ rev, exports: next.exports, undo, redo: [] });
    await this.writeStory(next);
    return next;
  }

  /**
   * story.json을 읽는다. 없으면 빈 문서, 깨졌으면 기록에서 복구한다.
   * 더 새로운 도구가 쓴 문서(version > KNOWN_VERSION(3), 모르는 블록 종류)는 깨진 것이 아니다: 아무것도 쓰지 않고 StoryVersionError.
   */
  private async read(): Promise<Story> {
    let raw: string;
    try {
      raw = await fs.readFile(this.storyPath, 'utf8');
    } catch (e) {
      if (isMissing(e)) return emptyStory(path.basename(path.resolve(this.roots.activityDir)));
      throw e;
    }
    let json: unknown;
    try {
      json = JSON.parse(raw);
    } catch {
      return this.recover(raw);
    }
    const parsed = StorySchema.safeParse(json);
    if (parsed.success) return parsed.data;
    if (isNewerDocument(json)) throw new StoryVersionError();
    return this.recover(raw);
  }

  /** 깨진 내용을 story.corrupt-YYYYMMDD-HHMMSS.json으로 남긴다. 같은 내용의 사본이 이미 있으면 다시 쓰지 않는다. */
  private async saveCorruptCopy(rawBroken: string): Promise<void> {
    const names = await fs.readdir(this.dir).catch(() => [] as string[]);
    const copies = names.filter((n) => n.startsWith(CORRUPT_PREFIX) && n.endsWith('.json'));
    for (const n of copies) {
      const same = await fs.readFile(path.join(this.dir, n), 'utf8').then((t) => t === rawBroken, () => false);
      if (same) return;
    }
    const stamp = timeStamp(new Date());
    let file = path.join(this.dir, `${CORRUPT_PREFIX}${stamp}.json`);
    for (let n = 2; names.includes(path.basename(file)); n++) file = path.join(this.dir, `${CORRUPT_PREFIX}${stamp}-${n}.json`);
    assertWritable(file, this.roots);
    await fs.writeFile(file, rawBroken, 'utf8');
  }

  private async recover(rawBroken: string): Promise<Story> {
    await this.saveCorruptCopy(rawBroken);
    const history = await this.readHistory();
    const snapshot = history.undo.pop()?.story;
    if (!snapshot) return emptyStory(path.basename(path.resolve(this.roots.activityDir)));
    const rev = history.rev + 1;
    const exports = [...new Set([...history.exports, ...snapshot.exports])];
    const restored = { ...snapshot, version: docVersion(snapshot), rev, exports };
    await this.writeHistory({ ...history, rev, exports });
    await this.writeStory(restored);
    return restored;
  }

  /**
   * 기록 파일을 읽는다. 칸은 { story, label, at }이다. 옛 파일의 칸(문서만 있는 칸)은 이름 '고침'과
   * 기록 파일의 고친 시각으로 읽는다. 한쪽 목록에 읽지 못하는 칸이 있으면 그 목록은 비운다(중간을 건너뛰지 않는다).
   */
  private async readHistory(): Promise<History> {
    let text: string;
    let fileTime: string;
    try {
      const st = await fs.stat(this.historyPath);
      if (!st.isFile()) throw Object.assign(new Error('not a file'), { code: 'EISDIR' });
      text = await fs.readFile(this.historyPath, 'utf8');
      fileTime = st.mtime.toISOString();
    } catch (e) {
      if (isMissing(e)) return { rev: 0, exports: [], undo: [], redo: [] };
      // 빈 기록으로 보고 넘어가면 다음 명령이 기록을 한 칸으로 덮어쓴다: 멈추고 알린다. 아무것도 지우지 않는다.
      this.log(e);
      const code = (e as NodeJS.ErrnoException)?.code ?? '';
      if (code === 'EISDIR') throw new RefusedError(409, HISTORY_NOT_FILE); // 사용자가 치워야 풀린다
      if (PASSING_CODES.has(code)) throw new RefusedError(503, HISTORY_UNREADABLE); // 잠깐 잡혀 있다
      throw e; // 그 밖의 것은 일반 문장(500)으로 답하고 서버에 적는다
    }
    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch {
      return { rev: 0, exports: [], undo: [], redo: [] };
    }
    const obj = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
    const steps = (list: unknown): Step[] => {
      if (!Array.isArray(list)) return [];
      const out: Step[] = [];
      for (const item of list) {
        const isStep = typeof item === 'object' && item !== null && 'story' in item;
        if (isStep) {
          const step = StepSchema.safeParse(item);
          if (!step.success) return [];
          out.push(step.data);
        } else {
          const story = StorySchema.safeParse(item);
          if (!story.success) return [];
          out.push({ story: story.data, label: OLD_STEP_LABEL, at: fileTime });
        }
      }
      return capped(out);
    };
    const undo = steps(obj.undo);
    const redo = steps(obj.redo);
    const exports = z.array(z.string()).safeParse(obj.exports).data ?? [];
    const rev = Number.isInteger(obj.rev)
      ? (obj.rev as number)
      : Math.max(0, ...undo.map((x) => x.story.rev), ...redo.map((x) => x.story.rev));
    // 옛 기록 파일에는 없다: 없으면 합치지 않는다
    const claudeRev = Number.isInteger(obj.claudeRev) ? (obj.claudeRev as number) : undefined;
    return { rev, exports, undo, redo, ...(claudeRev === undefined ? {} : { claudeRev }) };
  }

  private writeStory(story: Story) { return this.atomicWrite(this.storyPath, story, { story }); }
  /** 기록은 사람이 읽지 않는다: 들여쓰기 없이 써서 드라이브에 오가는 양을 줄인다. */
  private writeHistory(history: History) { return this.atomicWrite(this.historyPath, history, { compact: true }); }

  /** 같은 폴더의 임시 파일에 쓴 뒤 이름을 바꾼다. */
  private async atomicWrite(target: string, data: unknown, opts: { story?: Story; compact?: boolean } = {}): Promise<void> {
    const tmp = `${target}.${process.pid}.${randomUUID()}.tmp`;
    assertWritable(target, this.roots, opts.story);
    assertWritable(tmp, this.roots, opts.story);
    await fs.mkdir(path.dirname(target), { recursive: true });
    try {
      await fs.writeFile(tmp, (opts.compact ? JSON.stringify(data) : JSON.stringify(data, null, 2)) + '\n', 'utf8');
      await renameWithRetry(tmp, target); // Windows: 다른 프로세스가 잠깐 열고 있을 때
    } catch (e) {
      await fs.rm(tmp, { force: true });
      throw e;
    }
  }
}
