import { expect, test } from 'vitest';
import { StorySchema, docVersion, emptyStory, type Story } from '../../src/core/types';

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
const withItems = (version: 1 | 2, ...items: object[]): Story =>
  ({ version, rev: 0, title: 't', width: 1200, exports: [], blocks: [{ id: 'p', type: 'photos', layout: 'row', items }] }) as unknown as Story;

test('a photo may carry box, zoom and turn, and they survive parsing', () => {
  const item = boxItem({ box: { x: 0, y: 0, w: 400, h: 300 }, zoom: 1.5, turn: 90 });
  const story = withItems(2, item);
  expect(StorySchema.parse(story)).toEqual(story);
  const bad = (patch: object) => StorySchema.safeParse(withItems(2, boxItem(patch))).success;
  expect(bad({ turn: 45 })).toBe(false);
  expect(bad({ box: { x: 'a', y: 0, w: 1, h: 1 } })).toBe(false);
  expect(StorySchema.safeParse({ ...story, version: 3 }).success).toBe(false);
});

test('docVersion is 2 when any photo has box, zoom or turn, else 1', () => {
  expect(docVersion(emptyStory('t'))).toBe(1);
  expect(docVersion(withItems(1, boxItem()))).toBe(1);
  expect(docVersion(withItems(1, boxItem(), boxItem({ box: { x: 0, y: 0, w: 80, h: 80 } })))).toBe(2);
  expect(docVersion(withItems(1, boxItem({ zoom: 2 })))).toBe(2);
  expect(docVersion(withItems(1, boxItem({ turn: 180 })))).toBe(2);
  expect(docVersion(withItems(2, boxItem()))).toBe(1);
});
