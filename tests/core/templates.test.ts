import { describe, expect, test } from 'vitest';
import {
  cleanMembers, expandTemplate, GOLF_ROUND, MEMBER_TITLE, MEMBER_TOKEN, NO_MEMBER, templateFromStory, templateOutline, TemplateBlocksSchema, TEXT_HINT,
  TITLE_HINT, type TemplateBlock,
} from '../../src/core/templates';
import type { BlankBlock, Block, GifBlock, SequenceBlock } from '../../src/core/types';
import { B, freeBundle, ids, ref, storyOf } from '../helpers/bundles';

const seqBlanks = (blocks: Block[]) => blocks.filter((b): b is BlankBlock => b.type === 'blank' && b.want === 'sequence');
const sequence = (id: string, title?: SequenceBlock['title']): SequenceBlock => ({
  id, type: 'sequence', video: ref(`${id}.mp4`), cuts: [1, 2, 3, 4].map((t) => ({ id: `${id}-c${t}`, src: ref(`${id}-${t}.jpg`), t })), ...(title ? { title } : {}),
});
const gif: GifBlock = {
  id: 'g', type: 'gif', video: ref('v.mp4'), from: 0, to: 29, speed: 1, src: ref('등록/_도구/움짤/a.gif'), width: 36, height: 64, bytes: 100,
};

describe('기본 틀과 문구', () => {
  test('골프 라운드는 설계 6.2의 표 그대로', () => {
    expect(MEMBER_TOKEN).toBe('{이름}');
    expect([TEXT_HINT, TITLE_HINT, MEMBER_TITLE, NO_MEMBER]).toEqual(['✍ 글을 써 주세요', '✍ 제목', '{이름} : ✍ 한 줄 평', '✍ 이름']);
    expect(GOLF_ROUND).toEqual({
      id: 'golf-round', name: '골프 라운드', builtIn: true,
      blocks: [
        { type: 'text', paragraphs: ['✍ 골프장을 소개해 주세요'] },
        { type: 'blank', want: 'photos', layout: 'circles', hint: '조 편성' },
        { type: 'blank', want: 'photos', layout: 'panorama', hint: '코스 경치' },
        { type: 'blank', want: 'photos', layout: 'justified', hint: '재미있는 장면' },
        { type: 'blank', want: 'sequence', perMember: true, hint: '회원별 스윙', title: { text: '{이름} : ✍ 한 줄 평', color: 'auto', size: 34 } },
        { type: 'blank', want: 'photos', layout: 'grid3', hint: '식사' },
        { type: 'text', paragraphs: ['✍ 마무리 인사를 써 주세요'] },
      ],
    });
    expect(TemplateBlocksSchema.parse(GOLF_ROUND.blocks)).toEqual(GOLF_ROUND.blocks);
  });

  test('TemplateBlocksSchema: 안내는 40자까지, 배치는 14종 가운데 하나', () => {
    const spot = (hint: string, layout = 'grid3'): unknown[] => [{ type: 'blank', want: 'photos', layout, hint }];
    expect(TemplateBlocksSchema.safeParse(spot('ㄱ'.repeat(40))).success).toBe(true);
    expect(TemplateBlocksSchema.safeParse(spot('ㄱ'.repeat(41))).success).toBe(false);
    expect(TemplateBlocksSchema.safeParse(spot('', 'stack')).success).toBe(false);
    expect(TemplateBlocksSchema.safeParse([{ type: 'blank', want: 'sequence', hint: 'ㄱ'.repeat(41) }]).success).toBe(false);
    expect(TemplateBlocksSchema.safeParse([{ type: 'logo' }]).success).toBe(false);
  });
});

