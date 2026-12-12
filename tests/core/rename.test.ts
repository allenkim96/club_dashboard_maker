import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';
import { renameWithRetry } from '../../src/core/rename';

let tmp: string | undefined;
afterEach(async () => {
  vi.restoreAllMocks();
  if (tmp) await fs.rm(tmp, { recursive: true, force: true });
  tmp = undefined;
});

async function files(): Promise<{ from: string; to: string }> {
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), '내 드라이브 이름 바꾸기 '));
  const from = path.join(tmp, '.tmp-컷.jpg');
  await fs.writeFile(from, 'cut');
  return { from, to: path.join(tmp, '컷.jpg') };
}
const busy = (code: string) => Object.assign(new Error(`${code}: resource busy or locked, rename`), { code });

test.each(['EPERM', 'EBUSY', 'EACCES'])('a rename held up by another program (%s) is tried again', async (code) => {
  const { from, to } = await files();
  const real = fs.rename;
  const rename = vi.spyOn(fs, 'rename')
    .mockRejectedValueOnce(busy(code))
    .mockRejectedValueOnce(busy(code))
    .mockImplementation(real);
  await renameWithRetry(from, to);
  expect(rename).toHaveBeenCalledTimes(3);
  expect(await fs.readFile(to, 'utf8')).toBe('cut');
});

test('other failures are not tried again', async () => {
  const { from, to } = await files();
  const rename = vi.spyOn(fs, 'rename').mockRejectedValue(busy('ENOENT'));
  await expect(renameWithRetry(from, to)).rejects.toMatchObject({ code: 'ENOENT' });
  expect(rename).toHaveBeenCalledTimes(1);
});

test('a file that stays locked fails after a few tries', async () => {
  const { from, to } = await files();
  const rename = vi.spyOn(fs, 'rename').mockRejectedValue(busy('EBUSY'));
  await expect(renameWithRetry(from, to)).rejects.toMatchObject({ code: 'EBUSY' });
  expect(rename).toHaveBeenCalledTimes(6);
});
