import { describe, expect, it } from 'vitest';
import { indexAssets } from '../../src/core/assetIndex';
import { BatchCommandSchema, BatchError, LABEL_DEFAULTS, TITLE_DEFAULTS, runBatch, type BatchCommand } from '../../src/core/batch';
import { applyCommand, CommandError, type Command } from '../../src/core/commands';
import type { AssetInfo } from '../../src/core/library';
import { lineHeight, NOTE_DEFAULTS, NOTE_EMPTY, NOTE_ONLY_PHOTOS, NOTE_SAME, NO_NOTE } from '../../src/core/notes';
import { WIDTH_BAD, WIDTH_SAME } from '../../src/core/width';
import { B as box, freeBundle, storyOf } from '../helpers/bundles';
import { GOLF_ROUND, type Template } from '../../src/core/templates';
import type { Story } from '../../src/core/types';

const MIN = 60_000;

function info(path: string, kind: AssetInfo['kind'], width: number, height: number, takenAt: number | null): AssetInfo {
  return { ref: { root: 'activity', path }, aliases: [], kind, name: path.split('/').pop()!, bytes: 1, width, height, takenAt, topLuma: null };
}

const assets = indexAssets([
  info('티샷 사진/IMG 0001.JPG', 'photo', 4000, 3000, 0),
  info('티샷 사진/IMG 0002.JPG', 'photo', 3000, 4000, MIN),
  info('늦게.jpg', 'photo', 4000, 3000, 20 * MIN),
  info('스윙.mp4', 'video', 1920, 1080, null),
  info('등록/_도구/컷/a.jpg', 'cut', 1920, 1080, null),
  info('등록/_도구/컷/b.jpg', 'cut', 1920, 1080, null),
  info('등록/_도구/컷/c.jpg', 'cut', 1920, 1080, null),
  info('등록/_도구/컷/d.jpg', 'cut', 1920, 1080, null),
]);

const empty: Story = { version: '', title: '', width: 860, blocks: [] } as unknown as Story;

function ids(): () => string {
  let n = 0;
  return () => `id${++n}`;
}

const ref = (path: string) => ({ root: 'activity' as const, path });
const A = '티샷 사진/IMG 0001.JPG';
const B = '티샷 사진/IMG 0002.JPG';

