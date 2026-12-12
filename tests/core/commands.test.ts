import { describe, expect, test, vi } from 'vitest';
import { applyCommand, CommandError, CommandSchema, type Command } from '../../src/core/commands';
import {
  emptyStory, StorySchema, type GifBlock, type PhotoItem, type PhotosBlock, type SequenceBlock, type Story, type TextBlock,
} from '../../src/core/types';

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
  test('addPhotosToBlock overflows past 4 into a new bundle after it', () => {
    const base = story(photos('b1', 3), text('t1', 'x'));
    const s = applyCommand(base, { type: 'addPhotosToBlock', blockId: 'b1', photos: [ph(1), ph(2), ph(3)] }, ids());
    expect(s.blocks.map(b => b.type)).toEqual(['photos', 'photos', 'text']);
    expect(pb(s, 0).items).toHaveLength(4);
    expect(pb(s, 0).items[3]!.src.path).toBe('p1.jpg');
    expect(pb(s, 1).items.map(i => i.src.path)).toEqual(['p2.jpg', 'p3.jpg']);
    expect(StorySchema.parse(s)).toEqual(s);
  });
  test('addPhotosToBlock on a full block puts everything in new bundles', () => {
    const s = applyCommand(story(photos('b1', 4)), { type: 'addPhotosToBlock', blockId: 'b1', photos: [ph(1)] }, ids());
    expect(pb(s, 0).items).toHaveLength(4);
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
