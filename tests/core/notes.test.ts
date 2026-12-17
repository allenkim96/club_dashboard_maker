import { describe, expect, test } from 'vitest';
import {
  bundleHeight, fitNote, lineHeight, NOTE_COLORS, NOTE_DEFAULTS, NOTE_EMPTY, NOTE_TOO_LONG, noteNeed, notesBottom, noteSpot, noteTextProblem,
} from '../../src/core/notes';
import type { Note } from '../../src/core/types';
import { B, freeBundle, layoutBundle } from '../helpers/bundles';

test('noteNeed: 한 줄, 띄어쓰기 없는 긴 한글, 섞인 글, 빈 줄', () => {
  expect(noteNeed('가나다', 30, 300)).toBe(48);
  expect(noteNeed('가'.repeat(40), 30, 300)).toBe(192); // 40em×30 = 1200px → 4줄
  expect(noteNeed('a b', 30, 300)).toBe(48); // 0.56 + 0.37 + 0.64 em
  expect(noteNeed('첫 줄\n\n셋째', 30, 300)).toBe(144); // 빈 줄도 한 줄
  expect(noteNeed('첫 줄\r\n둘째', 30, 300)).toBe(96);
  expect(noteNeed('첫 줄\r둘째', 30, 300)).toBe(96); // 저장하는 HTML에서는 홀로 쓴 \r도 줄바꿈이다
});
test('noteNeed: 전각은 한 글자 폭, 그림 문자는 1.4em', () => {
  expect(noteNeed('😀'.repeat(11), 30, 300)).toBe(96); // 한 줄에 7개(294px) → 2줄
  expect(noteNeed('😀'.repeat(8), 30, 300)).toBe(96); // 8 × 42 = 336px → 2줄
  expect(noteNeed('ＡＢ'.repeat(5), 30, 300)).toBe(48); // 300px → 1줄
});
test('noteNeed: 낱말(띄어쓰기로 나뉜 것) 단위로 줄을 채운다', () => {
  // 세 글자 낱말(90px)은 폭 150에 하나씩 든다: 90 + 띄어쓰기 11.1 + 90 > 150
  expect(noteNeed('가나다 라마바 사아자', 30, 150)).toBe(144);
  expect(noteNeed('가나다 라마바 사아자', 30, 200)).toBe(96); // 90 + 11.1 + 90 = 191.1 ≤ 200
  // 줄에 들어가지 않는 긴 낱말은 다음 줄에서 시작해 글자 단위로 끊긴다(가 / 나×10 / 나×2)
  expect(noteNeed(`가 ${'나'.repeat(12)}`, 30, 300)).toBe(144);
  // 줄 끝의 띄어쓰기는 줄을 늘리지 않고, 줄 앞의 띄어쓰기는 폭을 차지한다
  expect(noteNeed(`${'가'.repeat(10)} `, 30, 300)).toBe(48);
  expect(noteNeed(`   ${'가'.repeat(9)}`, 30, 300)).toBe(96); // 3 × 11.1 + 270 > 300
});
test('noteNeed: 글자 폭은 Chrome에서 잰 ASCII 표와 흔한 기호 표, 한글·가나·전각 1.0, 한자 1.04, 넓은 기호 1.66, 나머지 1.05em', () => {
  // 폭 경계의 양쪽: 표의 폭(30px 글씨)을 더한 값이 w 이하면 한 줄, 넘으면 두 줄. 표는 실제 폭보다 조금 넓다(Chrome은 앞의 w에서 모두 한 줄)
  const rows = (text: string, w: number): number => noteNeed(text, 30, w) / 48;
  expect([rows('ABCDEFGHIJ', 189), rows('ABCDEFGHIJ', 188)]).toEqual([1, 2]); // 6.27em = 188.1px
  expect([rows('1234567890', 181), rows('1234567890', 179)]).toEqual([1, 2]); // 숫자 0.6em
  expect([rows('abcdefghij', 161), rows('abcdefghij', 160)]).toEqual([1, 2]); // 5.34em = 160.2px
  expect([rows('mmmmmmm', 198), rows('mmmmmmm', 197)]).toEqual([1, 2]); // 7 × 0.94em = 197.4px
  expect([rows('WWWWWW', 188), rows('WWWWWW', 187)]).toEqual([1, 2]); // 6 × 1.04em = 187.2px
  expect([rows('i'.repeat(20), 175), rows('i'.repeat(20), 173)]).toEqual([1, 2]); // 20 × 0.29em = 174px
  expect([rows('가나다라마', 150), rows('가나다라마', 149)]).toEqual([1, 2]);
  expect([rows('漢字漢字漢', 157), rows('漢字漢字漢', 155)]).toEqual([1, 2]); // 5 × 1.04em = 156px
  expect([rows('‱‱‱', 150), rows('‱‱‱', 149)]).toEqual([1, 2]); // 3 × 1.66em = 149.4px
  expect([rows('ЖЖЖ', 95), rows('ЖЖЖ', 94)]).toEqual([1, 2]); // 3 × 1.05em = 94.5px
  expect([rows('홍길동·김철수', 189), rows('홍길동·김철수', 188)]).toEqual([1, 2]); // 6em + · 0.28em = 188.4px
  expect([rows('★★★', 90), rows('★★★', 89)]).toEqual([1, 2]); // 정확히 1em인 ★은 1.0
});
test('noteNeed: 탭은 줄 머리에서 띄어쓰기 8칸(30px 글씨에서 84.375px)마다 있는 다음 탭 칸까지 가고, 탭 뒤에서 줄이 바뀔 수 있다', () => {
  // 가나다(90) → 탭 칸 168.75, 그 뒤 90은 240에 들지 않아 낱말마다 한 줄(최종 검토 뒤)
  expect(noteNeed('가나다\t라마바\t사아자\t차카타', 30, 240)).toBe(192);
  expect(noteNeed('가나다\t라마바\t사아자\t차카타', 24, 200)).toBe(4 * lineHeight(24));
  expect(noteNeed('가나다\t라마바\t사아자\t차카타', 30, 600)).toBe(48); // 탭 칸 168.75, 337.5, 506.25 + 90 = 596.25 ≤ 600
  expect(noteNeed('\t가나다', 30, 120)).toBe(96); // 84.375 + 90 > 120
  expect(noteNeed('가나다\t', 30, 100)).toBe(48); // 줄 끝의 탭은 매달린다
  // 다음 탭 칸까지 띄어쓰기 반 폭(32px 글씨에서 5.625px)보다 가까우면 그다음 칸으로 간다: 가가o = 84.48 → 180, 가가n = 83.84 → 90
  expect(noteNeed('가가o\t가', 32, 200)).toBe(2 * lineHeight(32));
  expect(noteNeed('가가n\t가', 32, 200)).toBe(lineHeight(32));
});
test('noteNeed: 낱말 안에서도 Chrome이 줄을 바꾸는 곳(나|~, 010-|1234)에서 나눠 채운다', () => {
  // 글자 단위로 끊으면 '나나나~~~~~' / '~ 가가가가' 두 줄이지만, Chrome은 나|~에서만 바꿔 '나나나' / '~~~~~~' / '가가가가' 세 줄이다(최종 검토 뒤)
  expect(noteNeed('나나나~~~~~~ 가가가가', 30, 200)).toBe(144);
  expect(noteNeed('010-1234-5678', 30, 140)).toBe(144); // 010- / 1234- / 5678
  expect(noteNeed('좋아요~~~ '.repeat(30), 30, 300)).toBe(20 * 48); // 한 줄에 '좋아요~~~ 좋아요' 다음 '~~~ 좋아요~~~'…
  // 같은 기호끼리(─ ★ ！ 들)와 흔한 꾸밈 기호끼리(★☆ ♥♡ 들)는 줄이 바뀌지 않으므로(Chrome에서 잼) 들어가는 데까지 끊는다
  expect(noteNeed('★'.repeat(12), 30, 200)).toBe(96); // 6개씩(★ 1.05em)
  expect(noteNeed('★☆'.repeat(6), 30, 200)).toBe(96);
  expect(noteNeed('─'.repeat(37), 30, 300)).toBe(192); // 10개씩 → 4줄
  // 한글과 기호 사이는 무리 표대로 나눈다: 홍길동·|김철수·|이영희 (최종 검토 뒤 두 번째)
  expect(noteNeed('홍길동·김철수·이영희·박지성', 30, 240)).toBe(96); // 홍길동·김철수· / 이영희·박지성
  expect(noteNeed('「공지」「필독」「안내」', 30, 240)).toBe(96); // 닫는 괄호 뒤·여는 괄호 앞에서 바뀐다
  // 바꿀 수 있는지 모르는 곳(가|“, 문맥에 따라 다르다)만 있으면 그 첫 곳에서 끊는다. Chrome(두 줄)보다 줄이 늘 수 있지만 줄지는 않는다
  expect(noteNeed('가“'.repeat(4), 30, 150)).toBe(144);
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
