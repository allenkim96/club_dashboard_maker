import { expect, test } from 'vitest';
import { applyCommand } from '../../src/core/commands';
import { emptyStory } from '../../src/core/types';
import { SCRIPT } from '../helpers/sampleStories';

test('the script uses every command main has', () => expect(new Set(SCRIPT.map((c) => c.type)).size).toBe(21));

test('a story made by the old commands is saved with the same bytes', async () => {
  let n = 0;
  const story = SCRIPT.reduce((s, c) => applyCommand(s, c, () => `id${++n}`), emptyStory('기준'));
  await expect(JSON.stringify(story, null, 2) + '\n').toMatchFileSnapshot('./baseline/story-v1.json');
});
