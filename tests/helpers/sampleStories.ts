import fs from 'node:fs';
import type { Command } from '../../src/core/commands';
import type { AssetInfo } from '../../src/core/library';
import type { AssetRef, Block, LayoutKind, PhotoItem, Story } from '../../src/core/types';
import { assetKey, type RenderCtx } from '../../src/render/StoryView';

/** 자유 배치 이전의 그리기와 저장을 글자 하나까지 재는 기준 문서들(tests/render/baseline, tests/core/baseline). */
export type Sample = { name: string; story: Story; ctx: RenderCtx };

const ref = (path: string): AssetRef => ({ root: 'activity', path });
const info = (path: string, width: number, height: number, topLuma: number, kind: AssetInfo['kind'] = 'photo'): AssetInfo => ({
  ref: ref(path), aliases: [], kind, name: path, bytes: 1, width, height, takenAt: null, topLuma,
});

const GIF_PATH = '등록/_도구/움짤/좋은날.gif';
const CUT_PATHS = [0, 1, 2, 3].map((i) => `등록/_도구/컷/영상-${i}.jpg`);

/** a.jpg 1600×1200(0.2), b.jpg 900×1600(0.8), c.jpg 1600×1200(0.5), d.jpg 1200×1600(0.5), 컷 넷, 움짤 하나. */
const ASSETS: AssetInfo[] = [
  info('a.jpg', 1600, 1200, 0.2),
  info('b.jpg', 900, 1600, 0.8),
  info('c.jpg', 1600, 1200, 0.5),
  info('d.jpg', 1200, 1600, 0.5),
  ...CUT_PATHS.map((p) => info(p, 1280, 720, 0.4, 'cut')),
  info(GIF_PATH, 360, 480, 0.5, 'gif'),
];

export const sampleCtx: RenderCtx = {
  assets: new Map(ASSETS.map((a) => [assetKey(a.ref), a])),
  urlFor: (r) => `/img/${r.path}`,
  logoUrl: '/logo.png',
};

const item = (id: string, path: string, extra: Partial<PhotoItem> = {}): PhotoItem => ({
  id, src: ref(path), focus: { x: 0.5, y: 0.5 }, labels: [], ...extra,
});
const four = (): PhotoItem[] => [item('i1', 'a.jpg'), item('i2', 'b.jpg'), item('i3', 'c.jpg'), item('i4', 'd.jpg')];
const story = (blocks: Block[]): Story => ({ version: 1, rev: 0, title: '기준', width: 1200, blocks, exports: [] });
const photos = (layout: LayoutKind): Sample => ({
  name: `layout-${layout}`,
  story: story([{ id: 'b1', type: 'photos', layout, items: four() }]),
  ctx: sampleCtx,
});

export const SAMPLES: Sample[] = [
  photos('auto'), photos('row'), photos('column'), photos('bigTop'), photos('grid'), photos('half'),
  {
    name: 'titles-labels',
    story: story([{
      id: 'b1', type: 'photos', layout: 'auto',
      title: { text: '봄 라운딩', color: 'auto', size: 40 },
      items: [
        item('i1', 'a.jpg', {
          title: { text: '첫 홀', color: '#FFFFFF', size: 30 },
          focus: { x: 0.2, y: 0.8 },
          labels: [
            { id: 'l1', text: '나이스 샷', x: 0.3, y: 0.4, rotate: -12, color: '#F2792B', size: 34 },
            { id: 'l2', text: '버디!', x: 0.7, y: 0.75, rotate: 15, color: '#111111', size: 28 },
          ],
        }),
        item('i2', 'b.jpg'),
      ],
    }]),
    ctx: sampleCtx,
  },
  {
    name: 'missing-photo',
    story: story([{ id: 'b1', type: 'photos', layout: 'auto', items: [item('i1', 'a.jpg'), item('i2', '없음.jpg')] }]),
    ctx: sampleCtx,
  },
  {
    name: 'sequence',
    story: story([{
      id: 'b1', type: 'sequence', video: ref('영상.mp4'),
      title: { text: '티샷 연속 동작', color: 'auto', size: 34 },
      cuts: CUT_PATHS.map((p, i) => ({ id: `c${i + 1}`, src: ref(p), t: i + 0.5 })),
    }]),
    ctx: sampleCtx,
  },
  {
    name: 'gif',
    story: story([
      { id: 'g1', type: 'gif', video: ref('영상.mp4'), from: 0, to: 59, speed: 1, src: ref(GIF_PATH), width: 360, height: 480, bytes: 1000 },
      { id: 'g2', type: 'gif', video: ref('영상.mp4'), from: 60, to: 119, speed: 0.5, src: ref('등록/_도구/움짤/없는날.gif'), width: 360, height: 480, bytes: 1000 },
    ]),
    ctx: sampleCtx,
  },
  {
    name: 'text-logo',
    story: story([
      { id: 't1', type: 'text', paragraphs: ['첫째 문단입니다.', '둘째 문단입니다.'] },
      { id: 'lg', type: 'logo' },
    ]),
    ctx: sampleCtx,
  },
];

