// @vitest-environment jsdom
import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { NOTE_TEXT_MAX } from '../../src/core/notes';
import type { Note, Story } from '../../src/core/types';
import { B, freeBundle, storyOf } from '../helpers/bundles';
import { ctxOf, fakeLayout, photoAsset, renderPane } from '../helpers/weblayout';

// 글 상자 넣기·고르기·띠·고치기·지우기(글 상자 설계 8장). jsdom에서 묶음(.photos)은 종이의 (0, 0)에 있다(fakeLayout).
const ctx = ctxOf([photoAsset('a.jpg', 1600, 1200), photoAsset('b.jpg', 900, 1200)]);
const text = { id: 't1', type: 'text' as const, paragraphs: ['첫 문단'] };
/** 첨부한 모양: 위 사진은 폭 전체, 아래 사진은 왼쪽 2/3 */
const shot = () => freeBundle('p', { a: B(0, 0, 1200, 900), b: B(0, 900, 800, 1067) });
const note = (over: Partial<Note> = {}): Note => ({ id: 'n1', text: '맛있다', box: B(824, 924, 352, 200), size: 30, color: '#111111', align: 'left', ...over });
const withNotes = (...notes: Note[]): Story => storyOf({ ...shot(), notes }, text);
const N1 = { blockId: 'p', noteId: 'n1' };

const bars = () => screen.queryAllByRole('toolbar', { hidden: true }).map((t) => t.getAttribute('aria-label'));
const bar = () => within(screen.getByRole('toolbar', { name: '글 상자 도구', hidden: true }));
const noteEl = (id = 'n1') => document.querySelector(`.note[data-note-id="${id}"]`) as HTMLElement;
const ctrlEnter = (el: Element) => fireEvent.keyDown(el, { key: 'Enter', ctrlKey: true });
const typeIn = (el: Element, value: string) => fireEvent.input(el, { target: { value } });

let restore: () => void = () => {};
beforeEach(() => {
  restore = fakeLayout();
});
afterEach(() => {
  cleanup();
  restore();
  vi.restoreAllMocks();
});

