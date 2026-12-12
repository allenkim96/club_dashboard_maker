import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import type { Roots } from '../../src/core/paths';

/**
 * 테스트용 단색 사진 하나.
 * 확장자(.jpg / .png / .gif)가 형식을 정한다.
 * exifOrientation, takenAt은 EXIF를 쓸 수 있는 형식(.jpg, .png)에서만 기록된다. .gif에는 EXIF가 없으므로 무시된다.
 * takenAt은 EXIF DateTimeOriginal에 로컬 시각으로 기록된다.
 */
export type FixturePhoto = {
  name: string; width: number; height: number; color: string;
  exifOrientation?: number; takenAt?: Date; mtime?: Date;
};

const pad = (n: number) => String(n).padStart(2, '0');

function exifDate(d: Date): string {
  return `${d.getFullYear()}:${pad(d.getMonth() + 1)}:${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

async function writePhoto(dir: string, p: FixturePhoto): Promise<void> {
  const file = path.join(dir, p.name);
  const ext = path.extname(p.name).toLowerCase();
  let img = sharp({ create: { width: p.width, height: p.height, channels: 3, background: p.color } });

  if (ext !== '.gif') {
    if (p.takenAt) img = img.withExif({ IFD2: { DateTimeOriginal: exifDate(p.takenAt) } });
    if (p.exifOrientation !== undefined) img = img.withMetadata({ orientation: p.exifOrientation });
  }

  if (ext === '.jpg' || ext === '.jpeg') img = img.jpeg();
  else if (ext === '.png') img = img.png();
  else if (ext === '.gif') img = img.gif();
  else throw new Error(`지원하지 않는 확장자: ${p.name}`);

  await img.toFile(file);
  if (p.mtime) await fs.utimes(file, p.mtime, p.mtime);
}

/** 한글+공백 경로의 임시 동호회/활동 폴더를 만든다. 사진은 활동 폴더에 바로 쓴다. 등록 폴더는 만들지 않는다. */
export async function makeClub(opts: { photos?: FixturePhoto[] } = {}): Promise<{ roots: Roots; cleanup(): Promise<void> }> {
  const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), '내 드라이브 테스트 '));
  const clubRoot = path.join(tmpRoot, '300야드 동호회');
  const activityDir = path.join(clubRoot, '20260524 베르힐 영종 CC');
  await fs.mkdir(activityDir, { recursive: true });
  for (const p of opts.photos ?? []) await writePhoto(activityDir, p);
  return {
    roots: { clubRoot, activityDir },
    cleanup: () => fs.rm(tmpRoot, { recursive: true, force: true }),
  };
}

/** 폴더를 최근 목록에 올리고(POST /api/folders와 같은 일) 그 id를 돌려준다. 테스트의 CLUB_POST_MAKER_HOME에만 쓴다. */
export async function openFolderId(dir: string): Promise<string> {
  const { openFolder } = await import('../../src/core/folders');
  return (await openFolder(dir)).id;
}
