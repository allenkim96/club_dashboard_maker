import { expect, test } from 'vitest';
import { renderStoryHtml } from '../../src/render/html';
import { SAMPLES } from '../helpers/sampleStories';

// story.css is inlined into the HTML and Git may check it out with CRLF on Windows: line endings are not what is measured.
const lf = (s: string) => s.replace(/\r\n/g, '\n');

test.each(SAMPLES)('$name renders the same HTML as before free placement', async ({ name, story, ctx }) => {
  await expect(lf(renderStoryHtml(story, ctx))).toMatchFileSnapshot(`./baseline/${name}.html`);
});
