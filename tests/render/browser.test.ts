/**
 * 저장되는 이미지와 같은 HTML을 실제 브라우저(Chrome 또는 Edge)로 배치해 본다:
 * 한글 줄바꿈, 문단 사이 한 줄, 사진 가장자리의 긴 자유 글자.
 */
import { chromium, type Browser, type Page } from 'playwright-core';
import sharp from 'sharp';
import { afterAll, beforeAll, expect, test } from 'vitest';
import type { AssetInfo } from '../../src/core/library';
import type { Block, Label, PhotoItem, Story } from '../../src/core/types';
import { renderStoryHtml } from '../../src/render/html';
import { B, freeBundle } from '../helpers/bundles';
import { assetKey, type RenderCtx } from '../../src/render/StoryView';

let browser: Browser;
let page: Page;
let photoUrl = '';

beforeAll(async () => {
  for (const channel of ['chrome', 'msedge'] as const) {
    try {
      browser = await chromium.launch({ channel, headless: true });
      break;
    } catch {
      // 다음 채널
    }
  }
  if (!browser) throw new Error('이 검사에는 Chrome 또는 Edge가 필요합니다');
  page = await browser.newPage({ viewport: { width: 1200, height: 1000 } });
  const png = await sharp({ create: { width: 4, height: 3, channels: 3, background: '#406080' } }).png().toBuffer();
  photoUrl = `data:image/png;base64,${png.toString('base64')}`;
}, 60_000);

afterAll(async () => {
  await browser?.close();
});

const info = (p: string): AssetInfo => ({
  ref: { root: 'activity', path: p }, aliases: [], kind: 'photo', name: p, bytes: 1, width: 400, height: 300, takenAt: null, topLuma: 0.5,
});
const item = (id: string, labels: Label[] = []): PhotoItem => ({ id, src: { root: 'activity', path: `${id}.jpg` }, focus: { x: 0.5, y: 0.5 }, labels });
const label = (id: string, x: number, text: string): Label => ({ id, text, x, y: 0.5, rotate: 0, color: '#F2792B', size: 34 });

async function show(blocks: Block[]): Promise<void> {
  const story: Story = { version: 1, rev: 0, title: 't', width: 1200, blocks, exports: [] };
  const ids = blocks.flatMap((b) => (b.type === 'photos' ? b.items.map((i) => i.id) : []));
  const ctx: RenderCtx = { assets: new Map(ids.map((i) => [assetKey({ root: 'activity', path: `${i}.jpg` }), info(`${i}.jpg`)])), urlFor: () => photoUrl, logoUrl: null };
  await page.setContent(renderStoryHtml(story, ctx), { waitUntil: 'load' });
}

test('two paragraphs in one text block are one blank line apart', async () => {
  await show([
    { id: 'one', type: 'text', paragraphs: ['첫 문단'] },
    { id: 'two', type: 'text', paragraphs: ['첫 문단', '둘째 문단'] },
  ]);
  const heights = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('section[data-block-id]')].map((s) => s.offsetHeight));
  const line = 30 * 1.7; // 글자 30px, 줄 높이 1.7
  expect(heights[0]).toBe(24 + line);
  expect(heights[1]).toBe(24 + line * 3); // 줄, 빈 줄, 줄
}, 30_000);

test('Korean paragraphs break between words, not inside them', async () => {
  const text = '비가그친뒤에는 동호회원들이다함께 첫티샷을시원하게 쳤습니다 '.repeat(8).trim();
  await show([{ id: 't', type: 'text', paragraphs: [text] }]);
  const midWordBreaks = await page.evaluate(() => {
    const p = document.querySelector('section[data-block-id="t"] p')!;
    const node = p.firstChild as Text;
    const tops: number[] = [];
    for (let i = 0; i < node.length; i++) {
      const r = document.createRange();
      r.setStart(node, i);
      r.setEnd(node, i + 1);
      tops.push(Math.round(r.getBoundingClientRect().top));
    }
    const s = node.data;
    let bad = 0;
    let lines = 1;
    for (let i = 1; i < s.length; i++) {
      if (tops[i] !== tops[i - 1] && s[i] !== ' ' && s[i - 1] !== ' ') bad++;
      if (tops[i]! > tops[i - 1]! && s[i] !== ' ') lines++;
    }
    return { bad, lines };
  });
  expect(midWordBreaks.lines).toBeGreaterThan(1);
  expect(midWordBreaks.bad).toBe(0);
}, 30_000);

test('a long label in a 300px photo wraps inside the photo, wherever it sits', async () => {
  const words = '아주 긴 글자를 사진 위에 씁니다';
  const items = [item('a'), item('b', [label('mid', 0.5, words)]), item('c', [label('edge', 0.85, words)]), item('d')];
  await show([{ id: 'p', type: 'photos', layout: 'row', items }]);
  const got = await page.evaluate(() => {
    const rect = (el: Element) => el.getBoundingClientRect();
    const one = (id: string) => {
      const el = document.querySelector<HTMLElement>(`.label[data-label-id="${id}"]`)!;
      const fig = rect(el.closest('figure')!);
      const r = rect(el);
      return { w: el.offsetWidth, h: el.offsetHeight, figW: fig.width, align: getComputedStyle(el).textAlign, inside: r.left >= fig.left && r.right <= fig.right && r.top >= fig.top && r.bottom <= fig.bottom };
    };
    return { mid: one('mid'), edge: one('edge') };
  });
  expect(got.mid.figW).toBe(300);
  expect(got.mid.w).toBeLessThanOrEqual(284);
  expect(got.mid.h).toBeGreaterThan(34 * 1.2); // 한 줄에 다 들어가지 않아 줄을 바꿨다
  expect(got.mid.inside).toBe(true);
  expect(got.mid.align).toBe('center');
  // 오른쪽 가장자리 가까이 두어도 더 좁게 접히지 않는다(자리와 상관없이 같은 크기).
  expect([got.edge.w, got.edge.h]).toEqual([got.mid.w, got.mid.h]);
}, 30_000);

test('the empty place in a free bundle is white paper', async () => {
  await show([freeBundle('p', { a: B(0, 0, 400, 300), b: B(800, 0, 400, 300) })]);
  const at = async (x: number, y: number) => {
    const png = await page.screenshot({ clip: { x, y, width: 1, height: 1 } });
    const { data } = await sharp(png).raw().toBuffer({ resolveWithObject: true });
    return [data[0], data[1], data[2]];
  };
  expect(await at(600, 12 + 150)).toEqual([255, 255, 255]);
  expect(await at(200, 12 + 150)).toEqual([0x40, 0x60, 0x80]);
}, 30_000);