describe('expandTemplate', () => {
  test('골프 라운드를 회원 셋으로 펼치면 연속 컷 자리가 셋, 제목에 이름', () => {
    const blocks = expandTemplate(GOLF_ROUND.blocks, ['Theo', 'Teddy', 'Stella'], ids());
    const seq = seqBlanks(blocks);
    expect(seq.map((b) => b.title!.text)).toEqual(['Theo : ✍ 한 줄 평', 'Teddy : ✍ 한 줄 평', 'Stella : ✍ 한 줄 평']);
    expect(blocks).toHaveLength(9);
    expect(blocks.map((b) => b.id)).toEqual(['n1', 'n2', 'n3', 'n4', 'n5', 'n6', 'n7', 'n8', 'n9']);
    expect(blocks[1]).toEqual({ id: 'n2', type: 'blank', want: 'photos', layout: 'circles', hint: '조 편성' });
    expect(seq[0]).toEqual({ id: 'n5', type: 'blank', want: 'sequence', hint: '회원별 스윙', title: { text: 'Theo : ✍ 한 줄 평', color: 'auto', size: 34 } });
    expect(seq.every((b) => !('perMember' in b))).toBe(true); // 회원마다는 틀에만 있다
    expect(blocks[8]).toEqual({ id: 'n9', type: 'text', paragraphs: ['✍ 마무리 인사를 써 주세요'] });
    expect(GOLF_ROUND.blocks[4]).toMatchObject({ title: { text: MEMBER_TITLE } }); // 틀은 그대로
  });

  test('회원이 없으면 자리 하나, {이름}은 ✍ 이름', () => {
    for (const members of [[], ['', '   ']]) {
      const blocks = expandTemplate(GOLF_ROUND.blocks, members, ids());
      expect(blocks).toHaveLength(7);
      expect(seqBlanks(blocks).map((b) => b.title!.text)).toEqual(['✍ 이름 : ✍ 한 줄 평']);
    }
  });

  test('회원 이름은 다듬고 겹침을 버린다, 이름은 글자 그대로 들어간다', () => {
    const blocks = expandTemplate(GOLF_ROUND.blocks, [' Theo ', 'Teddy', 'Theo', '', '$& {이름}'], ids());
    expect(seqBlanks(blocks).map((b) => b.title!.text)).toEqual(['Theo : ✍ 한 줄 평', 'Teddy : ✍ 한 줄 평', '$& {이름} : ✍ 한 줄 평']);
  });

  test('회원마다 자리에 제목이 없으면 제목 없이 회원 수만큼, 회원마다가 아닌 자리는 하나', () => {
    const tpl: TemplateBlock[] = [
      { type: 'blank', want: 'sequence', hint: '스윙', perMember: true },
      { type: 'blank', want: 'sequence', hint: '', title: { text: '{이름} 그대로', color: '#123456', size: 40 } },
    ];
    expect(expandTemplate(tpl, ['A', 'B'], ids())).toEqual([
      { id: 'n1', type: 'blank', want: 'sequence', hint: '스윙' },
      { id: 'n2', type: 'blank', want: 'sequence', hint: '스윙' },
      { id: 'n3', type: 'blank', want: 'sequence', hint: '', title: { text: '{이름} 그대로', color: '#123456', size: 40 } },
    ]);
  });
});

test('cleanMembers: 공백·빈 값·겹침을 뺀다', () =>
  expect(cleanMembers([' Theo ', '', 'Theo', 'Teddy', '  '])).toEqual(['Theo', 'Teddy']));

