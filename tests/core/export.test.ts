import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { afterEach, describe, expect, test, vi } from 'vitest';
import crypto from 'node:crypto';
import {
  compose, composeParts, EXPORT_TIMEOUT_MS, ExportError, imageLimits, planPages, saveExport, shootBlocks, shootStory, shotBlocks, staleExports, type ExportFile, type ExportOptions, type Shot,
} from '../../src/core/export';
import { computeLayout } from '../../src/core/layout';
import { listAssets } from '../../src/core/library';
import { clubToolDir, cutsDir, gifsDir, outputDir, toolDir, userDir } from '../../src/core/paths';
import { StoryStore } from '../../src/core/store';
import type { AssetRef, Block, GifBlock, PhotoItem, Story } from '../../src/core/types';
import type { AssetInfo } from '../../src/core/library';
import { assetKey } from '../../src/render/StoryView';
import { B, bundle, photoItem, storyOf } from '../helpers/bundles';
import { makeClub } from '../helpers/fixtures';
import { SAMPLES } from '../helpers/sampleStories';

type Club = Awaited<ReturnType<typeof makeClub>>;
const clubs: Club[] = [];
async function club(opts: Parameters<typeof makeClub>[0] = {}): Promise<Club> {
  const c = await makeClub(opts);
  clubs.push(c);
  return c;
}
afterEach(async () => {
  await Promise.all(clubs.splice(0).map((c) => c.cleanup()));
});

const story = (blocks: Block[], exports: string[] = []): Story => ({ version: 1, rev: 1, title: '베르힐', width: 1200, blocks, exports });
const item = (id: string, file: string): PhotoItem => ({ id, src: { root: 'activity', path: file }, focus: { x: 0.5, y: 0.5 }, labels: [] });
const textBlock = (id: string, text = '안녕하세요'): Block => ({ id, type: 'text', paragraphs: [text] });

/** 옛 club.json(logo 필드)과 logo.png를 임시 동호회 폴더에 직접 둔다. 내보내기는 이제 이를 쓰지 않는다. */
async function putOldLogo(c: Club): Promise<void> {
  const dir = clubToolDir(c.roots.clubRoot);
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, 'club.json'), JSON.stringify({ members: [], logo: 'logo.png' }));
  await fs.writeFile(path.join(dir, 'logo.png'), await solid(200, 100, '#ff8800'));
}

async function solid(width: number, height: number, color: string): Promise<Buffer> {
  return sharp({ create: { width, height, channels: 3, background: color } }).png().toBuffer();
}
async function shot(blockId: string, width: number, height: number, color: string): Promise<Shot> {
  return { blockId, png: await solid(width, height, color), height };
}
async function pixel(buf: Buffer, x: number, y: number): Promise<number[]> {
  const { data, info } = await sharp(buf, { limitInputPixels: false }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const i = (y * info.width + x) * info.channels;
  return [data[i]!, data[i + 1]!, data[i + 2]!];
}
const near = (a: number[], b: number[], tol = 12) => a.every((v, i) => Math.abs(v - b[i]!) <= tol);
const hexRgb = (c: string) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));

describe('planPages', () => {
  test.each([
    [[100, 200, 300], null, [[0, 1, 2]]],
    [[100, 200, 300], 350, [[0, 1], [2]]],
    [[100, 900, 100], 500, [[0], [1], [2]]],
  ])('planPages %j max %s', (h, max, pages) => {
    expect(planPages(h, max)).toEqual(pages);
  });
});

