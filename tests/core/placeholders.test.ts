import { describe, expect, it } from 'vitest';
import { blankLine, blankName, blankSentence, findBlanks, findPlaceholders, placeholderSentence } from '../../src/core/placeholders';
import type { BlankBlock, Story } from '../../src/core/types';

const ref = { root: 'activity' as const, path: 'a.jpg' };
const item = (id: string, extra: object = {}) => ({ id, src: ref, focus: { x: 0.5, y: 0.5 }, labels: [], ...extra });
const label = (text: string) => ({ id: 'l', text, x: 0, y: 0, rotate: 0, color: '#fff', size: 34 });
const overlay = (text: string) => ({ text, color: '#fff', size: 34 });

const story = (title: string, blocks: unknown[]): Story => ({ version: 2, rev: 1, title, width: 860, exports: [], blocks } as unknown as Story);

describe('findPlaceholders', () => {
  it('finds the mark anywhere in titles, paragraphs and labels', () => {
    const s = story('✍ 제목', [
      { id: 'b1', type: 'text', paragraphs: ['보통', 'Theo : ✍ 한 줄 평을 적어 주세요'] },
      { id: 'b2', type: 'sequence', video: ref, cuts: [], title: overlay('✍ 이름 : 한 줄 평을 적어 주세요') },
      { id: 'b3', type: 'photos', layout: 'auto', items: [item('p1', { labels: [label('✍')] }), item('p2', { title: overlay('✍ 사진') })] },
    ]);
    expect(findPlaceholders(s).map((p) => p.where)).toEqual([
      '이야기 제목', '1번째 블록 글', '2번째 블록 제목', '3번째 블록 1번째 사진 위 글자', '3번째 블록 2번째 사진 제목',
    ]);
  });

  it('글 상자의 ✍는 그 묶음의 사진 줄들 다음', () => {
    const note = (id: string, text: string) => ({ id, text, box: { x: 0, y: 0, w: 300, h: 48 }, size: 30, color: '#111111', align: 'left' });
    const s = story('제목', [
      { id: 'b1', type: 'photos', layout: 'auto', items: [item('p1', { labels: [label('✍ 위')] })], notes: [note('n1', '✍ 맛 평'), note('n2', '보통 글')] },
      { id: 'b2', type: 'text', paragraphs: ['✍ 글'] },
    ]);
    expect(findPlaceholders(s)).toEqual([
      { where: '1번째 블록 1번째 사진 위 글자', text: '✍ 위' },
      { where: '1번째 블록 글 상자', text: '✍ 맛 평' },
      { where: '2번째 블록 글', text: '✍ 글' },
    ]);
  });

  it('ignores text without the mark', () => {
    const s = story('제목', [{ id: 'b1', type: 'text', paragraphs: ['보통'] }]);
    expect(findPlaceholders(s)).toEqual([]);
  });

  it('cuts long text at 30 characters', () => {
    const [p] = findPlaceholders(story('✍' + 'ㄱ'.repeat(40), []));
    expect(p!.text).toHaveLength(31);
    expect(p!.text.endsWith('…')).toBe(true);
  });

  it('trims surrounding spaces and words the sentence', () => {
    expect(findPlaceholders(story('  ✍ 제목  ', []))[0]!.text).toBe('✍ 제목');
    expect(placeholderSentence(3)).toBe('아직 채우지 않은 안내 3곳이 있습니다');
  });
});

describe('빈 자리', () => {
  const blanks = [
    { id: 't', type: 'text', paragraphs: ['글'] },
    { id: 'x', type: 'blank', want: 'photos', layout: 'circles', hint: '조 편성' },
    { id: 'p', type: 'photos', layout: 'auto', items: [item('p1')] },
    { id: 's', type: 'blank', want: 'sequence', hint: '', title: overlay('Theo : ✍ 한 줄 평') },
  ];

  it('findBlanks와 blankSentence', () => {
    expect(findBlanks(story('제목', blanks))).toEqual([
      { where: '2번째 블록', hint: '조 편성', name: '조 편성' },
      { where: '4번째 블록', hint: '', name: '연속 컷' },
    ]);
    expect(findBlanks(story('제목', blanks.slice(0, 1)))).toEqual([]);
    expect(blankSentence(2)).toBe('채우지 않은 자리 2곳은 저장할 때 빠집니다');
  });

  it('안내가 빈 자리의 이름은 배치 이름(사진 자리) 또는 "연속 컷"이고, 줄은 화면과 Claude가 같이 쓴다(설계 6.6, 6.7)', () => {
    const photo = { id: 'g', type: 'blank', want: 'photos', layout: 'grid3', hint: '' } as const;
    const auto = { id: 'a', type: 'blank', want: 'photos', layout: 'auto', hint: '' } as const;
    const seq = { id: 's', type: 'blank', want: 'sequence', hint: '' } as const;
    expect([photo, auto, seq, blanks[1] as BlankBlock].map(blankName)).toEqual(['3열 격자', '자동', '연속 컷', '조 편성']);
    const found = findBlanks(story('제목', [photo, seq]));
    expect(found.map(blankLine)).toEqual(['1번째 블록: 3열 격자', '2번째 블록: 연속 컷']);
  });

  it('빈 자리 제목의 ✍도 안내로 찾는다', () => {
    const s = story('제목', [...blanks, { id: 'y', type: 'blank', want: 'photos', layout: 'row', hint: '✍ 안내는 찾지 않는다', title: overlay('✍ 제목') }]);
    expect(findPlaceholders(s)).toEqual([
      { where: '4번째 블록 제목', text: 'Theo : ✍ 한 줄 평' },
      { where: '5번째 블록 제목', text: '✍ 제목' },
    ]);
  });
});
