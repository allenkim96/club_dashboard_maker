import fs from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { RefusedError } from '../../src/core/errors';
import { workFilesDir, type Roots } from '../../src/core/paths';
import { StoryStore, StoryVersionError } from '../../src/core/store';
import { emptyStory, type PhotosBlock, type Story } from '../../src/core/types';
import {
  checkWorkFile, listWorkFiles, parseWorkFile, readWorkFileByName, WORK_CONTENT_LIMIT, workFileName, writeWorkFile,
} from '../../src/core/workfiles';
import { makeClub } from '../helpers/fixtures';

let roots: Roots;
let cleanup: () => Promise<void>;
let clock: number;
let store: StoryStore;
const now = () => new Date(clock);

beforeEach(async () => {
  ({ roots, cleanup } = await makeClub({ photos: [{ name: '빨강.jpg', width: 40, height: 30, color: '#ff0000' }] }));
  clock = new Date(2026, 11, 12, 14, 20, 0).getTime();
  store = new StoryStore(roots, { now });
});
afterEach(async () => { await cleanup(); });

const activity = () => path.basename(roots.activityDir);
const file = (s: Partial<Record<string, unknown>> = {}) => JSON.stringify({
  kind: 'club-post-maker/work', version: 1, savedAt: '2026-12-12T05:20:00.000Z', activity: activity(), story: emptyStory('t'), ...s,
});

test.each([
  ['1차 정리', '1차 정리'],
  ['a\\b/c:d*e?f"g<h>i|j', 'a_b_c_d_e_f_g_h_i_j'],
  ['  끝에 점과 공백. . ', '끝에 점과 공백'],
  ['CON', 'CON_'],
  ['nul', 'nul_'],
  ['com1', 'com1_'],
  ['LPT9.이름', 'LPT9_.이름'],
  ['CONSOLE', 'CONSOLE'],
  ['../../밖으로', '.._.._밖으로'],
  ['..\\..\\밖으로', '.._.._밖으로'],
  ['이미 붙임.cpm.json', '이미 붙임'],
  ['탭\t과 줄\n바꿈', '탭_과 줄_바꿈'],
])('work file name %j → %j', (raw, want) => {
  expect(workFileName(raw)).toBe(want);
});

test('very long names are cut to 100 characters without breaking a character', () => {
  const name = workFileName('가'.repeat(99) + '😀😀');
  expect([...name]).toHaveLength(100);
  expect(name.endsWith('😀')).toBe(true);
  expect(workFileName('a'.repeat(99) + ' ' + 'b'.repeat(50))).toBe('a'.repeat(99));
});

test.each(['', '   ', '.', '..', '...', ' . . ', '.cpm.json'])('empty name %j is 400', (raw) => {
  expect(() => workFileName(raw)).toThrow(RefusedError);
  try { workFileName(raw); } catch (e) { expect(e).toMatchObject({ status: 400, message: '작업 파일 이름을 적어 주세요' }); }
});

test('the written file is always directly inside the work-file folder', async () => {
  for (const raw of ['../../밖', '..\\밖', 'C:\\Windows\\x', '/etc/passwd', 'CON', 'a/../../b']) {
    const p = await writeWorkFile(roots, store, raw, true, now);
    expect(path.dirname(p)).toBe(workFilesDir(roots.activityDir));
    expect(p.endsWith('.cpm.json')).toBe(true);
  }
  expect((await fs.readdir(path.join(roots.activityDir, '등록'))).sort()).toEqual(['_도구', '작업 파일']);
});

