import { describe, expect, test, vi } from 'vitest';
import {
  ADD_LAYOUT_FREE, applyCommand, CommandError, CommandSchema, EMPTY_TEMPLATE, MAX_PER_BLOCK, moveRefusal, NOT_BLANK, storyFault, TIDY_CIRCLES, TOO_TALL, WRONG_FILL, type Command,
} from '../../src/core/commands';
import { computeLayout, effectiveKind } from '../../src/core/layout';
import { looksOf } from '../../src/core/looks';
import { fitNote, NO_NOTE, NOTE_EMPTY, NOTE_ONLY_PHOTOS, NOTE_SAME, NOTE_TOO_LONG, noteNeed } from '../../src/core/notes';
import { bundleGeometry } from '../../src/core/place';
import { StoryStore } from '../../src/core/store';
import { GOLF_ROUND } from '../../src/core/templates';
import {
  emptyStory, LAYOUT_KINDS, StorySchema, type BlankBlock, type Box, type GifBlock, type LayoutKind, type Note, type PhotoItem, type PhotosBlock, type SequenceBlock, type Story,
  type TextBlock,
} from '../../src/core/types';
import { B, boxesOf, freeBundle, freeLayoutBundle, layoutBundle, storyOf } from '../helpers/bundles';
import { makeClub } from '../helpers/fixtures';

const ids = () => { let n = 0; return () => `id${++n}`; };
const ph = (n: number) => ({ src: { root: 'activity', path: `p${n}.jpg` } as const, takenAt: n * 1000, aspect: 1.5 });
const item = (id: string): PhotoItem => ({ id, src: { root: 'activity', path: `${id}.jpg` }, focus: { x: 0.5, y: 0.5 }, labels: [] });
const photos = (id: string, n: number): PhotosBlock => ({
  id, type: 'photos', layout: 'auto', items: Array.from({ length: n }, (_, i) => item(`${id}-i${i + 1}`)),
});
const text = (id: string, ...paragraphs: string[]): TextBlock => ({ id, type: 'text', paragraphs });
const story = (...blocks: Story['blocks']): Story => ({ ...emptyStory('테스트 이야기'), rev: 7, exports: ['a.jpg'], blocks });

const empty = emptyStory('테스트 이야기');
const withText = story(text('t1', '안녕'));
const pb = (s: Story, i: number) => s.blocks[i] as PhotosBlock;
const tb = (s: Story, i: number) => s.blocks[i] as TextBlock;
const overlay = { text: '제목', color: 'auto', size: 34 };

describe('applyCommand', () => {
  test('insertPhotos groups into bundles at index', () => {
    const s = applyCommand(withText, { type: 'insertPhotos', at: 0, photos: [ph(1), ph(2), ph(3), ph(4), ph(5)] }, ids());
    expect(s.blocks.map(b => b.type)).toEqual(['photos', 'photos', 'text']);
    expect(pb(s, 0).items).toHaveLength(3);
    expect(pb(s, 1).items).toHaveLength(2);
    expect(pb(s, 0).layout).toBe('auto');
    expect(pb(s, 0).items[0]).toMatchObject({ src: { root: 'activity', path: 'p1.jpg' }, focus: { x: 0.5, y: 0.5 }, labels: [] });
    expect(pb(s, 0).items[0]).not.toHaveProperty('takenAt');
    expect(StorySchema.parse(s)).toEqual(s);
  });
  test('insertPhotos clamps the index and stays before the logo', () => {
    const base = story(text('t1', 'a'), { id: 'logo', type: 'logo' });
    expect(applyCommand(base, { type: 'insertPhotos', at: 99, photos: [ph(1)] }, ids()).blocks.map(b => b.type)).toEqual(['text', 'photos', 'logo']);
    expect(applyCommand(base, { type: 'insertPhotos', at: -5, photos: [ph(1)] }, ids()).blocks.map(b => b.type)).toEqual(['photos', 'text', 'logo']);
  });
  test('insertText splits paragraphs on blank lines, trims', () =>
    expect(tb(applyCommand(empty, { type: 'insertText', at: 0, text: ' 첫 줄\n둘째 줄\n\n\n다음 문단 ' }, ids()), 0).paragraphs)
      .toEqual(['첫 줄\n둘째 줄', '다음 문단']));
  test('insertText with only whitespace is a no-op', () =>
    expect(applyCommand(empty, { type: 'insertText', at: 0, text: ' \n ' }, ids())).toEqual(empty));
  test('addPhotosToBlock overflows past 12 into a new bundle after it', () => {
    const base = story(photos('b1', 11), text('t1', 'x'));
    const s = applyCommand(base, { type: 'addPhotosToBlock', blockId: 'b1', photos: [ph(1), ph(2), ph(3)] }, ids());
    expect(s.blocks.map(b => b.type)).toEqual(['photos', 'photos', 'text']);
    expect(pb(s, 0).items).toHaveLength(12);
    expect(pb(s, 0).items[11]!.src.path).toBe('p1.jpg');
    expect(pb(s, 1).items.map(i => i.src.path)).toEqual(['p2.jpg', 'p3.jpg']);
    expect(StorySchema.parse(s)).toEqual(s);
  });
  test('addPhotosToBlock on a full block puts everything in new bundles', () => {
    const s = applyCommand(story(photos('b1', 12)), { type: 'addPhotosToBlock', blockId: 'b1', photos: [ph(1)] }, ids());
    expect(pb(s, 0).items).toHaveLength(12);
    expect(pb(s, 1).items).toHaveLength(1);
  });
  test('removePhoto on last item removes block', () => {
    const base = story(photos('b1', 1), text('t1', 'x'));
    const s = applyCommand(base, { type: 'removePhoto', blockId: 'b1', itemId: 'b1-i1' }, ids());
    expect(s.blocks).toHaveLength(base.blocks.length - 1);
    expect(s.blocks[0]!.id).toBe('t1');
  });
  test('removePhoto removes just that photo otherwise', () => {
    const s = applyCommand(story(photos('b1', 3)), { type: 'removePhoto', blockId: 'b1', itemId: 'b1-i2' }, ids());
    expect(pb(s, 0).items.map(i => i.id)).toEqual(['b1-i1', 'b1-i3']);
  });
  test('updateText replaces paragraphs', () =>
    expect(tb(applyCommand(withText, { type: 'updateText', blockId: 't1', paragraphs: ['가', '나'] }, ids()), 0).paragraphs).toEqual(['가', '나']));
  test('updateText with all-empty paragraphs removes block', () =>
    expect(applyCommand(withText, { type: 'updateText', blockId: 't1', paragraphs: ['', '  '] }, ids()).blocks).toEqual([]));
  test('removeBlock removes it', () =>
    expect(applyCommand(withText, { type: 'removeBlock', blockId: 't1' }, ids()).blocks).toEqual([]));
  test('moveBlock reorders and clamps', () => {
    const base = story(text('a', '1'), text('b', '2'), text('c', '3'));
    expect(applyCommand(base, { type: 'moveBlock', blockId: 'a', to: 99 }, ids()).blocks.map(b => b.id)).toEqual(['b', 'c', 'a']);
    expect(applyCommand(base, { type: 'moveBlock', blockId: 'c', to: -3 }, ids()).blocks.map(b => b.id)).toEqual(['c', 'a', 'b']);
    expect(applyCommand(base, { type: 'moveBlock', blockId: 'a', to: 1 }, ids()).blocks.map(b => b.id)).toEqual(['b', 'a', 'c']);
  });
  test('moveBlock lands before the logo, and the logo cannot move', () => {
    const base = story(text('a', '1'), text('b', '2'), { id: 'logo', type: 'logo' });
    expect(applyCommand(base, { type: 'moveBlock', blockId: 'a', to: 99 }, ids()).blocks.map(b => b.id)).toEqual(['b', 'a', 'logo']);
    expect(() => applyCommand(base, { type: 'moveBlock', blockId: 'logo', to: 0 }, ids())).toThrow(CommandError);
  });
  test('setLayout sets the layout and rejects non-photos blocks', () => {
    expect(pb(applyCommand(story(photos('b1', 2)), { type: 'setLayout', blockId: 'b1', layout: 'grid' }, ids()), 0).layout).toBe('grid');
    expect(() => applyCommand(withText, { type: 'setLayout', blockId: 't1', layout: 'grid' }, ids())).toThrow(CommandError);
  });
  test('setFocus sets and clamps to 0..1', () => {
    const s = applyCommand(story(photos('b1', 1)), { type: 'setFocus', blockId: 'b1', itemId: 'b1-i1', focus: { x: 1.7, y: -0.2 } }, ids());
    expect(pb(s, 0).items[0]!.focus).toEqual({ x: 1, y: 0 });
  });

  test('textToTitle moves first paragraph onto previous photos block', () => {
    const base = story(photos('b1', 2), text('t1', '1조: Allen, Teddy', '둘째 문단'));
    const s = applyCommand(base, { type: 'textToTitle', blockId: 't1' }, ids());
    expect(pb(s, 0).title).toEqual({ text: '1조: Allen, Teddy', color: 'auto', size: 34 });
    expect(tb(s, 1).paragraphs).toEqual(['둘째 문단']);
  });
  test('textToTitle removes text block when it had one paragraph', () => {
    const s = applyCommand(story(photos('b1', 2), text('t1', '제목')), { type: 'textToTitle', blockId: 't1' }, ids());
    expect(s.blocks.map(b => b.id)).toEqual(['b1']);
    expect(pb(s, 0).title?.text).toBe('제목');
  });
  test('textToTitle without a photos block before throws CommandError', () => {
    expect(() => applyCommand(withText, { type: 'textToTitle', blockId: 't1' }, ids())).toThrow(CommandError);
    expect(() => applyCommand(story(text('t0', 'a'), text('t1', 'b')), { type: 'textToTitle', blockId: 't1' }, ids())).toThrow(CommandError);
  });
  test('textToTitle throws when the previous photos block already has a title', () => {
    const b = { ...photos('b1', 1), title: overlay };
    expect(() => applyCommand(story(b, text('t1', 'x')), { type: 'textToTitle', blockId: 't1' }, ids())).toThrow(CommandError);
  });
  test('titleToText is the inverse', () => {
    const base = story(photos('b1', 2), text('t1', '1조: Allen, Teddy', '둘째 문단'));
    const there = applyCommand(base, { type: 'textToTitle', blockId: 't1' }, ids());
    const back = applyCommand(there, { type: 'titleToText', blockId: 'b1' }, ids());
    expect(back).toEqual(base);
  });
  test('titleToText inserts a new text block when none follows', () => {
    const b = { ...photos('b1', 1), title: overlay };
    const s = applyCommand(story(b, photos('b2', 1)), { type: 'titleToText', blockId: 'b1' }, ids());
    expect(s.blocks.map(x => x.type)).toEqual(['photos', 'text', 'photos']);
    expect(tb(s, 1).paragraphs).toEqual(['제목']);
    expect(pb(s, 0)).not.toHaveProperty('title');
  });
  test('titleToText without a title throws CommandError', () =>
    expect(() => applyCommand(story(photos('b1', 1)), { type: 'titleToText', blockId: 'b1' }, ids())).toThrow(CommandError));

  test('setTitle on item sets item title, null clears', () => {
    const base = story(photos('b1', 2));
    const set = applyCommand(base, { type: 'setTitle', blockId: 'b1', itemId: 'b1-i2', title: overlay }, ids());
    expect(pb(set, 0).items[1]!.title).toEqual(overlay);
    expect(pb(set, 0)).not.toHaveProperty('title');
    const cleared = applyCommand(set, { type: 'setTitle', blockId: 'b1', itemId: 'b1-i2', title: null }, ids());
    expect(pb(cleared, 0).items[1]).not.toHaveProperty('title');
  });
  test('setTitle on block sets it, and blank text clears it', () => {
    const set = applyCommand(story(photos('b1', 1)), { type: 'setTitle', blockId: 'b1', title: overlay }, ids());
    expect(pb(set, 0).title).toEqual(overlay);
    const cleared = applyCommand(set, { type: 'setTitle', blockId: 'b1', title: { ...overlay, text: '  ' } }, ids());
    expect(pb(cleared, 0)).not.toHaveProperty('title');
  });
  test('labels: add gets id, update patches, remove deletes', () => {
    const label = { text: '앞줄', x: 0.3, y: 0.4, rotate: -12, color: '#F2792B', size: 34 };
    const added = applyCommand(story(photos('b1', 1)), { type: 'addLabel', blockId: 'b1', itemId: 'b1-i1', label }, ids());
    expect(pb(added, 0).items[0]!.labels).toEqual([{ ...label, id: 'id1' }]);
    const patched = applyCommand(added, { type: 'updateLabel', blockId: 'b1', itemId: 'b1-i1', labelId: 'id1', patch: { text: '뒷줄', size: 20 } }, ids());
    expect(pb(patched, 0).items[0]!.labels).toEqual([{ ...label, id: 'id1', text: '뒷줄', size: 20 }]);
    const removed = applyCommand(patched, { type: 'removeLabel', blockId: 'b1', itemId: 'b1-i1', labelId: 'id1' }, ids());
    expect(pb(removed, 0).items[0]!.labels).toEqual([]);
  });
  test('label x,y are clamped to 0..1', () => {
    const label = { text: 'a', x: 0.5, y: 0.5, rotate: 0, color: '#fff', size: 34 };
    const added = applyCommand(story(photos('b1', 1)), { type: 'addLabel', blockId: 'b1', itemId: 'b1-i1', label: { ...label, x: -2, y: 3 } }, ids());
    expect(pb(added, 0).items[0]!.labels[0]).toMatchObject({ x: 0, y: 1 });
    const patched = applyCommand(added, { type: 'updateLabel', blockId: 'b1', itemId: 'b1-i1', labelId: 'id1', patch: { x: 1.4, y: -0.1 } }, ids());
    expect(pb(patched, 0).items[0]!.labels[0]).toMatchObject({ x: 1, y: 0 });
  });
  test('label rotate is clamped to -45..45', () => {
    const label = { text: 'a', x: 0.5, y: 0.5, rotate: 90, color: '#fff', size: 34 };
    const added = applyCommand(story(photos('b1', 1)), { type: 'addLabel', blockId: 'b1', itemId: 'b1-i1', label }, ids());
    expect(pb(added, 0).items[0]!.labels[0]!.rotate).toBe(45);
    const patched = applyCommand(added, { type: 'updateLabel', blockId: 'b1', itemId: 'b1-i1', labelId: 'id1', patch: { rotate: -100 } }, ids());
    expect(pb(patched, 0).items[0]!.labels[0]!.rotate).toBe(-45);
  });
  test('title and label size are clamped to 8..200 on write', () => {
    const base = story(photos('b1', 2));
    const big = applyCommand(base, { type: 'setTitle', blockId: 'b1', title: { ...overlay, size: 5000 } }, ids());
    expect(pb(big, 0).title!.size).toBe(200);
    const tiny = applyCommand(base, { type: 'setTitle', blockId: 'b1', itemId: 'b1-i2', title: { ...overlay, size: -3 } }, ids());
    expect(pb(tiny, 0).items[1]!.title!.size).toBe(8);
    const label = { text: 'a', x: 0.5, y: 0.5, rotate: 0, color: '#fff', size: 1 };
    const added = applyCommand(base, { type: 'addLabel', blockId: 'b1', itemId: 'b1-i1', label }, ids());
    expect(pb(added, 0).items[0]!.labels[0]!.size).toBe(8);
    const patched = applyCommand(added, { type: 'updateLabel', blockId: 'b1', itemId: 'b1-i1', labelId: 'id1', patch: { size: 999 } }, ids());
    expect(pb(patched, 0).items[0]!.labels[0]!.size).toBe(200);
    const ok = applyCommand(added, { type: 'updateLabel', blockId: 'b1', itemId: 'b1-i1', labelId: 'id1', patch: { size: 34 } }, ids());
    expect(pb(ok, 0).items[0]!.labels[0]!.size).toBe(34);
  });
  test('insertPhotos and addPhotosToBlock with no photos throw (no empty undo step)', () => {
    const base = story(photos('b1', 1));
    expect(() => applyCommand(base, { type: 'insertPhotos', at: 0, photos: [] }, ids())).toThrow(CommandError);
    expect(() => applyCommand(base, { type: 'addPhotosToBlock', blockId: 'b1', photos: [] }, ids())).toThrow(CommandError);
    expect(() => applyCommand(base, { type: 'insertPhotos', at: 0, photos: [] }, ids())).toThrow('넣을 사진이 없습니다');
  });
  test('addLogo is idempotent and stays last', () => {
    const once = applyCommand(withText, { type: 'addLogo' }, ids());
    expect(once.blocks.map(b => b.type)).toEqual(['text', 'logo']);
    expect(applyCommand(once, { type: 'addLogo' }, ids())).toEqual(once);
  });
  test('setTitleText sets the story title', () =>
    expect(applyCommand(empty, { type: 'setTitleText', title: '새 제목' }, ids()).title).toBe('새 제목'));

  test('unknown blockId throws CommandError', () =>
    expect(() => applyCommand(empty, { type: 'removeBlock', blockId: 'nope' }, ids())).toThrow(CommandError));
  test('unknown itemId / labelId and wrong block types throw CommandError', () => {
    const base = story(photos('b1', 1), text('t1', 'x'));
    expect(() => applyCommand(base, { type: 'removePhoto', blockId: 'b1', itemId: 'nope' }, ids())).toThrow(CommandError);
    expect(() => applyCommand(base, { type: 'removeLabel', blockId: 'b1', itemId: 'b1-i1', labelId: 'nope' }, ids())).toThrow(CommandError);
    expect(() => applyCommand(base, { type: 'updateLabel', blockId: 'b1', itemId: 'b1-i1', labelId: 'nope', patch: {} }, ids())).toThrow(CommandError);
    expect(() => applyCommand(base, { type: 'updateText', blockId: 'b1', paragraphs: ['a'] }, ids())).toThrow(CommandError);
    expect(() => applyCommand(base, { type: 'addPhotosToBlock', blockId: 't1', photos: [ph(1)] }, ids())).toThrow(CommandError);
    expect(() => applyCommand(base, { type: 'textToTitle', blockId: 'b1' }, ids())).toThrow(CommandError);
  });
  test('CommandError messages are Korean', () => {
    try { applyCommand(empty, { type: 'removeBlock', blockId: 'nope' }, ids()); expect.unreachable(); }
    catch (e) { expect((e as Error).message).toBe('블록을 찾을 수 없습니다'); }
  });
  test('does not mutate input, and keeps rev and exports', () => {
    const before = structuredClone(withText);
    const s = applyCommand(withText, { type: 'addLogo' }, ids());
    expect(withText).toEqual(before);
    expect(s.rev).toBe(withText.rev);
    expect(s.exports).toEqual(withText.exports);
    const rich = story(photos('b1', 2), text('t1', 'a', 'b'));
    const richBefore = structuredClone(rich);
    applyCommand(rich, { type: 'textToTitle', blockId: 't1' }, ids());
    applyCommand(rich, { type: 'removePhoto', blockId: 'b1', itemId: 'b1-i1' }, ids());
    expect(rich).toEqual(richBefore);
    expect(applyCommand(rich, { type: 'removeBlock', blockId: 't1' }, ids()).rev).toBe(7);
  });

  test('result always passes StorySchema', () => {
    const base = story(photos('b1', 3), text('t1', '제목', '본문'));
    const label = { text: 'a', x: 2, y: 2, rotate: 99, color: '#fff', size: 34 };
    const cmds: Command[] = [
      { type: 'insertPhotos', at: 1, photos: [ph(1), ph(2)] },
      { type: 'addPhotosToBlock', blockId: 'b1', photos: [ph(1), ph(2), ph(3)] },
      { type: 'insertText', at: 9, text: 'a\n\nb' },
      { type: 'updateText', blockId: 't1', paragraphs: ['x'] },
      { type: 'removeBlock', blockId: 't1' },
      { type: 'moveBlock', blockId: 'b1', to: 5 },
      { type: 'removePhoto', blockId: 'b1', itemId: 'b1-i1' },
      { type: 'setLayout', blockId: 'b1', layout: 'half' },
      { type: 'setFocus', blockId: 'b1', itemId: 'b1-i1', focus: { x: 3, y: 3 } },
      { type: 'setTitle', blockId: 'b1', title: overlay },
      { type: 'textToTitle', blockId: 't1' },
      { type: 'addLabel', blockId: 'b1', itemId: 'b1-i1', label },
      { type: 'addLogo' },
      { type: 'setTitleText', title: '끝' },
    ];
    for (const cmd of cmds) {
      expect(CommandSchema.parse(cmd)).toEqual(cmd);
      const out = applyCommand(base, cmd, ids());
      expect(StorySchema.parse(out)).toEqual(out);
    }
    const titled = applyCommand(base, { type: 'textToTitle', blockId: 't1' }, ids());
    const back = applyCommand(titled, { type: 'titleToText', blockId: 'b1' }, ids());
    expect(StorySchema.parse(back)).toEqual(back);
  });
});

