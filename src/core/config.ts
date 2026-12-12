import fs from 'node:fs/promises';
import path from 'node:path';
import { assertWritable, clubToolDir, userDir } from './paths';

export type UserConfig = { clubRoot: string | null };
export type ClubData = { members: string[] }; // 옛 club.json의 logo 필드는 읽지 않는다

async function readJson(file: string): Promise<unknown> {
  try {
    return JSON.parse(await fs.readFile(file, 'utf8'));
  } catch {
    return undefined;
  }
}

async function writeJson(file: string, roots: { clubRoot: string; activityDir: string }, value: unknown): Promise<void> {
  assertWritable(file, roots);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, JSON.stringify(value, null, 2), 'utf8');
}

const userRoots = () => ({ clubRoot: userDir(), activityDir: userDir() });
const clubRoots = (clubRoot: string) => ({ clubRoot, activityDir: clubRoot });

export async function readUserConfig(): Promise<UserConfig> {
  const v = await readJson(path.join(userDir(), 'config.json'));
  const root = (v as { clubRoot?: unknown } | undefined)?.clubRoot;
  return { clubRoot: typeof root === 'string' && root !== '' ? root : null };
}

export async function writeUserConfig(c: UserConfig): Promise<void> {
  await writeJson(path.join(userDir(), 'config.json'), userRoots(), { clubRoot: c.clubRoot });
}

export async function readClub(clubRoot: string): Promise<ClubData> {
  const v = (await readJson(path.join(clubToolDir(clubRoot), 'club.json'))) as { members?: unknown } | undefined;
  const members = Array.isArray(v?.members) && v.members.every((m) => typeof m === 'string') ? (v.members as string[]) : [];
  return { members };
}

export async function writeClub(clubRoot: string, d: ClubData): Promise<void> {
  await writeJson(path.join(clubToolDir(clubRoot), 'club.json'), clubRoots(clubRoot), { members: d.members });
}