test('parse: broken JSON, not a work file, newer tool, bad story', () => {
  const refuse = (text: string, status: number, message: string) => {
    expect(() => parseWorkFile(text, roots)).toThrow(message);
    try { parseWorkFile(text, roots); } catch (e) { expect(e).toMatchObject({ status }); }
  };
  refuse('{ "kind": ', 400, '파일이 깨져서 읽을 수 없습니다');
  refuse('', 400, '파일이 깨져서 읽을 수 없습니다');
  refuse('[]', 400, '작업 파일이 아닙니다');
  refuse('null', 400, '작업 파일이 아닙니다');
  refuse(JSON.stringify(emptyStory('t')), 400, '작업 파일이 아닙니다');
  refuse(file({ kind: 'something/else' }), 400, '작업 파일이 아닙니다');
  refuse(file({ story: { ...emptyStory('t'), blocks: [{ id: 'x', type: 'text' }] } }), 400, '파일이 깨져서 읽을 수 없습니다');
  refuse(file({ story: { ...emptyStory('t'), width: 1e300 } }), 400, '파일이 깨져서 읽을 수 없습니다');
  refuse(file({ savedAt: 5 }), 400, '파일이 깨져서 읽을 수 없습니다');
  refuse(file({ version: 'x' }), 400, '파일이 깨져서 읽을 수 없습니다');
  expect(() => parseWorkFile(file({ version: 2 }), roots)).toThrow(StoryVersionError);
  expect(() => parseWorkFile(file({ story: { ...emptyStory('t'), version: 5 } }), roots)).toThrow(StoryVersionError);
  expect(() => parseWorkFile(file({ story: { ...emptyStory('t'), blocks: [{ id: 'v', type: 'video' }] } }), roots)).toThrow(StoryVersionError);
  const tooBig = file({ pad: 'x'.repeat(WORK_CONTENT_LIMIT) });
  expect(() => parseWorkFile(tooBig, roots)).toThrow(RefusedError);
  expect(WORK_CONTENT_LIMIT).toBe(5 * 1024 * 1024);
});

test('parse: a leading BOM is ignored, by content and by name', async () => {
  expect(parseWorkFile(`\uFEFF${file()}`, roots).activity).toBe(activity());
  const dir = workFilesDir(roots.activityDir);
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, '메모장.cpm.json'), `\uFEFF${file()}`, 'utf8');
  expect(parseWorkFile(await readWorkFileByName(roots, '메모장'), roots).activity).toBe(activity());
  expect((await listWorkFiles(roots)).files.map((f) => f.name)).toEqual(['메모장']);
  await expect(writeWorkFile(roots, store, '메모장', true, now)).resolves.toBe(path.join(dir, '메모장.cpm.json'));
});

const photosBlock = (id: string, items: { id: string; labels?: unknown[]; focus?: { x: number; y: number }; title?: unknown }[], extra: Record<string, unknown> = {}) => ({
  id, type: 'photos', layout: 'auto', ...extra,
  items: items.map((it) => ({ src: { root: 'activity', path: '빨강.jpg' }, focus: { x: 0.5, y: 0.5 }, labels: [], ...it })),
});
const label = (id: string, over: Record<string, unknown> = {}) => ({ id, text: 'a', x: 0.5, y: 0.5, rotate: 0, color: '#fff', size: 34, ...over });
const withBlocks = (blocks: unknown[]) => file({ story: { ...emptyStory('t'), blocks } });

test('parse: duplicate block, item or label ids are refused as broken', () => {
  const cases = [
    [photosBlock('p', [{ id: 'i' }]), { id: 'p', type: 'text', paragraphs: ['a'] }],
    [photosBlock('p', [{ id: 'i' }, { id: 'i' }])],
    [photosBlock('p', [{ id: 'i' }]), photosBlock('q', [{ id: 'i' }])],
    [photosBlock('p', [{ id: 'i', labels: [label('l'), label('l')] }])],
    [photosBlock('p', [{ id: 'i', labels: [label('l')] }, { id: 'j', labels: [label('l')] }])],
    [{ id: 's', type: 'sequence', video: { root: 'activity', path: 'v.mp4' }, cuts: [1, 2, 3, 3].map((k) => ({ id: `c${k}`, src: { root: 'activity', path: `등록/_도구/컷/${k}.jpg` }, t: k })) }],
  ];
  for (const blocks of cases) expect(() => parseWorkFile(withBlocks(blocks), roots), JSON.stringify(blocks)).toThrow('파일이 깨져서 읽을 수 없습니다');
  expect(parseWorkFile(withBlocks([photosBlock('p', [{ id: 'i', labels: [label('l')] }, { id: 'j', labels: [label('m')] }])]), roots).story.blocks).toHaveLength(1);
});