describe('sequence block', () => {
  const vid = { root: 'activity', path: '영상/스윙 1.mp4' } as const;
  const cut = (t: number) => ({ src: { root: 'activity', path: `등록/_도구/컷/스윙 1-abc123-f${String(Math.round(t * 30)).padStart(5, '0')}.jpg` } as const, t });
  const withLogo = story(text('t1', '안녕'), { id: 'logo', type: 'logo' });
  const sq = (s: Story, i: number) => s.blocks[i] as SequenceBlock;
  const REFUSED = '연속 컷은 4~6컷이어야 합니다.';
  const fiveCuts = [cut(0.5), cut(1.0), cut(1.5), cut(2.0), cut(2.5)];
  /** text, sequence(cuts 0.5..2.5), logo */
  const withSequence = () => applyCommand(withLogo, { type: 'insertSequence', at: 1, video: vid, cuts: fiveCuts }, ids());

  test('insertSequence adds a sequence block with cuts in time order', () => {
    const s = applyCommand(withLogo, { type: 'insertSequence', at: 99, video: vid, cuts: [cut(2.0), cut(0.5), cut(1.0), cut(1.5)] }, ids());
    expect(s.blocks.map((b) => b.type)).toEqual(['text', 'sequence', 'logo']);
    expect((s.blocks[1] as SequenceBlock).cuts.map((c) => c.t)).toEqual([0.5, 1.0, 1.5, 2.0]);
    expect(sq(s, 1).video).toEqual(vid);
    expect(sq(s, 1).cuts.map((c) => c.src)).toEqual([cut(0.5).src, cut(1.0).src, cut(1.5).src, cut(2.0).src]);
    const allIds = [sq(s, 1).id, ...sq(s, 1).cuts.map((c) => c.id)];
    expect(new Set(allIds).size).toBe(5);
    expect(sq(s, 1)).not.toHaveProperty('title');
    expect(StorySchema.parse(s)).toEqual(s);
    expect(applyCommand(withLogo, { type: 'insertSequence', at: -4, video: vid, cuts: fiveCuts }, ids()).blocks.map((b) => b.type))
      .toEqual(['sequence', 'text', 'logo']);
  });

  test.each([3, 7])('insertSequence with %i cuts is refused', (n) => {
    const cuts = Array.from({ length: n }, (_, i) => cut(i * 0.1));
    expect(() => applyCommand(withLogo, { type: 'insertSequence', at: 1, video: vid, cuts }, ids())).toThrow(CommandError);
    expect(() => applyCommand(withLogo, { type: 'insertSequence', at: 1, video: vid, cuts }, ids())).toThrow(REFUSED);
    for (const ok of [4, 6]) {
      const s = applyCommand(withLogo, { type: 'insertSequence', at: 1, video: vid, cuts: Array.from({ length: ok }, (_, i) => cut(i * 0.1)) }, ids());
      expect(sq(s, 1).cuts).toHaveLength(ok);
    }
  });

  test('setSequenceCuts with the same cuts in another order keeps every id and makes none', () => {
    const base = withSequence();
    const before = sq(base, 1);
    const newId = vi.fn(() => 'never');
    const s = applyCommand(base, { type: 'setSequenceCuts', blockId: before.id, cuts: [...before.cuts].reverse().map((c) => ({ src: c.src, t: c.t })) }, newId);
    expect(sq(s, 1).cuts).toEqual(before.cuts);
    expect(newId).not.toHaveBeenCalled();
  });

  test('setSequenceCuts keeps ids of cuts that stay, and the title', () => {
    const base = withSequence();
    const titled = applyCommand(base, { type: 'setTitle', blockId: sq(base, 1).id, title: overlay }, ids());
    const before = sq(titled, 1);
    const idOf = (t: number) => before.cuts.find((c) => c.t === t)!.id;
    const next = [cut(3.0), cut(1.5), cut(0.5), cut(0.2), cut(2.5), cut(1.0)]; // 2.0이 빠지고 0.2, 3.0이 새로 들어온다
    let n = 0;
    const s = applyCommand(titled, { type: 'setSequenceCuts', blockId: before.id, cuts: next }, () => `new${++n}`);
    const after = sq(s, 1);
    expect(after.cuts.map((c) => c.t)).toEqual([0.2, 0.5, 1.0, 1.5, 2.5, 3.0]);
    expect(after.cuts.map((c) => c.id)).toEqual([after.cuts[0]!.id, idOf(0.5), idOf(1.0), idOf(1.5), idOf(2.5), after.cuts[5]!.id]);
    expect([after.cuts[0]!.id, after.cuts[5]!.id].every((id) => id.startsWith('new'))).toBe(true);
    expect(after.title).toEqual(overlay);
    expect(after.video).toEqual(vid);
    expect(after.id).toBe(before.id);
    expect(StorySchema.parse(s)).toEqual(s);
    for (const bad of [3, 7]) {
      const cuts = Array.from({ length: bad }, (_, i) => cut(i * 0.1));
      expect(() => applyCommand(titled, { type: 'setSequenceCuts', blockId: before.id, cuts }, ids())).toThrow(REFUSED);
    }
    expect(() => applyCommand(story(photos('b1', 1)), { type: 'setSequenceCuts', blockId: 'b1', cuts: fiveCuts }, ids())).toThrow(CommandError);
  });

  test('setTitle works on a sequence block; with itemId it is refused', () => {
    const base = withSequence();
    const id = sq(base, 1).id;
    const set = applyCommand(base, { type: 'setTitle', blockId: id, title: { ...overlay, size: 999 } }, ids());
    expect(sq(set, 1).title).toEqual({ ...overlay, size: 200 });
    const cleared = applyCommand(set, { type: 'setTitle', blockId: id, title: null }, ids());
    expect(sq(cleared, 1)).not.toHaveProperty('title');
    const cutId = sq(base, 1).cuts[0]!.id;
    expect(() => applyCommand(base, { type: 'setTitle', blockId: id, itemId: cutId, title: overlay }, ids())).toThrow(CommandError);
  });

  test('textToTitle moves a paragraph onto the sequence block above', () => {
    const base = applyCommand(withSequence(), { type: 'insertText', at: 2, text: '1조 스윙\n\n둘째 문단' }, () => 'text-below');
    expect(base.blocks.map((b) => b.type)).toEqual(['text', 'sequence', 'text', 'logo']);
    const s = applyCommand(base, { type: 'textToTitle', blockId: base.blocks[2]!.id }, ids());
    expect(sq(s, 1).title).toEqual({ text: '1조 스윙', color: 'auto', size: 34 });
    expect(tb(s, 2).paragraphs).toEqual(['둘째 문단']);
    expect(() => applyCommand(s, { type: 'textToTitle', blockId: s.blocks[2]!.id }, ids())).toThrow(CommandError); // 이미 제목이 있다
    const back = applyCommand(s, { type: 'titleToText', blockId: sq(s, 1).id }, ids());
    expect(back).toEqual(base);
  });

  test('commands that reach into photo items refuse a sequence block, so its cut count cannot change', () => {
    const base = withSequence();
    const blockId = sq(base, 1).id;
    const itemId = sq(base, 1).cuts[0]!.id;
    const label = { text: 'a', x: 0.5, y: 0.5, rotate: 0, color: '#fff', size: 34 };
    const cmds: Command[] = [
      { type: 'removePhoto', blockId, itemId },
      { type: 'addPhotosToBlock', blockId, photos: [ph(1)] },
      { type: 'setLayout', blockId, layout: 'grid' },
      { type: 'setFocus', blockId, itemId, focus: { x: 0, y: 0 } },
      { type: 'addLabel', blockId, itemId, label },
      { type: 'updateLabel', blockId, itemId, labelId: 'x', patch: {} },
      { type: 'removeLabel', blockId, itemId, labelId: 'x' },
      { type: 'updateText', blockId, paragraphs: ['a'] },
    ];
    for (const cmd of cmds) expect(() => applyCommand(base, cmd, ids()), cmd.type).toThrow(CommandError);
  });

  test('removeBlock and moveBlock work on a sequence block', () => {
    const base = withSequence();
    const id = sq(base, 1).id;
    expect(applyCommand(base, { type: 'removeBlock', blockId: id }, ids()).blocks.map((b) => b.type)).toEqual(['text', 'logo']);
    const moved = applyCommand(base, { type: 'moveBlock', blockId: id, to: 0 }, ids());
    expect(moved.blocks.map((b) => b.type)).toEqual(['sequence', 'text', 'logo']);
    expect(moved.blocks[0]).toEqual(base.blocks[1]);
  });

  test('sequence commands pass CommandSchema and do not mutate their input', () => {
    const base = withSequence();
    const before = structuredClone(base);
    const cmds: Command[] = [
      { type: 'insertSequence', at: 0, video: vid, cuts: fiveCuts },
      { type: 'setSequenceCuts', blockId: sq(base, 1).id, cuts: [cut(4), cut(3), cut(2), cut(1)] },
    ];
    for (const cmd of cmds) {
      expect(CommandSchema.parse(cmd)).toEqual(cmd);
      const out = applyCommand(base, cmd, ids());
      expect(StorySchema.parse(out)).toEqual(out);
    }
    expect(base).toEqual(before);
    expect(CommandSchema.safeParse({ type: 'insertSequence', at: 0, video: vid, cuts: [{ src: vid }] }).success).toBe(false);
  });
});

