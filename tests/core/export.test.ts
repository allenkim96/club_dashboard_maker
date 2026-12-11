import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { saveLogo, writeClub } from '../../src/core/config';
import {
  compose, EXPORT_TIMEOUT_MS, ExportError, planPages, saveExport, shootBlocks, shootStory, type ExportFile, type Shot,
} from '../../src/core/export';
import { computeLayout } from '../../src/core/layout';
import { listAssets } from '../../src/core/library';
import { cutsDir, outputDir, toolDir, userDir } from '../../src/core/paths';
import { StoryStore } from '../../src/core/store';
import type { Block, PhotoItem, Story } from '../../src/core/types';
import { makeClub } from '../helpers/fixtures';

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

  test('appends club logo when story has none', async () => {
    const c = await club();
    await writeClub(c.roots.clubRoot, { members: [], logo: null });
    await saveLogo(c.roots.clubRoot, await solid(200, 100, '#ff8800'));
    const s = story([textBlock('t1')]);
    const shots = await shootBlocks(s, c.roots);
    expect(shots.map((x) => x.blockId)).toEqual(['t1', 'logo']);
    const logo = shots[1]!;
    expect(logo.height).toBeGreaterThanOrEqual(100);
    expect(near(await pixel(logo.png, 600, Math.floor(logo.height / 2)), [255, 136, 0])).toBe(true);
    expect(s.blocks).toHaveLength(1);
  }, 60_000);

  test('does not append a second logo when the story has one, and skips it when the club has none', async () => {
    const c = await club();
    const noLogo = await shootBlocks(story([textBlock('t1'), { id: 'l', type: 'logo' }]), c.roots);
    expect(noLogo.map((x) => x.blockId)).toEqual(['t1']);
    await saveLogo(c.roots.clubRoot, await solid(200, 100, '#ff8800'));
    const withLogo = await shootBlocks(story([{ id: 'l', type: 'logo' }, textBlock('t1')]), c.roots);
    expect(withLogo.map((x) => x.blockId)).toEqual(['l', 't1']);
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
