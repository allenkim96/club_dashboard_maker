import { renderToStaticMarkup } from 'react-dom/server';
import { JSDOM } from 'jsdom';
import { describe, expect, test } from 'vitest';
import type { AssetInfo } from '../../src/core/library';
import { computeLayout } from '../../src/core/layout';
import type { AssetRef, Block, GifBlock, PhotoItem, SequenceBlock, Story } from '../../src/core/types';
import { StoryView, assetKey, resolveTitleColor, type RenderCtx } from '../../src/render/StoryView';
import { renderStoryHtml } from '../../src/render/html';
import { B, freeBundle } from '../helpers/bundles';

const ref = (p: string): AssetRef => ({ root: 'activity', path: p });
const info = (p: string, width: number, height: number, topLuma: number | null = 0.5): AssetInfo => ({
  ref: ref(p), aliases: [], kind: 'photo', name: p, bytes: 1, width, height, takenAt: null, topLuma,
});
const item = (id: string, p: string, extra: Partial<PhotoItem> = {}): PhotoItem => ({
  id, src: ref(p), focus: { x: 0.5, y: 0.5 }, labels: [], ...extra,
});
const ctxOf = (infos: AssetInfo[], logoUrl: string | null = null): RenderCtx => ({
  assets: new Map(infos.map(i => [assetKey(i.ref), i])),
  urlFor: r => `/img/${r.root}/${r.path}`,
  logoUrl,
});
const storyOf = (blocks: Block[], width = 1200): Story => ({ version: 1, rev: 0, title: 't', width, blocks, exports: [] });
const dom = (html: string) => new JSDOM(html).window.document;
const view = (story: Story, ctx: RenderCtx) => dom(renderToStaticMarkup(<StoryView story={story} ctx={ctx} />));