describe('gif block', () => {
  const video = { root: 'activity', path: '영상 모음/스윙 1.mp4' } as const;
  const gifRef = (name: string) => ({ root: 'activity', path: `등록/_도구/움짤/${name}` } as const);
  const gifInput = (over: Partial<GifInput> = {}): GifInput => ({
    video, from: 20, to: 49, speed: 1, src: gifRef('스윙 1-abc123-f00020-00049-x1.gif'), width: 360, height: 640, bytes: 3_200_000, ...over,
  });
  type GifInput = Omit<GifBlock, 'id' | 'type'>;
  const gb = (s: Story, i: number) => s.blocks[i] as GifBlock;
  const fiveCuts = [0, 1, 2, 3, 4].map((t) => ({ src: { root: 'activity', path: `등록/_도구/컷/c${t}.jpg` } as const, t }));
  const withGif = () => applyCommand(story(text('t1', '위 글'), text('t2', '아래 글'), { id: 'logo', type: 'logo' }), { type: 'insertGif', at: 1, gif: gifInput() }, () => 'g1');

  test('insertGif puts a gif block at the place and keeps the logo last', () => {
    const s = withGif();
    expect(s.blocks.map((b) => b.type)).toEqual(['text', 'gif', 'text', 'logo']);
    expect(gb(s, 1)).toEqual({ id: 'g1', type: 'gif', ...gifInput() });
    expect(StorySchema.parse(s)).toEqual(s);
    const atEnd = applyCommand(s, { type: 'insertGif', at: 99, gif: gifInput({ from: 0, to: 29 }) }, () => 'g2');
    expect(atEnd.blocks.map((b) => b.id)).toEqual(['t1', 'g1', 't2', 'g2', 'logo']);
    const atStart = applyCommand(s, { type: 'insertGif', at: -3, gif: gifInput() }, () => 'g3');
    expect(atStart.blocks.map((b) => b.id)).toEqual(['g3', 't1', 'g1', 't2', 'logo']);
    // 옮겨도 로고 앞에 머문다
    expect(applyCommand(s, { type: 'moveBlock', blockId: 'g1', to: 99 }, ids()).blocks.map((b) => b.id)).toEqual(['t1', 't2', 'g1', 'logo']);
    expect(applyCommand(s, { type: 'removeBlock', blockId: 'g1' }, ids()).blocks.map((b) => b.id)).toEqual(['t1', 't2', 'logo']);
  });

  test('setGifRange replaces range, speed and file but keeps id and video', () => {
    const s = withGif();
    const slow = gifInput({ from: 30, to: 89, speed: 0.5, src: gifRef('스윙 1-abc123-f00030-00089-x05.gif'), width: 360, height: 640, bytes: 5_100_000 });
    const out = applyCommand(s, { type: 'setGifRange', blockId: 'g1', gif: slow }, () => 'new-id');
    expect(gb(out, 1)).toEqual({ id: 'g1', type: 'gif', ...slow });
    expect(out.blocks.map((b) => b.id)).toEqual(s.blocks.map((b) => b.id));
    expect(StorySchema.parse(out)).toEqual(out);
    // 다른 영상의 결과로는 바꾸지 않는다
    expect(() => applyCommand(s, { type: 'setGifRange', blockId: 'g1', gif: { ...slow, video: { root: 'activity', path: '다른 영상.mp4' } } }, ids())).toThrow(CommandError);
    // 움짤 블록이 아니면 거절한다
    expect(() => applyCommand(s, { type: 'setGifRange', blockId: 't1', gif: slow }, ids())).toThrow(CommandError);
    expect(() => applyCommand(s, { type: 'setGifRange', blockId: 'g1', gif: { ...slow, to: 10 } }, ids())).toThrow(CommandError);
  });

  test('photo, sequence, label and title commands refuse a gif block', () => {
    const s = withGif();
    const blockId = 'g1';
    const itemId = 'g1';
    const label = { text: 'a', x: 0.5, y: 0.5, rotate: 0, color: '#fff', size: 34 };
    const cmds: Command[] = [
      { type: 'addPhotosToBlock', blockId, photos: [ph(1)] },
      { type: 'removePhoto', blockId, itemId },
      { type: 'setLayout', blockId, layout: 'grid' },
      { type: 'setFocus', blockId, itemId, focus: { x: 0, y: 0 } },
      { type: 'addLabel', blockId, itemId, label },
      { type: 'updateLabel', blockId, itemId, labelId: 'x', patch: {} },
      { type: 'removeLabel', blockId, itemId, labelId: 'x' },
      { type: 'setTitle', blockId, title: overlay },
      { type: 'setTitle', blockId, itemId, title: overlay },
      { type: 'titleToText', blockId },
      { type: 'setSequenceCuts', blockId, cuts: fiveCuts },
      { type: 'updateText', blockId, paragraphs: ['a'] },
    ];
    for (const cmd of cmds) expect(() => applyCommand(s, cmd, ids()), `${cmd.type} ${'itemId' in cmd ? 'item' : ''}`).toThrow(CommandError);
    expect(gb(s, 1)).not.toHaveProperty('title');
  });

  test('textToTitle refuses when the block above is a gif', () => {
    const s = withGif();
    expect(() => applyCommand(s, { type: 'textToTitle', blockId: 't2' }, ids())).toThrow(CommandError);
    expect(() => applyCommand(s, { type: 'textToTitle', blockId: 't2' }, ids())).toThrow('바로 앞에 사진 블록이 없습니다');
  });

  test('insertGif refuses a src outside 등록/_도구/움짤 and a bad range or speed', () => {
    const base = story(text('t1', 'a'));
    const bad: Array<[string, GifInput]> = [
      ['cuts folder', gifInput({ src: { root: 'activity', path: '등록/_도구/컷/a.gif' } })],
      ['activity root', gifInput({ src: { root: 'activity', path: 'a.gif' } })],
      ['club root', gifInput({ src: { root: 'club', path: '등록/_도구/움짤/a.gif' } })],
      ['deeper folder', gifInput({ src: gifRef('하위/a.gif') })],
      ['backslash', gifInput({ src: gifRef('..\\a.gif') })],
      ['parent', gifInput({ src: { root: 'activity', path: '등록/_도구/움짤/../a.gif' } })],
      ['not a gif', gifInput({ src: gifRef('a.jpg') })],
      ['no name', gifInput({ src: gifRef('.gif') })],
      ['from equals to', gifInput({ from: 30, to: 30 })],
      ['from after to', gifInput({ from: 40, to: 30 })],
      ['negative', gifInput({ from: -1, to: 30 })],
      ['fraction', gifInput({ from: 1.5, to: 30 })],
      ['speed 2', gifInput({ speed: 2 as 1 })],
      ['zero width', gifInput({ width: 0 })],
      ['fraction height', gifInput({ height: 10.5 })],
      ['zero bytes', gifInput({ bytes: 0 })],
    ];
    for (const [name, gif] of bad) {
      expect(() => applyCommand(base, { type: 'insertGif', at: 0, gif }, ids()), name).toThrow(CommandError);
    }
    expect(applyCommand(base, { type: 'insertGif', at: 0, gif: gifInput({ speed: 0.5 }) }, ids()).blocks).toHaveLength(2);
  });

  test('gif commands pass CommandSchema and do not mutate their input', () => {
    const s = withGif();
    const before = structuredClone(s);
    const cmds: Command[] = [
      { type: 'insertGif', at: 0, gif: gifInput() },
      { type: 'setGifRange', blockId: 'g1', gif: gifInput({ speed: 0.5 }) },
    ];
    for (const cmd of cmds) {
      expect(CommandSchema.parse(cmd)).toEqual(cmd);
      applyCommand(s, cmd, ids());
    }
    expect(s).toEqual(before);
    expect(CommandSchema.safeParse({ type: 'insertGif', at: 0, gif: { ...gifInput(), speed: 2 } }).success).toBe(false);
    expect(CommandSchema.safeParse({ type: 'insertGif', at: 0, gif: { src: gifInput().src } }).success).toBe(false);
  });
});

