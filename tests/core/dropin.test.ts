import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { afterEach, expect, test } from 'vitest';
import { RefusedError } from '../../src/core/errors';
import { copyDroppedFile, dropFileName } from '../../src/core/dropin';
import { assertWritable, PathError } from '../../src/core/paths';
import { makeClub } from '../helpers/fixtures';

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});
async function activity() {
  const c = await makeClub();
  cleanups.push(c.cleanup);
  return c.roots.activityDir;
}
const bytes = (s: string) => Readable.from([Buffer.from(s)]);
const names = async (dir: string) => (await fs.readdir(dir)).sort();

test('name rules: last segment only, bad characters become _, trailing dots and spaces go, empty stem is 사진', () => {
  expect(dropFileName('IMG 1.JPG')).toEqual({ stem: 'IMG 1', ext: '.jpg', file: 'IMG 1.jpg' });
  expect(dropFileName('C:\\사용자\\사진\\a.png').file).toBe('a.png');
  expect(dropFileName('../../x/y.gif').file).toBe('y.gif');
  expect(dropFileName('a<b>c:d"e|f?g*h.mp4').file).toBe('a_b_c_d_e_f_g_h.mp4');
  expect(dropFileName('a\u0001b\u001f.mov').file).toBe('a_b_.mov');
  expect(dropFileName('.jpg').file).toBe('사진.jpg');
  expect(dropFileName('  .png').file).toBe('사진.png');
  expect(dropFileName('x.jpeg. . ').file).toBe('x.jpeg');
  expect(dropFileName('CON.jpg').file).toBe('CON_.jpg');
  // 예약 이름은 첫 점 앞부분으로 본다(con.x.jpg, nul.tar.png도 예약이다)
  expect(dropFileName('con.x.jpg').file).toBe('con_.x.jpg');
  expect(dropFileName('NUL.tar.png').file).toBe('NUL_.tar.png');
  expect(dropFileName('console.jpg').file).toBe('console.jpg');
  expect(dropFileName('com1.mp4').file).toBe('com1_.mp4');
  // 이름 부분은 120글자까지(확장자는 그대로)
  const long = dropFileName(`${'가'.repeat(300)}.JPG`);
  expect([...long.stem]).toHaveLength(120);
  expect(long.file).toBe(`${'가'.repeat(120)}.jpg`);
});

test('only the listed extensions are taken (compared in lower case)', () => {
  for (const ok of ['a.jpg', 'a.JPEG', 'a.Png', 'a.gif', 'a.mp4', 'a.MOV']) expect(() => dropFileName(ok), ok).not.toThrow();
  for (const bad of ['a.txt', 'a.webp', 'a', 'a.jpg.exe', 'a.docx', 'memo.cpm.json', '', 'a/b/']) {
    expect(() => dropFileName(bad), bad).toThrow(RefusedError);
  }
});

test('copies as a new file directly in the folder', async () => {
  const dir = await activity();
  const r = await copyDroppedFile(dir, '새 사진.jpg', bytes('abc'));
  expect(r).toEqual({ abs: path.join(dir, '새 사진.jpg'), rel: '새 사진.jpg' });
  expect(await fs.readFile(r.abs, 'utf8')).toBe('abc');
});

test('a clash gets (2), (3) and never touches the existing bytes', async () => {
  const dir = await activity();
  await fs.writeFile(path.join(dir, 'a.jpg'), 'original');
  const r2 = await copyDroppedFile(dir, 'a.jpg', bytes('two'));
  const r3 = await copyDroppedFile(dir, 'a.jpg', bytes('three'));
  expect([r2.rel, r3.rel]).toEqual(['a (2).jpg', 'a (3).jpg']);
  expect(await fs.readFile(path.join(dir, 'a.jpg'), 'utf8')).toBe('original');
  expect(await fs.readFile(r2.abs, 'utf8')).toBe('two');
  expect(await fs.readFile(r3.abs, 'utf8')).toBe('three');
});

test('strange names never write outside the folder or into a subfolder', async () => {
  const dir = await activity();
  const outside = path.dirname(dir);
  const before = await names(outside);
  await fs.mkdir(path.join(dir, '하위'));
  for (const raw of ['..\\..\\evil.jpg', '../evil.jpg', '하위/x.jpg', 'a:b.jpg', '..jpg', 'x.jpg:stream.jpg', '\u202Ex.jpg']) {
    const r: { abs: string; rel: string } | Error = await copyDroppedFile(dir, raw, bytes('x')).catch((e: Error) => e);
    if (r instanceof Error) continue;
    expect(path.dirname(r.abs), raw).toBe(dir);
    expect(r.rel, raw).not.toMatch(/[\\/]/);
  }
  expect(await names(outside)).toEqual(before);
  expect(await names(path.join(dir, '하위'))).toEqual([]);
});

test('an empty body is refused and leaves no file; a failing stream removes the half-written file', async () => {
  const dir = await activity();
  await expect(copyDroppedFile(dir, 'e.jpg', Readable.from([]))).rejects.toMatchObject({ status: 400, message: '파일 내용이 비어 있습니다' });
  const broken = new Readable({
    read() {
      this.push(Buffer.from('half'));
      setImmediate(() => this.destroy(new Error('연결이 끊겼습니다')));
    },
  });
  await expect(copyDroppedFile(dir, 'b.mp4', broken)).rejects.toThrow('연결이 끊겼습니다');
  expect(await names(dir)).toEqual([]);
});

test('a body over the limit is refused with 413 and removed', async () => {
  const dir = await activity();
  const chunks = Readable.from([Buffer.alloc(6), Buffer.alloc(6)]);
  await expect(copyDroppedFile(dir, 'big.mp4', chunks, { maxBytes: 10 })).rejects.toMatchObject({ status: 413 });
  expect(await names(dir)).toEqual([]);
});

test('assertWritable itself still refuses every drop-in case (the new-file rule lives in the drop-in writer, not in assertWritable)', async () => {
  const dir = await activity();
  const roots = { clubRoot: path.dirname(dir), activityDir: dir };
  await fs.writeFile(path.join(dir, 'a.jpg'), 'original');
  for (const target of [path.join(dir, 'a.jpg'), path.join(dir, 'new.jpg'), path.join(dir, '하위', 'x.jpg'), path.join(dir, 'x.txt'), path.join(dir, '등록', 'x.jpg')]) {
    expect(() => assertWritable(target, roots), target).toThrow(PathError);
  }
  // 옛 동호회 도구 폴더 규칙은 없어졌다.
  expect(() => assertWritable(path.join(roots.clubRoot, '_등록도구', 'club.json'), roots)).toThrow(PathError);
});

test('the OS temp folder is all this test touches', async () => {
  expect((await activity()).startsWith(path.resolve(os.tmpdir()))).toBe(true);
});
