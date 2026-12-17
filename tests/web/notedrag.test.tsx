// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { fitNote, NOTE_MIN_W } from '../../src/core/notes';
import type { Note, Story } from '../../src/core/types';
import { noteFitted, noteMoved, noteNudged, noteResized, type NoteKey } from '../../src/web/noteDrag';
import { HANDLE_NAMES } from '../../src/web/PhotoHandles';
import { B, freeBundle, storyOf } from '../helpers/bundles';
import { ctxOf, fakeLayout, fig, photoAsset, pull, renderPane } from '../helpers/weblayout';

// 글 상자 끌기·손잡이·키(글 상자 설계 8장). jsdom에서 묶음(.photos)은 종이의 (0, 0)에 있다(fakeLayout).
// 묶음 p: 위 사진 a는 폭 전체 (0,0,1200,900), 아래 사진 b는 왼쪽 2/3 (0,900,800,1067). 글 상자 n1은 b와 겹친 (600,1000,352,200)
const ctx = ctxOf([photoAsset('a.jpg', 1600, 1200), photoAsset('b.jpg', 900, 1200)]);
const text = { id: 't1', type: 'text' as const, paragraphs: ['첫 문단'] };
const shot = () => freeBundle('p', { a: B(0, 0, 1200, 900), b: B(0, 900, 800, 1067) });
const note = (over: Partial<Note> = {}): Note => ({ id: 'n1', text: '맛있다', box: B(600, 1000, 352, 200), size: 30, color: '#111111', align: 'left', ...over });
const withNotes = (...notes: Note[]): Story => storyOf({ ...shot(), notes }, text);
const N1 = { blockId: 'p', noteId: 'n1' };
const moved = (box: ReturnType<typeof B>) => ({ type: 'updateNote', blockId: 'p', noteId: 'n1', patch: { box } });

const noteEl = (id = 'n1') => document.querySelector(`.note[data-note-id="${id}"]`) as HTMLElement;
const spot = (el: HTMLElement) => [el.style.marginLeft, el.style.marginTop, el.style.width, el.style.minHeight];
const guide = (axis: 'x' | 'y') => document.querySelector(`.guide-${axis}`) as HTMLElement | null;
const handle = (h: keyof typeof HANDLE_NAMES) => screen.getByRole('button', { name: HANDLE_NAMES[h] });
const up = (el: Element, x: number, y: number) => fireEvent.pointerUp(el, { pointerId: 1, button: 0, clientX: x, clientY: y });
/** 보낸 명령의 답(약속)을 기다린다 */
const settle = () => act(async () => {});

let restore: () => void = () => {};
beforeEach(() => {
  restore = fakeLayout();
});
afterEach(() => {
  cleanup();
  restore();
  vi.restoreAllMocks();
});

