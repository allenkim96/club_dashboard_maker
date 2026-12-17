// 보낸 짤의 이름: 그 탭에서 찾던 검색어. 브라우저 API를 쓰지 않는 순수 함수.

const MAX_CHARS = 120;
const FALLBACK = '짤';

/** www.google.com, www.google.co.kr 같은 구글 검색 주소. */
const GOOGLE = /(^|\.)google\.[a-z]{2,3}(\.[a-z]{2})?$/;
/** search.naver.com, m.search.naver.com 같은 네이버 주소. */
const NAVER = /(^|\.)naver\.com$/;

/** 공백을 하나로 모으고 앞뒤 공백을 떼어, 글자(코드 포인트) MAX_CHARS개까지. */
function tidy(s) {
  const one = String(s ?? '').replace(/\s+/g, ' ').trim();
  return Array.from(one).slice(0, MAX_CHARS).join('').trim();
}

function queryOf(url) {
  let u;
  try {
    u = new URL(url);
  } catch {
    return '';
  }
  const host = u.hostname.toLowerCase();
  if (GOOGLE.test(host)) return u.searchParams.get('q') ?? '';
  if (NAVER.test(host)) return u.searchParams.get('query') ?? '';
  return '';
}

/** 구글은 q, 네이버는 query. 없으면 탭 제목, 그것도 없으면 '짤'. 앞뒤 공백 없이 120자까지. */
export function searchTerm(url, title) {
  return tidy(queryOf(url)) || tidy(title) || FALLBACK;
}
