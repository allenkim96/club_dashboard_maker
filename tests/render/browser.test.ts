/**
 * 저장되는 이미지와 같은 HTML을 실제 브라우저(Chrome 또는 Edge)로 배치해 본다:
 * 한글 줄바꿈, 문단 사이 한 줄, 사진 가장자리의 긴 자유 글자.
 */
import { chromium, type Browser, type Page } from 'playwright-core';
import sharp from 'sharp';
import { afterAll, beforeAll, expect, test } from 'vitest';
import type { AssetInfo } from '../../src/core/library';
import type { Block, Box, Label, Note, PhotoItem, PhotosBlock, Story } from '../../src/core/types';
import { renderStoryHtml } from '../../src/render/html';
import { noteNeed } from '../../src/core/notes';
import { B, bundle, freeBundle, photoItem } from '../helpers/bundles';
import { assetKey, type RenderCtx } from '../../src/render/StoryView';

let browser: Browser;
let page: Page;
let photoUrl = '';
/** 600×400, 네 칸의 색이 다른 사진(PNG data URL). */
let quadUrl = '';

type RGB = [number, number, number];
const COLOURS: Record<string, RGB> = {
  red: [0xd0, 0x00, 0x00], green: [0x00, 0xa0, 0x00], blue: [0x00, 0x00, 0xd0], yellow: [0xd0, 0xd0, 0x00],
  photo: [0x40, 0x60, 0x80], grey: [0xe6, 0xe6, 0xe6], white: [0xff, 0xff, 0xff],
};

async function quadPhoto(): Promise<string> {
  const w = 600;
  const h = 400;
  const raw = Buffer.alloc(w * h * 3);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const c = y < h / 2 ? (x < w / 2 ? COLOURS.red! : COLOURS.green!) : (x < w / 2 ? COLOURS.blue! : COLOURS.yellow!);
      raw.set(c, (y * w + x) * 3);
    }
  }
  const png = await sharp(raw, { raw: { width: w, height: h, channels: 3 } }).png().toBuffer();
  return `data:image/png;base64,${png.toString('base64')}`;
}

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
  quadUrl = await quadPhoto();
}, 60_000);

afterAll(async () => {
  await browser?.close();
});

const info = (p: string): AssetInfo => ({
  ref: { root: 'activity', path: p }, aliases: [], kind: 'photo', name: p, bytes: 1, width: 400, height: 300, takenAt: null, topLuma: 0.5,
});
const item = (id: string, labels: Label[] = []): PhotoItem => ({ id, src: { root: 'activity', path: `${id}.jpg` }, focus: { x: 0.5, y: 0.5 }, labels });
const label = (id: string, x: number, text: string): Label => ({ id, text, x, y: 0.5, rotate: 0, color: '#F2792B', size: 34 });

async function show(blocks: Block[], url = photoUrl): Promise<void> {
  const story: Story = { version: 1, rev: 0, title: 't', width: 1200, blocks, exports: [] };
  const ids = blocks.flatMap((b) => (b.type === 'photos' ? b.items.map((i) => i.id) : []));
  const ctx: RenderCtx = { assets: new Map(ids.map((i) => [assetKey({ root: 'activity', path: `${i}.jpg` }), info(`${i}.jpg`)])), urlFor: () => url, logoUrl: null };
  await page.setContent(renderStoryHtml(story, ctx), { waitUntil: 'load' });
}

/** 묶음 하나의 칸 box(묶음의 왼쪽 위 기준 px) 안의 점들의 색. 섹션의 위 여백 12px을 더해 찍는다. */
async function coloursIn(box: Box, points: [number, number][]): Promise<RGB[]> {
  const png = await page.screenshot({ clip: { x: box.x, y: 12 + box.y, width: box.w, height: box.h } });
  const { data, info: raw } = await sharp(png).raw().toBuffer({ resolveWithObject: true });
  return points.map(([x, y]) => {
    const i = (y * raw.width + x) * raw.channels;
    return [data[i]!, data[i + 1]!, data[i + 2]!];
  });
}

/** 이름 있는 색과 채널마다 12 안이면 그 이름, 아니면 #rrggbb. */
const nameOf = (c: RGB): string =>
  Object.entries(COLOURS).find(([, k]) => k.every((v, i) => Math.abs(v - c[i]!) <= 12))?.[0]
  ?? `#${c.map((v) => v.toString(16).padStart(2, '0')).join('')}`;

