import { expect, test } from 'vitest';
import { StorySchema, emptyStory } from '../../src/core/types';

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