describe('CommandSchema', () => {
  test('accepts a valid command and rejects bad shapes', () => {
    expect(CommandSchema.safeParse({ type: 'removeBlock', blockId: 'x' }).success).toBe(true);
    expect(CommandSchema.safeParse({ type: 'removeBlock' }).success).toBe(false);
    expect(CommandSchema.safeParse({ type: 'nope' }).success).toBe(false);
    expect(CommandSchema.safeParse({ type: 'setLayout', blockId: 'x', layout: 'zigzag' }).success).toBe(false);
    expect(CommandSchema.safeParse({ type: 'updateLabel', blockId: 'a', itemId: 'b', labelId: 'c', patch: { x: 'no' } }).success).toBe(false);
    expect(CommandSchema.safeParse({ type: 'updateLabel', blockId: 'a', itemId: 'b', labelId: 'c', patch: { x: 0.2 } }).success).toBe(true);
    expect(CommandSchema.safeParse({ type: 'setTitle', blockId: 'a', title: null }).success).toBe(true);
  });
});

test('applyCommand writes the version from the content', () => {
  const plain = story(photos('p', 2));
  const a = applyCommand(plain, { type: 'setTitleText', title: '새 제목' }, ids());
  expect(a.version).toBe(1);
  const json = JSON.stringify(a);
  for (const k of ['"box"', '"zoom"', '"turn"']) expect(json).not.toContain(k);
  const zoomed = story(photos('p', 2));
  pb(zoomed, 0).items[0]!.zoom = 2;
  expect(applyCommand(zoomed, { type: 'setTitleText', title: 'x' }, ids()).version).toBe(2);
  expect(applyCommand({ ...zoomed, version: 1 }, { type: 'setTitleText', title: 'x' }, ids()).version).toBe(2);
  expect(applyCommand({ ...plain, version: 2 }, { type: 'setTitleText', title: 'x' }, ids()).version).toBe(1);
});