describe('noteMoved', () => {
  const start = B(100, 100, 300, 200);

  test('stops at the sides, the top and maxBottom', () => {
    expect(noteMoved(start, -500, 0, [], 1200, 20000, 0).box).toEqual(B(0, 100, 300, 200));
    expect(noteMoved(start, 2000, 0, [], 1200, 20000, 0).box).toEqual(B(900, 100, 300, 200));
    expect(noteMoved(start, 0, -500, [], 1200, 20000, 0).box).toEqual(B(100, 0, 300, 200));
    expect(noteMoved(start, 0, 30000, [], 1200, 20000, 0).box).toEqual(B(100, 19800, 300, 200));
    expect(noteMoved(start, 0, 900, [], 1200, 1000, 0).box).toEqual(B(100, 800, 300, 200));
  });

  test('passes over a photo: nothing blocks it', () => {
    const photo = B(400, 0, 400, 400);
    expect(noteMoved(start, 250, 0, [photo], 1200, 20000, 6)).toEqual({ box: B(350, 100, 300, 200), guides: { x: null, y: null } });
    expect(noteMoved(start, 500, 50, [photo], 1200, 20000, 6).box).toEqual(B(600, 150, 300, 200));
  });

  test('snaps within tol to the edges of photos and other notes, and shows that guide', () => {
    const photo = B(500, 0, 400, 400);
    const other = B(900, 700, 200, 100);
    // 왼쪽 끝 496 → 사진의 왼쪽 끝 500(4 안)
    expect(noteMoved(start, 396, 0, [photo, other], 1200, 20000, 6)).toEqual({ box: B(500, 100, 300, 200), guides: { x: 500, y: null } });
    // 8은 tol 밖
    expect(noteMoved(start, 392, 0, [photo, other], 1200, 20000, 6)).toEqual({ box: B(492, 100, 300, 200), guides: { x: null, y: null } });
    // 아래 끝 695 → 다른 글 상자의 아래 끝 700
    expect(noteMoved(start, 0, 395, [photo, other], 1200, 20000, 6)).toEqual({ box: B(100, 500, 300, 200), guides: { x: null, y: 700 } });
  });

  test('tol 0 (Alt) does not snap and shows no guide, even on a line', () => {
    const photo = B(400, 0, 400, 400);
    expect(noteMoved(start, 296, 0, [photo], 1200, 20000, 0)).toEqual({ box: B(396, 100, 300, 200), guides: { x: null, y: null } });
    expect(noteMoved(start, 300, 0, [photo], 1200, 20000, 0)).toEqual({ box: B(400, 100, 300, 200), guides: { x: null, y: null } });
  });
});

describe('noteResized', () => {
  const start = B(100, 100, 300, 200);
  const at = (handle: Parameters<typeof noteResized>[1], dx: number, dy: number, others: ReturnType<typeof B>[] = [], tol = 0) =>
    noteResized(start, handle, dx, dy, others, 1200, 48, 20000, tol);

  test('the handle moves its edges; the opposite edges stay', () => {
    expect(at('se', 50, 60).box).toEqual(B(100, 100, 350, 260));
    expect(at('nw', 50, 30).box).toEqual(B(150, 130, 250, 170));
    expect(at('w', -50, 999).box).toEqual(B(50, 100, 350, 200));
    expect(at('n', 999, -40).box).toEqual(B(100, 60, 300, 240));
  });

  test('w stops at NOTE_MIN_W and h at minH', () => {
    expect(at('e', -1000, 0).box).toEqual(B(100, 100, NOTE_MIN_W, 200));
    expect(at('w', 1000, 0).box).toEqual(B(400 - NOTE_MIN_W, 100, NOTE_MIN_W, 200));
    expect(at('s', 0, -1000).box).toEqual(B(100, 100, 300, 48));
    expect(at('n', 0, 1000).box).toEqual(B(100, 252, 300, 48));
  });

  test('stays inside the width, below the top and above maxBottom', () => {
    expect(at('e', 2000, 0).box).toEqual(B(100, 100, 1100, 200));
    expect(at('w', -1000, 0).box).toEqual(B(0, 100, 400, 200));
    expect(at('n', 0, -1000).box).toEqual(B(100, 0, 300, 300));
    expect(at('s', 0, 30000).box).toEqual(B(100, 100, 300, 19900));
  });

  test('passes over photos, and snaps the moving edge within tol', () => {
    const photo = B(700, 0, 300, 300);
    expect(at('e', 700, 0, [photo], 6)).toEqual({ box: B(100, 100, 1000, 200), guides: { x: null, y: null } });
    expect(at('e', 296, 0, [photo], 6)).toEqual({ box: B(100, 100, 600, 200), guides: { x: 700, y: null } });
    expect(at('s', 0, 3, [photo], 6)).toEqual({ box: B(100, 100, 300, 200), guides: { x: null, y: 300 } });
    expect(at('e', 296, 0, [photo], 0)).toEqual({ box: B(100, 100, 596, 200), guides: { x: null, y: null } });
  });
});

