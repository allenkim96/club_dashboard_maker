import { expect, test } from 'vitest';
import {
  fitNote, lineHeight, NOTE_COLORS, NOTE_DEFAULTS, NOTE_EMPTY, NOTE_TOO_LONG, noteNeed, notesBottom, noteTextProblem,
} from '../../src/core/notes';
import { B, layoutBundle } from '../helpers/bundles';

test('noteNeed: 한 줄, 띄어쓰기 없는 긴 한글, 섞인 글, 빈 줄', () => {
  expect(noteNeed('가나다', 30, 300)).toBe(48);
  expect(noteNeed('가'.repeat(40), 30, 300)).toBe(192); // 40em×30 = 1200px → 4줄
  expect(noteNeed('a b', 30, 300)).toBe(48); // 0.6 + 0.35 + 0.6 em
  expect(noteNeed('첫 줄\n\n셋째', 30, 300)).toBe(144); // 빈 줄도 한 줄
  expect(noteNeed('첫 줄\r\n둘째', 30, 300)).toBe(96);
});
test('noteNeed: 그림 문자와 전각은 한 글자 폭', () => {
  expect(noteNeed('😀'.repeat(11), 30, 300)).toBe(96); // 330px → 2줄
  expect(noteNeed('ＡＢ'.repeat(5), 30, 300)).toBe(48); // 300px → 1줄
});
test('fitNote: 크기·폭·자리를 다듬고 h는 글을 다 담는다', () => {
  const n = fitNote({ text: '가'.repeat(40), box: B(1150.4, -5, 50, 10), size: 99, color: '#111111', align: 'left' }, 1200);
  expect(n.size).toBe(80);
  expect(n.box).toEqual({ x: 1080, y: 0, w: 120, h: noteNeed('가'.repeat(40), 80, 120) });
});
test('fitNote: 이미 바른 상자는 그대로, 더 큰 h는 지킨다', () => {
  const note = { text: '가', box: B(10, 20, 300, 500), size: 30, color: '#FFFFFF', align: 'center' as const };
  expect(fitNote(note, 1200)).toEqual(note);
});
test('noteTextProblem', () => {
  expect(noteTextProblem('  \n ')).toBe(NOTE_EMPTY);
  expect(noteTextProblem('가'.repeat(1000))).toBeNull();
  expect(noteTextProblem('가'.repeat(1001))).toBe(NOTE_TOO_LONG);
  expect(noteTextProblem('😀'.repeat(1000))).toBeNull(); // 코드 포인트로 센다
});
test('notesBottom, lineHeight, 상수', () => {
  const p = layoutBundle('auto', 1);
  expect(notesBottom(p)).toBe(0);
  const note = (id: string, y: number, h: number) => ({ id, text: 'a', box: B(0, y, 200, h), size: 30, color: '#111111', align: 'left' as const });
  expect(notesBottom({ ...p, notes: [note('a', 10, 50), note('b', 100, 60)] })).toBe(160);
  expect(lineHeight(30)).toBe(48);
  expect(NOTE_COLORS.map((c) => c.value)).toEqual(['#111111', '#FFFFFF', '#F2792B']);
  expect(NOTE_DEFAULTS).toEqual({ size: 30, color: '#111111', align: 'left' });
});