describe('StoryView', () => {
  test('photos block uses layout rects', () => {
    const infos = [info('a.jpg', 500, 1000), info('b.jpg', 500, 1000), info('c.jpg', 500, 1000)];
    const story = storyOf([{ id: 'b1', type: 'photos', layout: 'row', items: [item('i1', 'a.jpg'), item('i2', 'b.jpg'), item('i3', 'c.jpg')] }]);
    const d = view(story, ctxOf(infos));
    const section = d.querySelector('section[data-block-id="b1"]') as HTMLElement;
    expect(section.getAttribute('data-block-type')).toBe('photos');
    expect(section.style.paddingTop || '').toBe('');
    const photos = section.querySelector('.photos') as HTMLElement;
    expect(photos.style.width).toBe('1200px');
    expect(photos.style.height).toBe('800px');
    const figs = [...section.querySelectorAll('figure')] as HTMLElement[];
    expect(figs.map(f => f.getAttribute('data-item-id'))).toEqual(['i1', 'i2', 'i3']);
    expect(figs.map(f => f.style.width)).toEqual(['400px', '400px', '400px']);
    expect(figs.map(f => f.style.left)).toEqual(['0px', '400px', '800px']);
    expect(figs.every(f => f.style.height === '800px' && f.style.top === '0px')).toBe(true);
    const img = figs[0].querySelector('img') as HTMLImageElement;
    expect(img.getAttribute('src')).toBe('/img/activity/a.jpg');
    expect(img.getAttribute('alt')).toBe('');
    expect(img.getAttribute('draggable')).toBe('false');
    expect(img.hasAttribute('loading')).toBe(false);
  });

  test('auto title is white on dark top, dark on bright top', () => {
    expect(resolveTitleColor('auto', [0.2, 0.3])).toBe('#FFFFFF');
    expect(resolveTitleColor('auto', [0.9])).toBe('#111111');
    expect(resolveTitleColor('auto', [])).toBe('#111111');
    expect(resolveTitleColor('#F2792B', [0.9])).toBe('#F2792B');

    const infos = [info('d.jpg', 400, 300, 0.1), info('l.jpg', 400, 300, 0.95)];
    const story = storyOf([{
      id: 'b1', type: 'photos', layout: 'column',
      title: { text: '제목', color: 'auto', size: 34 },
      items: [item('i1', 'd.jpg', { title: { text: '밝은 사진', color: 'auto', size: 30 } }), item('i2', 'l.jpg')],
    }]);
    const d = view(story, ctxOf(infos));
    // block title uses only photos at y === 0 (the dark one)
    expect((d.querySelector('.title') as HTMLElement).style.color).toBe('rgb(255, 255, 255)');
    // item title uses its own photo's luma
    expect((d.querySelector('.item-title') as HTMLElement).style.color).toBe('rgb(255, 255, 255)');
    expect((d.querySelector('.title') as HTMLElement).style.textShadow).not.toBe('');
  });

  test('title wraps instead of clipping', () => {
    const infos = [info('a.jpg', 400, 300)];
    const story = storyOf([{ id: 'b1', type: 'photos', layout: 'row', title: { text: '아주 긴 제목 '.repeat(20), color: 'auto', size: 40 }, items: [item('i1', 'a.jpg')] }]);
    const d = view(story, ctxOf(infos));
    const title = d.querySelector('.title') as HTMLElement;
    expect(title.style.maxWidth).toBe('1168px'); // photo area minus 16px margin on both sides
    expect(title.style.fontSize).toBe('40px');
    expect(title.style.whiteSpace).not.toBe('nowrap');
    expect(title.style.overflow).not.toBe('hidden');
    expect(title.textContent).toBe('아주 긴 제목 '.repeat(20));
  });

  test('label is positioned in percent and rotated', () => {
    const infos = [info('a.jpg', 400, 300)];
    const label = { id: 'l1', text: '추억', x: 0.25, y: 0.5, rotate: -12, color: '#F2792B', size: 34 };
    const story = storyOf([{ id: 'b1', type: 'photos', layout: 'row', items: [item('i1', 'a.jpg', { labels: [label] })] }]);
    const el = view(story, ctxOf(infos)).querySelector('span.label[data-label-id="l1"]') as HTMLElement;
    expect(el.textContent).toBe('추억');
    expect(el.style.left).toBe('25%');
    expect(el.style.top).toBe('50%');
    expect(el.style.transform).toBe('translate(-50%, -50%) rotate(-12deg)');
    expect(el.style.fontSize).toBe('34px');
    expect(el.style.color).toBe('rgb(242, 121, 43)');
    expect(el.closest('figure')?.getAttribute('data-item-id')).toBe('i1');
    expect(el.style.maxWidth).toBe('1184px'); // 사진 폭(1200) - 16
  });

  test('label may wrap: its max width is its own photo width minus 16px', () => {
    const infos = ['a', 'b', 'c', 'd'].map((n) => info(`${n}.jpg`, 400, 300));
    const label = { id: 'l1', text: '아주 긴 글자를 사진 위에 씁니다', x: 0.9, y: 0.5, rotate: 0, color: '#F2792B', size: 34 };
    const items = ['a', 'b', 'c', 'd'].map((n, i) => item(`i${i}`, `${n}.jpg`, i === 1 ? { labels: [label] } : {}));
    const d = view(storyOf([{ id: 'b1', type: 'photos', layout: 'row', items }]), ctxOf(infos));
    const fig = d.querySelector('figure[data-item-id="i1"]') as HTMLElement;
    expect(fig.style.width).toBe('300px');
    const el = fig.querySelector('span.label') as HTMLElement;
    expect(el.style.maxWidth).toBe('284px');
    expect(el.style.whiteSpace).toBe('');
  });

  test('text block renders paragraphs with line breaks kept', () => {
    const story = storyOf([{ id: 't1', type: 'text', paragraphs: ['첫째 줄\n둘째 줄', '두 번째 문단'] }]);
    const d = view(story, ctxOf([]));
    const section = d.querySelector('section[data-block-id="t1"]') as HTMLElement;
    expect(section.getAttribute('data-block-type')).toBe('text');
    const ps = [...section.querySelectorAll('p')];
    expect(ps.map(p => p.textContent)).toEqual(['첫째 줄\n둘째 줄', '두 번째 문단']);
    expect(renderToStaticMarkup(<StoryView story={story} ctx={ctxOf([])} />)).toContain('첫째 줄\n둘째 줄');
  });

  test('focus maps to object-position', () => {
    const infos = [info('a.jpg', 400, 300)];
    const story = storyOf([{ id: 'b1', type: 'photos', layout: 'row', items: [item('i1', 'a.jpg', { focus: { x: 0.2, y: 0.8 } })] }]);
    const img = view(story, ctxOf(infos)).querySelector('figure img') as HTMLImageElement;
    expect(img.style.objectPosition).toBe('20% 80%');
  });

  test('missing asset placeholder', () => {
    const story = storyOf([{ id: 'b1', type: 'photos', layout: 'row', items: [item('i1', '없는 폴더/잃어버린 사진.jpg')] }]);
    const d = view(story, ctxOf([]));
    const fig = d.querySelector('figure.missing') as HTMLElement;
    expect(fig).not.toBeNull();
    expect(fig.textContent).toContain('잃어버린 사진.jpg');
    expect(fig.textContent).toContain('사진을 찾을 수 없습니다');
    expect(fig.querySelector('img')).toBeNull();
    // 4:3 slot at full width 1200
    expect(fig.style.width).toBe('1200px');
    expect(fig.style.height).toBe('900px');
  });

  test('logo block renders logo image, or nothing when club has no logo', () => {
    const story = storyOf([{ id: 'g1', type: 'logo' }]);
    const withLogo = view(story, ctxOf([], '/logo.png'));
    const section = withLogo.querySelector('section[data-block-id="g1"]') as HTMLElement;
    expect(section.getAttribute('data-block-type')).toBe('logo');
    expect(section.querySelector('img')?.getAttribute('src')).toBe('/logo.png');
    const without = view(story, ctxOf([], null));
    expect(without.querySelector('section')).toBeNull();
  });

  test('text is escaped', () => {
    const story = storyOf([
      { id: 't1', type: 'text', paragraphs: ['<b>x</b>'] },
      { id: 'b1', type: 'photos', layout: 'row', title: { text: '<i>t</i>', color: 'auto', size: 30 }, items: [item('i1', 'a.jpg')] },
    ]);
    const html = renderToStaticMarkup(<StoryView story={story} ctx={ctxOf([info('a.jpg', 400, 300)])} />);
    const d = dom(html);
    expect(d.querySelector('section[data-block-id="t1"] p')?.textContent).toBe('<b>x</b>');
    expect(d.querySelector('section[data-block-id="t1"] b')).toBeNull();
    expect(d.querySelector('.title i')).toBeNull();
    expect(html).not.toContain('<b>x</b>');
  });

  describe('sequence', () => {
    const vid = ref('영상/스윙.mp4');
    const cutPath = (i: number) => `등록/_도구/컷/스윙-abc123-f${String(i * 10).padStart(5, '0')}.jpg`;
    const sequenceOf = (n: number, extra: Partial<SequenceBlock> = {}): SequenceBlock => ({
      id: 's1', type: 'sequence', video: vid,
      cuts: Array.from({ length: n }, (_, i) => ({ id: `c${i}`, src: ref(cutPath(i)), t: i / 3 })), ...extra,
    });

    test('sequence: five portrait cuts in one row, equal heights, no gaps', () => {
      const infos = Array.from({ length: 5 }, (_, i) => info(cutPath(i), 1080, 1920));
      const container = view(storyOf([sequenceOf(5)], 1200), ctxOf(infos));
      const section = container.querySelector('section[data-block-id="s1"]') as HTMLElement;
      expect(section.getAttribute('data-block-type')).toBe('sequence');
      expect(section.classList.contains('sequence')).toBe(true);
      const cuts = container.querySelectorAll('.sequence figure');
      expect([...cuts].map((f) => (f as HTMLElement).style.width)).toEqual(['239px', '239px', '239px', '239px', '244px']);   // computeLayout 'row' 그대로
      expect((container.querySelector('.sequence .photos') as HTMLElement).style.height).toBe('426px');
      expect((container.querySelector('.sequence .photos') as HTMLElement).style.width).toBe('1200px');
      const figs = [...cuts] as HTMLElement[];
      expect(figs.every((f) => f.style.height === '426px' && f.style.top === '0px')).toBe(true);
      // 틈 없이: 다음 컷은 앞 컷이 끝나는 곳에서 시작하고, 마지막 컷은 폭 끝에서 끝난다
      const lefts = figs.map((f) => parseInt(f.style.left, 10));
      const widths = figs.map((f) => parseInt(f.style.width, 10));
      expect(lefts).toEqual([0, 239, 478, 717, 956]);
      expect(lefts[4]! + widths[4]!).toBe(1200);
      expect(figs.map((f) => f.getAttribute('data-cut-id'))).toEqual(['c0', 'c1', 'c2', 'c3', 'c4']);
      expect(figs.map((f) => f.querySelector('img')!.getAttribute('src'))).toEqual(Array.from({ length: 5 }, (_, i) => `/img/activity/${cutPath(i)}`));
      // 사진 칸이 아니다: 화면에서 눌러도 사진 하나가 아니라 블록 전체를 고른다
      expect(container.querySelector('.sequence figure[data-item-id]')).toBeNull();
    });

    test('sequence title sits top-left across the cuts and picks white on dark cuts', () => {
      const dark = Array.from({ length: 4 }, (_, i) => info(cutPath(i), 1080, 1920, 0.1));
      const title = { text: '1조 스윙', color: 'auto', size: 34 };
      const d = view(storyOf([sequenceOf(4, { title })], 1200), ctxOf(dark));
      const el = d.querySelector('.sequence .title') as HTMLElement;
      expect(el.textContent).toBe('1조 스윙');
      expect(el.parentElement!.classList.contains('photos')).toBe(true); // 컷 하나가 아니라 줄 전체 위에 얹힌다
      expect(el.closest('figure')).toBeNull();
      expect(el.style.color).toBe('rgb(255, 255, 255)');
      expect(el.style.fontSize).toBe('34px');
      expect(el.style.maxWidth).toBe('1168px'); // 블록 폭 - 32
      expect(el.style.textShadow).not.toBe('');
      const bright = Array.from({ length: 4 }, (_, i) => info(cutPath(i), 1080, 1920, 0.95));
      expect((view(storyOf([sequenceOf(4, { title })], 1200), ctxOf(bright)).querySelector('.sequence .title') as HTMLElement).style.color)
        .toBe('rgb(17, 17, 17)');
      const fixed = view(storyOf([sequenceOf(4, { title: { ...title, color: '#F2792B' } })], 1200), ctxOf(dark));
      expect((fixed.querySelector('.sequence .title') as HTMLElement).style.color).toBe('rgb(242, 121, 43)');
      expect(view(storyOf([sequenceOf(4)], 1200), ctxOf(dark)).querySelector('.sequence .title')).toBeNull();
    });

    test('missing cut draws the placeholder', () => {
      const infos = [0, 1, 3].map((i) => info(cutPath(i), 1080, 1920));
      const d = view(storyOf([sequenceOf(4)], 1200), ctxOf(infos));
      const figs = [...d.querySelectorAll('.sequence figure')] as HTMLElement[];
      expect(figs).toHaveLength(4);
      const missing = figs[2]!;
      expect(missing.classList.contains('missing')).toBe(true);
      expect(missing.querySelector('img')).toBeNull();
      expect(missing.textContent).toContain(cutPath(2).split('/').pop()!);
      expect(missing.textContent).toContain('사진을 찾을 수 없습니다');
      expect(figs.filter((f) => f.classList.contains('missing'))).toHaveLength(1);
      // 빈 자리는 사진처럼 4:3 비율로 줄에 들어간다
      const aspects = [1080 / 1920, 1080 / 1920, 4 / 3, 1080 / 1920];
      const layout = computeLayout(aspects, 'row', 1200);
      expect(figs.map((f) => f.style.width)).toEqual(layout.rects.map((r) => `${r.w}px`));
      expect((d.querySelector('.sequence .photos') as HTMLElement).style.height).toBe(`${layout.height}px`);
    });
  });

  describe('gif block', () => {
    const gif = (over: Partial<GifBlock> = {}): GifBlock => ({
      id: 'g1', type: 'gif', video: ref('영상/스윙 1.mp4'), from: 20, to: 49, speed: 1,
      src: ref('등록/_도구/움짤/스윙 1-abc123-f00020-00049-x1.gif'), width: 360, height: 640, bytes: 1234, ...over,
    });
    const listed: AssetInfo = { ...info('등록/_도구/움짤/스윙 1-abc123-f00020-00049-x1.gif', 360, 640, null), kind: 'gif' };
    const gifCtx = (): RenderCtx => ({ ...ctxOf([listed]), gifUrl: (r) => `/gif/${r.path}` });

    test('a gif block is one centred image at its own width', () => {
      const d = view(storyOf([{ id: 't1', type: 'text', paragraphs: ['위'] }, gif()], 1200), gifCtx());
      const section = d.querySelector('section[data-block-id="g1"]') as HTMLElement;
      expect(section.getAttribute('data-block-type')).toBe('gif');
      expect(section.classList.contains('gif-block')).toBe(true);
      const imgs = [...section.querySelectorAll('img')] as HTMLImageElement[];
      expect(imgs).toHaveLength(1);
      expect(section.children).toHaveLength(1);
      const img = imgs[0]!;
      // 화면은 gifUrl로 받은 주소(줄이지 않은 움직이는 파일)를 쓴다
      expect(img.getAttribute('src')).toBe('/gif/등록/_도구/움짤/스윙 1-abc123-f00020-00049-x1.gif');
      expect(img.style.width).toBe('360px');
      expect(img.style.height).toBe('640px');
      expect(img.getAttribute('alt')).toBe('');
      expect(img.getAttribute('draggable')).toBe('false');
      expect(section.querySelector('figure')).toBeNull();
      // 글 폭 가운데: 그림은 한 줄을 혼자 차지하고 좌우 여백이 같다
      const css = renderStoryHtml(storyOf([]), ctxOf([]));
      const at = css.indexOf('.story .gif-block img {');
      expect(at).toBeGreaterThanOrEqual(0);
      const rule = css.slice(at, css.indexOf('}', at));
      expect(rule).toContain('display: block');
      expect(rule).toContain('margin: 0 auto');
      // gifUrl이 없으면 urlFor로 받는다
      expect(view(storyOf([gif()]), ctxOf([listed])).querySelector('section[data-block-id="g1"] img')!.getAttribute('src'))
        .toBe('/img/activity/등록/_도구/움짤/스윙 1-abc123-f00020-00049-x1.gif');
    });

    test('a gif wider than the story is shown at the story width', () => {
      const wide = gif({ width: 640, height: 360 });
      const img = view(storyOf([wide], 500), gifCtx()).querySelector('section[data-block-id="g1"] img') as HTMLElement;
      expect(img.style.width).toBe('500px');
      expect(img.style.height).toBe(`${Math.round((360 * 500) / 640)}px`);
      const exact = view(storyOf([wide], 640), gifCtx()).querySelector('section[data-block-id="g1"] img') as HTMLElement;
      expect([exact.style.width, exact.style.height]).toEqual(['640px', '360px']);
    });

    test('a gif whose file is not in the asset list draws the missing placeholder at its size, with no image', () => {
      const section = view(storyOf([gif()]), { ...ctxOf([]), gifUrl: (r) => `/gif/${r.path}` }).querySelector('section[data-block-id="g1"]') as HTMLElement;
      expect(section.querySelector('img')).toBeNull();
      const figure = section.querySelector('figure.missing') as HTMLElement;
      expect([figure.style.width, figure.style.height]).toEqual(['360px', '640px']);
      expect(figure.textContent).toBe('스윙 1-abc123-f00020-00049-x1.gif움짤을 찾을 수 없습니다');
    });

    test('gifUrl returning null draws a still box of the same size instead of loading the file', () => {
      const section = view(storyOf([gif()]), { ...ctxOf([listed]), gifUrl: () => null }).querySelector('section[data-block-id="g1"]') as HTMLElement;
      expect(section.querySelector('img')).toBeNull();
      const still = section.querySelector('.gif-still') as HTMLElement;
      expect([still.style.width, still.style.height]).toEqual(['360px', '640px']);
    });

    test('a hand-edited gif with no usable size draws a placeholder, never NaN', () => {
      for (const bad of [{ width: 0 }, { height: 0 }, { width: -5 }, { width: Number.NaN }, { height: Number.POSITIVE_INFINITY }]) {
        const html = renderToStaticMarkup(<StoryView story={storyOf([gif(bad)])} ctx={gifCtx()} />);
        expect(html, JSON.stringify(bad)).not.toMatch(/NaN|Infinity/);
        const figure = dom(html).querySelector('section[data-block-id="g1"] figure.missing') as HTMLElement;
        expect(figure, JSON.stringify(bad)).not.toBeNull();
        expect([figure.style.width, figure.style.height]).toEqual(['360px', '480px']);
        expect(dom(html).querySelector('section[data-block-id="g1"] img')).toBeNull();
      }
    });
  });

  test('root has fixed width and story title is not drawn', () => {
    const story = { ...storyOf([{ id: 't1', type: 'text', paragraphs: ['a'] }], 1000), title: '출력파일이름' };
    const d = view(story, ctxOf([]));
    expect((d.querySelector('div.story') as HTMLElement).style.width).toBe('1000px');
    expect(d.body.textContent).not.toContain('출력파일이름');
  });
});

