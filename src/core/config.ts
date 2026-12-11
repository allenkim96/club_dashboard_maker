import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { assertWritable, clubToolDir, userDir } from './paths';

export type UserConfig = { clubRoot: string | null };
export type ClubData = { members: string[]; logo: string | null }; // logo는 clubToolDir 안의 파일 이름

const LOGO_FILE = 'logo.png';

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
  const v = (await readJson(path.join(clubToolDir(clubRoot), 'club.json'))) as { members?: unknown; logo?: unknown } | undefined;
  const members = Array.isArray(v?.members) && v.members.every((m) => typeof m === 'string') ? (v.members as string[]) : [];
  const logo = typeof v?.logo === 'string' ? v.logo : null;
  return { members, logo };
}

export async function writeClub(clubRoot: string, d: ClubData): Promise<void> {
  await writeJson(path.join(clubToolDir(clubRoot), 'club.json'), clubRoots(clubRoot), { members: d.members, logo: d.logo });
}

/** 로고는 EXIF 방향대로 세우고, 긴 변이 이보다 크면 줄여 둔다(키우지 않는다). */
const LOGO_MAX_SIDE = 1200;

export async function saveLogo(clubRoot: string, image: Buffer): Promise<ClubData> {
  const png = await sharp(image)
    .rotate()
    .resize({ width: LOGO_MAX_SIDE, height: LOGO_MAX_SIDE, fit: 'inside', withoutEnlargement: true })
    .png()
    .toBuffer();
  const file = path.join(clubToolDir(clubRoot), LOGO_FILE);
  assertWritable(file, clubRoots(clubRoot));
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, png);
  const next: ClubData = { ...(await readClub(clubRoot)), logo: LOGO_FILE };
  await writeClub(clubRoot, next);
  return next;
}
