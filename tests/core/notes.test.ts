import { describe, expect, test } from 'vitest';
import {
  bundleHeight, fitNote, lineHeight, NOTE_COLORS, NOTE_DEFAULTS, NOTE_EMPTY, NOTE_TOO_LONG, noteNeed, notesBottom, noteSpot, noteTextProblem,
} from '../../src/core/notes';
import type { Note } from '../../src/core/types';
import { B, freeBundle, layoutBundle } from '../helpers/bundles';

test('noteNeed: 한 줄, 띄어쓰기 없는 긴 한글, 섞인 글, 빈 줄', () => {
  expect(noteNeed('가나다', 30, 300)).toBe(48);
  expect(noteNeed('가'.repeat(40), 30, 300)).toBe(192); // 40em×30 = 1200px → 4줄
  expect(noteNeed('a b', 30, 300)).toBe(48); // 0.6 + 0.36 + 0.6 em
  expect(noteNeed('첫 줄\n\n셋째', 30, 300)).toBe(144); // 빈 줄도 한 줄
  expect(noteNeed('첫 줄\r\n둘째', 30, 300)).toBe(96);
});
test('noteNeed: 전각은 한 글자 폭, 그림 문자는 1.4em', () => {
  expect(noteNeed('😀'.repeat(11), 30, 300)).toBe(96); // 한 줄에 7개(294px) → 2줄
  expect(noteNeed('😀'.repeat(8), 30, 300)).toBe(96); // 8 × 42 = 336px → 2줄
  expect(noteNeed('ＡＢ'.repeat(5), 30, 300)).toBe(48); // 300px → 1줄
});
test('noteNeed: 낱말(띄어쓰기로 나뉜 것) 단위로 줄을 채운다', () => {
  // 세 글자 낱말(90px)은 폭 150에 하나씩 든다: 90 + 띄어쓰기 10.8 + 90 > 150
  expect(noteNeed('가나다 라마바 사아자', 30, 150)).toBe(144);
  expect(noteNeed('가나다 라마바 사아자', 30, 200)).toBe(96); // 90 + 10.8 + 90 = 190.8 ≤ 200
  // 줄에 들어가지 않는 긴 낱말은 다음 줄에서 시작해 글자 단위로 끊긴다(가 / 나×10 / 나×2)
  expect(noteNeed(`가 ${'나'.repeat(12)}`, 30, 300)).toBe(144);
  // 줄 끝의 띄어쓰기는 줄을 늘리지 않고, 줄 앞의 띄어쓰기는 폭을 차지한다
  expect(noteNeed(`${'가'.repeat(10)} `, 30, 300)).toBe(48);
  expect(noteNeed(`   ${'가'.repeat(9)}`, 30, 300)).toBe(96); // 3 × 10.8 + 270 > 300
});
test('noteNeed: 라틴 대문자·숫자 0.75em, M W m w @ % &와 ASCII 밖의 기호 1.05em', () => {
  expect(noteNeed('ABCDEFGHIJ', 30, 200)).toBe(96); // 10 × 22.5 = 225px → 2줄
  expect(noteNeed('1234567890', 30, 200)).toBe(96);
  expect(noteNeed('abcdefghij', 30, 200)).toBe(48); // 10 × 18 = 180px
  expect(noteNeed('mmmmmmm', 30, 200)).toBe(96); // 7 × 31.5 = 220.5px
  expect(noteNeed('★★★★★★★', 30, 200)).toBe(96);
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

const boxNote = (id: string, box: Note['box']): Note => ({ id, text: '글', box, size: 30, color: '#111111', align: 'left' });

describe('noteSpot', () => {
  // 첨부한 모양: 위 사진은 폭 전체, 아래 사진은 왼쪽 2/3
  const shot = freeBundle('p', { a: B(0, 0, 1200, 900), b: B(0, 900, 800, 1067) });

  test('가장 넓은 빈 곳의 안쪽 24px', () => {
    expect(noteSpot(shot, [4 / 3, 0.75], 1200)).toEqual({ x: 824, y: 924, w: 352, h: 1019 });
  });
  test('빈 곳이 없으면(격자 4장, 칸 높이 400) 사진 아래', () => {
    expect(noteSpot(layoutBundle('grid', 4), [1.5, 1.5, 1.5, 1.5], 1200)).toEqual({ x: 40, y: 824, w: 1120, h: 48 });
  });
  test('오른쪽 빈 곳이 폭 200뿐이면 너무 작아 건너뛰고 사진 아래', () => {
    expect(noteSpot(freeBundle('p', { a: B(0, 0, 1000, 600) }), [1], 1200)).toEqual({ x: 40, y: 624, w: 1120, h: 48 });
  });
  test('이미 있는 글 상자도 막힌 곳: 오른쪽 아래를 채운 글 상자가 있으면 그 아래로', () => {
    const filled = { ...shot, notes: [boxNote('n1', B(800, 900, 400, 1067))] };
    expect(noteSpot(filled, [4 / 3, 0.75], 1200)).toEqual({ x: 40, y: 1991, w: 1120, h: 48 });
  });
  test('넓이가 같으면 위쪽, 그다음 왼쪽', () => {
    expect(noteSpot(freeBundle('p', { a: B(0, 300, 1200, 300), b: B(0, 900, 1200, 300) }), [4, 4], 1200)).toEqual({ x: 24, y: 24, w: 1152, h: 252 });
    expect(noteSpot(freeBundle('p', { a: B(400, 0, 400, 600) }), [2 / 3], 1200)).toEqual({ x: 24, y: 24, w: 352, h: 552 });
  });
  test('size를 주면 사진 아래 자리의 h는 그 한 줄 높이', () => {
    expect(noteSpot(layoutBundle('grid', 4), [1.5, 1.5, 1.5, 1.5], 1200, 60)).toEqual({ x: 40, y: 824, w: 1120, h: lineHeight(60) });
  });
});

test('bundleHeight: 사진 칸 높이와 글 상자 아래 끝 가운데 큰 쪽', () => {
  const grid = layoutBundle('grid', 4);
  const aspects = [1.5, 1.5, 1.5, 1.5];
  expect(bundleHeight(grid, aspects, 1200)).toBe(800);
  expect(bundleHeight({ ...grid, notes: [boxNote('n1', B(0, 100, 300, 48))] }, aspects, 1200)).toBe(800);
  expect(bundleHeight({ ...grid, notes: [boxNote('n1', B(0, 900, 300, 48))] }, aspects, 1200)).toBe(948);
});