describe('넣기', () => {
  test('글 상자 opens an entry at the note spot (× scale) in the note look; Ctrl+Enter sends one addNote with the defaults', () => {
    const { run } = renderPane(storyOf(shot(), text), { blockId: 'p' }, ctx, { scale: 0.5 });
    fireEvent.click(screen.getByRole('button', { name: '글 상자', hidden: true }));
    const entry = screen.getByRole('textbox', { name: '넣을 글' }) as HTMLTextAreaElement;
    // noteSpot: { x: 824, y: 924, w: 352, h: 1019 }
    expect(entry.style.left).toBe('412px');
    expect(entry.style.top).toBe('462px');
    expect(entry.style.width).toBe('176px');
    expect(entry.style.minHeight).toBe('509.5px');
    expect(entry.style.fontSize).toBe('15px');
    expect(entry.style.lineHeight).toBe('1.6');
    expect(entry.style.textAlign).toBe('left');
    expect(entry.style.color).toBe('rgb(17, 17, 17)');
    expect(entry.style.padding).toBe('0px');
    expect(bars()).toEqual([]); // 쓰는 동안 띠는 숨는다
    typeIn(entry, '맛있다');
    ctrlEnter(entry);
    expect(run.mock.calls).toEqual([[{
      type: 'addNote', blockId: 'p',
      note: { text: '맛있다', box: { x: 824, y: 924, w: 352, h: 1019 }, size: 30, color: '#111111', align: 'left' },
    }]]);
    expect(screen.queryByRole('textbox', { name: '넣을 글' })).toBeNull();
  });

  test('the new note becomes the selection once the answer brings it', () => {
    const { onSelect, show } = renderPane(storyOf(shot(), text), { blockId: 'p' }, ctx);
    fireEvent.click(screen.getByRole('button', { name: '글 상자', hidden: true }));
    const entry = screen.getByRole('textbox', { name: '넣을 글' });
    typeIn(entry, '맛있다');
    ctrlEnter(entry);
    expect(onSelect).not.toHaveBeenCalled(); // 답이 오기 전에는 고르지 않는다
    show(withNotes(note({ id: 'n9' })));
    expect(onSelect.mock.calls).toEqual([[{ blockId: 'p', noteId: 'n9' }]]);
  });

  test('a later note is found by comparing with the ids before', () => {
    const { onSelect, show } = renderPane(withNotes(note()), { blockId: 'p' }, ctx);
    fireEvent.click(screen.getByRole('button', { name: '글 상자', hidden: true }));
    const entry = screen.getByRole('textbox', { name: '넣을 글' });
    typeIn(entry, '둘째');
    ctrlEnter(entry);
    show(withNotes(note(), note({ id: 'n2', text: '둘째', box: B(40, 2015, 1120, 48) })));
    expect(onSelect.mock.calls).toEqual([[{ blockId: 'p', noteId: 'n2' }]]);
  });

  test('the note entry stops at NOTE_TEXT_MAX characters, so a refused addNote cannot throw the typed text away; the text block entry has no limit', () => {
    renderPane(withNotes(note()), { blockId: 'p' }, ctx);
    fireEvent.click(screen.getByRole('button', { name: '글 상자', hidden: true }));
    expect((screen.getByRole('textbox', { name: '넣을 글' }) as HTMLTextAreaElement).maxLength).toBe(NOTE_TEXT_MAX);
    fireEvent.keyDown(screen.getByRole('textbox', { name: '넣을 글' }), { key: 'Escape' });
    fireEvent.doubleClick(noteEl());
    expect((screen.getByRole('textbox', { name: '글 고치기' }) as HTMLTextAreaElement).maxLength).toBe(1000);
    fireEvent.keyDown(screen.getByRole('textbox', { name: '글 고치기' }), { key: 'Escape' });
    cleanup();
    renderPane(storyOf(text), { blockId: 't1' }, ctx);
    fireEvent.click(screen.getByRole('button', { name: '아래에 글 넣기', hidden: true }));
    expect((screen.getByRole('textbox', { name: '넣을 글' }) as HTMLTextAreaElement).maxLength).toBe(-1);
  });

  test('only spaces, or Esc, send nothing', () => {
    const { run } = renderPane(storyOf(shot(), text), { blockId: 'p' }, ctx);
    fireEvent.click(screen.getByRole('button', { name: '글 상자', hidden: true }));
    let entry = screen.getByRole('textbox', { name: '넣을 글' });
    typeIn(entry, '  \n  ');
    ctrlEnter(entry);
    expect(screen.queryByRole('textbox', { name: '넣을 글' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '글 상자', hidden: true }));
    entry = screen.getByRole('textbox', { name: '넣을 글' });
    typeIn(entry, '맛있다');
    fireEvent.keyDown(entry, { key: 'Escape' });
    expect(screen.queryByRole('textbox', { name: '넣을 글' })).toBeNull();
    expect(run).not.toHaveBeenCalled();
  });
});

describe('고르기와 띠', () => {
  test('clicking a note selects it; clicking the empty part of the bundle still selects the bundle', () => {
    const { onSelect } = renderPane(withNotes(note()), null, ctx);
    fireEvent.click(noteEl());
    expect(onSelect).toHaveBeenLastCalledWith(N1);
    fireEvent.click(document.querySelector('.photos-base')!);
    expect(onSelect).toHaveBeenLastCalledWith({ blockId: 'p' });
  });

  test('a selected note has the 글 상자 도구 bar and the selection outline on its box', () => {
    renderPane(withNotes(note()), N1, ctx, { scale: 0.5 });
    expect(bars()).toEqual(['글 상자 도구']);
    const mark = document.querySelector('.mark-selected') as HTMLElement;
    expect([mark.style.left, mark.style.top, mark.style.width, mark.style.height]).toEqual(['412px', '462px', '176px', '100px']);
    expect(document.querySelectorAll('.photo-handle')).toHaveLength(8); // 크기 손잡이(Task 7, notedrag.test.tsx)
    expect(screen.queryByRole('button', { name: '아래에 글 넣기', hidden: true })).toBeNull();
  });

  test('size, colour and alignment each send one updateNote; the current value sends nothing', () => {
    const { run } = renderPane(withNotes(note()), N1, ctx);
    const size = () => within(bar().getByRole('group', { name: '글자 크기' }));
    fireEvent.click(size().getByRole('button', { name: '보통' }));
    fireEvent.click(bar().getByRole('button', { name: '검정' }));
    fireEvent.click(bar().getByRole('button', { name: '왼쪽' }));
    expect(run).not.toHaveBeenCalled();
    fireEvent.click(size().getByRole('button', { name: '크게' }));
    fireEvent.click(bar().getByRole('button', { name: '흰색' }));
    fireEvent.click(bar().getByRole('button', { name: '가운데' }));
    expect(run.mock.calls).toEqual([
      [{ type: 'updateNote', blockId: 'p', noteId: 'n1', patch: { size: 40 } }],
      [{ type: 'updateNote', blockId: 'p', noteId: 'n1', patch: { color: '#FFFFFF' } }],
      [{ type: 'updateNote', blockId: 'p', noteId: 'n1', patch: { align: 'center' } }],
    ]);
  });
});