test('parse: values a command would never produce are refused as broken, nothing is clamped', () => {
  const overlay = (size: number) => ({ text: '제목', color: 'auto', size });
  const cut = (k: number) => ({ id: `c${k}`, src: { root: 'activity', path: `등록/_도구/컷/${k}.jpg` }, t: k });
  const seq = (n: number) => ({ id: 's', type: 'sequence', video: { root: 'activity', path: 'v.mp4' }, cuts: Array.from({ length: n }, (_, k) => cut(k)) });
  const gif = (over: Record<string, unknown>) => ({
    id: 'g', type: 'gif', video: { root: 'activity', path: 'v.mp4' }, from: 0, to: 29, speed: 1,
    src: { root: 'activity', path: '등록/_도구/움짤/a.gif' }, width: 360, height: 640, bytes: 1000, ...over,
  });
  const bad = [
    [photosBlock('p', Array.from({ length: 13 }, (_, k) => ({ id: `i${k}` })))], // 한 묶음은 12장까지(설계 5.2)
    [photosBlock('p', [])],
    [photosBlock('p', [{ id: 'i', focus: { x: 1.5, y: 0.5 } }])],
    [photosBlock('p', [{ id: 'i', title: overlay(500) }])],
    [photosBlock('p', [{ id: 'i' }], { title: overlay(2) })],
    [photosBlock('p', [{ id: 'i', labels: [label('l', { size: 999 })] }])],
    [photosBlock('p', [{ id: 'i', labels: [label('l', { x: -1 })] }])],
    [photosBlock('p', [{ id: 'i', labels: [label('l', { rotate: 90 })] }])],
    [seq(3)],
    [seq(7)],
    [gif({ from: 30, to: 29 })],
    [gif({ src: { root: 'activity', path: '빨강.jpg' } })],
    [gif({ bytes: 0 })],
    [{ id: 't', type: 'text', paragraphs: [] }],
  ];
  for (const blocks of bad) expect(() => parseWorkFile(withBlocks(blocks), roots), JSON.stringify(blocks)).toThrow('파일이 깨져서 읽을 수 없습니다');
  const good = [
    photosBlock('p', Array.from({ length: 12 }, (_, k) => ({ id: `i${k}`, focus: { x: 0, y: 1 }, labels: [label(`l${k}`, { x: 0, y: 1, rotate: -45, size: 8 })] })), { title: overlay(200) }),
    seq(4), seq(6), gif({}), { id: 't', type: 'text', paragraphs: ['글'] }, { id: 'l', type: 'logo' },
  ].map((b, k) => ({ ...b, id: `b${k}`, ...(b.type === 'sequence' ? { cuts: (b as ReturnType<typeof seq>).cuts.map((c) => ({ ...c, id: `${k}${c.id}` })) } : {}) }));
  expect(parseWorkFile(withBlocks(good), roots).story.blocks).toHaveLength(6);
});

test('a work file whose rename fails leaves the target unchanged and no temp file', async () => {
  const p = await writeWorkFile(roots, store, '그대로', false, now);
  const before = await fs.readFile(p, 'utf8');
  await store.apply({ type: 'insertText', at: 0, text: '바뀜' });
  const rename = vi.spyOn(fs, 'rename').mockRejectedValue(Object.assign(new Error('EIO: i/o error, rename'), { code: 'EIO' }));
  try {
    await expect(writeWorkFile(roots, store, '그대로', true, now)).rejects.toThrow('EIO');
    await expect(writeWorkFile(roots, store, '새 이름', false, now)).rejects.toThrow('EIO');
  } finally {
    rename.mockRestore();
  }
  expect(await fs.readFile(p, 'utf8')).toBe(before);
  expect(await fs.readdir(workFilesDir(roots.activityDir))).toEqual(['그대로.cpm.json']);
  const tool = await fs.readdir(path.join(roots.activityDir, '등록', '_도구'));
  expect(tool.filter((n) => n.endsWith('.tmp'))).toEqual([]);
});

test('parse: asset paths outside the activity or club folder are refused', () => {
  const withPhoto = (p: string, root: 'activity' | 'club' = 'activity') => file({
    story: { ...emptyStory('t'), blocks: [{ id: 'p', type: 'photos', layout: 'auto', items: [{ id: 'i', src: { root, path: p }, focus: { x: 0.5, y: 0.5 }, labels: [] }] }] },
  });
  for (const p of ['../../x.jpg', '..\\..\\x.jpg', 'C:\\Windows\\win.ini', '/etc/passwd', '\\\\host\\share\\x.jpg', 'a\u0000b.jpg']) {
    expect(() => parseWorkFile(withPhoto(p), roots), p).toThrow('파일이 깨져서 읽을 수 없습니다');
    expect(() => parseWorkFile(withPhoto(p, 'club'), roots), p).toThrow('파일이 깨져서 읽을 수 없습니다');
  }
  expect(parseWorkFile(withPhoto('사진/빨강.jpg'), roots).story.blocks).toHaveLength(1);
});