const photo = (path: string) => ({ src: ref(path), takenAt: null, aspect: 4 / 3 });
const cut = (i: number, t: number) => ({ src: ref(CUT_PATHS[i]!), t });
const gif = (from: number, to: number, speed: 1 | 0.5) => ({
  video: ref('영상.mp4'), from, to, speed, src: ref(GIF_PATH), width: 360, height: 480, bytes: 1000,
});
const overlay = (text: string) => ({ text, color: 'auto', size: 34 });

/**
 * 빈 문서에서 시작해 main의 명령 21종을 모두 쓴다. 아이디는 시험이 세는 newId(id1, id2, …)이고
 * 명령이 그 순서로 아이디를 만들므로(블록, 그 사진들) 아래 blockId·itemId는 그 번호다.
 * 마지막 문서: [id1, id6, 글 id9, 연속 컷 id10, 움짤 id16, 로고 id23].
 */
export const SCRIPT: Command[] = [
  /* id1 블록, id2~5 사진 */ { type: 'insertPhotos', at: 0, photos: ['a.jpg', 'b.jpg', 'c.jpg', 'd.jpg'].map(photo) },
  /* id6 블록, id7·8 사진 */ { type: 'insertPhotos', at: 1, photos: ['c.jpg', 'd.jpg'].map(photo) },
  /* id9 글 */ { type: 'insertText', at: 2, text: '첫 문단\n\n둘째 문단' },
  /* id10 연속 컷, id11~14 컷 */ { type: 'insertSequence', at: 3, video: ref('영상.mp4'), cuts: [cut(0, 0.5), cut(1, 1.5), cut(2, 2.5), cut(3, 3.5)] },
  /* id15 새 컷 */ { type: 'setSequenceCuts', blockId: 'id10', cuts: [cut(0, 0.5), cut(1, 1.5), cut(2, 2.5), cut(3, 3.5), cut(0, 4.5)] },
  /* id16 움짤 */ { type: 'insertGif', at: 4, gif: gif(0, 59, 1) },
  { type: 'setGifRange', blockId: 'id16', gif: gif(30, 89, 0.5) },
  // 4단계 전에는 한 묶음이 4장까지여서 id6(2장)에 셋을 더하면 c.jpg가 바로 아래 새 블록이 되었다. 한도가 12장인 지금(설계 5.2)은
  // 같은 문서를 두 명령으로 만든다: 묶음에 둘을 더하고, 바로 아래(경계 2)에 c.jpg 한 장짜리 새 블록을 넣는다(id는 그때와 같다).
  /* id17·18 사진 */ { type: 'addPhotosToBlock', blockId: 'id6', photos: ['a.jpg', 'b.jpg'].map(photo) },
  /* id19 새 블록, id20 사진 */ { type: 'insertPhotos', at: 2, photos: ['c.jpg'].map(photo) },
  { type: 'setTitle', blockId: 'id1', title: overlay('봄 라운딩') },
  { type: 'setTitle', blockId: 'id1', itemId: 'id2', title: overlay('첫 홀') },
  { type: 'setLayout', blockId: 'id1', layout: 'grid' },
  { type: 'setFocus', blockId: 'id1', itemId: 'id2', focus: { x: 0.2, y: 0.8 } },
  /* id21 글자 */ { type: 'addLabel', blockId: 'id1', itemId: 'id2', label: { text: '나이스 샷', x: 0.3, y: 0.4, rotate: -12, color: '#F2792B', size: 34 } },
  { type: 'updateLabel', blockId: 'id1', itemId: 'id2', labelId: 'id21', patch: { text: '버디!', rotate: 10 } },
  /* id22 글자 */ { type: 'addLabel', blockId: 'id1', itemId: 'id2', label: { text: '지울 글자', x: 0.5, y: 0.5, rotate: 0, color: '#111111', size: 28 } },
  { type: 'removeLabel', blockId: 'id1', itemId: 'id2', labelId: 'id22' },
  { type: 'removePhoto', blockId: 'id1', itemId: 'id5' },
  { type: 'textToTitle', blockId: 'id9' },
  { type: 'titleToText', blockId: 'id19' },
  { type: 'updateText', blockId: 'id9', paragraphs: ['고친 문단', '둘째 문단'] },
  { type: 'moveBlock', blockId: 'id19', to: 0 },
  { type: 'removeBlock', blockId: 'id19' },
  { type: 'addLogo' },
  { type: 'setTitleText', title: '기준 문서' },
];

const STORY_CSS = fs.readFileSync(new URL('../../src/render/story.css', import.meta.url), 'utf8');

/**
 * 그린 HTML에서 story.css 글을 고정 표지로 바꾼다(html.ts가 안에 넣는 것과 같은 글). 기준 파일이 재는 것은 문서의 마크업이지
 * 공용 스타일시트가 아니다. html.ts가 스타일시트를 넣는 방법이 바뀌면 조용히 넘어가지 않고 여기서 실패한다.
 */
export function withoutStoryCss(html: string): string {
  if (!html.includes(STORY_CSS)) throw new Error('the HTML does not contain story.css as html.ts inlines it');
  return html.replace(STORY_CSS, '/* story.css */');
}
