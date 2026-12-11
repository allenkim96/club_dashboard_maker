import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { applyCommand, type Command } from './commands';
import { assertWritable, toolDir, type Roots } from './paths';
import { emptyStory, StorySchema, type Story } from './types';

export const HISTORY_LIMIT = 50;

/** rev: story.json에 쓴 가장 높은 rev. exports: 문서의 exports 목록을 따라간다. */
type History = { rev: number; exports: string[]; undo: Story[]; redo: Story[] };
const Snapshots = z.array(StorySchema);

const isMissing = (e: unknown) => (e as NodeJS.ErrnoException)?.code === 'ENOENT';
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const capped = (list: Story[]) => list.slice(-HISTORY_LIMIT);

/**
 * 파일 기반 문서 저장소. 모든 작업은 파일을 새로 읽고, 되돌리기 기록도 파일에 둔다.
 * 작업은 인스턴스 하나 안에서만 하나씩 실행된다. 같은 폴더에 인스턴스(또는 프로세스)가 둘이면
 * 읽기→쓰기 사이에 서로 끼어들어 한쪽의 변경을 잃을 수 있으므로, 폴더 하나에는 인스턴스 하나만 쓴다.
 */
export class StoryStore {
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly roots: Roots) {}

  private get dir() { return toolDir(this.roots.activityDir); }
  private get storyPath() { return path.join(this.dir, 'story.json'); }
  private get historyPath() { return path.join(this.dir, 'story.history.json'); }
  private get corruptPath() { return path.join(this.dir, 'story.corrupt.json'); }

  /** 한 인스턴스의 작업을 하나씩 실행한다. */
  private enqueue<T>(job: () => Promise<T>): Promise<T> {
    const run = this.queue.then(job, job);
    this.queue = run.catch(() => undefined);
    return run;
  }

  load(): Promise<Story> { return this.enqueue(() => this.read()); }
  async rev(): Promise<number> { return (await this.load()).rev; }

  apply(cmd: Command): Promise<Story> {
    return this.enqueue(async () => {
      const current = await this.read();
      const history = await this.readHistory();
      const rev = Math.max(current.rev, history.rev) + 1;
      const next = { ...applyCommand(current, cmd, randomUUID), rev };
      await this.writeHistory({ rev, exports: next.exports, undo: capped([...history.undo, current]), redo: [] });
      await this.writeStory(next);
      return next;
    });
  }

  undo(): Promise<Story | null> { return this.step('undo', 'redo'); }
  redo(): Promise<Story | null> { return this.step('redo', 'undo'); }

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

  private step(from: 'undo' | 'redo', to: 'undo' | 'redo'): Promise<Story | null> {
    return this.enqueue(async () => {
      const current = await this.read();
      const history = await this.readHistory();
      const snapshot = history[from].pop();
      if (!snapshot) return null;
      history[to] = capped([...history[to], current]);
      const rev = Math.max(current.rev, history.rev) + 1;
      const next = { ...snapshot, rev, exports: current.exports };
      await this.writeHistory({ ...history, rev, exports: current.exports });
      await this.writeStory(next);
      return next;
    });
  }

  /** story.json을 읽는다. 없으면 빈 문서, 깨졌으면 기록에서 복구한다. */
  private async read(): Promise<Story> {
    let raw: string;
    try {
      raw = await fs.readFile(this.storyPath, 'utf8');
    } catch (e) {
      if (isMissing(e)) return emptyStory(path.basename(path.resolve(this.roots.activityDir)));
      throw e;
    }
    try {
      return StorySchema.parse(JSON.parse(raw));
    } catch {
      return this.recover(raw);
    }
  }

  private async recover(rawBroken: string): Promise<Story> {
    assertWritable(this.corruptPath, this.roots);
    await fs.writeFile(this.corruptPath, rawBroken, 'utf8');
    const history = await this.readHistory();
    const snapshot = history.undo.pop();
    if (!snapshot) return emptyStory(path.basename(path.resolve(this.roots.activityDir)));
    const rev = history.rev + 1;
    const exports = [...new Set([...history.exports, ...snapshot.exports])];
    const restored = { ...snapshot, rev, exports };
    await this.writeHistory({ ...history, rev, exports });
    await this.writeStory(restored);
    return restored;
  }

  private async readHistory(): Promise<History> {
    let raw: unknown;
    try {
      raw = JSON.parse(await fs.readFile(this.historyPath, 'utf8'));
    } catch {
      return { rev: 0, exports: [], undo: [], redo: [] };
    }
    const obj = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
    const undo = Snapshots.safeParse(obj.undo).data ?? [];
    const redo = Snapshots.safeParse(obj.redo).data ?? [];
    const exports = z.array(z.string()).safeParse(obj.exports).data ?? [];
    const rev = Number.isInteger(obj.rev) ? (obj.rev as number) : Math.max(0, ...undo.map(x => x.rev), ...redo.map(x => x.rev));
    return { rev, exports, undo, redo };
  }

  private writeStory(story: Story) { return this.atomicWrite(this.storyPath, story, story); }
  private writeHistory(history: History) { return this.atomicWrite(this.historyPath, history); }

  /** 같은 폴더의 임시 파일에 쓴 뒤 이름을 바꾼다. */
  private async atomicWrite(target: string, data: unknown, story?: Story): Promise<void> {
    const tmp = `${target}.${process.pid}.${randomUUID()}.tmp`;
    assertWritable(target, this.roots, story);
    assertWritable(tmp, this.roots, story);
    await fs.mkdir(path.dirname(target), { recursive: true });
    try {
      await fs.writeFile(tmp, JSON.stringify(data, null, 2) + '\n', 'utf8');
      for (let attempt = 0; ; attempt++) {
        try {
          await fs.rename(tmp, target);
          return;
        } catch (e) {
          const code = (e as NodeJS.ErrnoException).code;
          if (attempt >= 5 || (code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES')) throw e;
          await sleep(20 * (attempt + 1)); // Windows: 다른 프로세스가 잠깐 열고 있을 때
        }
      }
    } catch (e) {
      await fs.rm(tmp, { force: true });
      throw e;
    }
  }
}