describe('looks, floating photos and 12 photos per bundle (설계 5.2, 5.4)', () => {
  const pblock = (s: Story, id = 'p') => s.blocks.find((b) => b.id === id) as PhotosBlock;
  const setBox = (s: Story, itemId: string, box: Box, aspects?: Record<string, number>) =>
    applyCommand(s, { type: 'setItemBox', blockId: 'p', itemId, box, aspects }, ids());
  /** p1…pn 모두 같은 비율 */
  const same = (n: number, a = 1.5) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`p${i + 1}`, a]));
  const BASE = B(0, 0, 1200, 800);
  const RIGHT = B(788, 268, 360, 480);
  const LEFT = B(52, 268, 360, 480);
  /** 템플릿 속 사진 3장(바탕 가로, 작은 사진 둘은 세로)을 얼린 묶음: 왼쪽 작은 사진 p3을 바탕 안에서 조금 옮겼다. */
  const frozenInset = () => setBox(storyOf(layoutBundle('inset', 3)), 'p3', B(40, 268, 360, 480), { p1: 1.5, p2: 0.75, p3: 0.75 });
  const OVERLAP = '다른 사진과 겹쳐서 그 자리에 놓을 수 없습니다';

  test('처음 얼릴 때 그려진 배치를 적는다: inset 4장 → bigTop', () => {
    const out = setBox(storyOf(layoutBundle('inset', 4)), 'p4', B(798, 1100, 402, 266), same(4));
    expect(pblock(out).layout).toBe('bigTop');
    expect(boxesOf(out, 'p')).toEqual({ p1: BASE, p2: B(0, 800, 399, 266), p3: B(399, 800, 399, 266), p4: B(798, 1100, 402, 266) });
    expect(looksOf(pblock(out))).toEqual(Array(4).fill('plain'));
  });

  test('a template inset of three is frozen as drawn: it stays inset and its small photos stay framed over the base', () => {
    const out = frozenInset();
    expect(pblock(out).layout).toBe('inset');
    expect(boxesOf(out, 'p')).toEqual({ p1: BASE, p2: RIGHT, p3: B(40, 268, 360, 480) });
    expect(looksOf(pblock(out))).toEqual(['plain', 'framed', 'framed']);
    expect(storyFault(out)).toBeNull();
  });

  test.each(LAYOUT_KINDS.filter((k) => k !== 'auto'))('the first touch of a %s template writes the kind it draws', (kind) => {
    for (const n of [1, 2, 3, 4, 5]) {
      const out = setBox(storyOf(layoutBundle(kind, n)), `p${n}`, B(0, 19000, 100, 100), same(n));
      expect(pblock(out).layout, `${kind} ${n}`).toBe(effectiveKind(kind, n));
    }
  });

  test('처음 얼려도 auto는 auto', () => {
    expect(pblock(setBox(storyOf(layoutBundle('auto', 3)), 'p3', B(0, 19000, 100, 100), same(3))).layout).toBe('auto');
    expect(pblock(setBox(storyOf(layoutBundle('auto', 5)), 'p5', B(0, 19000, 100, 100), same(5))).layout).toBe('auto');
  });

  test('a bundle that is already free keeps its layout', () =>
    expect(pblock(setBox(storyOf(freeLayoutBundle('inset', 5)), 'p5', B(500, 1000, 100, 100))).layout).toBe('inset'));

  test.each([4, 5])('circles를 처음 손대도 묶음 높이가 그대로 (%i장)', (n) => {
    const aspects = Array<number>(n).fill(1.5);
    const drawn = computeLayout(aspects, 'circles', 1200);
    const first = drawn.rects[0]!;
    const out = setBox(storyOf(layoutBundle('circles', n)), 'p1', { ...first, x: first.x + 10 }, same(n));
    expect(pblock(out).layout).toBe('circles');
    expect(bundleGeometry(pblock(out), aspects, 1200).height).toBe(drawn.height);
  });

  test('setItemBox: framed는 바탕과 겹쳐 놓을 수 있고, plain끼리는 거절', () => {
    const s = frozenInset();
    // 떠 있는 사진은 바탕과도, 다른 떠 있는 사진과도 겹쳐 놓는다
    expect(boxesOf(setBox(s, 'p2', B(600, 100, 360, 480)), 'p').p2).toEqual(B(600, 100, 360, 480));
    expect(boxesOf(setBox(s, 'p2', B(100, 300, 360, 480)), 'p').p2).toEqual(B(100, 300, 360, 480));
    // 바탕(떠 있지 않다)도 떠 있는 사진 위로 옮긴다
    expect(boxesOf(setBox(s, 'p1', B(0, 40, 1200, 800)), 'p').p1).toEqual(B(0, 40, 1200, 800));
    // 넷째 사진은 떠 있지 않다: 묶음 아래에 놓이고, 바탕과는 지금처럼 겹치지 못한다(거절 문장은 그대로)
    const four = applyCommand(s, { type: 'addPhotosToBlock', blockId: 'p', photos: [ph(1)] }, () => 'p4');
    expect(boxesOf(four, 'p')).toEqual({ p1: BASE, p2: RIGHT, p3: B(40, 268, 360, 480), p4: B(0, 800, 1200, 800) });
    expect(() => setBox(four, 'p4', B(0, 700, 1200, 800))).toThrow(OVERLAP);
    expect(() => setBox(four, 'p1', B(0, 100, 1200, 800))).toThrow(OVERLAP);
    expect(boxesOf(setBox(four, 'p2', B(0, 900, 360, 480)), 'p').p2).toEqual(B(0, 900, 360, 480)); // 떠 있는 사진은 넷째와도 겹친다
  });

  test('turnPhoto: a framed photo turns over the base', () => {
    const moved = setBox(frozenInset(), 'p2', B(600, 100, 360, 480));
    const out = applyCommand(moved, { type: 'turnPhoto', blockId: 'p', itemId: 'p2' }, ids());
    expect(boxesOf(out, 'p').p2).toEqual(B(540, 160, 480, 360));
  });

  test('turnPhoto: a plain photo turns over a framed one, not over another plain one', () => {
    const boxes = { p1: B(400, 100, 400, 300), p2: B(700, 0, 200, 100), p3: B(0, 600, 200, 100) };
    const turned = (layout: LayoutKind) =>
      boxesOf(applyCommand(storyOf(freeBundle('p', boxes, layout)), { type: 'turnPhoto', blockId: 'p', itemId: 'p1' }, ids()), 'p').p1;
    expect(turned('inset')).toEqual(B(450, 50, 300, 400)); // p2는 떠 있다
    expect(turned('row')).toEqual(B(400, 100, 400, 300)); // 같은 칸이라도 떠 있지 않으면 막힌다
  });

  test('turnPhoto: a face card keeps its card and only the picture turns; a plain photo still swaps its sides', () => {
    // 짧은 줄의 끝 카드 p2: 가운데를 붙잡고 맞바꾸면 B(292, 66, 322, 238)로 들어간다(p1과 겹치지 않는다)
    const cards = { p1: B(40, 24, 238, 322), p2: B(334, 24, 238, 322) };
    const turnP2 = (layout: LayoutKind) => applyCommand(storyOf(freeBundle('p', cards, layout)), { type: 'turnPhoto', blockId: 'p', itemId: 'p2' }, ids());
    const circles = turnP2('circles');
    expect(boxesOf(circles, 'p')).toEqual(cards); // 카드는 그대로: 지름이 min(322, 238 − 84)로 줄지 않는다
    expect(pblock(circles).items[1]!.turn).toBe(90);
    expect(storyFault(circles)).toBeNull();
    const row = turnP2('row');
    expect(boxesOf(row, 'p').p2).toEqual(B(292, 66, 322, 238)); // 꾸밈 없는 사진은 지금처럼 칸도 돈다
    expect(pblock(row).items[1]!.turn).toBe(90);
  });

  test('직접 놓은 inset에서 바탕과 작은 사진을 맞바꾸면 items 자리도 바뀐다', () => {
    const out = applyCommand(frozenInset(), { type: 'swapPhotos', blockId: 'p', a: 'p1', b: 'p2' }, ids());
    const p = pblock(out);
    expect(p.items.map((i) => i.id)).toEqual(['p2', 'p1', 'p3']);
    expect(p.items[0]!.box).toEqual(BASE);
    expect(looksOf(p)).toEqual(['plain', 'framed', 'framed']);
    expect(boxesOf(out, 'p')).toEqual({ p2: BASE, p1: RIGHT, p3: B(40, 268, 360, 480) });
    expect(storyFault(out)).toBeNull();
  });

  test('tidyBlock은 circles를 거절한다', () => {
    expect(TIDY_CIRCLES).toBe('동그라미 얼굴 묶음은 빈틈 정리를 하지 않습니다. 배치를 다시 고르세요');
    const tpl = storyOf(layoutBundle('circles', 4));
    const first = computeLayout(Array<number>(4).fill(1.5), 'circles', 1200).rects[0]!;
    const free = setBox(tpl, 'p1', { ...first, y: first.y + 100 }, same(4));
    const tidy = (s: Story) => () => applyCommand(s, { type: 'tidyBlock', blockId: 'p' }, ids());
    expect(tidy(free)).toThrow(new CommandError(TIDY_CIRCLES));
    expect(tidy(tpl)).toThrow(new CommandError(TIDY_CIRCLES));
  });

  test('tidyBlock pulls the plain photos of a free inset and leaves the framed ones', () => {
    const s = storyOf(freeBundle('p', { p1: B(0, 100, 1200, 800), p2: B(788, 368, 360, 480), p3: B(52, 368, 360, 480) }, 'inset'));
    const out = applyCommand(s, { type: 'tidyBlock', blockId: 'p' }, ids());
    expect(boxesOf(out, 'p')).toEqual({ p1: BASE, p2: B(788, 368, 360, 480), p3: B(52, 368, 360, 480) });
  });

  test('a command on a free inset leaves its framed photos where they are', () => {
    const s = storyOf(freeBundle('p', { p1: BASE, p2: RIGHT, p3: LEFT }, 'inset'));
    const out = applyCommand(s, { type: 'setFocus', blockId: 'p', itemId: 'p1', focus: { x: 0.2, y: 0.2 } }, ids());
    expect(boxesOf(out, 'p')).toEqual({ p1: BASE, p2: RIGHT, p3: LEFT });
  });

  test('setLayout on a free inset reads the visible order from the boxes as drawn', () => {
    const s = storyOf(freeBundle('p', { p1: B(300, 0, 900, 800), p2: B(0, 0, 400, 300), p3: B(0, 900, 100, 100) }, 'inset'));
    const out = applyCommand(s, { type: 'setLayout', blockId: 'p', layout: 'row' }, ids());
    expect(pblock(out).items.map((i) => i.id)).toEqual(['p2', 'p1', 'p3']);
  });

  test('속 사진을 다시 고르면 손댄 속 사진 3장의 차례가 그대로다: 작은 사진 둘이 맞바뀌지 않는다', () => {
    // 템플릿 속 사진은 items[1]을 오른쪽, items[2]를 왼쪽에 놓는다: 보이는 차례로 늘어놓으면 둘이 맞바뀐다.
    const drawn: Record<string, Box> = { p1: BASE, p2: RIGHT, p3: LEFT }; // 바탕 가로, 작은 사진 둘은 세로일 때 그려진 칸
    for (const moved of ['p1', 'p2', 'p3']) {
      const box = drawn[moved]!;
      const nudged = setBox(storyOf(layoutBundle('inset', 3)), moved, { ...box, y: box.y + 4 }, { p1: 1.5, p2: 0.75, p3: 0.75 });
      expect(boxesOf(nudged, 'p'), moved).toEqual({ ...drawn, [moved]: { ...box, y: box.y + 4 } });
      const out = applyCommand(nudged, { type: 'setLayout', blockId: 'p', layout: 'inset' }, ids());
      expect(pblock(out).items.map((i) => i.id), moved).toEqual(['p1', 'p2', 'p3']);
      expect(pblock(out).items.every((i) => i.box === undefined), moved).toBe(true);
    }
  });

  test('직접 놓은 속 사진에 속 사진을 다시 고르면 바탕은 보이는 차례, 작은 사진은 items 차례로 그 뒤에 온다', () => {
    // 바탕 둘(p1, p4)과 작은 사진 둘(p2, p3). p4가 p1보다 위에 있다. 작은 사진은 보이는 차례가 p3, p2다.
    const s = storyOf(freeBundle('p', { p1: B(0, 900, 1200, 800), p2: B(788, 1000, 360, 480), p3: B(52, 1000, 360, 480), p4: B(0, 0, 1200, 800) }, 'inset'));
    const out = applyCommand(s, { type: 'setLayout', blockId: 'p', layout: 'inset' }, ids());
    expect(pblock(out).items.map((i) => i.id)).toEqual(['p4', 'p1', 'p2', 'p3']);
    // 다른 배치로 바꾸면 지금처럼 모두 보이는 차례다
    const row = applyCommand(s, { type: 'setLayout', blockId: 'p', layout: 'row' }, ids());
    expect(pblock(row).items.map((i) => i.id)).toEqual(['p4', 'p1', 'p3', 'p2']);
  });

  test('직접 놓은 circles에 사진을 더하면 첫 카드와 같은 크기의 얼굴 카드가 24 아래에 놓인다', () => {
    const first = computeLayout(Array<number>(4).fill(1.5), 'circles', 1200).rects[0]!;
    const free = setBox(storyOf(layoutBundle('circles', 4), photos('q', 1)), 'p1', { ...first, x: first.x + 10 }, same(4));
    const added = applyCommand(free, { type: 'addPhotosToBlock', blockId: 'p', photos: [ph(1), ph(2)] }, ids());
    expect(pblock(added).items.slice(4).map((i) => i.box)).toEqual([B(334, 370, 238, 322), B(628, 370, 238, 322)]);
    const moved = applyCommand(free, { type: 'movePhoto', blockId: 'q', itemId: 'q-i1', to: { blockId: 'p' }, aspect: 0.75 }, ids());
    expect(boxesOf(moved, 'p')['q-i1']).toEqual(B(481, 370, 238, 322));
    expect(storyFault(added)).toBeNull();
    expect(storyFault(moved)).toBeNull();
  });

  test('한 묶음에 12장까지, 넘치면 아래 새 묶음', () => {
    expect(MAX_PER_BLOCK).toBe(12);
    const ten = Array.from({ length: 10 }, (_, i) => ph(i + 1));
    const s = applyCommand(story(photos('b1', 4), text('t1', 'x')), { type: 'addPhotosToBlock', blockId: 'b1', photos: ten }, ids());
    expect(s.blocks.map((b) => b.type)).toEqual(['photos', 'photos', 'text']);
    expect(pb(s, 0).items).toHaveLength(12);
    expect(pb(s, 1).items.map((i) => i.src.path)).toEqual(['p9.jpg', 'p10.jpg']);
    expect(pb(s, 1).layout).toBe('auto');
    expect(s.version).toBe(3); // 5장 이상인 묶음
    expect(storyFault(s)).toBeNull();
  });

  test('movePhoto fills a bundle up to 12 and then refuses with the new number', () => {
    const s = story(photos('b1', 2), photos('q', 11));
    const twelve = applyCommand(s, { type: 'movePhoto', blockId: 'b1', itemId: 'b1-i1', to: { blockId: 'q' }, aspect: 1 }, ids());
    expect(pb(twelve, 1).items).toHaveLength(12);
    expect(moveRefusal(twelve.blocks, 'b1', { blockId: 'q' })).toBe('full');
    expect(() => applyCommand(twelve, { type: 'movePhoto', blockId: 'b1', itemId: 'b1-i2', to: { blockId: 'q' }, aspect: 1 }, ids()))
      .toThrow(new CommandError('한 묶음에는 사진을 12장까지 넣을 수 있습니다'));
  });

  test('storyFault는 13장 묶음을 사진 수로 알린다', () => {
    expect(storyFault(storyOf(layoutBundle('row', 13)))).toBe('사진 묶음의 사진 수');
    expect(storyFault(storyOf(layoutBundle('row', 12)))).toBeNull();
    expect(storyFault(storyOf(layoutBundle('row', 0)))).toBe('사진 묶음의 사진 수');
  });

  test('storyFault takes framed photos over the base and refuses plain photos that overlap', () => {
    const boxes = { p1: BASE, p2: RIGHT, p3: LEFT };
    expect(storyFault(storyOf(freeBundle('p', boxes, 'inset')))).toBeNull();
    expect(storyFault(storyOf(freeBundle('p', boxes, 'row')))).toBe('사진 자리');
  });
});