test('round trip: export → change → load gives the same story, exports from the current document', async () => {
  await store.apply({ type: 'insertText', at: 0, text: '처음 글' });
  await store.apply({ type: 'insertPhotos', at: 1, photos: [{ src: { root: 'activity', path: '빨강.jpg' }, takenAt: 1, aspect: 4 / 3 }] });
  const saved = await store.load();
  const p = await writeWorkFile(roots, store, '1차 정리', false, now);
  expect(p).toBe(path.join(roots.activityDir, '등록', '작업 파일', '1차 정리.cpm.json'));
  const raw = await fs.readFile(p, 'utf8');
  expect(raw).toContain('\n  "story": {\n    "version": 1');
  expect(JSON.parse(raw)).toEqual({ kind: 'club-post-maker/work', version: 1, savedAt: now().toISOString(), activity: activity(), story: saved });

  await store.apply({ type: 'setTitleText', title: '바뀐 제목' });
  await store.recordExport('나중.png');
  const parsed = parseWorkFile(await readWorkFileByName(roots, '1차 정리'), roots);
  const loaded = await store.importStory(parsed.story);
  expect({ ...loaded, rev: 0, exports: [] }).toEqual({ ...saved, rev: 0, exports: [] });
  expect(loaded.exports).toEqual(['나중.png']);
});

test('a work file written from a free bundle with a 26px box loads again', async () => {
  const red = { root: 'activity' as const, path: '빨강.jpg' };
  const ratios = [0.1, 1.5, 1.5, 1.5];
  const inserted = await store.apply({ type: 'insertPhotos', at: 0, photos: ratios.map((aspect) => ({ src: red, takenAt: null, aspect })) });
  const p = inserted.blocks[0] as PhotosBlock;
  await store.apply({ type: 'setLayout', blockId: p.id, layout: 'row' });
  const aspects = Object.fromEntries(p.items.map((it, k) => [it.id, ratios[k]!]));
  const placed = await store.apply({ type: 'setItemBox', blockId: p.id, itemId: p.items[0]!.id, box: { x: 0, y: 300, w: 26, h: 260 }, aspects });
  const boxes = (s: Story) => (s.blocks[0] as PhotosBlock).items.map((it) => it.box);
  const want = [{ x: 0, y: 300, w: 26, h: 260 }, { x: 26, y: 0, w: 390, h: 260 }, { x: 416, y: 0, w: 390, h: 260 }, { x: 806, y: 0, w: 394, h: 260 }];
  expect(boxes(placed)).toEqual(want);

  await writeWorkFile(roots, store, '자유 배치', false, now);
  const parsed = parseWorkFile(await readWorkFileByName(roots, '자유 배치'), roots);
  expect(parsed.story.version).toBe(2);
  expect(parsed.story.blocks).toEqual(placed.blocks);

  await store.apply({ type: 'setTitleText', title: '바뀐 제목' });
  const loaded = await store.importStory(parsed.story);
  expect(loaded.version).toBe(2);
  expect(boxes(loaded)).toEqual(want);
  expect(loaded.blocks).toEqual(placed.blocks);
});

test('export refuses an existing name unless overwrite, and never replaces a foreign file', async () => {
  await writeWorkFile(roots, store, '이름', false, now);
  await expect(writeWorkFile(roots, store, '이름', false, now)).rejects.toMatchObject({ status: 409, message: '같은 이름의 작업 파일이 있습니다' });
  clock += 60_000;
  const p = await writeWorkFile(roots, store, '이름', true, now);
  expect(JSON.parse(await fs.readFile(p, 'utf8')).savedAt).toBe(now().toISOString());

  const foreign = path.join(workFilesDir(roots.activityDir), '남의 것.cpm.json');
  for (const content of ['{"kind":"other"}', 'not json at all']) {
    await fs.writeFile(foreign, content);
    await expect(writeWorkFile(roots, store, '남의 것', false, now)).rejects.toMatchObject({ status: 409, message: '같은 이름의 작업 파일이 있습니다' });
    await expect(writeWorkFile(roots, store, '남의 것', true, now))
      .rejects.toMatchObject({ status: 409, message: '같은 이름의 다른 파일이 있어 덮어쓰지 않았습니다. 다른 이름을 적어 주세요' });
    expect(await fs.readFile(foreign, 'utf8')).toBe(content);
  }
  await fs.mkdir(path.join(workFilesDir(roots.activityDir), '폴더.cpm.json'));
  await expect(writeWorkFile(roots, store, '폴더', true, now)).rejects.toMatchObject({ status: 409 });
});

