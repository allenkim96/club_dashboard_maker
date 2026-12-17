import fs from 'node:fs/promises';
import path from 'node:path';
import { Transform, type Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { RefusedError } from './errors';
import { PHOTO_EXT, VIDEO_EXT } from './library';

/** 한 파일은 4 GB까지. */
export const DROP_MAX_BYTES = 4 * 1024 ** 3;
export const DROP_KIND_MESSAGE = '사진(jpg·jpeg·png·gif)과 영상(mp4·mov)만 넣을 수 있습니다';
export const DROP_EMPTY_MESSAGE = '파일 내용이 비어 있습니다';
export const DROP_TOO_BIG_MESSAGE = '파일이 너무 큽니다. 한 파일은 4 GB까지 넣을 수 있습니다';
const WINDOWS_RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)$/i;
/** 이름 부분(확장자 앞)의 최대 글자 수: 긴 이름 때문에 Windows의 경로 길이 제한에 걸리지 않게 한다. */
export const STEM_MAX = 120;
const MAX_CLASHES = 10_000;

/**
 * 이름 부분(확장자 앞)을 폴더에 놓을 수 있게 다듬는다: 제어 문자와 < > : " / \ | ? *는 _로, 끝의 점과 공백은 뗀다.
 * STEM_MAX글자까지만 쓰고, 예약 이름(CON, NUL, COM1…)은 첫 점 앞부분이 예약이면 그 뒤에 _를 붙인다. 비면 fallback.
 */
export function cleanStem(raw: string, fallback: string): string {
  let stem = raw.replace(/[\u0000-\u001f\u007f<>:"/\\|?*]/g, '_').replace(/[. ]+$/, '').trim();
  if (stem === '') stem = fallback;
  stem = [...stem].slice(0, STEM_MAX).join('').replace(/[. ]+$/, '');
  if (stem === '') stem = fallback;
  const head = stem.split('.')[0]!.trimEnd();
  if (WINDOWS_RESERVED.test(head)) stem = `${head}_${stem.slice(head.length)}`;
  return stem;
}

/**
 * 원래 이름(브라우저가 알려 준 것)을 폴더에 놓을 이름으로 바꾼다.
 * 마지막 조각만 쓰고, 제어 문자와 < > : " / \ | ? *는 _로 바꾸고, 끝의 점과 공백은 뗀다. 이름 부분이 비면 '사진'.
 * 받는 확장자(소문자로 비교)가 아니면 415.
 */
export function dropFileName(raw: string): { stem: string; ext: string; file: string } {
  const last = raw.split(/[\\/]/).pop() ?? '';
  const name = last.replace(/[\u0000-\u001f\u007f<>:"/\\|?*]/g, '_').replace(/[. ]+$/, '');
  const dot = name.lastIndexOf('.');
  const ext = dot < 0 ? '' : name.slice(dot).toLowerCase();
  if (!PHOTO_EXT.has(ext) && !VIDEO_EXT.has(ext)) throw new RefusedError(415, DROP_KIND_MESSAGE);
  const stem = cleanStem(name.slice(0, dot), '사진');
  return { stem, ext, file: `${stem}${ext}` };
}

/**
 * 폴더 바로 아래에 새 파일을 만든다(wx: 이미 있으면 만들지 않는다). 이름이 겹치면 `이름 (2).확장자`, `(3)`… 로 비어 있는 이름을 쓴다.
 * assertWritable은 이 길을 열어 두지 않는다: 쓰는 곳 규칙에 더해진 '폴더 바로 아래의 새 사진·영상 파일'은 이 함수만 쓴다.
 */
export async function createNewFile(dir: string, stem: string, ext: string): Promise<{ abs: string; handle: fs.FileHandle }> {
  for (let n = 1; n <= MAX_CLASHES; n++) {
    const file = n === 1 ? `${stem}${ext}` : `${stem} (${n})${ext}`;
    const abs = path.join(dir, file);
    if (path.dirname(abs) !== dir || !(PHOTO_EXT.has(ext) || VIDEO_EXT.has(ext))) throw new Error('폴더 바로 아래의 사진·영상 파일만 만들 수 있습니다');
    try {
      return { abs, handle: await fs.open(abs, 'wx') };
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
    }
  }
  throw new RefusedError(409, '같은 이름의 파일이 너무 많습니다');
}

/**
 * 끌어다 놓은 파일 하나를 폴더 바로 아래에 새 파일로 흘려서 복사한다(본문을 메모리에 다 올리지 않는다).
 * 비었으면 400, maxBytes를 넘으면 413, 쓰다가 실패하면 만들다 만 파일을 지우고 그 오류를 그대로 던진다.
 * 원래 자리의 파일과 같은 이름의 기존 파일은 건드리지 않는다.
 */
export async function copyDroppedFile(
  activityDir: string, rawName: string, source: Readable, opts: { maxBytes?: number } = {},
): Promise<{ abs: string; rel: string }> {
  const { stem, ext } = dropFileName(rawName);
  const max = opts.maxBytes ?? DROP_MAX_BYTES;
  const dir = path.resolve(activityDir);
  const { abs, handle } = await createNewFile(dir, stem, ext);
  let bytes = 0;
  const count = new Transform({
    transform(chunk: Buffer, _enc, cb) {
      bytes += chunk.length;
      cb(bytes > max ? new RefusedError(413, DROP_TOO_BIG_MESSAGE) : null, chunk);
    },
  });
  try {
    await pipeline(source, count, handle.createWriteStream()); // 끝나면 handle도 닫힌다
    if (bytes === 0) throw new RefusedError(400, DROP_EMPTY_MESSAGE);
  } catch (e) {
    await handle.close().catch(() => undefined);
    await fs.rm(abs, { force: true }).catch(() => undefined);
    throw e;
  }
  return { abs, rel: path.basename(abs) };
}