/** 칸의 네 귀퉁이에서 안쪽 n px인 점: 왼쪽 위, 오른쪽 위, 오른쪽 아래, 왼쪽 아래. */
const cornersIn = (w: number, h: number, n: number): [number, number][] =>
  [[n, n], [w - 1 - n, n], [w - 1 - n, h - 1 - n], [n, h - 1 - n]];

/** "칸 전체": 네 귀퉁이와 네 변의 가운데에서 안쪽 4px인 점들, 그리고 칸의 가운데. */
const insidePoints = (w: number, h: number): [number, number][] => {
  const [l, t, r, b, cx, cy] = [4, 4, w - 5, h - 5, Math.floor(w / 2), Math.floor(h / 2)];
  return [[l, t], [cx, t], [r, t], [r, cy], [r, b], [cx, b], [l, b], [l, cy], [cx, cy]];
};

const one = (over: Partial<PhotoItem>): Block => bundle('p', [photoItem('a', over)]);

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

// 사진 quadUrl: 600×400, 왼쪽 위 빨강, 오른쪽 위 초록, 왼쪽 아래 파랑, 오른쪽 아래 노랑.
// "칸 전체가 X"는 insidePoints(각 변에서 안쪽 4px인 점들과 가운데)가 X라는 뜻이다: 색의 경계가 칸의 가장자리에 걸리면
// (3배로 그려 원본 200행이 화면 y 600에 온다) 가장자리 줄은 섞인다.

test('turn 90 shows the bottom-left of the photo at the top-left', async () => {
  const box = B(0, 0, 400, 600);
  await show([one({ box, turn: 90 })], quadUrl);
  expect((await coloursIn(box, cornersIn(400, 600, 20))).map(nameOf)).toEqual(['blue', 'red', 'green', 'yellow']);
}, 30_000);

test('zoom 2 at the centre shows the middle of the photo (예 13)', async () => {
  const box = B(0, 0, 600, 600);
  // 그림 1800×1200이 (−600, −300)에: 원본의 가운데 200×200이 칸을 채운다
  await show([one({ box, zoom: 2 })], quadUrl);
  expect((await coloursIn(box, cornersIn(600, 600, 20))).map(nameOf)).toEqual(['red', 'green', 'yellow', 'blue']);
  await show([one({ box, zoom: 2, focus: { x: 0, y: 0 } })], quadUrl);
  expect((await coloursIn(box, insidePoints(600, 600))).map(nameOf)).toEqual(Array(9).fill('red'));
}, 30_000);

test('turn 90, zoom 2, focus 0/0 fills the box with what is top-left after turning', async () => {
  const box = B(0, 0, 600, 600);
  await show([one({ box, turn: 90, zoom: 2, focus: { x: 0, y: 0 } })], quadUrl);
  expect((await coloursIn(box, insidePoints(600, 600))).map(nameOf)).toEqual(Array(9).fill('blue'));
}, 30_000);

test.each([90, 180, 270] as const)('a photo turned %i leaves no grey at the inside edges of an odd-sized box', async (turn) => {
  // 새 탭에서 그린다. 내보내기도 내보낼 때마다 새 브라우저의 새 페이지에 문서를 한 번 그린다(export.ts의 shootStory).
  // 같은 탭에서 확대한 사진을 그린 뒤로는 Chrome이 돌린 사진의 가장자리를 다르게 그려 반 px의 섞임이 가려지므로,
  // 새 탭이어야 내보내기와 같은 처음 그림을 잰다
  const shared = page;
  page = await browser.newPage({ viewport: { width: 1200, height: 1000 } });
  try {
    const box = B(0, 0, 301, 500);
    await show([one({ box, turn })]);
    // 네 변 가운데의 안쪽 첫 픽셀(위, 오른쪽, 아래, 왼쪽)이 사진 색이다: 회색(#E6E6E6)도, 회색이 반쯤 섞인 색도 아니다
    const got = await coloursIn(box, [[150, 0], [300, 250], [150, 499], [0, 250]]);
    expect(got.map(nameOf)).toEqual(Array(4).fill('photo'));
  } finally {
    await page.close();
    page = shared;
  }
}, 30_000);