describe('noteFitted', () => {
  // 두 줄 글(줄바꿈): 글 높이 96(48 × 2). 9.7em × 30 = 291px인 글: 폭 290에서 두 줄
  const two = note({ text: '맛있다\n또 먹자' });
  const long = note({ text: '맛있는 점심을 먹었다' });

  test('a top handle that leaves the box lower than its text keeps the bottom edge: the top stops at the text height', () => {
    expect(noteFitted(two, B(600, 1152, 352, 48), 'n', 1200)).toEqual(B(600, 1104, 352, 96));
    expect(noteFitted(two, B(650, 1152, 302, 48), 'nw', 1200)).toEqual(B(650, 1104, 302, 96));
    expect(noteFitted(two, B(600, 1152, 300, 48), 'ne', 1200)).toEqual(B(600, 1104, 300, 96));
    // 좁혀서 한 줄이 두 줄이 되어도 아래 변은 그대로
    expect(noteFitted(long, B(670, 1152, 282, 48), 'nw', 1200)).toEqual(B(670, 1104, 282, 96));
    expect(noteFitted(long, B(600, 1152, 282, 48), 'ne', 1200)).toEqual(B(600, 1104, 282, 96));
    // 코어가 다시 다듬어도 그대로다(보낸 칸 = 받은 칸)
    const sent = noteFitted(two, B(600, 1152, 352, 48), 'n', 1200);
    expect(fitNote({ ...two, box: sent }, 1200).box).toEqual(sent);
  });

  test('other handles, moves and boxes tall enough keep fitNote as it is; the top edge 0 is the one place the bottom gives', () => {
    expect(noteFitted(two, B(600, 1000, 352, 48), 's', 1200)).toEqual(B(600, 1000, 352, 96));
    expect(noteFitted(long, B(600, 1000, 282, 48), 'w', 1200)).toEqual(B(600, 1000, 282, 96));
    expect(noteFitted(two, B(600, 1000, 352, 48), null, 1200)).toEqual(B(600, 1000, 352, 96));
    expect(noteFitted(two, B(600, 1000, 352, 120), 'n', 1200)).toEqual(B(600, 1000, 352, 120));
    expect(noteFitted(two, B(600, 20, 352, 48), 'n', 1200)).toEqual(B(600, 0, 352, 96));
  });
});

describe('noteNudged', () => {
  const n = note();
  const at = (box: ReturnType<typeof B>, key: NoteKey, of: Note = n) => noteNudged(of, box, key, 1200, 20000);

  test('a key step moves, widens or heightens; a step that cannot change the box says why', () => {
    expect(at(n.box, { move: [1, 0] })).toEqual({ box: B(601, 1000, 352, 200), stuck: null });
    expect(at(n.box, { edge: 'e', by: 1 })).toEqual({ box: B(600, 1000, 353, 200), stuck: null });
    expect(at(n.box, { edge: 's', by: -10 })).toEqual({ box: B(600, 1000, 352, 190), stuck: null });
    const right = B(848, 1000, 352, 200);
    expect(at(right, { move: [1, 0] })).toEqual({ box: right, stuck: 'edge' });
    expect(at(right, { edge: 'e', by: 1 })).toEqual({ box: right, stuck: 'edge' });
    expect(at(B(600, 1000, 352, 48), { edge: 's', by: -1 })).toEqual({ box: B(600, 1000, 352, 48), stuck: 'min' });
    expect(at(B(600, 1000, NOTE_MIN_W, 48), { edge: 'e', by: -1 })).toEqual({ box: B(600, 1000, NOTE_MIN_W, 48), stuck: 'min' });
  });

  test('narrowing grows the box to the height its text needs, like the command', () => {
    // 9.7em × 30 = 291px: 폭 300에서 한 줄, 290에서 두 줄(48 × 2)
    const long = note({ text: '맛있는 점심을 먹었다', box: B(0, 0, 300, 48) });
    expect(at(long.box, { edge: 'e', by: -10 }, long)).toEqual({ box: B(0, 0, 290, 96), stuck: null });
    // 두 줄인 글은 한 줄 높이(48)까지 줄지 않는다
    expect(at(B(0, 0, 290, 96), { edge: 's', by: -1 }, long)).toEqual({ box: B(0, 0, 290, 96), stuck: 'min' });
  });
});