describe('틀과 빈 자리', () => {
  const spot = (id: string, layout: LayoutKind = 'circles', extra: Partial<BlankBlock> = {}): BlankBlock =>
    ({ id, type: 'blank', want: 'photos', layout, hint: '조 편성', ...extra }) as BlankBlock;
  const seqSpot = (id: string, extra: Partial<BlankBlock> = {}): BlankBlock =>
    ({ id, type: 'blank', want: 'sequence', hint: '회원별 스윙', ...extra }) as BlankBlock;
  const cuts = (...ts: number[]) => ts.map((t) => ({ src: { root: 'activity' as const, path: `등록/_도구/컷/c${t}.jpg` }, t }));
  const video = { root: 'activity' as const, path: '스윙.mp4' };
  const memberTitle = { text: 'Theo : ✍ 한 줄 평', color: 'auto', size: 34 };
  const fails = (s: Story, cmd: Command, message: string) => expect(() => applyCommand(s, cmd, ids())).toThrow(new CommandError(message));

  test('applyTemplate은 at 자리에 펼치고 되돌리기 한 단계', async () => {
    const base = story(text('a', '1'), text('b', '2'));
    const s = applyCommand(base, { type: 'applyTemplate', at: 1, blocks: GOLF_ROUND.blocks, members: [' Theo ', 'Teddy', 'Theo', ''] }, ids());
    expect(s.blocks.map((b) => b.id)).toEqual(['a', 'id1', 'id2', 'id3', 'id4', 'id5', 'id6', 'id7', 'id8', 'b']);
    expect(s.blocks.filter((b) => b.type === 'blank' && b.want === 'sequence').map((b) => (b as BlankBlock).title?.text))
      .toEqual(['Theo : ✍ 한 줄 평', 'Teddy : ✍ 한 줄 평']);
    expect(s.version).toBe(3);
    expect(storyFault(s)).toBeNull();
    expect(StorySchema.parse(s)).toEqual(s);
    // 다른 넣기 명령처럼 [0, 로고 앞]으로 자른다
    const withLogo = story(text('a', '1'), { id: 'logo', type: 'logo' });
    const end = applyCommand(withLogo, { type: 'applyTemplate', at: 99, blocks: GOLF_ROUND.blocks, members: [] }, ids());
    expect(end.blocks.map((b) => b.type)).toEqual(['text', 'text', 'blank', 'blank', 'blank', 'blank', 'blank', 'text', 'logo']);
    expect(applyCommand(withLogo, { type: 'applyTemplate', at: -3, blocks: GOLF_ROUND.blocks, members: [] }, ids()).blocks[0]!.id).toBe('id1');
    // 작업 기록 한 단계: 한 번 되돌리면 빈 이야기
    const { roots, cleanup } = await makeClub();
    try {
      const store = new StoryStore(roots);
      const before = await store.load();
      const applied = await store.apply({ type: 'applyTemplate', at: 0, blocks: GOLF_ROUND.blocks, members: ['Theo', 'Teddy', 'Stella'] });
      expect(applied.blocks).toHaveLength(9);
      expect((await store.undo())!.blocks).toEqual(before.blocks);
      expect(await store.undo()).toBeNull();
    } finally {
      await cleanup();
    }
  });

  test('applyTemplate 빈 틀은 EMPTY_TEMPLATE', () => {
    expect(EMPTY_TEMPLATE).toBe('틀에 블록이 없습니다');
    fails(empty, { type: 'applyTemplate', at: 0, blocks: [], members: ['Theo'] }, EMPTY_TEMPLATE);
  });

  test('applyTemplate은 제목 크기를 범위 안으로 자르고 빈 제목을 버린다', () => {
    const s = applyCommand(empty, {
      type: 'applyTemplate', at: 0, members: [],
      blocks: [
        { type: 'blank', want: 'photos', layout: 'row', hint: '', title: { text: '큰 제목', color: 'auto', size: 999 } },
        { type: 'blank', want: 'sequence', hint: '', title: { text: '  ', color: 'auto', size: 34 } },
      ],
    }, ids());
    expect(s.blocks).toEqual([
      { id: 'id1', type: 'blank', want: 'photos', layout: 'row', hint: '', title: { text: '큰 제목', color: 'auto', size: 200 } },
      { id: 'id2', type: 'blank', want: 'sequence', hint: '' },
    ]);
    expect(storyFault(s)).toBeNull();
  });

  test('fillBlank 사진: 같은 id의 사진 묶음, layout·title은 자리의 것, 14장이면 12장 + 아래 새 묶음', () => {
    const base = story(spot('x', 'circles', { title: overlay }), text('t1', '끝'));
    const fourteen = Array.from({ length: 14 }, (_, i) => ph(i + 1));
    const s = applyCommand(base, { type: 'fillBlank', blockId: 'x', photos: fourteen }, ids());
    expect(s.blocks.map((b) => b.type)).toEqual(['photos', 'photos', 'text']);
    expect(pb(s, 0)).toMatchObject({ id: 'x', type: 'photos', layout: 'circles', title: overlay });
    expect(pb(s, 0).items.map((i) => i.src.path)).toEqual(fourteen.slice(0, 12).map((p) => p.src.path));
    expect(pb(s, 0).items[0]).toEqual({ id: 'id1', src: ph(1).src, focus: { x: 0.5, y: 0.5 }, labels: [] });
    expect(pb(s, 1)).toMatchObject({ layout: 'auto' });
    expect(pb(s, 1).items.map((i) => i.src.path)).toEqual(['p13.jpg', 'p14.jpg']);
    expect(pb(s, 1)).not.toHaveProperty('title');
    expect(storyFault(s)).toBeNull();
    // 제목이 없는 자리는 제목 없는 묶음
    const plain = applyCommand(story(spot('y', 'row')), { type: 'fillBlank', blockId: 'y', photos: [ph(1)] }, ids());
    expect(plain.blocks).toEqual([{ id: 'y', type: 'photos', layout: 'row', items: [{ id: 'id1', src: ph(1).src, focus: { x: 0.5, y: 0.5 }, labels: [] }] }]);
    expect(plain.version).toBe(1);
    fails(base, { type: 'fillBlank', blockId: 'x', photos: [] }, '넣을 사진이 없습니다');
  });

  test('fillBlank 연속 컷: 같은 id, title 유지, 컷 4~6 규칙', () => {
    const base = story(seqSpot('s', { title: memberTitle }));
    const s = applyCommand(base, { type: 'fillBlank', blockId: 's', sequence: { video, cuts: cuts(3, 1, 2, 4) } }, ids());
    expect(s.blocks).toEqual([{
      id: 's', type: 'sequence', video, title: memberTitle,
      cuts: [1, 2, 3, 4].map((t, k) => ({ id: `id${k + 1}`, src: cuts(t)[0]!.src, t })),
    }]);
    expect(s.version).toBe(1);
    expect(storyFault(s)).toBeNull();
    fails(base, { type: 'fillBlank', blockId: 's', sequence: { video, cuts: cuts(1, 2, 3) } }, '연속 컷은 4~6컷이어야 합니다.');
    fails(base, { type: 'fillBlank', blockId: 's', sequence: { video, cuts: cuts(1, 2, 3, 4, 5, 6, 7) } }, '연속 컷은 4~6컷이어야 합니다.');
    expect(applyCommand(story(seqSpot('s')), { type: 'fillBlank', blockId: 's', sequence: { video, cuts: cuts(1, 2, 3, 4, 5, 6) } }, ids()).blocks[0])
      .not.toHaveProperty('title');
  });

  test('fillBlank 종류가 다르면 WRONG_FILL, 빈 자리가 아니면 NOT_BLANK', () => {
    expect(NOT_BLANK).toBe('빈 자리가 아닙니다');
    expect(WRONG_FILL).toBe('사진 자리에는 사진을, 연속 컷 자리에는 영상을 넣으세요');
    const base = story(spot('x'), seqSpot('s'), text('t1', '글'), photos('b1', 1));
    const seq = { video, cuts: cuts(1, 2, 3, 4) };
    fails(base, { type: 'fillBlank', blockId: 'x', sequence: seq }, WRONG_FILL);
    fails(base, { type: 'fillBlank', blockId: 's', photos: [ph(1)] }, WRONG_FILL);
    fails(base, { type: 'fillBlank', blockId: 'x', photos: [ph(1)], sequence: seq }, WRONG_FILL);
    fails(base, { type: 'fillBlank', blockId: 's', photos: [ph(1)], sequence: seq }, WRONG_FILL);
    fails(base, { type: 'fillBlank', blockId: 'x' }, WRONG_FILL);
    fails(base, { type: 'fillBlank', blockId: 't1', photos: [ph(1)] }, NOT_BLANK);
    fails(base, { type: 'fillBlank', blockId: 'b1', photos: [ph(1)] }, NOT_BLANK);
    fails(base, { type: 'fillBlank', blockId: 'nope', photos: [ph(1)] }, '블록을 찾을 수 없습니다');
  });

  test('setLayout은 빈 사진 자리의 layout을 바꾸고, setTitle은 빈 자리 제목을 바꾼다', () => {
    const base = story(spot('x', 'row'), seqSpot('s'));
    const laid = applyCommand(base, { type: 'setLayout', blockId: 'x', layout: 'masonry' }, ids());
    expect(laid.blocks[0]).toEqual({ ...spot('x', 'masonry') });
    expect(laid.version).toBe(3);
    fails(base, { type: 'setLayout', blockId: 's', layout: 'row' }, '사진 블록이 아닙니다');
    for (const id of ['x', 's']) {
      const titled = applyCommand(base, { type: 'setTitle', blockId: id, title: { ...overlay, size: 500 } }, ids());
      expect((titled.blocks.find((b) => b.id === id) as BlankBlock).title).toEqual({ ...overlay, size: 200 });
      const cleared = applyCommand(titled, { type: 'setTitle', blockId: id, title: { ...overlay, text: ' ' } }, ids());
      expect(cleared.blocks.find((b) => b.id === id)).not.toHaveProperty('title');
      fails(base, { type: 'setTitle', blockId: id, itemId: 'i', title: overlay }, '사진 블록이 아닙니다');
    }
  });

  test('removeBlock·moveBlock·duplicateBlock이 빈 자리에서 된다', () => {
    const base = story(spot('x', 'grid3', { title: overlay }), text('t1', '글'), seqSpot('s'));
    expect(applyCommand(base, { type: 'removeBlock', blockId: 'x' }, ids()).blocks.map((b) => b.id)).toEqual(['t1', 's']);
    expect(applyCommand(base, { type: 'moveBlock', blockId: 's', to: 0 }, ids()).blocks.map((b) => b.id)).toEqual(['s', 'x', 't1']);
    const dup = applyCommand(base, { type: 'duplicateBlock', blockId: 'x' }, ids());
    expect(dup.blocks.map((b) => b.id)).toEqual(['x', 'id1', 't1', 's']);
    expect(dup.blocks[1]).toEqual({ ...base.blocks[0], id: 'id1' });
    expect(storyFault(dup)).toBeNull();
  });

  test('그 밖의 사진 명령은 빈 자리를 거절한다', () => {
    const base = story(photos('b1', 1), spot('x'), seqSpot('s'), text('t1', '글'));
    fails(base, { type: 'addPhotosToBlock', blockId: 'x', photos: [ph(1)] }, '사진 블록이 아닙니다');
    fails(base, { type: 'tidyBlock', blockId: 'x' }, '사진 블록이 아닙니다');
    fails(base, { type: 'titleToText', blockId: 'x' }, '사진 블록이 아닙니다');
    fails(base, { type: 'movePhoto', blockId: 'b1', itemId: 'b1-i1', to: { blockId: 'x' }, aspect: 1 }, '사진 블록이 아닙니다');
    fails(base, { type: 'setSequenceCuts', blockId: 's', cuts: cuts(1, 2, 3, 4) }, '연속 컷 블록이 아닙니다');
    fails(story(seqSpot('s'), text('t1', '글')), { type: 'textToTitle', blockId: 't1' }, '바로 앞에 사진 블록이 없습니다');
  });

  test('storyFault: hint 41자는 거절', () => {
    expect(storyFault(story(spot('x', 'row', { hint: 'ㄱ'.repeat(40) })))).toBeNull();
    expect(storyFault(story(spot('x', 'row', { hint: 'ㄱ'.repeat(41) })))).toBe('빈 자리 안내');
    expect(storyFault(story(seqSpot('s', { hint: 'ㄱ'.repeat(41) })))).toBe('빈 자리 안내');
    expect(storyFault(story(seqSpot('s', { title: { ...overlay, size: 300 } })))).toBe('제목 크기');
    expect(storyFault(story(spot('x'), spot('x')))).toBe('블록 id가 겹칩니다: x');
  });

  test('CommandSchema가 두 명령을 읽고, 틀의 안내 41자는 거절한다', () => {
    const apply = { type: 'applyTemplate', at: 0, blocks: GOLF_ROUND.blocks, members: ['Theo'] };
    expect(CommandSchema.parse(apply)).toEqual(apply);
    const long = { ...apply, blocks: [{ type: 'blank', want: 'photos', layout: 'row', hint: 'ㄱ'.repeat(41) }] };
    expect(CommandSchema.safeParse(long).success).toBe(false);
    const fill = { type: 'fillBlank', blockId: 'x', sequence: { video, cuts: cuts(1, 2, 3, 4) } };
    expect(CommandSchema.parse(fill)).toEqual(fill);
    expect(CommandSchema.parse({ type: 'fillBlank', blockId: 'x', photos: [ph(1)] })).toEqual({ type: 'fillBlank', blockId: 'x', photos: [ph(1)] });
  });
});