describe('templateFromStory', () => {
  const swing = { text: 'Theo : 좋은 스윙', color: '#FF0000', size: 40 };
  const groupTitle = { text: '1조', color: '#00FF00', size: 50 };
  const lastTitle = { text: '마무리 스윙', color: 'auto', size: 30 };
  const spot: BlankBlock = { id: 'bp', type: 'blank', want: 'photos', layout: 'circles', hint: '조 편성' };
  const seqSpot: BlankBlock = { id: 's2', type: 'blank', want: 'sequence', hint: '스윙', title: { text: 'Teddy : ✍ 한 줄 평', color: 'auto', size: 34 } };
  // 글 / 연속 컷 + 빈 연속 컷 자리(연달아) / 사진 묶음(직접 놓음, 제목) / 연속 컷 하나 / 움짤 / 빈 사진 자리 / 로고
  const story = storyOf(
    { id: 't1', type: 'text', paragraphs: ['첫 글', '둘째 문단'] },
    sequence('s1', swing),
    seqSpot,
    { ...freeBundle('p', { p1: B(0, 0, 900, 800), p2: B(300, 100, 400, 300) }, 'inset'), title: groupTitle },
    sequence('s3', lastTitle),
    gif,
    spot,
    { id: 'logo', type: 'logo' },
  );

  test('templateFromStory: 표의 모든 줄', () => {
    expect(templateFromStory(story, { keepText: false })).toEqual([
      { type: 'text', paragraphs: [TEXT_HINT] },
      { type: 'blank', want: 'sequence', perMember: true, hint: '스윙', title: { text: MEMBER_TITLE, color: '#FF0000', size: 40 } },
      { type: 'blank', want: 'photos', layout: 'inset', hint: '', title: { text: TITLE_HINT, color: '#00FF00', size: 50 } },
      { type: 'blank', want: 'sequence', hint: '', title: { text: TITLE_HINT, color: 'auto', size: 30 } },
      { type: 'blank', want: 'photos', layout: 'circles', hint: '조 편성' },
    ]);
    expect(templateFromStory(story, { keepText: true })).toEqual([
      { type: 'text', paragraphs: ['첫 글', '둘째 문단'] },
      { type: 'blank', want: 'sequence', perMember: true, hint: '스윙', title: { text: MEMBER_TITLE, color: '#FF0000', size: 40 } },
      { type: 'blank', want: 'photos', layout: 'inset', hint: '', title: groupTitle },
      { type: 'blank', want: 'sequence', hint: '', title: lastTitle },
      { type: 'blank', want: 'photos', layout: 'circles', hint: '조 편성' },
    ]);
  });

  test('제목 없는 묶음·연속 컷, 제목 없이 시작하는 연달은 컷, 빈 연속 컷 자리 하나', () => {
    const s = storyOf(
      { id: 'p', type: 'photos', layout: 'grid', items: [{ id: 'i', src: ref('a.jpg'), focus: { x: 0.5, y: 0.5 }, labels: [] }] },
      sequence('a'), sequence('b', swing), sequence('c'),
      { id: 't', type: 'text', paragraphs: ['사이'] },
      { ...seqSpot, id: 'one' },
      { id: 't2', type: 'text', paragraphs: ['끝'] },
      sequence('d'),
    );
    expect(templateFromStory(s, { keepText: false })).toEqual([
      { type: 'blank', want: 'photos', layout: 'grid', hint: '' },
      { type: 'blank', want: 'sequence', perMember: true, hint: '', title: { text: MEMBER_TITLE, color: 'auto', size: 34 } },
      { type: 'text', paragraphs: [TEXT_HINT] },
      { type: 'blank', want: 'sequence', hint: '스윙', title: { text: TITLE_HINT, color: 'auto', size: 34 } },
      { type: 'text', paragraphs: [TEXT_HINT] },
      { type: 'blank', want: 'sequence', hint: '' },
    ]);
  });

  test('글 상자가 있는 묶음은 빈 사진 자리가 되고 글 상자는 남지 않는다', () => {
    const p = freeBundle('p', { p1: B(0, 0, 800, 600) }, 'grid');
    const s = storyOf({ ...p, notes: [{ id: 'n1', text: '✍ 맛 평', box: B(824, 24, 352, 552), size: 30, color: '#111111', align: 'left' }] });
    for (const keepText of [false, true]) {
      const tpl = templateFromStory(s, { keepText });
      expect(tpl).toEqual([{ type: 'blank', want: 'photos', layout: 'grid', hint: '' }]);
      expect(tpl[0]).not.toHaveProperty('notes');
    }
  });

  test('움짤과 로고만 있으면 빈 틀', () => {
    expect(templateFromStory(storyOf(gif, { id: 'logo', type: 'logo' }), { keepText: true })).toEqual([]);
  });

  test('틀로 만든 것은 다시 펼칠 수 있다', () => {
    const tpl = templateFromStory(story, { keepText: false });
    expect(TemplateBlocksSchema.parse(tpl)).toEqual(tpl);
    expect(expandTemplate(tpl, ['A', 'B'], ids())).toHaveLength(6);
  });
});

describe('templateOutline', () => {
  test('templateOutline', () =>
    expect(templateOutline(GOLF_ROUND.blocks)).toBe('글 → 조 편성(동그라미 얼굴) → 코스 경치(파노라마 띠) → 재미있는 장면(가지런한 줄) → 회원별 스윙(회원마다) → 식사(3열 격자) → 글'));

  test('안내가 없는 자리와 회원마다가 아닌 연속 컷 자리', () => {
    expect(templateOutline([
      { type: 'blank', want: 'photos', layout: 'bigSide', hint: '' },
      { type: 'blank', want: 'sequence', hint: '' },
      { type: 'blank', want: 'sequence', hint: '', perMember: true },
      { type: 'blank', want: 'sequence', hint: '마지막 홀' },
      { type: 'text', paragraphs: ['a'] },
    ])).toBe('큰 사진+옆 → 연속 컷 → 연속 컷(회원마다) → 마지막 홀(연속 컷) → 글');
    expect(templateOutline([])).toBe('');
  });
});
