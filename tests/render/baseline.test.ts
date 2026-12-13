import { expect, test } from 'vitest';
import { renderStoryHtml } from '../../src/render/html';
import type { PhotosBlock } from '../../src/core/types';
import { B } from '../helpers/bundles';
import { SAMPLES, withoutStoryCss } from '../helpers/sampleStories';

test.each(SAMPLES)('$name renders the same HTML as before free placement', async ({ name, story, ctx }) => {
  await expect(withoutStoryCss(renderStoryHtml(story, ctx))).toMatchFileSnapshot(`./baseline/${name}.html`);
});

test('a mixed bundle renders exactly like the same bundle without boxes', () => {
  const s = SAMPLES.find((x) => x.name === 'layout-grid')!;
  const mixed = structuredClone(s.story);
  (mixed.blocks[0] as PhotosBlock).items[1]!.box = B(10, 10, 50, 50);
  expect(renderStoryHtml(mixed, s.ctx)).toBe(renderStoryHtml(s.story, s.ctx));
});