test('a long unbroken note grows its bundle and wraps inside the note box', async () => {
  const text = '가'.repeat(60);
  const block: PhotosBlock = {
    ...freeBundle('p', { a: B(0, 0, 400, 400) }),
    notes: [{ id: 'n1', text, box: { x: 0, y: 300, w: 300, h: 48 }, size: 30, color: '#111111', align: 'left' }],
  };
  await show([block]);
  const got = await page.evaluate(() => {
    const note = document.querySelector<HTMLElement>('.note[data-note-id="n1"]')!;
    const photos = document.querySelector<HTMLElement>('.photos')!;
    const base = document.querySelector<HTMLElement>('.photos-base')!;
    return { h: note.offsetHeight, scrollW: note.scrollWidth, clientW: note.clientWidth, photosH: photos.offsetHeight, baseH: base.offsetHeight };
  });
  expect(got.baseH).toBe(400);
  expect(got.h).toBeGreaterThanOrEqual(240);
  expect(got.photosH).toBeGreaterThanOrEqual(300 + got.h);
  expect(got.scrollW).toBeLessThanOrEqual(got.clientW);
  expect(noteNeed(text, 30, 300)).toBeGreaterThanOrEqual(got.h);
}, 30_000);

type NeedCase = { id: string; text: string; size: number; w: number; align?: Note['align'] };

/** 글 상자들을 묶음 하나에 그려(폭 w, h 1) 저마다 그려진 높이와 noteNeed, 한 줄 높이를 잰다. */
async function needAndDrawn(cases: NeedCase[]): Promise<(NeedCase & { drawn: number; need: number; line: number })[]> {
  const block: PhotosBlock = {
    ...freeBundle('p', { a: B(0, 0, 400, 400) }),
    notes: cases.map((c) => ({ id: c.id, text: c.text, box: B(0, 0, c.w, 1), size: c.size, color: '#111111', align: c.align ?? 'left' })),
  };
  await show([block]);
  const drawn = await page.evaluate((ids) => ids.map((id) => document.querySelector<HTMLElement>(`.note[data-note-id="${id}"]`)!.offsetHeight), cases.map((c) => c.id));
  return cases.map((c, i) => ({ ...c, drawn: drawn[i]!, need: noteNeed(c.text, c.size, c.w), line: Math.ceil(c.size * 1.6) }));
}

/** 모든 경우에 noteNeed ≥ 그려진 높이, 그리고 그려진 높이 + lines줄 이하. 어긋난 경우를 모두 보인다. */
function expectCovers(got: Awaited<ReturnType<typeof needAndDrawn>>, lines: number): void {
  const brief = (g: (typeof got)[number]): string => `${g.id}: need ${g.need} drawn ${g.drawn}`;
  expect(got.filter((g) => g.need < g.drawn).map(brief), 'noteNeed below the drawn height').toEqual([]);
  expect(got.filter((g) => g.need > g.drawn + lines * g.line).map(brief), `noteNeed more than ${lines} lines above`).toEqual([]);
}

test('noteNeed is never below the drawn height of spaced Korean prose and capital Latin words, and at most two lines above', async () => {
  // keep-all이라 한글도 띄어쓰기에서만 줄이 바뀌어 줄 끝이 빈다. 굵은 라틴 대문자는 0.6em보다 넓다(최종 검토, 2026-12-15)
  const texts = {
    ko: '오늘은 동아리 친구들과 함께 북한산에 올랐습니다. 날씨가 맑아서 멀리까지 잘 보였어요. 정상에서 먹은 김밥이 정말 맛있었습니다. 다음에도 꼭 다시 오고 싶어요.',
    caps: 'THE BIG CLUB HIKE MOUNTAIN SUMMIT PHOTO DAY WITH FRIENDS AND WONDERFUL VIEWS',
  };
  const cases = Object.entries(texts).flatMap(([name, text]) =>
    ([[30, 352], [30, 240], [40, 300], [30, 150]] as const).map(([size, w]) => ({ id: `${name}-${size}-${w}`, text, size, w })));
  expectCovers(await needAndDrawn(cases), 2);
}, 30_000);

test('noteNeed covers casual Korean with ~ and ^^, and Latin words of round letters (bob, good), within two lines', async () => {
  // 굵은 ~ ^ = + < >는 0.72em, b d g p q o는 0.62~0.63em이라 옛 어림(0.6em)보다 넓었다(최종 검토 뒤, 2026-12-17)
  const casual = {
    hike: '오늘 산행 정말 즐거웠어요~ 다들 고생 많으셨습니다^^ 다음 달에도 꼭 같이 가요~~',
    lunch: '점심은 짜장면~ 탕수육도 맛있었다^^ 회비는 다음 주까지 보내 주세요~',
    golf: '첫 라운드 축하드려요~ 버디 두 개^^ 다음엔 저도 꼭 따라갈게요~~',
    sky: '날씨가 너무 좋았어요~~ 사진 잘 나왔네요^^ 감사합니다~',
    thanks: '감사합니다^^ 감사합니다^^ 감사합니다^^',
    bob: Array(40).fill('bob').join(' '),
    good: 'good dog pond hood bound dough pub gobo good dog pond hood bound dough pub gobo',
  };
  const at: Record<keyof typeof casual, [number, number][]> = {
    hike: [[30, 384], [30, 312], [24, 248], [20, 208]],
    lunch: [[30, 340], [36, 408], [24, 272]],
    golf: [[30, 280], [24, 224]],
    sky: [[24, 320], [20, 268]],
    thanks: [[20, 396], [24, 464]],
    bob: [[20, 200], [30, 333], [40, 500], [24, 1000]],
    good: [[20, 150], [30, 300], [40, 640]],
  };
  const cases = Object.entries(at).flatMap(([name, pairs]) =>
    pairs.map(([size, w]) => ({ id: `${name}-${size}-${w}`, text: casual[name as keyof typeof casual], size, w })));
  expectCovers(await needAndDrawn(cases), 2);
}, 30_000);