describe('runBatch', () => {
  it('fills takenAt and aspect from the asset list', () => {
    const r = runBatch(empty, [{ type: 'insertPhotos', at: 0, photos: [A] }], assets, ids());
    expect(r.story).toEqual(applyCommand(empty, {
      type: 'insertPhotos', at: 0, photos: [{ src: ref(A), takenAt: 0, aspect: 4000 / 3000 }],
    }, ids()));
    expect(r.created).toEqual([[r.story.blocks[0]!.id]]);
  });

  it('#n points at the block the n-th command made', () => {
    const r = runBatch(empty, [
      { type: 'insertText', at: 0, text: '가' },
      { type: 'updateText', blockId: '#1', paragraphs: ['나'] },
    ], assets, ids());
    expect(r.story.blocks[0]).toMatchObject({ type: 'text', paragraphs: ['나'] });
    expect(r.created[1]).toEqual([]);
  });

  it('#n also works inside movePhoto.to.blockId', () => {
    const prefix: BatchCommand[] = [
      { type: 'insertPhotos', at: 0, photos: [A] },
      { type: 'insertPhotos', at: 1, photos: [B] },
    ];
    const second = runBatch(empty, prefix, assets, ids()).story.blocks[1]!;
    if (second.type !== 'photos') throw new Error('photos expected');
    const r = runBatch(empty, [
      ...prefix,
      { type: 'movePhoto', blockId: '#2', itemId: second.items[0]!.id, to: { blockId: '#1' } },
    ], assets, ids());
    expect(r.story.blocks).toHaveLength(1);
    expect(r.story.blocks[0]).toMatchObject({ type: 'photos' });
  });

  it('#n is refused when that command made two blocks', () => {
    const run = () => runBatch(empty, [
      { type: 'insertPhotos', at: 0, photos: [A, '늦게.jpg'] }, // 20분 떨어져 두 묶음
      { type: 'setLayout', blockId: '#1', layout: 'grid' },
    ], assets, ids());
    expect(run).toThrow(new BatchError(2, '1번째 명령이 만든 블록이 2개입니다. #1 대신 블록 id를 쓰세요(read_story로 확인).'));
  });

  it('#n is refused when that command made no block', () => {
    const run = () => runBatch(empty, [
      { type: 'setTitleText', title: '제목' },
      { type: 'setLayout', blockId: '#1', layout: 'grid' },
    ], assets, ids());
    expect(run).toThrow('1번째 명령이 만든 블록이 0개입니다. #1 대신 블록 id를 쓰세요(read_story로 확인).');
  });

  it('#n must point backwards', () => {
    const run = (n: number, at: number) => () => runBatch(empty, [
      ...(at === 2 ? [{ type: 'insertText', at: 0, text: '가' } as BatchCommand] : []),
      { type: 'updateText', blockId: `#${n}`, paragraphs: ['나'] },
    ], assets, ids());
    const msg = (n: number) => `#${n}은(는) 이 묶음에서 앞에 있는 명령을 가리켜야 합니다`;
    expect(run(2, 1)).toThrow(new BatchError(1, msg(2)));
    expect(run(0, 1)).toThrow(new BatchError(1, msg(0)));
    expect(run(2, 2)).toThrow(new BatchError(2, msg(2)));
  });

  it('an unlisted path is refused with its index', () => {
    const run = () => runBatch(empty, [
      { type: 'insertText', at: 0, text: '가' },
      { type: 'insertPhotos', at: 0, photos: ['없는/x.jpg'] },
    ], assets, ids());
    expect(run).toThrow(new BatchError(2, '자료 목록에 없는 사진입니다: 없는/x.jpg'));
    expect(run).toThrow('2번째 명령: 자료 목록에 없는 사진입니다: 없는/x.jpg');
  });

  it('a video in a photo slot is refused', () => {
    expect(() => runBatch(empty, [{ type: 'insertPhotos', at: 0, photos: ['스윙.mp4'] }], assets, ids()))
      .toThrow(new BatchError(1, '사진이 아닌 자료입니다: 스윙.mp4'));
  });

  it('a sequence takes cut paths from make_cuts', () => {
    const cutPaths = ['a', 'b', 'c', 'd'].map((n) => `등록/_도구/컷/${n}.jpg`);
    const r = runBatch(empty, [{
      type: 'insertSequence', at: 0, video: '스윙.mp4', cuts: cutPaths.map((path, i) => ({ path, t: i })),
    }], assets, ids());
    expect(r.story).toEqual(applyCommand(empty, {
      type: 'insertSequence', at: 0, video: ref('스윙.mp4'), cuts: cutPaths.map((path, i) => ({ src: ref(path), t: i })),
    }, ids()));
    const photoAsCut = () => runBatch(empty, [{
      type: 'insertSequence', at: 0, video: '스윙.mp4', cuts: [A, ...cutPaths.slice(1)].map((path, i) => ({ path, t: i })),
    }], assets, ids());
    expect(photoAsCut).toThrow(new BatchError(1, `make_cuts로 만든 컷이 아닙니다: ${A}`));
    const photoAsVideo = () => runBatch(empty, [{
      type: 'insertSequence', at: 0, video: A, cuts: cutPaths.map((path, i) => ({ path, t: i })),
    }], assets, ids());
    expect(photoAsVideo).toThrow(new BatchError(1, `영상이 아닌 자료입니다: ${A}`));
  });

  it('setSequenceCuts and replacePhoto and addPhotosToBlock take paths', () => {
    const cutPaths = ['a', 'b', 'c', 'd'].map((n) => `등록/_도구/컷/${n}.jpg`);
    const prefix: BatchCommand[] = [
      { type: 'insertSequence', at: 0, video: '스윙.mp4', cuts: cutPaths.map((path, i) => ({ path, t: i })) },
      { type: 'setSequenceCuts', blockId: '#1', cuts: cutPaths.map((path, i) => ({ path, t: 10 - i })) },
      { type: 'insertPhotos', at: 1, photos: [A] },
    ];
    const made = runBatch(empty, prefix, assets, ids()).story.blocks[1]!;
    if (made.type !== 'photos') throw new Error('photos expected');
    const r = runBatch(empty, [
      ...prefix,
      { type: 'addPhotosToBlock', blockId: '#3', photos: [B] },
      { type: 'replacePhoto', blockId: '#3', itemId: made.items[0]!.id, src: '늦게.jpg' },
    ], assets, ids());
    const photos = r.story.blocks[1]!;
    expect(photos).toMatchObject({ type: 'photos' });
    if (photos.type === 'photos') {
      expect(photos.items.map((it) => it.src.path)).toEqual(['늦게.jpg', B]);
    }
  });

  it('template bundles get aspects for every photo', () => {
    const cmds: BatchCommand[] = [
      { type: 'insertPhotos', at: 0, photos: [A, B] }, // 1분 차이, 한 묶음
      { type: 'setLayout', blockId: '#1', layout: 'grid' },
    ];
    const first = runBatch(empty, cmds, assets, ids());
    const block = first.story.blocks[0]!;
    if (block.type !== 'photos') throw new Error('photos expected');
    const [a, b] = block.items;
    const box = { x: 0, y: 0, w: 400, h: 300 };
    const second = runBatch(empty, [...cmds, { type: 'setItemBox', blockId: '#1', itemId: a!.id, box }], assets, ids());
    // 같은 세 명령을 손으로 적용한다: 두 사진 모두의 aspects가 있어야 묶음이 얼려진다.
    const newId = ids();
    let hand = applyCommand(empty, { type: 'insertPhotos', at: 0, photos: [
      { src: ref(A), takenAt: 0, aspect: 4 / 3 }, { src: ref(B), takenAt: MIN, aspect: 3 / 4 },
    ] }, newId);
    const blockId = hand.blocks[0]!.id;
    hand = applyCommand(hand, { type: 'setLayout', blockId, layout: 'grid' }, newId);
    hand = applyCommand(hand, {
      type: 'setItemBox', blockId, itemId: a!.id, box, aspects: { [a!.id]: 4 / 3, [b!.id]: 3 / 4 },
    }, newId);
    expect(second.story).toEqual(hand);
    const frozen = second.story.blocks[0]!;
    if (frozen.type !== 'photos') throw new Error('photos expected');
    expect(frozen.items.every((it) => it.box !== undefined)).toBe(true);
  });

  it('reorderPhoto, swapPhotos and movePhoto get facts too', () => {
    // 가로(A)와 세로(B)가 한 템플릿 묶음에 있다. 순서 바꾸기는 모든 사진의 비율이 있어야 한다(없으면 BUNDLE_CHANGED로 거절된다).
    const cmds: BatchCommand[] = [{ type: 'insertPhotos', at: 0, photos: [A, B] }];
    const base = runBatch(empty, cmds, assets, ids()).story;
    const block = base.blocks[0]!;
    if (block.type !== 'photos') throw new Error('photos expected');
    const [a, b] = block.items;
    const aspects = { [a!.id]: 4 / 3, [b!.id]: 3 / 4 };
    const by = (cmd: BatchCommand) => runBatch(empty, [...cmds, cmd], assets, ids()).story;
    const hand = (cmd: Command) => applyCommand(base, cmd, ids());

    const swap = by({ type: 'swapPhotos', blockId: '#1', a: a!.id, b: b!.id });
    expect(swap).toEqual(hand({ type: 'swapPhotos', blockId: block.id, a: a!.id, b: b!.id, aspects }));
    expect(swap).not.toEqual(base); // 정말 순서가 바뀌었다
    expect(() => hand({ type: 'swapPhotos', blockId: block.id, a: a!.id, b: b!.id })).toThrow('묶음의 사진이 바뀌었습니다. 다시 해 보세요');

    const reorder = by({ type: 'reorderPhoto', blockId: '#1', itemId: a!.id, to: 1 });
    expect(reorder).toEqual(hand({ type: 'reorderPhoto', blockId: block.id, itemId: a!.id, to: 1, aspects }));
    expect(reorder).not.toEqual(base);
    expect(() => hand({ type: 'reorderPhoto', blockId: block.id, itemId: a!.id, to: 1 })).toThrow('묶음의 사진이 바뀌었습니다. 다시 해 보세요');
  });

  it('movePhoto into a free bundle gets the moved photo aspect', () => {
    // 늦게.jpg 묶음(가로)을 직접 놓은 묶음으로 만든 뒤, 세로 사진 B를 그 끝으로 옮긴다: 칸의 높이가 B의 비율에 달렸다.
    const box = { x: 0, y: 0, w: 400, h: 300 };
    const prefix: BatchCommand[] = [
      { type: 'insertPhotos', at: 0, photos: [A, B] },
      { type: 'insertPhotos', at: 1, photos: ['늦게.jpg'] },
    ];
    const s1 = runBatch(empty, prefix, assets, ids()).story;
    const [first, late] = s1.blocks;
    if (first?.type !== 'photos' || late?.type !== 'photos') throw new Error('photos expected');
    const b = first.items[1]!;
    const lateItem = late.items[0]!;
    const setBox: BatchCommand = { type: 'setItemBox', blockId: '#2', itemId: lateItem.id, box };
    const s2 = runBatch(empty, [...prefix, setBox], assets, ids()).story;
    const move = (aspect: number) => applyCommand(s2, {
      type: 'movePhoto', blockId: first.id, itemId: b.id, to: { blockId: late.id }, aspect,
    }, ids());

    const r = runBatch(empty, [...prefix, setBox, { type: 'movePhoto', blockId: '#1', itemId: b.id, to: { blockId: '#2' } }], assets, ids());
    expect(r.story).toEqual(move(3 / 4));
    expect(r.story).not.toEqual(move(4 / 3)); // 비율이 다르면 칸이 다르다
  });

  it('title and label take defaults', () => {
    const r = runBatch(empty, [
      { type: 'insertPhotos', at: 0, photos: [A] },
      { type: 'setTitle', blockId: '#1', title: { text: '1조' } },
    ], assets, ids());
    const block = r.story.blocks[0]!;
    if (block.type !== 'photos') throw new Error('photos expected');
    expect(block.title).toEqual({ text: '1조', color: TITLE_DEFAULTS.color, size: TITLE_DEFAULTS.size });
    expect(block.title).toEqual({ text: '1조', color: 'auto', size: 34 });

    const r2 = runBatch(r.story, [
      { type: 'addLabel', blockId: block.id, itemId: block.items[0]!.id, label: { text: '1조: Allen', x: 0.5, y: 0.1 } },
    ], assets, ids());
    const b2 = r2.story.blocks[0]!;
    if (b2.type !== 'photos') throw new Error('photos expected');
    expect(b2.items[0]!.labels[0]).toMatchObject({ text: '1조: Allen', x: 0.5, y: 0.1, rotate: 0, color: '#FFFFFF', size: 34 });
    expect(LABEL_DEFAULTS).toEqual({ rotate: 0, color: '#FFFFFF', size: 34 });
  });

  it('setTitle null passes through', () => {
    const r = runBatch(empty, [
      { type: 'insertPhotos', at: 0, photos: [A] },
      { type: 'setTitle', blockId: '#1', title: { text: '1조' } },
      { type: 'setTitle', blockId: '#1', title: null },
    ], assets, ids());
    expect(r.story.blocks[0]).not.toHaveProperty('title');
  });

  it('a CommandError from applyCommand keeps its sentence', () => {
    const run = () => runBatch(empty, [{ type: 'removeBlock', blockId: 'nope' }], assets, ids());
    expect(run).toThrow(new BatchError(1, '블록을 찾을 수 없습니다'));
    try {
      run();
    } catch (e) {
      expect(e).toBeInstanceOf(CommandError);
      expect((e as BatchError).index).toBe(1);
    }
  });

  it('gif and logo commands are not in the schema', () => {
    for (const type of ['insertGif', 'setGifRange', 'addLogo']) expect(BatchCommandSchema.safeParse({ type }).success).toBe(false);
  });

  it('the schema takes path strings and no facts', () => {
    expect(BatchCommandSchema.safeParse({ type: 'insertPhotos', at: 0, photos: [A] }).success).toBe(true);
    expect(BatchCommandSchema.safeParse({ type: 'insertPhotos', at: 0, photos: [] }).success).toBe(false);
    expect(BatchCommandSchema.safeParse({ type: 'setTitle', blockId: 'x', title: null }).success).toBe(true);
  });

  it('runBatch applyTemplate: 틀 표에서 블록을 채우고, 없는 id는 그 명령 번호로 거절', () => {
    const templates = new Map<string, Template>([[GOLF_ROUND.id, GOLF_ROUND]]);
    const cmd = (template: string): BatchCommand => ({ type: 'applyTemplate', at: 0, template, members: ['Theo', 'Teddy'] });
    const r = runBatch(empty, [cmd('golf-round')], assets, ids(), templates);
    expect(r.story).toEqual(applyCommand(empty, { type: 'applyTemplate', at: 0, blocks: GOLF_ROUND.blocks, members: ['Theo', 'Teddy'] }, ids()));
    expect(r.created[0]!.length).toBeGreaterThan(3);
    expect(() => runBatch(empty, [{ type: 'insertText', at: 0, text: '가' }, cmd('nope')], assets, ids(), templates)).toThrow(new BatchError(2, '없는 틀입니다: nope'));
    expect(() => runBatch(empty, [cmd('golf-round')], assets, ids())).toThrow('1번째 명령: 없는 틀입니다: golf-round');
  });

  it('runBatch fillBlank: 경로를 자료 목록으로 풀고 비율·시각을 채운다', () => {
    const templates = new Map<string, Template>([[GOLF_ROUND.id, GOLF_ROUND]]);
    const applied = runBatch(empty, [{ type: 'applyTemplate', at: 0, template: 'golf-round', members: ['Theo'] }], assets, ids(), templates).story;
    const photoBlank = applied.blocks.find((x) => x.type === 'blank' && x.want === 'photos')!;
    const seqBlank = applied.blocks.find((x) => x.type === 'blank' && x.want === 'sequence')!;
    const cutPaths = ['a', 'b', 'c', 'd'].map((n) => `등록/_도구/컷/${n}.jpg`);
    const r = runBatch(applied, [
      { type: 'fillBlank', blockId: photoBlank.id, photos: [A, B] },
      { type: 'fillBlank', blockId: seqBlank.id, video: '스윙.mp4', cuts: cutPaths.map((path, i) => ({ path, t: i })) },
    ], assets, ids());
    const expectIds = ids();
    expect(r.story).toEqual(applyCommand(applyCommand(applied, {
      type: 'fillBlank', blockId: photoBlank.id,
      photos: [{ src: ref(A), takenAt: 0, aspect: 4000 / 3000 }, { src: ref(B), takenAt: MIN, aspect: 3000 / 4000 }],
    }, expectIds), {
      type: 'fillBlank', blockId: seqBlank.id,
      sequence: { video: ref('스윙.mp4'), cuts: cutPaths.map((path, i) => ({ src: ref(path), t: i })) },
    }, expectIds));
    expect(() => runBatch(applied, [{ type: 'fillBlank', blockId: photoBlank.id, photos: ['없는.jpg'] }], assets, ids())).toThrow('1번째 명령: 자료 목록에 없는 사진입니다: 없는.jpg');
    expect(BatchCommandSchema.safeParse({ type: 'fillBlank', blockId: 'x', photos: [] }).success).toBe(false);
  });

  it('leaves the given story untouched', () => {
    const base = runBatch(empty, [{ type: 'insertText', at: 0, text: '가' }], assets, ids()).story;
    const before = structuredClone(base);
    const run = () => runBatch(base, [
      { type: 'insertText', at: 1, text: '나' },
      { type: 'removeBlock', blockId: 'nope' },
    ], assets, ids());
    expect(run).toThrow(BatchError);
    expect(base).toEqual(before);
  });
});

