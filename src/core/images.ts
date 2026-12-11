import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import exifr from 'exifr';
import sharp from 'sharp';
import { assertWritable, userDir } from './paths';

export type ImageInfo = { width: number; height: number; takenAt: number | null; topLuma: number };

const NAME_TIME = /(\d{4})(\d{2})(\d{2})_(\d{2})(\d{2})(\d{2})/;

/** 파일 이름에서 처음 나오는 YYYYMMDD_HHMMSS를 로컬 시각으로 읽는다. 없거나 불가능한 날짜면 null. */
export function takenAtFromName(name: string): number | null {
  const m = NAME_TIME.exec(name);
  if (!m) return null;
  const [y, mo, d, h, mi, s] = m.slice(1).map(Number) as [number, number, number, number, number, number];
  const date = new Date(y, mo - 1, d, h, mi, s);
  const ok = date.getFullYear() === y && date.getMonth() === mo - 1 && date.getDate() === d
    && date.getHours() === h && date.getMinutes() === mi && date.getSeconds() === s;
  return ok ? date.getTime() : null;
}

const cacheRoots = () => ({ clubRoot: userDir(), activityDir: userDir() });

async function cacheFile(absPath: string, variant: string, ext: string): Promise<{ file: string; mtimeMs: number }> {
  const st = await fs.stat(absPath);
  const key = crypto.createHash('sha1')
    .update(JSON.stringify([path.resolve(absPath), variant, st.mtimeMs, st.size]))
    .digest('hex');
  return { file: path.join(userDir(), 'cache', `${key}${ext}`), mtimeMs: st.mtimeMs };
}

async function writeCache(file: string, data: Buffer | string): Promise<void> {
  assertWritable(file, cacheRoots());
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  await fs.writeFile(tmp, data);
  await fs.rename(tmp, file);
}

async function readCache(file: string): Promise<Buffer | null> {
  try {
    return await fs.readFile(file);
  } catch {
    return null;
  }
}

async function exifTakenAt(input: Buffer): Promise<number | null> {
  try {
    const tags = await exifr.parse(input, { pick: ['DateTimeOriginal'] });
    const t = tags?.DateTimeOriginal;
    return t instanceof Date && !Number.isNaN(t.getTime()) ? t.getTime() : null;
  } catch {
    return null;
  }
}

async function measure(absPath: string): Promise<ImageInfo> {
  // 파일을 직접 열지 않고 버퍼로 읽는다(Windows에서 GIF 파일이 잠기는 것을 막는다).
  const input = await fs.readFile(absPath);
  const meta = await sharp(input).metadata();
  const rawW = meta.width ?? 0;
  const rawH = meta.height ?? 0;
  const swap = (meta.orientation ?? 1) >= 5;
  const width = swap ? rawH : rawW;
  const height = swap ? rawW : rawH;
  if (!width || !height) throw new Error(`이미지 크기를 읽을 수 없습니다: ${absPath}`);

  const { data, info } = await sharp(input)
    .rotate()
    .resize({ width: 200, withoutEnlargement: true })
    .flatten({ background: '#ffffff' })
    .greyscale()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const rows = Math.max(1, Math.ceil(info.height * 0.25));
  const count = rows * info.width * info.channels;
  let sum = 0;
  for (let i = 0; i < count; i++) sum += data[i]!;
  const topLuma = sum / count / 255;

  const takenAt = (await exifTakenAt(input))
    ?? takenAtFromName(path.basename(absPath))
    ?? Math.round((await fs.stat(absPath)).mtimeMs);
  return { width, height, takenAt, topLuma };
}

export async function imageInfo(absPath: string): Promise<ImageInfo> {
  const { file } = await cacheFile(absPath, 'info', '.json');
  const hit = await readCache(file);
  if (hit) {
    try {
      return JSON.parse(hit.toString('utf8')) as ImageInfo;
    } catch {
      // 깨진 캐시는 다시 만든다
    }
  }
  const info = await measure(absPath);
  await writeCache(file, JSON.stringify(info));
  return info;
}

export async function thumbnail(absPath: string, size: 320 | 1600): Promise<Buffer> {
  const { file } = await cacheFile(absPath, String(size), '.jpg');
  const hit = await readCache(file);
  if (hit && hit.length > 0) return hit;
  const out = await sharp(await fs.readFile(absPath))
    .rotate()
    .resize({ width: size, height: size, fit: 'inside', withoutEnlargement: true })
    .flatten({ background: '#ffffff' })
    .jpeg({ quality: 85 })
    .toBuffer();
  await writeCache(file, out);
  return out;
}