describe('storyFault: 글 상자', () => {
  const note = (over: Record<string, unknown> = {}) => ({ id: 'n1', text: '글', box: B(0, 0, 300, 48), size: 30, color: '#111111', align: 'left', ...over });
  const withNotes = (...notes: unknown[]) => {
    const p = layoutBundle('auto', 1);
    return storyOf({ ...p, notes } as PhotosBlock);
  };
  test('a right note is fine', () => expect(storyFault(withNotes(note()))).toBeNull());
  test.each([
    ['empty notes array', []],
    ['duplicate ids', [note(), note()]],
    ['blank text', [note({ text: ' \n' })]],
    ['text too long', [note({ text: '가'.repeat(1001) })]],
    ['size low', [note({ size: 19 })]],
    ['size high', [note({ size: 81 })]],
    ['fractional box', [note({ box: B(0.5, 0, 300, 48) })]],
    ['narrow', [note({ box: B(0, 0, 119, 48) })]],
    ['x < 0', [note({ box: B(-1, 0, 300, 48) })]],
    ['past the right edge', [note({ box: B(1000, 0, 300, 48) })]],
    ['y < 0', [note({ box: B(0, -1, 300, 48) })]],
    ['too short', [note({ box: B(0, 0, 300, 47) })]],
    ['bad align', [note({ align: 'right' })]],
  ] as const)('%s is a fault', (_n, notes) => expect(storyFault(withNotes(...notes))).not.toBeNull());
  test('a note id may equal a photo id', () => {
    const p = layoutBundle('auto', 1);
    expect(storyFault(storyOf({ ...p, notes: [note({ id: 'p1' })] } as PhotosBlock))).toBeNull();
  });
});

describe('글 상자', () => {
  type Body = Omit<Note, 'id'>;
  const body = (over: Partial<Body> = {}): Body => ({ text: '설명', box: B(40, 100, 400, 48), size: 30, color: '#111111', align: 'left', ...over });
  const aNote = (id: string, box: Box, over: Partial<Body> = {}): Note => ({ id, ...body({ box, ...over }) });
  const withNotes = (b: PhotosBlock, ...notes: Note[]): PhotosBlock => ({ ...b, notes });
  const fails = (s: Story, cmd: Command, message: string) => expect(() => applyCommand(s, cmd, ids())).toThrow(new CommandError(message));
  const notesOf = (s: Story, id = 'p') => (s.blocks.find((b) => b.id === id) as PhotosBlock).notes;
  const GRID_A = { p1: 1.5, p2: 1.5, p3: 1.5, p4: 1.5 };

  test('addNote는 fitNote한 글 상자를 새 id로 끝에 더하고 판이 4, removeNote로 다 빼면 notes가 없고 판이 원래대로', () => {
    const base = storyOf(layoutBundle('grid', 4));
    expect(base.version).toBe(1);
    const rough = body({ text: '가'.repeat(40), box: B(1150.4, -5, 50, 10), size: 99 });
    const one = applyCommand(base, { type: 'addNote', blockId: 'p', note: rough }, ids());
    expect(notesOf(one)).toEqual([{ id: 'id1', ...fitNote(rough, 1200) }]);
    expect(one.version).toBe(4);
    expect(storyFault(one)).toBeNull();
    expect(StorySchema.parse(one)).toEqual(one);
    expect(base.blocks[0]).not.toHaveProperty('notes'); // 받은 문서는 그대로

    const two = applyCommand(one, { type: 'addNote', blockId: 'p', note: body() }, () => 'id2');
    expect(notesOf(two)!.map((n) => n.id)).toEqual(['id1', 'id2']);
    const left = applyCommand(two, { type: 'removeNote', blockId: 'p', noteId: 'id1' }, ids());
    expect(notesOf(left)).toEqual([{ id: 'id2', ...body() }]);
    expect(left.version).toBe(4);

    const gone = applyCommand(left, { type: 'removeNote', blockId: 'p', noteId: 'id2' }, ids());
    expect(gone.blocks[0]).not.toHaveProperty('notes');
    expect(gone).toEqual(base);
    // 직접 놓은 묶음(판 2)도 원래 판으로
    const free = storyOf(freeBundle('p', { a: B(0, 0, 600, 400) }));
    const back = applyCommand(applyCommand(free, { type: 'addNote', blockId: 'p', note: body() }, ids()), { type: 'removeNote', blockId: 'p', noteId: 'id1' }, ids());
    expect(back).toEqual(free);
    expect(back.version).toBe(2);
  });

  test('글 상자를 넣고 되돌리면 판과 notes가 원래대로(작업 기록 한 단계)', async () => {
    const { roots, cleanup } = await makeClub();
    try {
      const store = new StoryStore(roots);
      const start = await store.apply({ type: 'insertPhotos', at: 0, photos: [ph(1)] });
      const blockId = start.blocks[0]!.id;
      const added = await store.apply({ type: 'addNote', blockId, note: body() });
      expect(added.version).toBe(4);
      const undone = (await store.undo())!;
      expect(undone.version).toBe(start.version);
      expect(undone.blocks).toEqual(start.blocks);
      expect(undone.blocks[0]).not.toHaveProperty('notes');
    } finally {
      await cleanup();
    }
  });

  test('거절: 사진 묶음이 아닌 블록, 없는 블록, 빈 글, 1001자, 없는 글 상자', () => {
    const s = storyOf(text('t', '글'), withNotes(layoutBundle('grid', 4), aNote('n1', B(40, 824, 1120, 48))));
    fails(s, { type: 'addNote', blockId: 't', note: body() }, NOTE_ONLY_PHOTOS);
    fails(s, { type: 'updateNote', blockId: 't', noteId: 'n1', patch: { size: 40 } }, NOTE_ONLY_PHOTOS);
    fails(s, { type: 'removeNote', blockId: 't', noteId: 'n1' }, NOTE_ONLY_PHOTOS);
    fails(s, { type: 'addNote', blockId: 'nope', note: body() }, '블록을 찾을 수 없습니다');
    fails(s, { type: 'addNote', blockId: 'p', note: body({ text: ' \n ' }) }, NOTE_EMPTY);
    fails(s, { type: 'addNote', blockId: 'p', note: body({ text: '가'.repeat(1001) }) }, NOTE_TOO_LONG);
    fails(s, { type: 'updateNote', blockId: 'p', noteId: 'n1', patch: { text: '가'.repeat(1001) } }, NOTE_TOO_LONG);
    fails(s, { type: 'updateNote', blockId: 'p', noteId: 'nope', patch: { size: 40 } }, NO_NOTE);
    fails(s, { type: 'removeNote', blockId: 'p', noteId: 'nope' }, NO_NOTE);
    fails(storyOf(layoutBundle('grid', 4)), { type: 'removeNote', blockId: 'p', noteId: 'n1' }, NO_NOTE); // notes가 없는 묶음
    expect(applyCommand(s, { type: 'addNote', blockId: 'p', note: body({ text: '가'.repeat(1000) }) }, ids()).version).toBe(4);
  });

  test('updateNote: 고칠 것만 바꾸고 h를 다시 맞춘다, box는 통째로, 빈 글은 거절', () => {
    const text20 = '가'.repeat(20);
    const s = applyCommand(storyOf(layoutBundle('grid', 4)), { type: 'addNote', blockId: 'p', note: body({ text: text20, box: B(40, 900, 400, 48) }) }, ids());
    expect(notesOf(s)![0]!.box).toEqual(B(40, 900, 400, noteNeed(text20, 30, 400)));
    const bigger = notesOf(applyCommand(s, { type: 'updateNote', blockId: 'p', noteId: 'id1', patch: { size: 60 } }, ids()))![0]!;
    expect(bigger).toEqual({ id: 'id1', text: text20, box: B(40, 900, 400, noteNeed(text20, 60, 400)), size: 60, color: '#111111', align: 'left' });
    expect(bigger.box.h).toBeGreaterThan(notesOf(s)![0]!.box.h);
    // box는 통째로 바뀌고, 좁아진 폭에 맞춰 h가 다시 맞춰진다
    const narrow = notesOf(applyCommand(s, { type: 'updateNote', blockId: 'p', noteId: 'id1', patch: { box: B(0, 0, 200, 10) } }, ids()))![0]!;
    expect(narrow.box).toEqual(B(0, 0, 200, noteNeed(text20, 30, 200)));
    // 더 긴 글도 다시 잰다
    const longer = notesOf(applyCommand(s, { type: 'updateNote', blockId: 'p', noteId: 'id1', patch: { text: '가'.repeat(60) } }, ids()))![0]!;
    expect(longer.box.h).toBe(noteNeed('가'.repeat(60), 30, 400));
    const styled = notesOf(applyCommand(s, { type: 'updateNote', blockId: 'p', noteId: 'id1', patch: { color: '#FFFFFF', align: 'center' } }, ids()))![0]!;
    expect(styled).toEqual({ ...notesOf(s)![0]!, color: '#FFFFFF', align: 'center' });
    fails(s, { type: 'updateNote', blockId: 'p', noteId: 'id1', patch: { text: '' } }, NOTE_EMPTY);
  });

  test('box 없는 updateNote는 남는 높이(h − 글 높이)를 지켜 h를 다시 맞춘다: 크기 30→40→30이면 h가 돌아온다', () => {
    const text20 = '가'.repeat(20);
    const need = (size: number) => noteNeed(text20, size, 400);
    const sized = (s: Story, size: number) => applyCommand(s, { type: 'updateNote', blockId: 'p', noteId: 'n1', patch: { size } }, ids());
    // 남는 높이가 없는 글 상자: 커진 글 높이를 따라갔다가 그대로 돌아온다(전에는 h가 늘기만 했다)
    const tight = storyOf(withNotes(layoutBundle('grid', 4), aNote('n1', B(40, 900, 400, need(30)), { text: text20 })));
    const big = sized(tight, 40);
    expect(notesOf(big)![0]!.box.h).toBe(need(40));
    expect(notesOf(sized(big, 30))![0]!.box).toEqual(B(40, 900, 400, need(30)));
    // 손으로 50px 늘린 글 상자: 그 50px이 따라다닌다
    const roomy = storyOf(withNotes(layoutBundle('grid', 4), aNote('n1', B(40, 900, 400, need(30) + 50), { text: text20 })));
    expect(notesOf(sized(roomy, 40))![0]!.box.h).toBe(need(40) + 50);
    expect(notesOf(sized(sized(roomy, 40), 30))![0]!.box.h).toBe(need(30) + 50);
    // 크기는 다듬은 값으로 잰다: 200은 80
    expect(notesOf(sized(roomy, 200))![0]!).toMatchObject({ size: 80, box: B(40, 900, 400, noteNeed(text20, 80, 400) + 50) });
  });

  test('다듬은 글 상자가 지금과 같은 updateNote는 거절한다(빈 되돌리기 단계를 만들지 않는다)', () => {
    expect(NOTE_SAME).toBe('글 상자가 그대로입니다');
    const s = storyOf(withNotes(layoutBundle('grid', 4), aNote('n1', B(40, 824, 1120, 48))));
    fails(s, { type: 'updateNote', blockId: 'p', noteId: 'n1', patch: {} }, NOTE_SAME);
    fails(s, { type: 'updateNote', blockId: 'p', noteId: 'n1', patch: { text: '설명', color: '#111111', align: 'left' } }, NOTE_SAME);
    fails(s, { type: 'updateNote', blockId: 'p', noteId: 'n1', patch: { box: B(40.2, 824, 1120, 10) } }, NOTE_SAME); // 다듬으면 지금 칸
    fails(s, { type: 'updateNote', blockId: 'p', noteId: 'n1', patch: { size: 30.2 } }, NOTE_SAME); // 다듬으면 30
    expect(notesOf(applyCommand(s, { type: 'updateNote', blockId: 'p', noteId: 'n1', patch: { color: '#FFFFFF' } }, ids()))![0]!.color).toBe('#FFFFFF');
    expect(notesOf(applyCommand(s, { type: 'updateNote', blockId: 'p', noteId: 'n1', patch: { box: B(40, 825, 1120, 48) } }, ids()))![0]!.box.y).toBe(825);
  });

  test('글만 고친 updateNote(Claude)가 글을 줄이면 h도 글 높이가 준 만큼 준다; box가 있으면 h는 지금처럼 받은 h 이상', () => {
    const long = '가'.repeat(60);
    const h = noteNeed(long, 30, 400) + 40;
    const s = storyOf(withNotes(layoutBundle('grid', 4), aNote('n1', B(40, 900, 400, h), { text: long })));
    const short = notesOf(applyCommand(s, { type: 'updateNote', blockId: 'p', noteId: 'n1', patch: { text: '가'.repeat(20) } }, ids()))![0]!;
    expect(short.box.h).toBe(h - (noteNeed(long, 30, 400) - noteNeed('가'.repeat(20), 30, 400)));
    expect(short.box.h).toBeLessThan(h);
    // 화면의 글 고치기는 box를 함께 보낸다: 받은 h(지금 h)가 남는다
    const withBox = notesOf(applyCommand(s, { type: 'updateNote', blockId: 'p', noteId: 'n1', patch: { text: '가'.repeat(20), box: B(40, 900, 400, h) } }, ids()))![0]!;
    expect(withBox.box.h).toBe(h);
  });

  test('아래 끝이 heightLimit을 넘으면 너무 긴 묶음', () => {
    expect(TOO_TALL).toBe('묶음이 너무 길어집니다. 사진을 다른 묶음으로 나누세요');
    const s = storyOf(withNotes(layoutBundle('grid', 4), aNote('n1', B(40, 824, 1120, 48))));
    fails(s, { type: 'addNote', blockId: 'p', note: body({ box: B(40, 19990, 400, 48) }) }, TOO_TALL);
    fails(s, { type: 'updateNote', blockId: 'p', noteId: 'n1', patch: { box: B(40, 19990, 400, 48) } }, TOO_TALL);
    fails(s, { type: 'updateNote', blockId: 'p', noteId: 'n1', patch: { box: B(40, 19940, 400, 48), size: 60 } }, TOO_TALL); // 받은 h(48)가 아니라 다듬은 h(96)로 잰다
    expect(notesOf(applyCommand(s, { type: 'addNote', blockId: 'p', note: body({ box: B(40, 19952, 400, 48) }) }, ids()))![1]!.box.y).toBe(19952);
    // 이미 더 긴 묶음(직접 놓은 사진, 글 상자)은 그 높이까지
    const tallPhoto = storyOf(freeBundle('p', { a: B(0, 0, 600, 30000) }));
    expect(notesOf(applyCommand(tallPhoto, { type: 'addNote', blockId: 'p', note: body({ box: B(700, 29952, 400, 48) }) }, ids()))).toHaveLength(1);
    fails(tallPhoto, { type: 'addNote', blockId: 'p', note: body({ box: B(700, 29953, 400, 48) }) }, TOO_TALL);
    const tallNote = storyOf(withNotes(layoutBundle('grid', 4), aNote('n1', B(40, 25000, 400, 48))));
    expect(notesOf(applyCommand(tallNote, { type: 'addNote', blockId: 'p', note: body({ box: B(40, 25000, 400, 48) }) }, ids()))).toHaveLength(2);
  });

  test('배치 묶음의 setLayout·reorderPhoto·swapPhotos에도 글 상자는 그 자리 그대로', () => {
    const grid = withNotes(layoutBundle('grid', 4), aNote('n1', B(40, 824, 1120, 48)), aNote('n2', B(300, 300, 600, 48)));
    const s = storyOf(grid);
    const cmds: Command[] = [
      { type: 'setLayout', blockId: 'p', layout: 'row' },
      { type: 'reorderPhoto', blockId: 'p', itemId: 'p1', to: 3, aspects: GRID_A },
      { type: 'swapPhotos', blockId: 'p', a: 'p1', b: 'p4', aspects: GRID_A },
    ];
    for (const cmd of cmds) {
      const out = applyCommand(s, cmd, ids());
      expect(out).not.toEqual(s);
      expect(notesOf(out)).toEqual(grid.notes);
      expect(storyFault(out)).toBeNull();
    }
  });

  test('직접 놓은 묶음의 tidyBlock·setItemBox·setLayout에도 글 상자는 그대로, 사진 칸도 글 상자 때문에 밀리지 않는다', () => {
    const free = withNotes(freeBundle('p', { a: B(0, 0, 600, 400), b: B(0, 600, 600, 400) }), aNote('n1', B(0, 420, 600, 120)), aNote('n2', B(640, 40, 400, 96)));
    const s = storyOf(free);
    const tidy = applyCommand(s, { type: 'tidyBlock', blockId: 'p' }, ids());
    expect(boxesOf(tidy, 'p')).toEqual({ a: B(0, 0, 600, 400), b: B(0, 400, 600, 400) }); // n1 위로 당겨진다
    expect(notesOf(tidy)).toEqual(free.notes);
    const moved = applyCommand(s, { type: 'setItemBox', blockId: 'p', itemId: 'a', box: B(600, 0, 600, 400) }, ids());
    expect(boxesOf(moved, 'p')).toEqual({ a: B(600, 0, 600, 400), b: B(0, 600, 600, 400) }); // n2와 겹쳐도 그 자리
    expect(notesOf(moved)).toEqual(free.notes);
    const relaid = applyCommand(s, { type: 'setLayout', blockId: 'p', layout: 'grid' }, ids());
    expect(notesOf(relaid)).toEqual(free.notes);
    for (const out of [tidy, moved, relaid]) expect(storyFault(out)).toBeNull();
  });

  test('duplicateBlock은 글 상자도 새 id로 복사한다', () => {
    const p = withNotes(layoutBundle('grid', 4), aNote('n1', B(40, 824, 1120, 48)), aNote('n2', B(300, 300, 600, 96), { text: '둘째\n줄', color: '#F2792B' }));
    const out = applyCommand(storyOf(p), { type: 'duplicateBlock', blockId: 'p' }, ids());
    const copy = out.blocks[1] as PhotosBlock;
    const before = new Set([...p.items.map((i) => i.id), ...p.notes!.map((n) => n.id)]);
    const fresh = copy.notes!.map((n) => n.id);
    expect(fresh.every((id) => !before.has(id))).toBe(true);
    expect(new Set([...copy.items.map((i) => i.id), ...fresh]).size).toBe(6);
    const strip = (ns: Note[]) => ns.map(({ id: _id, ...rest }) => rest);
    expect(strip(copy.notes!)).toEqual(strip(p.notes!));
    expect(notesOf(out)).toEqual(p.notes); // 원본은 그대로
    expect(storyFault(out)).toBeNull();
  });

  test('마지막 사진을 빼면 묶음과 글 상자가 함께 없어지고, 다른 묶음으로 옮긴 사진은 글 상자를 두고 간다', () => {
    const one = storyOf(withNotes(layoutBundle('grid', 1), aNote('n1', B(40, 100, 400, 48))), text('t', '글'));
    const removed = applyCommand(one, { type: 'removePhoto', blockId: 'p', itemId: 'p1' }, ids());
    expect(removed.blocks.map((b) => b.id)).toEqual(['t']);
    expect(removed.version).toBe(1);

    const two = storyOf(withNotes(layoutBundle('grid', 4), aNote('n1', B(40, 824, 1120, 48))), photos('q', 1));
    const moved = applyCommand(two, { type: 'movePhoto', blockId: 'p', itemId: 'p1', to: { blockId: 'q' }, aspect: 1.5 }, ids());
    expect(notesOf(moved)).toEqual([aNote('n1', B(40, 824, 1120, 48))]);
    expect(notesOf(moved, 'q')).toBeUndefined();
    expect((moved.blocks[1] as PhotosBlock).items.map((i) => i.id)).toEqual(['q-i1', 'p1']);
    const alone = applyCommand(two, { type: 'movePhoto', blockId: 'p', itemId: 'p1', to: { at: 0 }, aspect: 1.5 }, ids());
    expect(notesOf(alone, 'id1')).toBeUndefined();
    expect(notesOf(alone)).toHaveLength(1);
  });

  test('세 명령 모두 CommandSchema를 지난다', () => {
    const cmds: Command[] = [
      { type: 'addNote', blockId: 'p', note: body() },
      { type: 'updateNote', blockId: 'p', noteId: 'n1', patch: { size: 40 } },
      { type: 'updateNote', blockId: 'p', noteId: 'n1', patch: { text: '새 글', box: B(0, 0, 200, 48), color: '#FFFFFF', align: 'center' } },
      { type: 'removeNote', blockId: 'p', noteId: 'n1' },
    ];
    for (const cmd of cmds) expect(CommandSchema.parse(cmd)).toEqual(cmd);
    expect(CommandSchema.safeParse({ type: 'addNote', blockId: 'p', note: { text: '글' } }).success).toBe(false);
    expect(CommandSchema.safeParse({ type: 'updateNote', blockId: 'p', noteId: 'n1', patch: { align: 'right' } }).success).toBe(false);
    expect(CommandSchema.safeParse({ type: 'updateNote', blockId: 'p', noteId: 'n1', patch: { box: { x: 0, y: 0 } } }).success).toBe(false);
    expect(CommandSchema.safeParse({ type: 'removeNote', blockId: 'p' }).success).toBe(false);
  });
});