describe('고치기', () => {
  test('double-clicking a note opens its text in its own look; a changed text sends one updateNote', () => {
    const n = note({ size: 40, color: '#F2792B', align: 'center' });
    const { run } = renderPane(withNotes(n), N1, ctx, { scale: 0.5 });
    fireEvent.doubleClick(noteEl());
    const entry = screen.getByRole('textbox', { name: '글 고치기' }) as HTMLTextAreaElement;
    expect(entry.value).toBe('맛있다');
    expect([entry.style.left, entry.style.top, entry.style.width, entry.style.minHeight]).toEqual(['412px', '462px', '176px', '100px']);
    expect([entry.style.fontSize, entry.style.textAlign, entry.style.color]).toEqual(['20px', 'center', 'rgb(242, 121, 43)']);
    typeIn(entry, '정말\n맛있다');
    ctrlEnter(entry);
    expect(run.mock.calls).toEqual([[{ type: 'updateNote', blockId: 'p', noteId: 'n1', patch: { text: '정말\n맛있다', box: n.box } }]]);
  });

  test('글 고치기 on the bar opens the same entry; the same text sends nothing, an emptied text removes the note', () => {
    const { run } = renderPane(withNotes(note()), N1, ctx);
    fireEvent.click(bar().getByRole('button', { name: '글 고치기' }));
    let entry = screen.getByRole('textbox', { name: '글 고치기' });
    ctrlEnter(entry);
    expect(run).not.toHaveBeenCalled();
    fireEvent.doubleClick(noteEl());
    entry = screen.getByRole('textbox', { name: '글 고치기' });
    typeIn(entry, ' \n ');
    ctrlEnter(entry);
    expect(run.mock.calls).toEqual([[{ type: 'removeNote', blockId: 'p', noteId: 'n1' }]]);
  });
});

describe('지우기', () => {
  test('Delete removes only the selected note, and so does 글 상자 지우기', () => {
    const { run } = renderPane(withNotes(note()), N1, ctx);
    fireEvent.keyDown(document.body, { key: 'Delete' });
    fireEvent.click(bar().getByRole('button', { name: '글 상자 지우기' }));
    expect(run.mock.calls).toEqual([
      [{ type: 'removeNote', blockId: 'p', noteId: 'n1' }],
      [{ type: 'removeNote', blockId: 'p', noteId: 'n1' }],
    ]);
  });

  test('Esc lets go of the selected note', () => {
    const { onSelect } = renderPane(withNotes(note()), N1, ctx);
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(onSelect).toHaveBeenLastCalledWith(null);
  });

  test('when the selected note leaves the document (undo), the bar and the outline go without an error', () => {
    const errors = vi.spyOn(console, 'error');
    const { show } = renderPane(withNotes(note()), N1, ctx);
    expect(bars()).toEqual(['글 상자 도구']);
    show(storyOf(shot(), text));
    expect(bars()).toEqual([]);
    expect(document.querySelector('.mark-selected')).toBeNull();
    expect(errors).not.toHaveBeenCalled();
  });
});