describe('dragging a note', () => {
  test('dragged by (100, 50): it follows, photos stay, and release sends one updateNote with the moved box', async () => {
    const { run, onSelect } = renderPane(withNotes(note()), null, ctx);
    pull(noteEl(), [700, 1100], [[750, 1125], [800, 1150]], { up: false });
    expect(spot(noteEl())).toEqual(['700px', '1050px', '352px', '200px']);
    expect([fig('b').style.left, fig('b').style.top]).toEqual(['0px', '900px']);
    expect(run).not.toHaveBeenCalled();
    up(noteEl(), 800, 1150);
    fireEvent.click(noteEl());
    expect(run.mock.calls).toEqual([[moved(B(700, 1050, 352, 200))]]);
    expect(onSelect).toHaveBeenLastCalledWith(N1); // 놓은 뒤의 click이 고른다
    await settle();
  });

  test('it passes over a photo and may be left on it', async () => {
    const { run } = renderPane(withNotes(note()), null, ctx);
    pull(noteEl(), [700, 1100], [[200, 1100]]);
    expect(run.mock.calls).toEqual([[moved(B(100, 1000, 352, 200))]]);
    await settle();
  });

  test('within 4px is a click: no command; moving away and back sends nothing either', async () => {
    const { run, onSelect } = renderPane(withNotes(note()), null, ctx);
    pull(noteEl(), [700, 1100], [[702, 1102]]);
    expect(onSelect).toHaveBeenLastCalledWith(N1);
    pull(noteEl(), [700, 1100], [[800, 1100], [700, 1100]]);
    expect(run).not.toHaveBeenCalled();
    await settle();
  });

  test('a photo edge within 6 screen px pulls the note onto it and draws the guide; Esc puts it back with no command', async () => {
    const { run } = renderPane(withNotes(note()), null, ctx);
    pull(noteEl(), [700, 1100], [[897, 1100]], { up: false });
    expect(noteEl().style.marginLeft).toBe('800px'); // b의 오른쪽 끝
    expect(guide('x')?.style.left).toBe('800px');
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(noteEl().style.marginLeft).toBe('600px');
    expect(guide('x')).toBeNull();
    expect(run).not.toHaveBeenCalled();
    await settle();
  });
});

describe('resize handles on a selected note', () => {
  test('a selected note has the eight handles on its drawn box', () => {
    renderPane(withNotes(note()), N1, ctx, { scale: 0.5 });
    const layer = document.querySelector('.photo-handles') as HTMLElement;
    expect([layer.style.left, layer.style.top, layer.style.width, layer.style.height]).toEqual(['300px', '500px', '176px', '100px']);
    expect(document.querySelectorAll('.photo-handle')).toHaveLength(8);
  });

  test('the bottom-right handle grows w and h: one updateNote on release', async () => {
    const { run } = renderPane(withNotes(note()), N1, ctx);
    pull(handle('se'), [952, 1200], [[1002, 1260]], { up: false });
    expect(spot(noteEl())).toEqual(['600px', '1000px', '402px', '260px']);
    expect(document.querySelector('.resize-size')?.textContent).toBe('402 × 260');
    up(handle('se'), 1002, 1260);
    expect(run.mock.calls).toEqual([[moved(B(600, 1000, 402, 260))]]);
    await settle();
  });

  test('the top handle dragged past a two-line text stops at the text height: the bottom edge stays, in the preview and the command', async () => {
    const { run } = renderPane(withNotes(note({ text: '맛있다\n또 먹자' })), N1, ctx);
    pull(handle('n'), [776, 1000], [[776, 1150]], { up: false });
    expect(spot(noteEl())).toEqual(['600px', '1104px', '352px', '96px']);
    expect(document.querySelector('.resize-size')?.textContent).toBe('352 × 96');
    // 더 내려도 위 변은 글 높이에서 멈춘다(포인터를 따라 미끄러지지 않는다)
    fireEvent.pointerMove(handle('n'), { pointerId: 1, button: -1, buttons: 1, clientX: 776, clientY: 1300 });
    expect(spot(noteEl())).toEqual(['600px', '1104px', '352px', '96px']);
    up(handle('n'), 776, 1300);
    expect(run.mock.calls).toEqual([[moved(B(600, 1104, 352, 96))]]);
    await settle();
  });

  test('the top-left handle narrowing a note onto two lines keeps its bottom edge', async () => {
    const { run } = renderPane(withNotes(note({ text: '맛있는 점심을 먹었다' })), N1, ctx);
    pull(handle('nw'), [600, 1000], [[670, 1180]]);
    expect(run.mock.calls).toEqual([[moved(B(670, 1104, 282, 96))]]);
    await settle();
  });

  test('a handle pulled back to where it started sends nothing', async () => {
    const { run } = renderPane(withNotes(note()), N1, ctx);
    pull(handle('e'), [952, 1100], [[1000, 1100], [952, 1100]]);
    expect(run).not.toHaveBeenCalled();
    await settle();
  });
});

