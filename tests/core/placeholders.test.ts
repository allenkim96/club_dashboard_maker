import { describe, expect, it } from 'vitest';
import { findPlaceholders, placeholderSentence } from '../../src/core/placeholders';
import type { Story } from '../../src/core/types';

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
