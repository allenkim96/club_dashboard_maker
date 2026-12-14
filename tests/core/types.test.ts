import { expect, test } from 'vitest';
import { LAYOUT_KINDS, NEW_LAYOUTS, StorySchema, docVersion, emptyStory, type LayoutKind, type Story } from '../../src/core/types';

test('emptyStory validates', () => expect(StorySchema.parse(emptyStory('x')).width).toBe(1200));

test('emptyStory defaults', () => {
  const s = emptyStory('베르힐');
  expect(s).toEqual({ version: 1, rev: 0, title: '베르힐', width: 1200, blocks: [], exports: [] });
});

test('rejects unknown block type', () =>
  expect(() => StorySchema.parse({ ...emptyStory('x'), blocks: [{ id: 'a', type: 'video' }] })).toThrow());

test('accepts all block kinds', () => {
  const s = {
    ...emptyStory('x'),
    blocks: [
      { id: 't', type: 'text', paragraphs: ['안녕'] },
      {
        id: 'p', type: 'photos', layout: 'auto',
        items: [{
          id: 'i', src: { root: 'activity', path: '등록/a b.jpg' }, focus: { x: 0.5, y: 0.5 },
          title: { text: '제목', color: 'auto', size: 34 },
          labels: [{ id: 'l', text: '굿샷', x: 0.2, y: 0.3, rotate: -12, color: '#F2792B', size: 34 }],
        }],
      },
      { id: 'g', type: 'logo' },
    ],
  };
  expect(StorySchema.parse(s)).toEqual(s);
});

const boxItem = (patch: object = {}) => ({ id: 'i', src: { root: 'activity', path: 'a.jpg' }, focus: { x: 0.5, y: 0.5 }, labels: [], ...patch });
const withItems = (version: 1 | 2 | 3, ...items: object[]): Story =>
  ({ version, rev: 0, title: 't', width: 1200, exports: [], blocks: [{ id: 'p', type: 'photos', layout: 'row', items }] }) as unknown as Story;

test('a photo may carry box, zoom and turn, and they survive parsing', () => {
  const item = boxItem({ box: { x: 0, y: 0, w: 400, h: 300 }, zoom: 1.5, turn: 90 });
  const story = withItems(2, item);
  expect(StorySchema.parse(story)).toEqual(story);
  const bad = (patch: object) => StorySchema.safeParse(withItems(2, boxItem(patch))).success;
  expect(bad({ turn: 45 })).toBe(false);
  expect(bad({ box: { x: 'a', y: 0, w: 1, h: 1 } })).toBe(false);
  expect(StorySchema.safeParse({ ...story, version: 3 }).success).toBe(true);
  expect(StorySchema.safeParse({ ...story, version: 5 }).success).toBe(false);
});

test('docVersion is 2 when any photo has box, zoom or turn, else 1', () => {
  expect(docVersion(emptyStory('t'))).toBe(1);
  expect(docVersion(withItems(1, boxItem()))).toBe(1);
  expect(docVersion(withItems(1, boxItem(), boxItem({ box: { x: 0, y: 0, w: 80, h: 80 } })))).toBe(2);
  expect(docVersion(withItems(1, boxItem({ zoom: 2 })))).toBe(2);
  expect(docVersion(withItems(1, boxItem({ turn: 180 })))).toBe(2);
  expect(docVersion(withItems(2, boxItem()))).toBe(1);
});

/** 사진 n장(칸 없음)인 묶음 하나의 문서. */
const bundleOf = (layout: LayoutKind, n: number, patch: object = {}): Story =>
  ({ version: 1, rev: 0, title: 't', width: 1200, exports: [], blocks: [{ id: 'p', type: 'photos', layout, items: Array.from({ length: n }, (_, i) => boxItem({ id: `i${i}`, ...patch })) }] }) as unknown as Story;

test.each([
  ['5장 묶음', bundleOf('auto', 5)],
  ['circles 묶음', bundleOf('circles', 3)],
  ['5장 묶음에 칸이 있어도', bundleOf('row', 5, { box: { x: 0, y: 0, w: 80, h: 80 } })],
])('docVersion 3: %s', (_name, story) => {
  expect(docVersion(story)).toBe(3);
  expect(StorySchema.safeParse(story).success).toBe(true);
});

test('빈 자리가 있으면 docVersion 3', () => {
  const blank = (b: object): Story => ({ version: 1, rev: 0, title: 't', width: 1200, exports: [], blocks: [{ id: 'x', ...b }] }) as unknown as Story;
  const photosSpot = blank({ type: 'blank', want: 'photos', layout: 'row', hint: '조 편성', title: { text: '✍ 제목', color: 'auto', size: 34 } });
  const seqSpot = blank({ type: 'blank', want: 'sequence', hint: '' });
  expect(docVersion(photosSpot)).toBe(3); // 옛 배치여도
  expect(docVersion(seqSpot)).toBe(3);
  expect(StorySchema.parse(photosSpot)).toEqual(photosSpot);
  expect(StorySchema.parse(seqSpot)).toEqual(seqSpot);
  // 회원마다는 틀에만 있다: 문서로 읽으면 버린다. 사진 자리는 배치가 있어야 하고 14종 가운데 하나다
  expect(StorySchema.parse(blank({ type: 'blank', want: 'sequence', hint: '', perMember: true })).blocks[0]).toEqual({ id: 'x', type: 'blank', want: 'sequence', hint: '' });
  expect(StorySchema.safeParse(blank({ type: 'blank', want: 'photos', hint: '' })).success).toBe(false);
  expect(StorySchema.safeParse(blank({ type: 'blank', want: 'photos', layout: 'stack', hint: '' })).success).toBe(false);
  expect(StorySchema.safeParse(blank({ type: 'blank', want: 'video', hint: '' })).success).toBe(false);
});

test('docVersion 3: every new layout, even with one photo', () => {
  for (const kind of NEW_LAYOUTS) expect(docVersion(bundleOf(kind, 1)), kind).toBe(3);
  expect(NEW_LAYOUTS.size).toBe(8);
});

test('옛 문서는 1·2 그대로', () => {
  for (const kind of LAYOUT_KINDS.filter((k) => !NEW_LAYOUTS.has(k))) {
    for (const n of [1, 4]) {
      expect(docVersion(bundleOf(kind, n)), `${kind} ${n}`).toBe(1);
      expect(docVersion(bundleOf(kind, n, { zoom: 2 })), `${kind} ${n} zoom`).toBe(2);
    }
  }
});

test('docVersion: a note box makes version 4, and removing it restores the old version', () => {
  const note = { id: 'n1', text: '글', box: { x: 0, y: 0, w: 300, h: 48 }, size: 30, color: '#111111', align: 'left' as const };
  const item = (id: string) => ({ id, src: { root: 'activity' as const, path: `${id}.jpg` }, focus: { x: 0.5, y: 0.5 }, labels: [] });
  const withNote: Story = {
    ...emptyStory('t'),
    blocks: [
      { id: 'b', type: 'blank', want: 'photos', layout: 'auto', hint: '' },
      { id: 'p', type: 'photos', layout: 'auto', items: ['a', 'b', 'c', 'd', 'e'].map(item), notes: [note] },
    ],
  };
  expect(docVersion(withNote)).toBe(4);
  expect(StorySchema.parse({ ...withNote, version: 4 })).toBeTruthy();
  const bare: Story = { ...withNote, blocks: [withNote.blocks[0]!, { ...(withNote.blocks[1] as object), notes: undefined } as Story['blocks'][number]] };
  expect(docVersion(bare)).toBe(3);
});