test('noteNeed covers every printable ASCII character repeated 120 times, within three lines (1.6 times at 50px in 120px)', async () => {
  // 글자마다 0.01~0.02em의 여유(커닝 몫을 얹은 A, k, j 들은 더)가 120번 쌓인다. 20px 글씨나 폭 333부터는 세 줄 안이다.
  // 50px 글씨를 폭 120에 쓰면 한 줄에 두세 글자만 들어가 여유가 곧 한 글자이므로, 줄 수 대신 그려진 높이의 1.6배(j: 1920 대 1200)로 잰다
  const cases: NeedCase[] = [];
  for (let c = 0x20; c <= 0x7e; c++) {
    for (const [size, w] of [[20, 120], [20, 333], [20, 1000], [50, 120], [50, 333], [50, 1000]] as const) {
      cases.push({ id: `ascii-${c}-${size}-${w}`, text: String.fromCharCode(c).repeat(120), size, w });
    }
  }
  const got = await needAndDrawn(cases);
  const narrow = (g: (typeof got)[number]): boolean => g.size === 50 && g.w === 120;
  expectCovers(got.filter((g) => !narrow(g)), 3);
  expectCovers(got.filter(narrow), Infinity);
  expect(got.filter((g) => narrow(g) && g.need > 1.6 * g.drawn).map((g) => `${g.id}: need ${g.need} drawn ${g.drawn}`)).toEqual([]);
}, 60_000);

test('a word longer than the line breaks where Chrome can break inside it (요|~~, 010-|1234), not further on', async () => {
  // keep-all이어도 한글과 ~ ^ 사이, 숫자 사이의 - 뒤에서는 줄이 바뀐다. 글자 단위로 끊으면 그보다 뒤에서 끊어 줄을 덜 센다(최종 검토 뒤)
  const cases: NeedCase[] = [
    { id: 'sky-40-200', text: '날씨가 너무 좋았어요~~ 사진 잘 나왔네요^^ 감사합니다~', size: 40, w: 200 },
    { id: 'thanks-40-208', text: '모두 수고하셨습니다~ 회장님 감사해요^^ 뒤풀이도 최고였어요~', size: 40, w: 208 },
    { id: 'welcome-36-224', text: '이번 모임은 신입 회원 환영회였습니다~ 반가웠어요^^ 자주 봐요~', size: 36, w: 224 },
    { id: 'phone-40-194', text: '김철수\t3\t010-1234-5678\n이영희\t12\t010-9876-5432', size: 40, w: 194 },
    { id: 'phone-40-194-c', text: '김철수\t3\t010-1234-5678\n이영희\t12\t010-9876-5432', size: 40, w: 194, align: 'center' },
    { id: 'tildes-30-300', text: '좋아요~~~ '.repeat(30), size: 30, w: 300 },
    { id: 'url-30-300', text: '사진은 https://cafe.example.com/club-photos/2026-12-17?id=12345&page=2 에 올렸어요', size: 30, w: 300 },
    { id: 'emoji-30-200', text: '최고👍👍👍👍👍👍👍👍 감사합니다🎉🎉🎉🎉🎉🎉', size: 30, w: 200 },
    { id: 'stars-30-200', text: `만족도 ${'★'.repeat(12)} ${'♥♡'.repeat(5)}`, size: 30, w: 200 },
    { id: 'line-30-300', text: `${'─'.repeat(37)}\n다음 모임`, size: 30, w: 300 },
    { id: 'line-24-300', text: '━'.repeat(37), size: 24, w: 300 },
  ];
  expectCovers(await needAndDrawn(cases), 1);
}, 30_000);