describe('compose', () => {
  test('compose stacks shots on white at story width', async () => {
    const files = await compose([await shot('a', 1200, 100, '#ff0000'), await shot('b', 1200, 50, '#0000ff')], 1200, '베르힐', { format: 'png', maxHeight: null });
    expect(files).toHaveLength(1);
    const f = files[0]!;
    expect(f.name).toBe('베르힐.png');
    expect(f.width).toBe(1200);
    expect(f.height).toBe(150);
    const meta = await sharp(f.buffer).metadata();
    expect([meta.format, meta.width, meta.height]).toEqual(['png', 1200, 150]);
    expect(near(await pixel(f.buffer, 0, 0), [255, 0, 0], 2)).toBe(true);
    expect(near(await pixel(f.buffer, 1199, 99), [255, 0, 0], 2)).toBe(true);
    expect(near(await pixel(f.buffer, 0, 100), [0, 0, 255], 2)).toBe(true);
  });

  test('compose leaves white where a shot is narrower than the canvas', async () => {
    const files = await compose([await shot('a', 600, 20, '#000000')], 1200, 'x', { format: 'png', maxHeight: null });
    expect(await pixel(files[0]!.buffer, 100, 5)).toEqual([0, 0, 0]);
    expect(await pixel(files[0]!.buffer, 900, 5)).toEqual([255, 255, 255]);
  });

  test('compose names split files in order', async () => {
    const files = await compose([await shot('a', 1200, 100, '#ff0000'), await shot('b', 1200, 50, '#0000ff')], 1200, '베르힐', { format: 'png', maxHeight: 120 });
    expect(files.map((f) => f.name)).toEqual(['베르힐-1.png', '베르힐-2.png']);
    expect(files.map((f) => f.height)).toEqual([100, 50]);
  });

  test('jpg auto split', async () => {
    const files = await compose([await shot('a', 100, 40000, '#00ff00'), await shot('b', 100, 40000, '#00ff00')], 100, 'long', { format: 'jpg', maxHeight: null });
    expect(files.map((f) => f.name)).toEqual(['long-1.jpg', 'long-2.jpg']);
    const meta = await sharp(files[0]!.buffer).metadata();
    expect([meta.format, meta.width, meta.height]).toEqual(['jpeg', 100, 40000]);
  }, 60_000);

  test('jpg flattens on white and rejects a single shot over 65535', async () => {
    const clear = await sharp({ create: { width: 10, height: 10, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).png().toBuffer();
    const [f] = await compose([{ blockId: 'a', png: clear, height: 10 }], 10, 'c', { format: 'jpg', maxHeight: null, quality: 90 });
    expect(near(await pixel(f!.buffer, 5, 5), [255, 255, 255], 4)).toBe(true);
    await expect(compose([{ blockId: 'a', png: clear, height: 70000 }], 10, 'c', { format: 'jpg', maxHeight: null })).rejects.toThrow(ExportError);
    await expect(compose([{ blockId: 'a', png: clear, height: 70000 }], 10, 'c', { format: 'jpg', maxHeight: null })).rejects.toThrow('PNG');
  });

  test('compose handles a very tall png page', async () => {
    const shots = await Promise.all(Array.from({ length: 3 }, (_, i) => shot(`b${i}`, 1200, 50000, '#336699')));
    const [f] = await compose(shots, 1200, 'tall', { format: 'png', maxHeight: null });
    expect(f!.height).toBe(150000);
    const meta = await sharp(f!.buffer, { limitInputPixels: false }).metadata();
    expect([meta.width, meta.height]).toEqual([1200, 150000]);
  }, 120_000);

  test('compose with no shots throws ExportError', async () => {
    await expect(compose([], 1200, 'x', { format: 'png', maxHeight: null })).rejects.toThrow('내보낼 내용이 없습니다');
  });
});

describe('saveExport', () => {
  const file = (name: string, content: string): ExportFile => ({ name, buffer: Buffer.from(content), width: 1, height: 1 });

  test('saveExport never overwrites a foreign file', async () => {
    const c = await club();
    const out = outputDir(c.roots.activityDir);
    await fs.mkdir(out, { recursive: true });
    await fs.writeFile(path.join(out, '베르힐.png'), 'someone else');
    const store = new StoryStore(c.roots);
    const names = await saveExport([file('베르힐.png', 'mine')], c.roots, store);
    expect(names).toEqual(['베르힐 (2).png']);
    expect(await fs.readFile(path.join(out, '베르힐.png'), 'utf8')).toBe('someone else');
    expect(await fs.readFile(path.join(out, '베르힐 (2).png'), 'utf8')).toBe('mine');
    expect((await store.load()).exports).toEqual(['베르힐 (2).png']);
  });

  test('saveExport skips taken numbers', async () => {
    const c = await club();
    const out = outputDir(c.roots.activityDir);
    await fs.mkdir(out, { recursive: true });
    await fs.writeFile(path.join(out, '베르힐.png'), 'x');
    await fs.writeFile(path.join(out, '베르힐 (2).png'), 'y');
    const names = await saveExport([file('베르힐.png', 'mine')], c.roots, new StoryStore(c.roots));
    expect(names).toEqual(['베르힐 (3).png']);
  });

  test('saveExport overwrites its own previous export', async () => {
    const c = await club();
    const store = new StoryStore(c.roots);
    expect(await saveExport([file('베르힐.png', 'first')], c.roots, store)).toEqual(['베르힐.png']);
    expect(await saveExport([file('베르힐.png', 'second')], c.roots, store)).toEqual(['베르힐.png']);
    const out = outputDir(c.roots.activityDir);
    expect((await fs.readdir(out)).filter((n) => n !== '_도구')).toEqual(['베르힐.png']);
    expect(await fs.readFile(path.join(out, '베르힐.png'), 'utf8')).toBe('second');
    expect((await store.load()).exports).toEqual(['베르힐.png']);
  });

  test('saveExport writes its temp file next to the target (same drive), then leaves nothing behind', async () => {
    const c = await club();
    const store = new StoryStore(c.roots);
    const writes = vi.spyOn(fs, 'writeFile');
    try {
      expect(await saveExport([file('베르힐.png', 'mine')], c.roots, store)).toEqual(['베르힐.png']);
      const tmpWrites = writes.mock.calls.map((call) => String(call[0])).filter((p) => p.endsWith('.tmp') && !p.includes('story'));
      expect(tmpWrites).toHaveLength(1);
      expect(path.dirname(tmpWrites[0]!)).toBe(toolDir(c.roots.activityDir));
      expect(writes.mock.calls.some((call) => String(call[0]).startsWith(userDir()))).toBe(false);
    } finally {
      writes.mockRestore();
    }
    expect((await fs.readdir(toolDir(c.roots.activityDir))).filter((n) => n.endsWith('.tmp'))).toEqual([]);
    expect(await fs.readFile(path.join(outputDir(c.roots.activityDir), '베르힐.png'), 'utf8')).toBe('mine');
  });

  test('saveExport writes several files in order and creates the folder', async () => {
    const c = await club();
    const store = new StoryStore(c.roots);
    const names = await saveExport([file('a-1.png', '1'), file('a-2.png', '2')], c.roots, store);
    expect(names).toEqual(['a-1.png', 'a-2.png']);
    expect((await store.load()).exports).toEqual(['a-1.png', 'a-2.png']);
  });
});

describe('staleExports', () => {
  const file = (name: string, content: string): ExportFile => ({ name, buffer: Buffer.from(content), width: 1, height: 1 });

  test('names the tool\'s own earlier files still in 등록 that this save did not write', async () => {
    const c = await club();
    const store = new StoryStore(c.roots);
    const out = outputDir(c.roots.activityDir);
    // 처음: 한 장
    const first = await saveExport([file('베르힐.png', 'one')], c.roots, store);
    expect(await staleExports(c.roots, store, first)).toEqual([]);
    // 움짤을 넣고 다시: 세 파일, 예전 한 장이 남아 있다
    const second = await saveExport([file('베르힐-1.png', 'a'), file('베르힐-2.gif', 'b'), file('베르힐-3.png', 'c')], c.roots, store);
    expect(second).toEqual(['베르힐-1.png', '베르힐-2.gif', '베르힐-3.png']);
    expect(await staleExports(c.roots, store, second)).toEqual(['베르힐.png']);
    // 움짤을 빼고 다시: 새 한 장 곁에 번호 붙은 세 파일이 남아 있다. 지우지 않는다.
    await fs.writeFile(path.join(out, '남의 파일.png'), 'not ours'); // 도구가 만들지 않은 파일은 말하지 않는다
    const third = await saveExport([file('베르힐.png', 'two')], c.roots, store);
    expect(await staleExports(c.roots, store, third)).toEqual(['베르힐-1.png', '베르힐-2.gif', '베르힐-3.png']);
    expect((await fs.readdir(out)).filter((n) => n !== '_도구').sort()).toEqual(['남의 파일.png', '베르힐-1.png', '베르힐-2.gif', '베르힐-3.png', '베르힐.png']);
    // 사용자가 지운 예전 파일은 더 말하지 않는다
    await fs.rm(path.join(out, '베르힐-2.gif'));
    expect(await staleExports(c.roots, store, third)).toEqual(['베르힐-1.png', '베르힐-3.png']);
  });

  test('a name written this time is not stale, whatever its letter case', async () => {
    const c = await club();
    const store = new StoryStore(c.roots);
    const names = await saveExport([file('Berhill.png', 'one')], c.roots, store);
    expect(await staleExports(c.roots, store, names.map((n) => n.toUpperCase()))).toEqual(process.platform === 'win32' ? [] : ['Berhill.png']);
  });
});

describe('shootBlocks', () => {
  test('shootBlocks renders real photos from a Korean path', async () => {
    const c = await club({ photos: [
      { name: '빨강 사진.jpg', width: 1600, height: 1200, color: '#ff0000' },
      { name: '파랑.png', width: 800, height: 1200, color: '#0000ff' },
    ] });
    const assets = await listAssets(c.roots.activityDir);
    const aspects = ['빨강 사진.jpg', '파랑.png'].map((n) => { const a = assets.find((x) => x.name === n)!; return a.width / a.height; });
    const s = story([
      { id: 'p1', type: 'photos', layout: 'auto', items: [item('i1', '빨강 사진.jpg'), item('i2', '파랑.png')] },
      textBlock('t1'),
    ]);
    const shots = await shootBlocks(s, c.roots);
    expect(shots.map((x) => x.blockId)).toEqual(['p1', 't1']);
    for (const x of shots) {
      const meta = await sharp(x.png).metadata();
      expect(meta.width).toBe(1200);
      expect(meta.height).toBe(x.height);
    }
    expect(shots[0]!.height).toBe(computeLayout(aspects, 'auto', 1200).height + 24);
    expect(near(await pixel(shots[0]!.png, 20, 12 + 20), [255, 0, 0])).toBe(true);
  }, 60_000);

  test('shootBlocks applies EXIF orientation and never enlarges', async () => {
    const c = await club({ photos: [{ name: '세로.jpg', width: 400, height: 200, color: '#00aa00', exifOrientation: 6 }] });
    const s = story([{ id: 'p1', type: 'photos', layout: 'row', items: [item('i1', '세로.jpg')] }]);
    const [x] = await shootBlocks(s, c.roots);
    expect(x!.height).toBeGreaterThan(24);
    expect(near(await pixel(x!.png, 20, 12 + 20), [0, 170, 0])).toBe(true);
  }, 60_000);

  test('long story', async () => {
    const c = await club();
    const blocks = Array.from({ length: 60 }, (_, i) => textBlock(`t${i}`, `문단 ${i}`));
    const s = story(blocks);
    const shots = await shootBlocks(s, c.roots);
    expect(shots).toHaveLength(60);
    expect(shots.map((x) => x.blockId)).toEqual(blocks.map((b) => b.id));
    const files = await compose(shots, s.width, '베르힐', { format: 'png', maxHeight: null });
    expect(files).toHaveLength(1);
    expect(files[0]!.height).toBe(shots.reduce((sum, x) => sum + x.height, 0));
    expect((await sharp(files[0]!.buffer, { limitInputPixels: false }).metadata()).height).toBe(files[0]!.height);
  }, 120_000);

  test('does not append a logo even when club.json has a logo field and logo.png exists', async () => {
    const c = await club();
    await putOldLogo(c);
    const s = story([textBlock('t1')]);
    const shots = await shootBlocks(s, c.roots);
    expect(shots.map((x) => x.blockId)).toEqual(['t1']);
    expect(s.blocks).toHaveLength(1);
  }, 60_000);

  test('a document that already has a logo block exports without a logo image and without error', async () => {
    const c = await club();
    const before = await shootBlocks(story([textBlock('t1'), { id: 'l', type: 'logo' }]), c.roots);
    expect(before.map((x) => x.blockId)).toEqual(['t1']);
    await putOldLogo(c);
    const after = await shootBlocks(story([{ id: 'l', type: 'logo' }, textBlock('t1')]), c.roots);
    expect(after.map((x) => x.blockId)).toEqual(['t1']);
  }, 60_000);

  test('a story photo that points at a duplicate copy is drawn, not shown as missing', async () => {
    const c = await club({ photos: [{ name: 'foo.jpg', width: 1600, height: 1200, color: '#ff0000' }] });
    await fs.copyFile(path.join(c.roots.activityDir, 'foo.jpg'), path.join(c.roots.activityDir, 'foo (1).jpg'));
    expect((await listAssets(c.roots.activityDir)).map((a) => a.ref.path)).toEqual(['foo.jpg']); // 복사본은 목록에서 빠진다
    const s = story([{ id: 'p1', type: 'photos', layout: 'auto', items: [item('i1', 'foo (1).jpg')] }]);
    const [x] = await shootBlocks(s, c.roots);
    expect(x!.height).toBe(computeLayout([4 / 3], 'auto', 1200).height + 24);
    expect(near(await pixel(x!.png, 600, 12 + 450), [255, 0, 0])).toBe(true);
  }, 60_000);

  test('missing photo still exports with placeholder', async () => {
    const c = await club();
    const s = story([{ id: 'p1', type: 'photos', layout: 'auto', items: [item('i1', '없는 사진.jpg')] }]);
    const shots = await shootBlocks(s, c.roots);
    expect(shots).toHaveLength(1);
    expect(shots[0]!.height).toBe(computeLayout([4 / 3], 'auto', 1200).height + 24);
  }, 60_000);

  test('shootStory lists every story photo it could not use, and still shoots every block', async () => {
    const c = await club({ photos: [
      { name: '좋은 사진.jpg', width: 800, height: 600, color: '#00aa00' },
      { name: '잠긴 사진.jpg', width: 800, height: 600, color: '#0000aa' },
    ] });
    await listAssets(c.roots.activityDir); // 목록 정보는 캐시에 둔다: 아래에서 막는 읽기는 내보내기의 원본 읽기뿐이다
    const locked = path.join(c.roots.activityDir, '잠긴 사진.jpg');
    const realRead = fs.readFile;
    const reads = vi.spyOn(fs, 'readFile').mockImplementation((async (p: unknown, ...rest: unknown[]) => {
      if (String(p) === locked) throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' });
      return (realRead as (...a: unknown[]) => Promise<unknown>)(p, ...rest);
    }) as typeof fs.readFile);
    try {
      const s = story([
        { id: 'p1', type: 'photos', layout: 'auto', items: [item('i1', '좋은 사진.jpg'), item('i2', '없는 사진.jpg')] },
        textBlock('t1'),
        { id: 'p2', type: 'photos', layout: 'auto', items: [item('i3', '잠긴 사진.jpg'), item('i4', '없는 사진.jpg')] },
      ]);
      const { shots, missing } = await shootStory(s, c.roots);
      expect(shots.map((x) => x.blockId)).toEqual(['p1', 't1', 'p2']);
      expect(missing).toEqual([{ root: 'activity', path: '없는 사진.jpg' }, { root: 'activity', path: '잠긴 사진.jpg' }]);
      // 원본은 경로가 아니라 버퍼로 sharp에 넘긴다(Windows에서 파일이 잠기지 않도록).
      expect(reads.mock.calls.some((call) => String(call[0]) === path.join(c.roots.activityDir, '좋은 사진.jpg'))).toBe(true);
    } finally {
      reads.mockRestore();
    }
  }, 60_000);

  test('shotBlocks는 움짤과 빈 자리를 뺀다', () => {
    const gif = { id: 'g1', type: 'gif', src: { root: 'activity', path: 'a.gif' }, width: 10, height: 10 } as unknown as Block;
    const blank: Block = { id: 'b1', type: 'blank', want: 'photos', layout: 'row', hint: '' };
    const blankSeq: Block = { id: 'b2', type: 'blank', want: 'sequence', hint: '' };
    const blocks = [textBlock('t1'), gif, blank, blankSeq, { id: 'p1', type: 'photos', layout: 'auto', items: [item('i1', 'a.jpg')] } as Block];
    expect(shotBlocks(blocks).map((b) => b.id)).toEqual(['t1', 'p1']);
  });

  test('빈 자리는 찍지 않고 짝도 어긋나지 않는다: 두 사진 묶음 사이의 빈 자리', async () => {
    const c = await club({ photos: [{ name: 'a.jpg', width: 400, height: 300, color: '#ff0000' }] });
    const s = story([
      { id: 'p1', type: 'photos', layout: 'auto', items: [item('i1', 'a.jpg')] },
      { id: 'b1', type: 'blank', want: 'photos', layout: 'row', hint: '나중에' },
      { id: 'b2', type: 'blank', want: 'sequence', hint: '' },
      { id: 'p2', type: 'photos', layout: 'auto', items: [item('i2', 'a.jpg')] },
    ]);
    const { shots, missing, parts } = await shootStory(s, c.roots);
    expect(shots.map((x) => x.blockId)).toEqual(['p1', 'p2']);
    expect(missing).toEqual([]);
    expect(parts).toHaveLength(1);
    expect(parts[0]!.kind === 'image' && parts[0]!.shots.map((x) => x.blockId)).toEqual(['p1', 'p2']);
    const noBlanks = await shootStory(story([s.blocks[0]!, s.blocks[3]!]), c.roots);
    expect(shots.map((x) => x.height)).toEqual(noBlanks.shots.map((x) => x.height)); // 점선 칸이 높이에도 남지 않는다
    const files = await composeParts(parts, 1200, 'x', { format: 'png', maxHeight: null });
    expect(files).toHaveLength(1);
  }, 60_000);

  test('shootStory reports nothing missing when every photo is there', async () => {
    const c = await club({ photos: [{ name: 'a.jpg', width: 400, height: 300, color: '#ff0000' }] });
    const { shots, missing } = await shootStory(story([{ id: 'p1', type: 'photos', layout: 'auto', items: [item('i1', 'a.jpg')] }]), c.roots);
    expect(shots).toHaveLength(1);
    expect(missing).toEqual([]);
    expect(EXPORT_TIMEOUT_MS).toBe(5 * 60 * 1000);
  }, 60_000);

  test('60 photo blocks from real photo files', async () => {
    const colors = ['#C0392B', '#2471A3', '#229954', '#D4AC0D', '#7D3C98', '#E67E22'];
    const photos = Array.from({ length: 60 }, (_, i) => ({
      name: `사진 ${String(i).padStart(2, '0')}.jpg`, width: 1600, height: 1200, color: colors[i % colors.length]!,
      takenAt: new Date(2026, 4, 24, 8, i, 0),
    }));
    const c = await club({ photos });
    const blocks: Block[] = photos.map((p, i) => ({ id: `p${i}`, type: 'photos', layout: 'auto', items: [item(`i${i}`, p.name)] }));
    const started = Date.now();
    const { shots, missing } = await shootStory(story(blocks), c.roots);
    expect(missing).toEqual([]);
    expect(shots.map((x) => x.blockId)).toEqual(blocks.map((b) => b.id));
    const one = computeLayout([4 / 3], 'auto', 1200).height + 24;
    expect(shots.every((x) => x.height === one)).toBe(true);
    for (const i of [0, 31, 59]) expect(near(await pixel(shots[i]!.png, 600, 12 + 450), hexRgb(photos[i]!.color))).toBe(true);
    const files = await compose(shots, 1200, '긴 사진', { format: 'jpg', maxHeight: null });
    expect(files.reduce((n, f) => n + f.height, 0)).toBe(60 * one);
    expect(Date.now() - started).toBeLessThan(EXPORT_TIMEOUT_MS);
  }, 300_000);

  test('export: a sequence block is shot at layout height + 24, and a missing cut is reported', async () => {
    const c = await club({ photos: [{ name: '사진 하나.jpg', width: 800, height: 600, color: '#888888' }] });
    const dir = cutsDir(c.roots.activityDir);
    await fs.mkdir(dir, { recursive: true });
    const colors = ['#C0392B', '#2471A3', '#229954', '#D4AC0D', '#7D3C98'];
    const names = colors.map((_, i) => `스윙 영상-abc123-f${String(i * 12).padStart(5, '0')}.jpg`);
    const rel = (n: string) => `등록/_도구/컷/${n}`;
    // 세로 컷 다섯 개 가운데 넷째(인덱스 3)는 파일이 없다
    for (const [i, n] of names.entries()) {
      if (i === 3) continue;
      await fs.writeFile(path.join(dir, n), await sharp({ create: { width: 180, height: 320, channels: 3, background: colors[i]! } }).jpeg({ quality: 95 }).toBuffer());
    }
    const seq: Block = {
      id: 's1', type: 'sequence', video: { root: 'activity', path: '스윙 영상.mp4' },
      cuts: names.map((n, i) => ({ id: `c${i}`, src: { root: 'activity', path: rel(n) }, t: (i * 12) / 30 })),
    };
    const s = story([textBlock('t1'), seq, { id: 'p1', type: 'photos', layout: 'auto', items: [item('i1', '없는 사진.jpg')] }]);
    const { shots, missing } = await shootStory(s, c.roots);
    expect(shots.map((x) => x.blockId)).toEqual(['t1', 's1', 'p1']);
    expect(missing).toEqual([{ root: 'activity', path: rel(names[3]!) }, { root: 'activity', path: '없는 사진.jpg' }]);

    const layout = computeLayout([180 / 320, 180 / 320, 180 / 320, 4 / 3, 180 / 320], 'row', 1200);
    const x = shots[1]!;
    const meta = await sharp(x.png).metadata();
    expect([meta.width, meta.height]).toEqual([1200, layout.height + 24]);
    expect(x.height).toBe(layout.height + 24);
    expect(layout.rects.at(-1)!.x + layout.rects.at(-1)!.w).toBe(1200);
    for (const [i, r] of layout.rects.entries()) {
      const top = 12 + 2;
      const bottom = 12 + r.h - 3;
      const want = i === 3 ? [0xEE, 0xEE, 0xEE] : hexRgb(colors[i]!);
      // 각 컷은 제 칸을 가장자리까지 채운다: 틈도, 둥근 모서리도 없다
      for (const [px, py] of [[r.x + 1, top], [r.x + r.w - 2, top], [r.x + 1, bottom], [r.x + r.w - 2, bottom], [r.x + Math.floor(r.w / 2), 12 + Math.floor(r.h / 2)]] as const) {
        if (i === 3 && py !== top) continue; // 빈 자리의 가운데·아래에는 글자가 있다
        expect(near(await pixel(x.png, px, py), want), `cut ${i} at ${px},${py}`).toBe(true);
      }
    }
    // 블록 위아래 여백은 흰색이다
    expect(near(await pixel(x.png, 600, 5), [255, 255, 255], 2)).toBe(true);
    expect(near(await pixel(x.png, 600, layout.height + 18), [255, 255, 255], 2)).toBe(true);
  }, 60_000);

  test('shootBlocks with no blocks returns no shots and compose rejects', async () => {
    const c = await club();
    const shots = await shootBlocks(story([]), c.roots);
    expect(shots).toEqual([]);
    await expect(compose(shots, 1200, 'x', { format: 'png', maxHeight: null })).rejects.toThrow('내보낼 내용이 없습니다');
  }, 60_000);
});

describe('export with gif blocks', () => {
  const sha1 = (b: Buffer) => crypto.createHash('sha1').update(b).digest('hex');
  const PNG: ExportOptions = { format: 'png', maxHeight: null };
  const photosBlock = (id: string, file: string): Block => ({ id, type: 'photos', layout: 'auto', items: [item(`${id}-i`, file)] });
  const gifRef = (name: string): AssetRef => ({ root: 'activity', path: `등록/_도구/움짤/${name}` });
  const gifBlock = (id: string, name: string, width = 360, height = 640): GifBlock => ({
    id, type: 'gif', video: { root: 'activity', path: '영상/스윙 1.mp4' }, from: 20, to: 49, speed: 1, src: gifRef(name), width, height, bytes: 1,
  });
  /** 움짤 폴더에 GIF 하나를 쓰고 그 바이트를 돌려준다. */
  async function putGif(c: Club, name: string, color = '#22aa44', width = 36, height = 64): Promise<Buffer> {
    const data = await sharp({ create: { width, height, channels: 3, background: color } }).gif().toBuffer();
    await fs.mkdir(gifsDir(c.roots.activityDir), { recursive: true });
    await fs.writeFile(path.join(gifsDir(c.roots.activityDir), name), data);
    return data;
  }
  const kinds = (parts: Awaited<ReturnType<typeof shootStory>>['parts']) =>
    parts.map((p) => (p.kind === 'gif' ? `gif:${p.blockId}` : `image:${p.shots.map((x) => x.blockId).join(',')}`));
  const names = (files: ExportFile[]) => files.map((f) => f.name);

  test('without gif blocks the export is byte-identical to before', async () => {
    const c = await club({ photos: [
      { name: '빨강 사진.jpg', width: 1600, height: 1200, color: '#ff0000' },
      { name: '파랑.png', width: 800, height: 1200, color: '#0000ff' },
    ] });
    await putOldLogo(c);
    const dir = cutsDir(c.roots.activityDir);
    await fs.mkdir(dir, { recursive: true });
    const cuts = ['#C0392B', '#2471A3', '#229954', '#D4AC0D'].map((col, i) => ({ col, n: `스윙-abc123-f0000${i}.jpg` }));
    for (const { col, n } of cuts) await fs.writeFile(path.join(dir, n), await sharp({ create: { width: 180, height: 320, channels: 3, background: col } }).jpeg().toBuffer());
    const s = story([
      textBlock('t1', '안녕하세요 베르힐'),
      { id: 'p1', type: 'photos', layout: 'auto', items: [item('i1', '빨강 사진.jpg'), item('i2', '파랑.png')], title: { text: '제목', color: 'auto', size: 34 } },
      { id: 's1', type: 'sequence', video: { root: 'activity', path: 'v.mp4' }, cuts: cuts.map(({ n }, i) => ({ id: `c${i}`, src: { root: 'activity', path: `등록/_도구/컷/${n}` }, t: i })) },
      textBlock('t2', '끝'),
    ]);
    const { shots, missing, parts } = await shootStory(s, c.roots);
    expect(missing).toEqual([]);
    expect(shots.map((x) => x.blockId)).toEqual(['t1', 'p1', 's1', 't2']);
    // 움짤이 없으면 나눌 곳이 없다: 블록 사진 전부가 한 묶음이다
    expect(parts).toEqual([{ kind: 'image', shots }]);
    // 기대값은 바뀌지 않은 이어 붙이기(compose)로 만든다: 파일 수, 이름, 내용이 같다
    for (const opts of [PNG, { format: 'png', maxHeight: 900 }, { format: 'jpg', maxHeight: null }, { format: 'jpg', maxHeight: 700, quality: 80 }] as ExportOptions[]) {
      const before = await compose(shots, s.width, '베르힐', opts);
      const after = await composeParts(parts, s.width, '베르힐', opts);
      expect(after.map((f) => [f.name, sha1(f.buffer), f.width, f.height]), JSON.stringify(opts))
        .toEqual(before.map((f) => [f.name, sha1(f.buffer), f.width, f.height]));
    }
    expect(names(await composeParts(parts, s.width, '베르힐', PNG))).toEqual(['베르힐.png']);
    expect(names(await composeParts(parts, s.width, '베르힐', { format: 'png', maxHeight: 900 }))).toEqual(['베르힐-1.png', '베르힐-2.png']);
  }, 60_000);

  test('a gif in the middle gives image, gif, image with numbered names', async () => {
    const c = await club();
    const gif = await putGif(c, '스윙 1-abc123-f00020-00049-x1.gif');
    const s = story([textBlock('t1', '위 글'), gifBlock('g1', '스윙 1-abc123-f00020-00049-x1.gif'), textBlock('t2', '아래 글')]);
    const { shots, missing, parts } = await shootStory(s, c.roots);
    expect(missing).toEqual([]);
    expect(shots.map((x) => x.blockId)).toEqual(['t1', 't2']); // 움짤 블록 자체는 찍지 않는다
    expect(kinds(parts)).toEqual(['image:t1', 'gif:g1', 'image:t2']);
    const files = await composeParts(parts, s.width, '베르힐', PNG);
    expect(names(files)).toEqual(['베르힐-1.png', '베르힐-2.gif', '베르힐-3.png']);
    expect(sha1(files[1]!.buffer)).toBe(sha1(gif)); // 다시 만들지 않고 그대로 복사한다
    expect(files[1]!.buffer.equals(gif)).toBe(true);
    expect([files[1]!.width, files[1]!.height]).toEqual([360, 640]);
    expect((await sharp(files[0]!.buffer).metadata()).format).toBe('png');
    const jpg = await composeParts(parts, s.width, '베르힐', { format: 'jpg', maxHeight: null });
    expect(names(jpg)).toEqual(['베르힐-1.jpg', '베르힐-2.gif', '베르힐-3.jpg']);
    expect(jpg[1]!.buffer.equals(gif)).toBe(true);
  }, 60_000);

  test('the images above and below contain exactly their own blocks', async () => {
    const c = await club({ photos: [
      { name: '빨강.jpg', width: 800, height: 600, color: '#ff0000' },
      { name: '파랑.jpg', width: 800, height: 600, color: '#0000ff' },
    ] });
    await putGif(c, 'a.gif');
    const s = story([photosBlock('p1', '빨강.jpg'), textBlock('t1', '위 글'), gifBlock('g1', 'a.gif'), photosBlock('p2', '파랑.jpg')]);
    const { shots, parts } = await shootStory(s, c.roots);
    const h = Object.fromEntries(shots.map((x) => [x.blockId, x.height]));
    expect(kinds(parts)).toEqual(['image:p1,t1', 'gif:g1', 'image:p2']);
    const [above, , below] = await composeParts(parts, s.width, '베르힐', PNG);
    expect([above!.width, above!.height]).toEqual([1200, h.p1! + h.t1!]);
    expect([below!.width, below!.height]).toEqual([1200, h.p2!]);
    for (const f of [above!, below!]) {
      const meta = await sharp(f.buffer).metadata();
      expect([meta.width, meta.height]).toEqual([f.width, f.height]);
    }
    // 위 이미지: 빨간 사진, 그 아래 글(흰 바탕). 아래 이미지: 파란 사진뿐
    expect(near(await pixel(above!.buffer, 600, 12 + 100), [255, 0, 0])).toBe(true);
    expect(near(await pixel(above!.buffer, 1190, h.p1! + 5), [255, 255, 255], 2)).toBe(true);
    expect(near(await pixel(below!.buffer, 600, 12 + 100), [0, 0, 255])).toBe(true);
    expect(near(await pixel(below!.buffer, 600, h.p2! - 13), [0, 0, 255])).toBe(true);
  }, 60_000);

  test('a gif at the top, at the bottom, and two gifs in a row make no empty image', async () => {
    const c = await club();
    for (const n of ['a.gif', 'b.gif', 'c.gif']) await putGif(c, n);
    const s = story([gifBlock('g1', 'a.gif'), textBlock('t1'), gifBlock('g2', 'b.gif'), gifBlock('g3', 'c.gif')]);
    const { parts } = await shootStory(s, c.roots);
    expect(kinds(parts)).toEqual(['gif:g1', 'image:t1', 'gif:g2', 'gif:g3']);
    const files = await composeParts(parts, s.width, '베르힐', PNG);
    expect(names(files)).toEqual(['베르힐-1.gif', '베르힐-2.png', '베르힐-3.gif', '베르힐-4.gif']);
    expect(files.every((f) => f.height > 0 && f.buffer.length > 0)).toBe(true);
    const twoText = await shootStory(story([textBlock('t1'), gifBlock('g1', 'a.gif'), gifBlock('g2', 'b.gif'), textBlock('t2')]), c.roots);
    expect(kinds(twoText.parts)).toEqual(['image:t1', 'gif:g1', 'gif:g2', 'image:t2']);
  }, 60_000);

  test('no logo is added after the last image or after a trailing gif, even with an old logo file', async () => {
    const c = await club();
    await putOldLogo(c);
    await putGif(c, 'a.gif');
    const middle = await shootStory(story([textBlock('t1'), gifBlock('g1', 'a.gif'), textBlock('t2')]), c.roots);
    expect(kinds(middle.parts)).toEqual(['image:t1', 'gif:g1', 'image:t2']);
    const trailing = await shootStory(story([textBlock('t1'), gifBlock('g1', 'a.gif')]), c.roots);
    expect(kinds(trailing.parts)).toEqual(['image:t1', 'gif:g1']);
    const files = await composeParts(trailing.parts, 1200, '베르힐', PNG);
    expect(names(files)).toEqual(['베르힐-1.png', '베르힐-2.gif']);
    // 옛 문서의 로고 블록은 그림 없이 지나간다
    const own = await shootStory(story([gifBlock('g1', 'a.gif'), textBlock('t1'), { id: 'l', type: 'logo' }]), c.roots);
    expect(kinds(own.parts)).toEqual(['gif:g1', 'image:t1']);
  }, 60_000);

  test('a height limit splits inside a run and numbering continues across files', async () => {
    const c = await club({ photos: [{ name: 'a.jpg', width: 800, height: 600, color: '#ff0000' }] });
    await putGif(c, 'a.gif');
    const s = story([photosBlock('p1', 'a.jpg'), photosBlock('p2', 'a.jpg'), gifBlock('g1', 'a.gif'), photosBlock('p3', 'a.jpg'), photosBlock('p4', 'a.jpg'), textBlock('t1')]);
    const { shots, parts } = await shootStory(s, c.roots);
    const one = shots[0]!.height;
    const limit = one + 10; // 사진 묶음 하나만 들어간다
    const files = await composeParts(parts, s.width, '베르힐', { format: 'png', maxHeight: limit });
    expect(names(files)).toEqual(['베르힐-1.png', '베르힐-2.png', '베르힐-3.gif', '베르힐-4.png', '베르힐-5.png', '베르힐-6.png']);
    expect(files.map((f) => f.height)).toEqual([one, one, 640, one, one, shots.at(-1)!.height]);
    // 각 묶음 안의 나눔은 지금의 planPages 그대로다
    expect(planPages([one, one], limit)).toEqual([[0], [1]]);
    const jpg = await composeParts(parts, s.width, '베르힐', { format: 'jpg', maxHeight: 2 * one });
    expect(names(jpg)).toEqual(['베르힐-1.jpg', '베르힐-2.gif', '베르힐-3.jpg', '베르힐-4.jpg']);
  }, 60_000);

  test('a missing gif file is reported in missing and the rest is still written', async () => {
    const c = await club();
    const present = await putGif(c, 'b.gif');
    await fs.writeFile(path.join(gifsDir(c.roots.activityDir), 'not really.gif'), 'not a gif');
    const s = story([
      { id: 'p1', type: 'photos', layout: 'auto', items: [item('i1', '없는 사진.jpg')] },
      gifBlock('g1', '지워진 움짤.gif'),
      textBlock('t1'),
      gifBlock('g2', 'b.gif'),
      gifBlock('g3', 'not really.gif'),
      textBlock('t2'),
    ]);
    const { missing, parts } = await shootStory(s, c.roots);
    expect(missing).toEqual([
      { root: 'activity', path: '없는 사진.jpg' },
      gifRef('지워진 움짤.gif'),
      gifRef('not really.gif'),
    ]);
    // 빠진 움짤의 자리는 그대로 끊는 자리다: 위아래 이미지가 하나로 붙지 않는다
    expect(kinds(parts)).toEqual(['image:p1', 'image:t1', 'gif:g2', 'image:t2']);
    const files = await composeParts(parts, s.width, '베르힐', PNG);
    expect(names(files)).toEqual(['베르힐-1.png', '베르힐-2.png', '베르힐-3.gif', '베르힐-4.png']);
    expect(files[2]!.buffer.equals(present)).toBe(true);
    // 움짤만 있고 그 파일이 없으면 내보낼 것이 없다
    const { parts: none } = await shootStory(story([gifBlock('g1', '지워진 움짤.gif')]), c.roots);
    expect(none).toEqual([]);
    await expect(composeParts(none, 1200, 'x', PNG)).rejects.toThrow('내보낼 내용이 없습니다');
  }, 60_000);

  test('exported gif names are recorded as made by the tool', async () => {
    const c = await club();
    const gif = await putGif(c, 'a.gif');
    const store = new StoryStore(c.roots);
    const s = story([textBlock('t1'), gifBlock('g1', 'a.gif'), textBlock('t2')]);
    const files = await composeParts((await shootStory(s, c.roots)).parts, s.width, '베르힐', PNG);
    const out = outputDir(c.roots.activityDir);
    await fs.mkdir(out, { recursive: true });
    await fs.writeFile(path.join(out, '베르힐-2.gif'), 'someone else'); // 도구가 만들지 않은 같은 이름
    const first = await saveExport(files, c.roots, store);
    expect(first).toEqual(['베르힐-1.png', '베르힐-2 (2).gif', '베르힐-3.png']);
    expect(await fs.readFile(path.join(out, '베르힐-2.gif'), 'utf8')).toBe('someone else');
    expect((await fs.readFile(path.join(out, '베르힐-2 (2).gif'))).equals(gif)).toBe(true);
    expect((await store.load()).exports).toEqual(first);
    // 다음 저장은 기록에 있는 자기 파일만 덮어쓴다
    expect(await saveExport(files, c.roots, store)).toEqual(first);
    expect((await fs.readdir(out)).filter((n) => n !== '_도구').sort()).toEqual([...first, '베르힐-2.gif'].sort());
    // 기록된 GIF는 자료 목록에 사진으로 다시 나오지 않는다(목록의 움짤은 움짤 폴더의 그 파일 하나뿐이다)
    expect((await listAssets(c.roots.activityDir)).map((a) => [a.kind, a.name])).toEqual([['gif', 'a.gif']]);
  }, 60_000);
});

describe('imageLimits', () => {
  const info = (path: string, width: number, height: number): AssetInfo => ({
    ref: { root: 'activity', path }, aliases: [], kind: 'photo', name: path, bytes: 1, width, height, takenAt: null, topLuma: 0.5,
  });
  const assetsOf = (...list: AssetInfo[]) => new Map(list.map((a) => [assetKey(a.ref), a]));
  const wide = assetsOf(info('w.jpg', 3000, 2000)); // 비율 1.5

  test('a story with no box, zoom or turn has no entry: every photo stays at 2400', () => {
    for (const sample of SAMPLES.filter((x) => x.name.startsWith('layout-'))) {
      expect(imageLimits(sample.story, sample.ctx.assets).size).toBe(0);
    }
  });

  test('a wide photo in a tall box needs the cover size (설계 8.6의 예)', () => {
    const withItem = (extra: object) => storyOf(bundle('b', [photoItem('w', { box: B(0, 0, 300, 1200), ...extra })]));
    expect(imageLimits(withItem({}), wide).get(assetKey({ root: 'activity', path: 'w.jpg' }))).toBe(3600);
    expect(imageLimits(withItem({ zoom: 2 }), wide).get(assetKey({ root: 'activity', path: 'w.jpg' }))).toBe(7200);
  });

  test('a zoomed photo in a template bundle', () => {
    const s = storyOf(bundle('b', [photoItem('w', { zoom: 3 })], 'row'));
    expect(imageLimits(s, wide).get(assetKey({ root: 'activity', path: 'w.jpg' }))).toBe(7200);
  });

  test('a turned photo uses the turned aspect', () => {
    const s = storyOf(bundle('b', [photoItem('w', { box: B(0, 0, 300, 1200), turn: 90 })]));
    // 돌린 비율 2/3: 칸 300×1200 → 덮는 그림 max(300, 800)×max(1200, 450) = 800×1200
    expect(imageLimits(s, wide).get(assetKey({ root: 'activity', path: 'w.jpg' }))).toBe(2400);
  });

  test('the same photo used twice takes the larger limit, and never less than 2400', () => {
    const src = { root: 'activity' as const, path: 'w.jpg' };
    const key = assetKey(src);
    const twice = storyOf(
      bundle('b1', [photoItem('w1', { src, zoom: 2 })], 'row'),
      bundle('b2', [photoItem('w2', { src, zoom: 3 })], 'row'),
    );
    expect(imageLimits(twice, wide).get(key)).toBe(7200);
    // 작은 칸: 덮는 그림은 300×200 → 2 × 300 = 600이 나오지만 한도는 2400 아래로 내려가지 않는다
    const small = storyOf(bundle('b', [photoItem('w', { src, box: B(0, 0, 300, 200), turn: 180 })]));
    expect(imageLimits(small, wide).get(key)).toBe(2400);
  });
});

test('a wide photo in a 300×1200 box is exported with its stripes alive', async () => {
  const c = await club();
  const W = 3600;
  const H = 2400;
  const raw = Buffer.alloc(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) raw[y * W + x] = x % 2 === 0 ? 0 : 255;
  await sharp(raw, { raw: { width: W, height: H, channels: 1 } }).png().toFile(path.join(c.roots.activityDir, 'stripes.png'));
  const s = storyOf(bundle('b', [photoItem('s', { src: { root: 'activity', path: 'stripes.png' }, box: B(0, 0, 300, 1200), zoom: 2 })]));
  const [x] = await shootBlocks(s, c.roots);
  const { data, info } = await sharp(x!.png).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  let min = 255;
  let max = 0;
  for (let px = 0; px < 300; px++) {
    const v = data[((12 + 600) * info.width + px) * info.channels]!;
    min = Math.min(min, v);
    max = Math.max(max, v);
  }
  expect(min).toBeLessThan(64);
  expect(max).toBeGreaterThan(192);
}, 120_000);

describe('imageLimits on decorated photos', () => {
  const info = (path: string, width: number, height: number): AssetInfo => ({
    ref: { root: 'activity', path }, aliases: [], kind: 'photo', name: path, bytes: 1, width, height, takenAt: null, topLuma: 0.5,
  });
  const wide = new Map([[assetKey({ root: 'activity', path: 'w.jpg' }), info('w.jpg', 3000, 2000)]]);
  const key = assetKey({ root: 'activity', path: 'w.jpg' });

  test('imageLimits measures a face card by its circle', () => {
    // 칸 300×384: 동그라미 300×300(이름 자리 84). 비율 1.5인 사진이 300×300을 덮으면 450×300, zoom 4 → 1800×1200
    const s = storyOf(bundle('b', [photoItem('w', { box: B(0, 0, 300, 384), zoom: 4 })], 'circles'));
    expect(imageLimits(s, wide).get(key)).toBe(2 * 1800);
    // 칸 전체(300×384)로 쟀다면 덮는 그림은 576×384 → 4배 2304 → 4608이 나온다
  });

  test('imageLimits measures a framed photo by its inner area', () => {
    // 직접 놓은 inset의 둘째 사진: 칸 400×300 → 안쪽 372×272, 덮는 그림 408×272, zoom 4 → 1632×1088
    const s = storyOf(bundle('b', [photoItem('base', { box: B(0, 0, 1200, 800) }), photoItem('w', { box: B(100, 100, 400, 300), zoom: 4 })], 'inset'));
    expect(imageLimits(s, wide).get(key)).toBe(2 * 1632);
  });
});
