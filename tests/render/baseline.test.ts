import { expect, test } from 'vitest';
import { renderStoryHtml } from '../../src/render/html';
import { SAMPLES, withoutStoryCss } from '../helpers/sampleStories';

test.each(SAMPLES)('$name renders the same HTML as before free placement', async ({ name, story, ctx }) => {
  await expect(withoutStoryCss(renderStoryHtml(story, ctx))).toMatchFileSnapshot(`./baseline/${name}.html`);
});