describe('renderStoryHtml', () => {
  test('renderStoryHtml is a full document with inlined css and fixed body width', () => {
    const story = storyOf([{ id: 't1', type: 'text', paragraphs: ['안녕'] }], 1080);
    const html = renderStoryHtml(story, ctxOf([]));
    expect(html.startsWith('<!doctype html>')).toBe(true);
    const d = dom(html);
    expect(d.documentElement.getAttribute('lang')).toBe('ko');
    expect(d.querySelector('meta[charset="utf-8"]')).not.toBeNull();
    const styles = d.querySelectorAll('style');
    expect(styles.length).toBe(1);
    expect(styles[0].textContent).toContain('.story');
    expect(styles[0].textContent).toContain('width: 1080px');
    expect(styles[0].textContent).toContain('background: #FFFFFF');
    expect(d.querySelector('script')).toBeNull();
    expect(d.querySelector('link')).toBeNull();
    expect(d.querySelector('div.story section[data-block-id="t1"]')?.textContent).toBe('안녕');
  });
});

describe('story.css wrapping rules', () => {
  const css = renderStoryHtml(storyOf([]), ctxOf([]));
  /** 선택자 하나의 규칙 본문(공백 정리) */
  const rule = (selector: string) => {
    const at = css.indexOf(`${selector} {`);
    expect(at, selector).toBeGreaterThanOrEqual(0);
    return css.slice(at, css.indexOf('}', at)).replace(/\s+/g, ' ');
  };

  test('paragraphs, titles and labels wrap Korean at word boundaries', () => {
    for (const sel of ['.story .text-block p', '.story .title, .story .item-title', '.story .label']) {
      expect(rule(sel), sel).toContain('word-break: keep-all');
      expect(rule(sel), sel).toContain('overflow-wrap: anywhere');
    }
  });

  test('sequence cuts have square corners and no gap', () => {
    const cut = rule('.story .sequence figure');
    expect(cut).toContain('border-radius: 0');
    expect(cut).toContain('margin: 0');
    expect(cut).toContain('border: 0');
  });

  test('consecutive paragraphs are one blank line apart', () => {
    expect(rule('.story .text-block p + p')).toContain('margin-top: 1.7em');
  });

  test('a framed photo whose file is missing keeps its white frame', () => {
    // .framed.missing를 고르는 규칙의 배경: 흰 테두리(#FFFFFF)만 있어야 한다. 회색은 안쪽 칸(.missing-fill)이 깐다.
    const backgrounds = [...css.matchAll(/([^{}]+)\{([^}]*)\}/g)]
      .filter(([, sel]) => sel!.split(',').some((s) => s.trim() === '.story figure.framed.missing'))
      .flatMap(([, , body]) => [...body!.matchAll(/(?:^|;)\s*background\s*:\s*([^;]+)/g)].map((m) => m[1]!.trim()));
    expect(backgrounds).toEqual(['#FFFFFF']);
    expect(rule('.story figure .missing-fill')).toContain('background: #EEEEEE');
  });

  test('labels are centred, may wrap, and are not narrowed by their position', () => {
    const label = rule('.story .label');
    expect(label).not.toContain('nowrap');
    expect(label).toContain('text-align: center');
    expect(label).toContain('width: max-content');
  });
});

