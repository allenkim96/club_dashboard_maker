import { describe, expect, test } from 'vitest';
import { applyCommand, CommandError, CommandSchema, type Command } from '../../src/core/commands';
import { emptyStory, StorySchema, type PhotoItem, type PhotosBlock, type Story, type TextBlock } from '../../src/core/types';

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