describe('runBatch notes and width', () => {
  const shapeAssets = indexAssets([info('a.jpg', 'photo', 4000, 3000, 0), info('b.jpg', 'photo', 3000, 4000, 0)]);
  const attached = storyOf(freeBundle('p', { a: box(0, 0, 1200, 900), b: box(0, 900, 800, 1067) }));
  const run = (s: Story, cmds: BatchCommand[]) => runBatch(s, cmds, shapeAssets, ids());
  const spot = { x: 824, y: 924, w: 352, h: 1019 };

  it('addNote without box finds the spot and fills the defaults', () => {
    const r = run(attached, [{ type: 'addNote', blockId: 'p', note: { text: '설명' } }]);
    const expected = applyCommand(attached, {
      type: 'addNote', blockId: 'p', note: { text: '설명', box: spot, ...NOTE_DEFAULTS },
    }, ids());
    expect(r.story).toEqual(expected);
    const p = r.story.blocks[0]!;
    if (p.type !== 'photos') throw new Error('photos expected');
    expect(p.notes).toHaveLength(1);
    expect(p.notes![0]).toMatchObject({ text: '설명', size: 30, color: '#111111', align: 'left' });
    expect(p.notes![0]!.box).toMatchObject({ x: 824, y: 924, w: 352 });
  });

  it('addNote without box clamps the size before finding the spot (200 -> 80)', () => {
    // 사진이 묶음을 다 덮어 빈 곳이 없다: 사진 아래 자리의 h는 다듬은 크기(80)의 한 줄 높이다
    const full = storyOf(freeBundle('p', { a: box(0, 0, 1200, 900) }));
    const r = run(full, [{ type: 'addNote', blockId: 'p', note: { text: '설명', size: 200 } }]);
    const p = r.story.blocks[0]!;
    if (p.type !== 'photos') throw new Error('photos expected');
    expect(p.notes![0]).toMatchObject({ size: 80, box: { x: 40, y: 924, w: 1120, h: lineHeight(80) } });
  });

  it('updateNote that leaves the note as it is is refused by the core', () => {
    const added = run(attached, [{ type: 'addNote', blockId: 'p', note: { text: '설명' } }]).story;
    const p = added.blocks[0]!;
    if (p.type !== 'photos') throw new Error('photos expected');
    const noteId = p.notes![0]!.id;
    expect(() => run(added, [{ type: 'updateNote', blockId: 'p', noteId, patch: { text: '설명', size: 30 } }]))
      .toThrow(`1번째 명령: ${NOTE_SAME}`);
  });

  it('addNote keeps the given box and values', () => {
    const note = { text: '가', box: { x: 10, y: 20, w: 300, h: 100 }, size: 40, color: '#FFFFFF', align: 'center' as const };
    const r = run(attached, [{ type: 'addNote', blockId: 'p', note }]);
    expect(r.story).toEqual(applyCommand(attached, { type: 'addNote', blockId: 'p', note }, ids()));
  });

  it('addNote works on a bundle made earlier in the batch with "#1"', () => {
    const made = runBatch(storyOf(), [
      { type: 'insertPhotos', at: 0, photos: ['a.jpg', 'b.jpg'] },
      { type: 'addNote', blockId: '#1', note: { text: '설명' } },
    ], shapeAssets, ids());
    const b = made.story.blocks[0]!;
    if (b.type !== 'photos') throw new Error('photos expected');
    expect(b.notes).toHaveLength(1);
    expect(made.story.version).toBe(4);
  });

  it('addNote on a text block is refused by the core', () => {
    const s = run(attached, [{ type: 'insertText', at: 1, text: '글' }]).story;
    const textId = s.blocks[1]!.id;
    expect(() => run(s, [{ type: 'addNote', blockId: textId, note: { text: '설명' } }]))
      .toThrow(`1번째 명령: ${NOTE_ONLY_PHOTOS}`);
    expect(() => run(attached, [{ type: 'addNote', blockId: 'p', note: { text: '' } }]))
      .toThrow(`1번째 명령: ${NOTE_EMPTY}`);
  });

  it('updateNote, removeNote and setWidth give the core result and the core refusals', () => {
    const added = run(attached, [{ type: 'addNote', blockId: 'p', note: { text: '설명' } }]).story;
    const p = added.blocks[0]!;
    if (p.type !== 'photos') throw new Error('photos expected');
    const noteId = p.notes![0]!.id;

    const upd = run(added, [{ type: 'updateNote', blockId: 'p', noteId, patch: { text: '고침', size: 40 } }]);
    expect(upd.story).toEqual(applyCommand(added, { type: 'updateNote', blockId: 'p', noteId, patch: { text: '고침', size: 40 } }, ids()));
    const rem = run(added, [{ type: 'removeNote', blockId: 'p', noteId }]);
    expect(rem.story).toEqual(applyCommand(added, { type: 'removeNote', blockId: 'p', noteId }, ids()));
    expect(rem.story.version).toBe(attached.version);
    const w = run(added, [{ type: 'setWidth', width: 800 }]);
    expect(w.story).toEqual(applyCommand(added, { type: 'setWidth', width: 800 }, ids()));
    expect(w.story.width).toBe(800);

    expect(() => run(added, [{ type: 'updateNote', blockId: 'p', noteId: 'nope', patch: { text: 'x' } }]))
      .toThrow(`1번째 명령: ${NO_NOTE}`);
    expect(() => run(added, [{ type: 'removeNote', blockId: 'p', noteId: 'nope' }])).toThrow(`1번째 명령: ${NO_NOTE}`);
    expect(() => run(added, [{ type: 'setWidth', width: 100 }])).toThrow(`1번째 명령: ${WIDTH_BAD}`);
    expect(() => run(added, [{ type: 'setWidth', width: 1200 }])).toThrow(`1번째 명령: ${WIDTH_SAME}`);
  });

  it('schema accepts the new commands', () => {
    expect(BatchCommandSchema.safeParse({ type: 'addNote', blockId: '#1', note: { text: 'a', align: 'center' } }).success).toBe(true);
    expect(BatchCommandSchema.safeParse({ type: 'addNote', blockId: 'p', note: { text: 'a', align: 'right' } }).success).toBe(false);
    expect(BatchCommandSchema.safeParse({ type: 'updateNote', blockId: 'p', noteId: 'n', patch: {} }).success).toBe(true);
    expect(BatchCommandSchema.safeParse({ type: 'setWidth', width: 1000 }).success).toBe(true);
  });
});