describe('insertPhotos·addPhotosToBlock의 layout', () => {
  const wide = { src: { root: 'activity', path: '등록/_도구/짤/a.png' } as const, takenAt: null, aspect: 1.6 };
  const wide2 = { ...wide, src: { root: 'activity', path: '등록/_도구/짤/b.png' } as const };

  test('half로 넣고 row로 더한다, 되돌리기 한 번에 없어진다', async () => {
    const { roots, cleanup } = await makeClub();
    try {
      const store = new StoryStore(roots);
      const before = await store.load();
      const one = await store.apply({ type: 'insertPhotos', at: 0, photos: [wide], layout: 'half' });
      const block = one.blocks[0] as PhotosBlock;
      expect(block.layout).toBe('half');
      const g = bundleGeometry(block, [1.6], one.width);
      expect(g.rects[0]).toMatchObject({ x: 0, w: Math.floor(one.width / 2) });
      const two = await store.apply({ type: 'addPhotosToBlock', blockId: block.id, photos: [wide2], layout: 'row' });
      const row = two.blocks[0] as PhotosBlock;
      expect(row.layout).toBe('row');
      expect(row.items).toHaveLength(2);
      const r = bundleGeometry(row, [1.6, 1.6], two.width).rects;
      expect(r[0]!.h).toBeCloseTo(r[1]!.h, 5);
      expect(r[0]!.w + r[1]!.w).toBeCloseTo(two.width, 5);
      expect((await store.undo())!.blocks).toHaveLength(1);
      expect((await store.undo())!.blocks).toEqual(before.blocks);
    } finally {
      await cleanup();
    }
  });
  test('직접 놓은 묶음에는 ADD_LAYOUT_FREE, 맞지 않는 사진 수는 거절', () => {
    expect(ADD_LAYOUT_FREE).toBe('직접 놓은 묶음에는 배치를 함께 바꿀 수 없습니다');
    const free: PhotosBlock = { id: 'f', type: 'photos', layout: 'auto', items: [{ ...item('f1'), box: { x: 0, y: 0, w: 100, h: 100 } }] };
    expect(() => applyCommand(story(free), { type: 'addPhotosToBlock', blockId: 'f', photos: [wide], layout: 'row' }, ids())).toThrow(ADD_LAYOUT_FREE);
    expect(() => applyCommand(story(photos('b', 4)), { type: 'addPhotosToBlock', blockId: 'b', photos: [wide], layout: 'half' }, ids())).toThrow(CommandError);
    expect(() => applyCommand(empty, { type: 'insertPhotos', at: 0, photos: [wide, wide2], layout: 'half' }, ids())).toThrow(CommandError);
  });
  test('layout 없이는 지금처럼 auto', () => {
    expect(pb(applyCommand(empty, { type: 'insertPhotos', at: 0, photos: [wide] }, ids()), 0).layout).toBe('auto');
    expect(CommandSchema.safeParse({ type: 'insertPhotos', at: 0, photos: [wide], layout: 'half' }).success).toBe(true);
    expect(CommandSchema.safeParse({ type: 'addPhotosToBlock', blockId: 'x', photos: [wide], layout: 'zigzag' }).success).toBe(false);
  });
});