describe('free bundles', () => {
  const infos = [info('a.jpg', 400, 300, 0.2), info('b.jpg', 400, 300, 0.2)];
  const fig = (d: Document, id: string) => d.querySelector(`figure[data-item-id="${id}"]`) as HTMLElement;
  const place = (f: HTMLElement) => [f.style.left, f.style.top, f.style.width, f.style.height];

  test('a free bundle draws each figure at its box and is as tall as the lowest bottom', () => {
    const d = view(storyOf([freeBundle('p', { a: B(0, 0, 400, 300), b: B(600, 100, 400, 500) })]), ctxOf(infos));
    expect(place(fig(d, 'b'))).toEqual(['600px', '100px', '400px', '500px']);
    expect(place(fig(d, 'a'))).toEqual(['0px', '0px', '400px', '300px']);
    expect((d.querySelector('.photos') as HTMLElement).style.height).toBe('600px');
  });

  test('hand-edited overlapping boxes are drawn repaired (예 9)', () => {
    const d = view(storyOf([freeBundle('p', { a: B(0, 0, 400, 400), b: B(100, 100, 400, 300) })]), ctxOf(infos));
    expect(fig(d, 'b').style.top).toBe('400px');
  });

  test('a missing photo in a free bundle is a grey box at its box', () => {
    const d = view(storyOf([freeBundle('p', { a: B(0, 0, 400, 300), gone: B(600, 50, 300, 200) })]), ctxOf(infos));
    const f = fig(d, 'gone');
    expect(f.classList.contains('missing')).toBe(true);
    expect(place(f)).toEqual(['600px', '50px', '300px', '200px']);
  });

  test('block title colour in a free bundle comes from the photo under the title line', () => {
    const titled = (a: ReturnType<typeof B>) => {
      const b = freeBundle('p', { a });
      b.title = { text: '제목', color: 'auto', size: 34 };
      return (view(storyOf([b]), ctxOf(infos)).querySelector('.title') as HTMLElement).style.color;
    };
    expect(titled(B(0, 0, 600, 400))).toBe('rgb(255, 255, 255)');
    expect(titled(B(0, 100, 600, 400))).toBe('rgb(17, 17, 17)');
  });
});

