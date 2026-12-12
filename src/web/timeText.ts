/** 작업 내역·버전 기록·작업 파일에 쓰는 시각 글자. 모두 이 PC의 시각으로 읽는다. */

const pad2 = (n: number) => String(n).padStart(2, '0');
const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];
const DAY = 24 * 60 * 60 * 1000;

const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

/** HH:mm */
export function clockText(at: string): string {
  const d = new Date(at);
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

/** 필름 카메라의 날짜 찍기처럼: MM.DD HH:mm */
export function stampText(at: string): string {
  const d = new Date(at);
  return `${pad2(d.getMonth() + 1)}.${pad2(d.getDate())} ${clockText(at)}`;
}

/** M월 D일 HH:mm */
export function dateClockText(at: string): string {
  const d = new Date(at);
  return `${d.getMonth() + 1}월 ${d.getDate()}일 ${clockText(at)}`;
}

/** 작업 내역의 시각: 1분 안은 방금, 1시간 안은 N분 전, 오늘은 HH:mm, 그 전은 M월 D일 HH:mm. */
export function whenText(at: string, now: Date): string {
  const t = new Date(at).getTime();
  const ago = now.getTime() - t;
  if (ago < 60_000) return '방금';
  if (ago < 60 * 60_000) return `${Math.floor(ago / 60_000)}분 전`;
  if (startOfDay(new Date(t)) === startOfDay(now)) return clockText(at);
  return dateClockText(at);
}

/** 같은 날이면 같은 값(버전 기록을 날짜로 묶는다). */
export function dayKey(at: string): string {
  const d = new Date(at);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

/** 버전 기록의 날짜 머리: 오늘, 어제, M월 D일 (요일). 다른 해면 해를 붙인다. */
export function dayHeading(at: string, now: Date): string {
  const d = new Date(at);
  const days = Math.round((startOfDay(now) - startOfDay(d)) / DAY);
  if (days === 0) return '오늘';
  if (days === 1) return '어제';
  const year = d.getFullYear() === now.getFullYear() ? '' : `${d.getFullYear()}년 `;
  return `${year}${d.getMonth() + 1}월 ${d.getDate()}일 (${WEEKDAYS[d.getDay()]})`;
}

/** 알림 문장의 시각: 오늘이면 HH:mm, 아니면 M월 D일 HH:mm. */
export function shortAt(at: string, now: Date): string {
  return dayKey(at) === dayKey(now.toISOString()) ? clockText(at) : dateClockText(at);
}
