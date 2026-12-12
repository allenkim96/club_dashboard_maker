import { describe, expect, test } from 'vitest';
import { clockText, dayHeading, dayKey, stampText, whenText } from '../../src/web/timeText';

// 2026-12-12(토) 14:20, 이 PC의 시각
const NOW = new Date(2026, 11, 12, 14, 20, 0);
const at = (d: Date) => d.toISOString();

describe('whenText', () => {
  test('under a minute is 방금', () => {
    expect(whenText(at(new Date(2026, 11, 12, 14, 19, 31)), NOW)).toBe('방금');
  });
  test('under an hour counts minutes', () => {
    expect(whenText(at(new Date(2026, 11, 12, 14, 15, 0)), NOW)).toBe('5분 전');
    expect(whenText(at(new Date(2026, 11, 12, 13, 21, 0)), NOW)).toBe('59분 전');
  });
  test('earlier today shows the clock', () => {
    expect(whenText(at(new Date(2026, 11, 12, 9, 5, 0)), NOW)).toBe('09:05');
  });
  test('another day shows the date and clock', () => {
    expect(whenText(at(new Date(2026, 11, 11, 21, 40, 0)), NOW)).toBe('12월 11일 21:40');
  });
  test('a time a little ahead of this PC is still 방금', () => {
    expect(whenText(at(new Date(2026, 11, 12, 14, 20, 30)), NOW)).toBe('방금');
  });
});

describe('day headings and stamps', () => {
  test('today, yesterday, then the date with the weekday', () => {
    expect(dayHeading(at(new Date(2026, 11, 12, 8, 0)), NOW)).toBe('오늘');
    expect(dayHeading(at(new Date(2026, 11, 11, 23, 59)), NOW)).toBe('어제');
    expect(dayHeading(at(new Date(2026, 11, 10, 12, 0)), NOW)).toBe('12월 10일 (목)');
    expect(dayHeading(at(new Date(2025, 11, 10, 12, 0)), NOW)).toBe('2025년 12월 10일 (수)');
  });
  test('dayKey groups by the local day', () => {
    expect(dayKey(at(new Date(2026, 11, 12, 0, 1)))).toBe(dayKey(at(new Date(2026, 11, 12, 23, 59))));
    expect(dayKey(at(new Date(2026, 11, 12, 0, 1)))).not.toBe(dayKey(at(new Date(2026, 11, 11, 23, 59))));
  });
  test('clock and date stamp', () => {
    expect(clockText(at(new Date(2026, 11, 12, 7, 3)))).toBe('07:03');
    expect(stampText(at(new Date(2026, 11, 2, 14, 20)))).toBe('12.02 14:20');
  });
});