describe('zoom and turn', () => {
  const infos = [info('a.jpg', 600, 400), info('b.jpg', 600, 400)];
  const one = (extra: Partial<PhotoItem>) =>
    view(storyOf([{ id: 'p', type: 'photos', layout: 'row', items: [item('a', 'a.jpg', extra)] }]), ctxOf(infos));
  const figOf = (d: Document) => d.querySelector('figure[data-item-id="a"]') as HTMLElement;
  const turnOf = (d: Document) => figOf(d).querySelector(':scope > span.turn') as HTMLElement;
  const imgOf = (d: Document) => figOf(d).querySelector('img') as HTMLElement;
  const place = (el: HTMLElement) => [el.style.left, el.style.top, el.style.width, el.style.height];

  test('zoom scales the image about the focus point', () => {
    const d = one({ focus: { x: 0.2, y: 0.5 }, zoom: 2 });
    const img = imgOf(d);
    expect(img.parentElement).toBe(figOf(d)); // 감싸는 요소 없이 같은 img
    expect(turnOf(d)).toBeNull();
    expect(img.style.objectPosition).toBe('20% 50%');
    expect(img.style.transform).toBe('scale(2)');
    expect(img.style.transformOrigin).toBe('20% 50%');
  });

  test('a hand-edited zoom is drawn inside 1..4', () => {
    expect(imgOf(one({ zoom: 9 })).style.transform).toBe('scale(4)');
    const small = imgOf(one({ zoom: 0.5 }));
    expect(small.style.transform).toBe('');
    expect(small.style.transformOrigin).toBe('');
    expect(small.getAttribute('style')).toBe('object-position:50% 50%'); // 확대 없는 사진과 같다
  });

  test('turn 90 wraps the image in a turned box with swapped sides', () => {
    const d = one({ box: B(0, 0, 300, 500), focus: { x: 0.2, y: 0.5 }, turn: 90 });
    expect(place(figOf(d))).toEqual(['0px', '0px', '300px', '500px']);
    const span = turnOf(d);
    expect(span).not.toBeNull();
    expect(place(span)).toEqual(['-100px', '100px', '500px', '300px']);
    expect(span.style.transform).toBe('rotate(90deg)');
    const img = imgOf(d);
    expect(img.parentElement).toBe(span);
    expect(figOf(d).querySelectorAll('img')).toHaveLength(1);
    expect(img.style.objectPosition).toBe('50% 80%'); // (u, v) = (focus.y, 1 − focus.x)
  });

  test('turn 180 keeps the box and mirrors the focus', () => {
    const d = one({ box: B(0, 0, 300, 500), focus: { x: 0.2, y: 0.5 }, turn: 180 });
    const span = turnOf(d);
    expect(place(span)).toEqual(['0px', '0px', '300px', '500px']);
    expect(span.style.transform).toBe('rotate(180deg)');
    expect(imgOf(d).parentElement).toBe(span);
    expect(imgOf(d).style.objectPosition).toBe('80% 50%'); // (1 − focus.x, 1 − focus.y)
  });

  test('a turned focus is written without float noise, and with no transform-origin when not zoomed', () => {
    // focus.x 0.7: 1 − 0.7 = 0.30000000000000004 → '30.000000000000004%'가 되지 않는다
    const styleOf = (turn: 90 | 270) => imgOf(one({ box: B(0, 0, 300, 500), focus: { x: 0.7, y: 0.7 }, turn })).getAttribute('style');
    expect(styleOf(90)).toBe('object-position:70% 30%');
    expect(styleOf(270)).toBe('object-position:30% 70%');
  });

  test('turn and zoom together: the span turns, the image scales about (u, v) inside it', () => {
    const d = one({ box: B(0, 0, 300, 500), focus: { x: 0.2, y: 0.5 }, turn: 90, zoom: 2 });
    const span = turnOf(d);
    expect(span.style.transform).toBe('rotate(90deg)');
    const img = imgOf(d);
    expect(img.parentElement).toBe(span);
    expect([img.style.objectPosition, img.style.transform, img.style.transformOrigin]).toEqual(['50% 80%', 'scale(2)', '50% 80%']);
  });

  test('a box whose sides differ by an odd number gets a turned span half a px larger on every side', () => {
    // 칸 301×500: 정확한 자리는 left −99.5, top 99.5, 500×301. 가운데(150.5, 250)를 그대로 두고 정수 px로 넉넉히 잡는다
    const at = (turn: 90 | 180 | 270) => place(turnOf(one({ box: B(0, 0, 301, 500), turn })));
    expect(at(90)).toEqual(['-100px', '99px', '501px', '302px']);
    expect(at(270)).toEqual(['-100px', '99px', '501px', '302px']);
    expect(at(180)).toEqual(['0px', '0px', '301px', '500px']); // 180도는 칸 그대로라 반 px가 없다
  });

  test('a template bundle lays a turned photo out with its turned aspect', () => {
    const items = [item('a', 'a.jpg'), item('b', 'b.jpg', { turn: 90 })];
    const d = view(storyOf([{ id: 'p', type: 'photos', layout: 'row', items }]), ctxOf(infos));
    const layout = computeLayout([1.5, 1 / 1.5], 'row', 1200);
    const figs = [...d.querySelectorAll('figure')] as HTMLElement[];
    expect(figs.map(place)).toEqual(layout.rects.map((r) => [`${r.x}px`, `${r.y}px`, `${r.w}px`, `${r.h}px`]));
    expect((d.querySelector('.photos') as HTMLElement).style.height).toBe(`${layout.height}px`);
  });
});

