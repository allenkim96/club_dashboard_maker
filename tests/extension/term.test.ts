import { describe, expect, test } from 'vitest';
import { searchTerm } from '../../extension/lib/term.js';

describe('searchTerm: the name of a meme sent from a tab', () => {
  test('Google image search: the q of the address', () => {
    const url = 'https://www.google.com/search?tbm=isch&q=%EB%AC%B4%ED%95%9C%EB%8F%84%EC%A0%84+%EC%A2%8C%EC%A0%88';
    expect(searchTerm(url, '무한도전 좌절 - Google 검색')).toBe('무한도전 좌절');
    // 구글이 바꿔 단 주소(udm=2)와 나라별 주소도 같다.
    expect(searchTerm('https://www.google.co.kr/search?q=%EB%B0%95%EB%AA%85%EC%88%98&udm=2', '제목')).toBe('박명수');
  });

  test('Naver image search: the query of the address', () => {
    const url = `https://search.naver.com/search.naver?where=image&query=${encodeURIComponent('박명수 버럭')}`;
    expect(searchTerm(url, '박명수 버럭 : 네이버 이미지검색')).toBe('박명수 버럭');
    expect(searchTerm(`https://m.search.naver.com/search.naver?where=m_image&query=${encodeURIComponent('하하')}`, '')).toBe('하하');
  });

  test('another page: the tab title', () => {
    expect(searchTerm('https://example.com/gallery/12', '  예능 명장면 모음  ')).toBe('예능 명장면 모음');
    expect(searchTerm('https://notgoogle.com/search?q=elsewhere', '다른 곳')).toBe('다른 곳');
    expect(searchTerm('https://www.google.com/search?tbm=isch&q=', '빈 검색')).toBe('빈 검색');
    expect(searchTerm('not a url', '주소 아님')).toBe('주소 아님');
  });

  test('no search word and no title: 짤', () => {
    expect(searchTerm('https://example.com/', '')).toBe('짤');
    expect(searchTerm('', '   ')).toBe('짤');
    expect(searchTerm('https://www.google.com/search?q=+++', '')).toBe('짤');
  });

  test('runs of spaces become one; at most 120 characters, no space at either end', () => {
    expect(searchTerm('https://example.com/', '무한도전\n\t좌절   짤')).toBe('무한도전 좌절 짤');
    expect(searchTerm('https://example.com/', '가'.repeat(200))).toBe('가'.repeat(120));
    expect(searchTerm('https://example.com/', `${'나'.repeat(119)} 다다`)).toBe('나'.repeat(119));
    // 글자 하나를 반으로 자르지 않는다(서로게이트 쌍).
    expect(searchTerm('https://example.com/', '😀'.repeat(130))).toBe('😀'.repeat(120));
  });
});
