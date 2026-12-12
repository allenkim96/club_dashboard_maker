import fs from 'node:fs/promises';
import path from 'node:path';
import { listActivities, PHOTO_EXT, VIDEO_EXT } from './library';
import { assertWritable, clubToolDir, toolDir, userDir } from './paths';

/** 최근에 연 폴더 하나. id와 이름은 경로에서 정해지므로 적어 두지 않는다. */
export type RecentEntry = { path: string; openedAt: number };
/** recent: 최근 것이 먼저(최대 RECENT_MAX개). */
export type UserConfig = { recent: RecentEntry[] };
export type ClubData = { members: string[] }; // 옛 club.json의 logo 필드는 읽지 않는다
export const RECENT_MAX = 20;

async function readJson(file: string): Promise<unknown> {
  try {
    return JSON.parse(await fs.readFile(file, 'utf8'));
  } catch {
    return undefined;
  }
}

async function writeJson(file: string, value: unknown): Promise<void> {
  // 도구 설정 폴더는 늘 쓸 수 있는 곳이다.
  assertWritable(file, { clubRoot: userDir(), activityDir: userDir() });
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, JSON.stringify(value, null, 2), 'utf8');
}

const configFile = () => path.join(userDir(), 'config.json');
const clubFile = () => path.join(userDir(), 'club.json');

function parseMembers(v: unknown): string[] | null {
  const members = (v as { members?: unknown } | undefined)?.members;
  return Array.isArray(members) && members.every((m) => typeof m === 'string') ? (members as string[]) : null;
}

function parseRecent(v: unknown): RecentEntry[] {
  if (!Array.isArray(v)) return [];
  const out: RecentEntry[] = [];
  for (const e of v as Array<{ path?: unknown; openedAt?: unknown } | null>) {
    if (e && typeof e.path === 'string' && e.path !== '') {
      out.push({ path: e.path, openedAt: typeof e.openedAt === 'number' && Number.isFinite(e.openedAt) ? e.openedAt : 0 });
    }
  }
  return out.slice(0, RECENT_MAX);
}

// 설정을 고치는 일은 하나씩(옛 설정 옮기기, 폴더 열기·빼기가 서로 덮어쓰지 않게).
let queue: Promise<unknown> = Promise.resolve();
export function serial<T>(work: () => Promise<T>): Promise<T> {
  const run = queue.then(work, work);
  queue = run.catch(() => undefined);
  return run;
}

const exists = (p: string) => fs.access(p).then(() => true, () => false);

/**
 * 옛 설정(clubRoot)을 한 번 옮긴다. 옛 폴더에는 아무것도 쓰지 않는다(읽기만 한다).
 * 회원 이름: 도구 설정 폴더에 club.json이 없을 때만 옛 `_등록도구\club.json`에서 옮긴다.
 * 최근 목록: 만들던 활동(등록\_도구\story.json이 있는 하위 폴더)과, 사진·영상이 바로 든 옛 폴더 자신.
 */
async function migrateOldClubRoot(oldRoot: string): Promise<RecentEntry[]> {
  const root = path.resolve(oldRoot);
  // 옛 폴더를 읽을 수 없으면(드라이브가 없다 등) 아무것도 쓰지 않고 던진다: clubRoot가 남아 다음에 다시 옮긴다.
  const entries = await fs.readdir(root, { withFileTypes: true });
  if (!(await exists(clubFile()))) {
    const members = parseMembers(await readJson(path.join(clubToolDir(root), 'club.json')));
    if (members) await writeJson(clubFile(), { members });
  }
  const found: RecentEntry[] = [];
  const now = Date.now();
  const storyTime = async (dir: string) => (await fs.stat(path.join(toolDir(dir), 'story.json')).catch(() => null))?.mtimeMs ?? null;
  if (entries.some((e) => e.isFile() && (PHOTO_EXT.has(path.extname(e.name).toLowerCase()) || VIDEO_EXT.has(path.extname(e.name).toLowerCase())))) {
    found.push({ path: root, openedAt: now });
  }
  for (const a of await listActivities(root).catch(() => [])) {
    if (!a.hasStory) continue;
    found.push({ path: path.resolve(a.dir), openedAt: Math.min(now, Math.round((await storyTime(a.dir)) ?? now)) });
  }
  found.sort((x, y) => y.openedAt - x.openedAt);
  return found.slice(0, RECENT_MAX);
}

type RawConfig = { recent?: unknown; clubRoot?: unknown } | undefined;
const pendingRoot = (v: RawConfig): string | null => (typeof v?.clubRoot === 'string' && v.clubRoot !== '' ? v.clubRoot : null);
const recentJson = (recent: RecentEntry[]) => recent.map((r) => ({ path: r.path, openedAt: r.openedAt }));

/**
 * 폴더 열기·빼기(serial 안)가 쓰는 읽기: 옛 설정(clubRoot)이 남아 있으면 여기서 옮긴다. serial을 다시 잡지 않는다.
 * 옮기기를 마칠 때까지 clubRoot는 설정 파일에 남는다(writeUserConfig가 그대로 다시 적는다). 옛 폴더를 읽을 수 없으면 아무것도
 * 쓰지 않고, 그사이 연 폴더만 돌려준다. 읽을 수 있게 되면 옮겨 온 것과 그사이 연 것을 합치고(최근 것이 먼저, 겹치면 하나, 20개까지) clubRoot를 뺀다.
 */
export async function readUserConfigLocked(): Promise<UserConfig> {
  const v = (await readJson(configFile())) as RawConfig;
  const own = parseRecent(v?.recent);
  const old = pendingRoot(v);
  if (old === null) return { recent: own };
  try {
    const migrated = await migrateOldClubRoot(old);
    const seen = new Set<string>();
    const norm = (p: string) => (process.platform === 'win32' ? path.resolve(p).toLowerCase() : path.resolve(p));
    const merged = [...own, ...migrated]
      .sort((x, y) => y.openedAt - x.openedAt)
      .filter((e) => !seen.has(norm(e.path)) && seen.add(norm(e.path)))
      .slice(0, RECENT_MAX);
    await writeJson(configFile(), { recent: recentJson(merged) }); // clubRoot를 뺀다 = 옮기기를 마쳤다는 표시
    return { recent: merged };
  } catch {
    return { recent: own }; // 옮기지 못했다: 아무것도 쓰지 않았고 clubRoot가 남아 있으니 다음에 다시 해 본다
  }
}

export async function readUserConfig(): Promise<UserConfig> {
  const v = (await readJson(configFile())) as RawConfig;
  if (pendingRoot(v) === null) return { recent: parseRecent(v?.recent) };
  return serial(readUserConfigLocked); // 옮겨야 한다: 폴더 열기와 겹치지 않게 하나씩
}

/** 옮기기를 마치기 전이면 옛 clubRoot를 그대로 다시 적는다(회원 이름과 옛 활동을 잃지 않게). */
export async function writeUserConfig(c: UserConfig): Promise<void> {
  const keep = pendingRoot((await readJson(configFile())) as RawConfig);
  await writeJson(configFile(), { recent: recentJson(c.recent), ...(keep === null ? {} : { clubRoot: keep }) });
}

/** 회원 이름은 동호회 전체에 하나뿐이다: 이 PC의 도구 설정 폴더에 둔다. */
export async function readClub(): Promise<ClubData> {
  await readUserConfig(); // 옛 설정이 있으면 먼저 옮긴다(회원 이름도 그때 옮겨 온다)
  return { members: parseMembers(await readJson(clubFile())) ?? [] };
}

export async function writeClub(d: ClubData): Promise<void> {
  await writeJson(clubFile(), { members: d.members });
}