describe('looks: face cards and framed photos', () => {
  const infos = [info('a.jpg', 800, 600), info('b.jpg', 800, 600), info('c.jpg', 800, 600)];
  const named = (id: string, p: string, extra: Partial<PhotoItem> = {}) => item(id, p, extra);

  test('circles bundle: photo inside a circle, name under it', () => {
    const story = storyOf([{
      id: 'b1', type: 'photos', layout: 'circles',
      items: [
        named('i1', 'a.jpg'),
        named('i2', 'b.jpg', { title: { text: '테디', color: 'auto', size: 40 } }),
        named('i3', 'c.jpg'),
      ],
    }]);
    const d = view(story, ctxOf(infos));
    const faces = [...d.querySelectorAll('figure.face')] as HTMLElement[];
    expect(faces).toHaveLength(3);
    const circles = faces.map(f => f.querySelector('.face-circle') as HTMLElement);
    expect(circles.map(c => [c.style.width, c.style.height])).toEqual([['336px', '336px'], ['336px', '336px'], ['336px', '336px']]);
    expect(circles.every(c => c.style.left === '0px' && c.style.top === '0px' && c.querySelector('img'))).toBe(true);
    const names = [...d.querySelectorAll('.face-name')] as HTMLElement[];
    expect(names).toHaveLength(1); // 제목이 없으면 이름 자리를 그리지 않는다
    expect(names[0].textContent).toBe('테디');
    expect(names[0].style.color).toBe('rgb(17, 17, 17)'); // auto = #111111
    expect(names[0].style.top).toBe('336px');
    expect(names[0].style.height).toBe('84px');
    expect(d.querySelector('.item-title')).toBeNull();
  });

  test('a chosen name color is kept', () => {
    const story = storyOf([{ id: 'b1', type: 'photos', layout: 'circles', items: [named('i1', 'a.jpg', { title: { text: '이름', color: '#F2792B', size: 30 } })] }]);
    const name = view(story, ctxOf(infos)).querySelector('.face-name') as HTMLElement;
    expect(name.style.color).toBe('rgb(242, 121, 43)');
  });

  test('a turned face card turns its picture inside the circle square', () => {
    const story = storyOf([{ id: 'b1', type: 'photos', layout: 'circles', items: [named('i1', 'a.jpg', { turn: 90 })] }]);
    const circle = view(story, ctxOf(infos)).querySelector('.face-circle') as HTMLElement;
    const turn = circle.querySelector('.turn') as HTMLElement;
    expect(turn.style.transform).toBe('rotate(90deg)');
    expect(turn.style.width).toBe(circle.style.width);
    expect(turn.style.height).toBe(circle.style.height);
  });

  test('a missing photo in a face card is a gray circle', () => {
    const story = storyOf([{ id: 'b1', type: 'photos', layout: 'circles', items: [named('i1', 'gone.jpg')] }]);
    const d = view(story, ctxOf([]));
    const circle = d.querySelector('figure.face.missing .face-circle.missing-fill') as HTMLElement;
    expect(circle.textContent).toContain('사진을 찾을 수 없습니다');
  });

  test('inset: photos 2 and 3 are framed and drawn after every plain photo, whatever the items order', () => {
    const tp = storyOf([{ id: 'b1', type: 'photos', layout: 'inset', items: [named('i1', 'a.jpg'), named('i2', 'b.jpg'), named('i3', 'c.jpg')] }]);
    const d = view(tp, ctxOf(infos));
    expect([...d.querySelectorAll('figure')].map(f => f.getAttribute('data-item-id'))).toEqual(['i1', 'i2', 'i3']);
    expect([...d.querySelectorAll('figure.framed')].map(f => f.getAttribute('data-item-id'))).toEqual(['i2', 'i3']);

    // 직접 놓은 속 사진 5장: items[1], items[2]가 떠 있는 사진(framed)이고 items 차례로는 plain인 p4, p5보다 앞이다.
    // 나중에 그린 사진이 위에 오므로 떠 있는 사진은 plain 사진을 모두 그린 뒤에 그려야 바탕 위에 보인다.
    const five = [...infos, info('d.jpg', 800, 600), info('e.jpg', 800, 600)];
    const free = storyOf([{
      id: 'b1', type: 'photos', layout: 'inset',
      items: [
        named('base', 'a.jpg', { box: B(0, 0, 1200, 800) }),
        named('f1', 'b.jpg', { box: B(788, 268, 360, 480) }),
        named('f2', 'c.jpg', { box: B(52, 600, 360, 480) }), // 바탕과 p4에 함께 걸친다
        named('p4', 'd.jpg', { box: B(0, 800, 600, 400) }),
        named('p5', 'e.jpg', { box: B(600, 800, 600, 400) }),
      ],
    }]);
    const fd = view(free, ctxOf(five));
    expect([...fd.querySelectorAll('figure')].map(f => f.getAttribute('data-item-id'))).toEqual(['base', 'p4', 'p5', 'f1', 'f2']);
    expect([...fd.querySelectorAll('figure.framed')].map(f => f.getAttribute('data-item-id'))).toEqual(['f1', 'f2']);
  });

  test('a framed photo draws its img 14px inside every side', () => {
    const tp = storyOf([{ id: 'b1', type: 'photos', layout: 'inset', items: [named('i1', 'a.jpg'), named('i2', 'b.jpg')] }]);
    const f = view(tp, ctxOf(infos)).querySelector('figure.framed') as HTMLElement;
    const w = parseFloat(f.style.width);
    const h = parseFloat(f.style.height);
    const pic = f.querySelector('.pic') as HTMLElement;
    expect([pic.style.left, pic.style.top]).toEqual(['14px', '14px']);
    expect([parseFloat(pic.style.width), parseFloat(pic.style.height)]).toEqual([w - 28, h - 28]);
    expect(pic.querySelector('img')).not.toBeNull();
  });

  test('a framed photo keeps its title overlay on the whole card', () => {
    const tp = storyOf([{ id: 'b1', type: 'photos', layout: 'inset', items: [named('i1', 'a.jpg'), named('i2', 'b.jpg', { title: { text: '속', color: '#111111', size: 30 } })] }]);
    const f = view(tp, ctxOf(infos)).querySelector('figure.framed') as HTMLElement;
    expect(f.querySelector('.item-title')?.textContent).toBe('속');
  });

  test('old bundles carry no face or framed classes and no wrappers', () => {
    for (const layout of ['auto', 'row', 'column', 'bigTop', 'grid', 'half', 'inset'] as const) {
      const n = layout === 'inset' ? 1 : 3;
      const story = storyOf([{ id: 'b1', type: 'photos', layout, items: infos.slice(0, n).map((a, i) => named(`i${i}`, a.ref.path)) }]);
      const d = view(story, ctxOf(infos));
      expect(d.querySelector('.face, .framed, .face-circle, .pic, .face-name')).toBeNull();
      expect(d.querySelector('figure > img')).not.toBeNull();
    }
  });
});