test('list: newest first, foreign and broken files skipped, dir given even when missing', async () => {
  const dir = workFilesDir(roots.activityDir);
  expect(await listWorkFiles(roots)).toEqual({ dir, files: [] });
  await store.apply({ type: 'insertPhotos', at: 0, photos: [{ src: { root: 'activity', path: '빨강.jpg' }, takenAt: 1, aspect: 1 }] });
  await writeWorkFile(roots, store, '먼저', false, now);
  clock += 60_000;
  await store.apply({ type: 'insertText', at: 0, text: '글' });
  await store.apply({ type: 'addLogo' });
  await writeWorkFile(roots, store, '나중', false, now);
  await fs.writeFile(path.join(dir, '깨짐.cpm.json'), '{ broken');
  await fs.writeFile(path.join(dir, '남의 것.cpm.json'), '{"kind":"other"}');
  await fs.writeFile(path.join(dir, '새 도구.cpm.json'), file({ version: 2 }));
  await fs.writeFile(path.join(dir, '메모.txt'), 'hello');
  await fs.mkdir(path.join(dir, '하위.cpm.json'));
  const list = await listWorkFiles(roots);
  expect(list.dir).toBe(dir);
  expect(list.files).toEqual([
    { name: '나중', savedAt: new Date(clock).toISOString(), activity: activity(), blocks: 2, photos: 1 },
    { name: '먼저', savedAt: new Date(clock - 60_000).toISOString(), activity: activity(), blocks: 1, photos: 1 },
  ]);
});

test('by name: matched exactly against the folder listing', async () => {
  await writeWorkFile(roots, store, '정확한 이름', false, now);
  expect(await readWorkFileByName(roots, '정확한 이름')).toContain('club-post-maker/work');
  for (const name of ['정확한', '../작업 파일/정확한 이름', '정확한 이름.cpm.json', '', '..', '*']) {
    await expect(readWorkFileByName(roots, name), name).rejects.toMatchObject({ status: 404, message: '작업 파일을 찾을 수 없습니다' });
  }
});

test('check: activity, counts and missing files', async () => {
  const story: Story = {
    ...emptyStory('다른 활동'),
    blocks: [
      { id: 'p', type: 'photos', layout: 'auto', items: [
        { id: 'i1', src: { root: 'activity', path: '빨강.jpg' }, focus: { x: 0.5, y: 0.5 }, labels: [] },
        { id: 'i2', src: { root: 'activity', path: '없는 사진.jpg' }, focus: { x: 0.5, y: 0.5 }, labels: [] },
        { id: 'i3', src: { root: 'activity', path: '없는 사진.jpg' }, focus: { x: 0.5, y: 0.5 }, labels: [] },
      ] },
      { id: 's', type: 'sequence', video: { root: 'activity', path: '없는 영상.mp4' }, cuts: [1, 2, 3, 4].map((k) => ({ id: `c${k}`, src: { root: 'activity' as const, path: `등록/_도구/컷/없음-${k}.jpg` }, t: k })) },
      { id: 'g', type: 'gif', video: { root: 'activity', path: '없는 영상.mp4' }, from: 0, to: 29, speed: 1, src: { root: 'activity', path: '등록/_도구/움짤/없음.gif' }, width: 1, height: 1, bytes: 1 },
      { id: 'l', type: 'logo' },
    ],
  };
  const parsed = parseWorkFile(file({ activity: '20260510 다른 곳', story }), roots);
  expect(await checkWorkFile(roots, parsed)).toEqual({
    activity: '20260510 다른 곳', savedAt: '2026-12-12T05:20:00.000Z', blocks: 3, photos: 7, sameActivity: false,
    missing: 1 + 4 + 1 + 1, // 사진 하나(같은 것은 한 번), 컷 넷, 영상 하나, 움짤 하나
  });
  expect((await checkWorkFile(roots, parseWorkFile(file(), roots))).sameActivity).toBe(true);
});