describe('keys on a selected note', () => {
  const key = (k: string, more: object = {}) => fireEvent.keyDown(document.body, { key: k, ...more });
  const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  const said = () => document.querySelector('[data-announce]')?.textContent;
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  test('an arrow moves 1px, Shift+arrow 10px, Ctrl+→ makes it 1px wider: each burst is one updateNote', async () => {
    const { run } = renderPane(withNotes(note()), N1, ctx);
    key('ArrowRight');
    await wait(400);
    key('ArrowDown', { shiftKey: true });
    await wait(400);
    key('ArrowRight', { ctrlKey: true });
    await wait(400);
    expect(run.mock.calls).toEqual([
      [moved(B(601, 1000, 352, 200))],
      [moved(B(600, 1010, 352, 200))],
      [moved(B(600, 1000, 353, 200))],
    ]);
  });

  test('keys within 0.4 s are grouped like the photo keys: one updateNote, announced once', async () => {
    const { run } = renderPane(withNotes(note()), N1, ctx);
    key('ArrowRight');
    key('ArrowRight', { repeat: true });
    key('ArrowDown', { shiftKey: true });
    expect(run).not.toHaveBeenCalled();
    expect(noteEl().style.marginLeft).toBe('602px');
    await wait(400);
    expect(run.mock.calls).toEqual([[moved(B(602, 1010, 352, 200))]]);
    await wait(100);
    expect(said()).toBe('왼쪽에서 602, 위에서 1010. 폭 352, 높이 200.');
  });

  test('no updateNote that keeps the box: back where the burst started, stopped at an edge, or at the text height', async () => {
    const { run, show } = renderPane(withNotes(note()), N1, ctx);
    key('ArrowRight');
    key('ArrowLeft');
    await wait(1000);
    show(withNotes(note({ box: B(848, 1000, 352, 200) })));
    key('ArrowRight');
    await wait(500);
    expect(said()).toBe('묶음 가장자리입니다.');
    show(withNotes(note({ box: B(600, 1000, 352, 48) }))); // 한 줄 글의 높이(48)
    key('ArrowUp', { ctrlKey: true });
    await wait(500);
    expect(said()).toBe('더 줄일 수 없습니다.');
    expect(run).not.toHaveBeenCalled();
  });

  test('[ ], Alt+←/→ and Alt+Shift+↑/↓ do nothing (Alt+←/→ does not go back or forward); Alt+↓ still moves the bundle block', async () => {
    const { run } = renderPane(withNotes(note()), N1, ctx);
    key('[');
    key(']');
    expect(key('ArrowLeft', { altKey: true })).toBe(false); // 막았다(preventDefault)
    expect(key('ArrowRight', { altKey: true })).toBe(false);
    key('ArrowUp', { altKey: true, shiftKey: true });
    key('ArrowDown', { altKey: true, shiftKey: true });
    await wait(1000);
    expect(run).not.toHaveBeenCalled();
    key('ArrowDown', { altKey: true });
    expect(run.mock.calls).toEqual([[{ type: 'moveBlock', blockId: 'p', to: 1 }]]);
  });
});