describe('빈 자리', () => {
  const title = { text: 'Theo : ✍ 한 줄 평', color: 'auto', size: 34 };
  const text = (el: Element | null) => el?.textContent ?? null;

  test('BlankView: 점선 칸, 안내·"사진을 끌어 놓으세요"·배치 이름이 보인다', () => {
    const story = storyOf([
      { id: 'x', type: 'blank', want: 'photos', layout: 'circles', hint: '조 편성' },
      { id: 'y', type: 'blank', want: 'photos', layout: 'grid3', hint: '', title: { ...title, text: '✍ 제목' } },
    ]);
    const d = view(story, ctxOf([]));
    const x = d.querySelector('section[data-block-id="x"]') as HTMLElement;
    expect(x.getAttribute('data-block-type')).toBe('blank');
    expect(x.className).toBe('blank');
    expect((x.querySelector('.blank-box') as HTMLElement).style.height).toBe('360px');
    expect(text(x.querySelector('.blank-hint'))).toBe('조 편성');
    expect(text(x.querySelector('.blank-do'))).toBe('사진을 끌어 놓으세요');
    expect(text(x.querySelector('.blank-layout'))).toBe('동그라미 얼굴');
    expect(x.querySelector('.blank-title')).toBeNull();
    expect(x.querySelector('figure, img')).toBeNull();
    // 안내가 없으면 배치 이름이 안내 자리에 온다(두 번 쓰지 않는다). 제목이 있으면 보인다
    const y = d.querySelector('section[data-block-id="y"]') as HTMLElement;
    expect(text(y.querySelector('.blank-hint'))).toBe('3열 격자');
    expect(y.querySelector('.blank-layout')).toBeNull();
    expect(text(y.querySelector('.blank-title'))).toBe('✍ 제목');
  });

  test('BlankView: 연속 컷 자리는 안내·제목 글·"눌러서 영상을 고르세요", 높이는 폭에 비례', () => {
    const story = storyOf([
      { id: 's', type: 'blank', want: 'sequence', hint: '회원별 스윙', title },
      { id: 'z', type: 'blank', want: 'sequence', hint: '' },
      { id: 'p', type: 'blank', want: 'photos', layout: 'row', hint: '' },
    ], 600);
    const d = view(story, ctxOf([]));
    const s = d.querySelector('section[data-block-id="s"]') as HTMLElement;
    expect((s.querySelector('.blank-box') as HTMLElement).style.height).toBe('120px'); // 240 × 600 / 1200
    expect(text(s.querySelector('.blank-hint'))).toBe('회원별 스윙');
    expect(text(s.querySelector('.blank-title'))).toBe('Theo : ✍ 한 줄 평');
    expect(text(s.querySelector('.blank-do'))).toBe('눌러서 영상을 고르세요');
    expect(s.querySelector('.blank-layout')).toBeNull();
    const z = d.querySelector('section[data-block-id="z"]') as HTMLElement;
    expect(text(z.querySelector('.blank-hint'))).toBe('연속 컷');
    expect(z.querySelector('.blank-title')).toBeNull();
    expect((d.querySelector('section[data-block-id="p"] .blank-box') as HTMLElement).style.height).toBe('180px');
  });

  test('글 상자가 있는 묶음: has-notes, 받침 높이, 사진 뒤 제목 앞에 글 상자, 흰 글씨만 그림자', () => {
    const infos = [info('a.jpg', 500, 1000)];
    const notes = [
      { id: 'n1', text: '첫째 글', box: { x: 10, y: 20, w: 300, h: 60 }, size: 30, color: '#111111', align: 'left' as const },
      { id: 'n2', text: '둘째 글', box: { x: 40, y: 500, w: 400, h: 100 }, size: 40, color: '#ffffff', align: 'center' as const },
    ];
    const story = storyOf([{
      id: 'b1', type: 'photos', layout: 'row', items: [item('i1', 'a.jpg')], notes,
      title: { text: '제목', color: 'auto', size: 34 },
    }]);
    const d = view(story, ctxOf(infos));
    const photos = d.querySelector('section[data-block-id="b1"] .photos') as HTMLElement;
    expect(photos.className).toBe('photos has-notes');
    expect(photos.style.width).toBe('1200px');
    expect(photos.style.height).toBe('');
    const kids = [...photos.children] as HTMLElement[];
    expect(kids.map(k => k.tagName.toLowerCase() + '.' + k.className)).toEqual(['div.photos-base', 'figure.', 'div.note', 'div.note', 'div.title']);
    expect(kids[0].style.height).toBe(`${computeLayout([0.5], 'row', 1200).height}px`);
    const [n1, n2] = [kids[2], kids[3]];
    expect([n1.getAttribute('data-note-id'), n2.getAttribute('data-note-id')]).toEqual(['n1', 'n2']);
    expect(n1.textContent).toBe('첫째 글');
    expect([n1.style.marginLeft, n1.style.marginTop, n1.style.width, n1.style.minHeight, n1.style.fontSize, n1.style.color, n1.style.textAlign])
      .toEqual(['10px', '20px', '300px', '60px', '30px', 'rgb(17, 17, 17)', 'left']);
    expect([n2.style.marginLeft, n2.style.marginTop, n2.style.width, n2.style.minHeight, n2.style.fontSize, n2.style.color, n2.style.textAlign])
      .toEqual(['40px', '500px', '400px', '100px', '40px', 'rgb(255, 255, 255)', 'center']);
    expect(n1.style.textShadow).toBe('');
    expect(n2.style.textShadow).not.toBe('');
  });

  test('글 상자가 없는 묶음은 has-notes도 받침도 없고 높이는 그대로', () => {
    const infos = [info('a.jpg', 500, 1000)];
    const story = storyOf([
      { id: 'b1', type: 'photos', layout: 'row', items: [item('i1', 'a.jpg')] },
      { id: 'b2', type: 'photos', layout: 'row', items: [item('i1', 'a.jpg')], notes: [] },
    ]);
    const d = view(story, ctxOf(infos));
    for (const id of ['b1', 'b2']) {
      const photos = d.querySelector(`section[data-block-id="${id}"] .photos`) as HTMLElement;
      expect(photos.className).toBe('photos');
      expect(photos.querySelector('.photos-base')).toBeNull();
      expect(photos.style.height).toBe(`${computeLayout([0.5], 'row', 1200).height}px`);
    }
  });
});