test('noteNeed stays within one line of Korean text joined by symbols (·, ～, ・, …, 「」, ♡, →, “”, emoji)', async () => {
  // 띄어쓰기 없이 기호로 이은 글은 한글과 기호 사이에서 줄이 바뀐다. 모르는 곳으로 보면 이름 하나씩 끊겨 줄이 크게 늘었다(최종 검토 뒤 두 번째)
  const list = '참석: 홍길동·김철수·이영희·박지성·손흥민·차범근';
  const cases: NeedCase[] = [
    { id: 'wow-30-200', text: `와아아아${'～'.repeat(12)}`, size: 30, w: 200 },
    { id: 'tilde-30-300', text: '～'.repeat(20), size: 30, w: 300 },
    { id: 'katadot-30-300', text: '・'.repeat(20), size: 30, w: 300 },
    { id: 'ellipsis-30-300', text: '그래서…그런데…그리고…그러니까… 결론은 다음 주에', size: 30, w: 300 },
    { id: 'brackets-30-240', text: '「공지」「필독」「안내」 꼭 확인해 주세요', size: 30, w: 240 },
    { id: 'brackets2-30-240', text: '【공지】《안내》〈참고〉『필독』 꼭 읽어 주세요', size: 30, w: 240 },
    { id: 'hearts-30-240', text: '오늘도♡내일도♥모레도♡글피도♥ 함께해요', size: 30, w: 240 },
    { id: 'arrows-30-240', text: '집합→산행→점심→하산→뒤풀이→해산', size: 30, w: 240 },
    { id: 'note-30-240', text: '※공지※회비는※다음※주까지※입니다', size: 30, w: 240 },
    { id: 'twodot-30-240', text: '그래서‥그런데‥그리고‥그러니까‥', size: 30, w: 240 },
    { id: 'katalist-30-240', text: '홍길동・김철수・이영희・박지성・손흥민', size: 30, w: 240 },
    { id: 'quote-30-240', text: '“오늘도수고하셨습니다”라고회장님이말씀하셨어요', size: 30, w: 240 },
    { id: 'quote-30-352', text: '“오늘도수고하셨습니다”라고회장님이말씀하셨어요', size: 30, w: 352 },
    { id: 'emoji-30-200', text: 'ㅋㅋㅋㅋ😂😂😂ㅋㅋㅋ😂😂😂ㅋㅋㅋㅋ', size: 30, w: 200 },
  ];
  for (const size of [24, 30, 40]) for (const w of [160, 240, 352, 480, 700]) cases.push({ id: `list-${size}-${w}`, text: list, size, w });
  expectCovers(await needAndDrawn(cases), 1);
}, 30_000);

test('a lone CR is a line break in the drawn HTML (the parser turns it into LF), other control characters are not', async () => {
  const cases: NeedCase[] = [
    { id: 'cr', text: '가\r나\r\r다', size: 30, w: 600 },
    { id: 'crlf', text: '가\r\n나', size: 30, w: 600 },
    { id: 'others', text: '가\u000b나\u000c다\u0085라\u2028마\u2029바', size: 30, w: 600 },
  ];
  expectCovers(await needAndDrawn(cases), 1);
}, 30_000);

test('a tab advances to the next tab stop and a line may end after it', async () => {
  // Chrome의 pre-wrap은 탭을 줄 머리에서 잰 탭 칸(띄어쓰기 8개)까지 늘이고, 탭 뒤에서 줄을 바꾼다(최종 검토 뒤)
  const cases: NeedCase[] = [
    { id: 'tab-30-240', text: '가나다\t라마바\t사아자\t차카타', size: 30, w: 240 },
    { id: 'tab-24-200', text: '가나다\t라마바\t사아자\t차카타', size: 24, w: 200 },
    { id: 'tab-30-240-c', text: '가나다\t라마바\t사아자\t차카타', size: 30, w: 240, align: 'center' },
    { id: 'tab-30-600', text: '가나다\t라마바\t사아자\t차카타', size: 30, w: 600 },
    { id: 'tab-latin', text: 'abc\tdef\tghi\tjkl', size: 30, w: 150 },
    { id: 'tab-lead', text: '\t가나다', size: 30, w: 120 },
    { id: 'tab-run', text: '가\t\t\t\t\t\t나', size: 30, w: 200 },
    { id: 'tab-table', text: '이름\t반\t전화\n김철수\t3\t010-1234-5678\n이영희\t12\t010-9876-5432', size: 24, w: 400 },
  ];
  expectCovers(await needAndDrawn(cases), 1);
}, 30_000);
