import { describe, expect, test } from 'vitest';
import { applyCommand, CommandError, CommandSchema } from '../../src/core/commands';
import { commandLabel } from '../../src/core/labels';
import { NOTE_MIN_W } from '../../src/core/notes';
import { scaleEdges, WIDTH_BAD, WIDTH_CHOICES, WIDTH_RANGE, WIDTH_SAME } from '../../src/core/width';
import type { Note, PhotosBlock, Story } from '../../src/core/types';
import { B, bundle, boxesOf, freeBundle, ids, layoutBundle, photoItem, storyOf } from '../helpers/bundles';

const note = (over: Partial<Note> = {}): Note => ({ id: 'n1', text: '맛있다', box: B(824, 924, 352, 1019), size: 30, color: '#111111', align: 'left', ...over });
const withNotes = (b: PhotosBlock, ...notes: Note[]): PhotosBlock => ({ ...b, notes });
const setWidth = (s: Story, width: number) => applyCommand(s, { type: 'setWidth', width }, ids());
const notesOf = (s: Story, id = 'p') => (s.blocks.find((b) => b.id === id) as PhotosBlock).notes;

describe('scaleEdges', () => {
  test('scales each edge and rounds', () => {
    expect(scaleEdges(B(0, 0, 600, 400), 2 / 3)).toEqual(B(0, 0, 400, 267));
    expect(scaleEdges(B(600, 0, 600, 400), 2 / 3)).toEqual(B(400, 0, 400, 267));
  });
});

describe('constants', () => {
  test('range and choices', () => {
    expect(WIDTH_RANGE).toEqual({ min: 600, max: 2000 });
    expect(WIDTH_CHOICES).toEqual([800, 1000, 1200, 1600]);
  });
});

describe('setWidth', () => {
  test('touching boxes stay touching through 1200 -> 800 -> 1200', () => {
    let s = storyOf(freeBundle('p', { a: B(0, 0, 600, 400), b: B(600, 0, 600, 400) }));
    s = setWidth(s, 800);
    expect(boxesOf(s, 'p')).toEqual({ a: B(0, 0, 400, 267), b: B(400, 0, 400, 267) });
    s = setWidth(s, 1200);
    const { a, b } = boxesOf(s, 'p');
    expect(b!.x).toBe(a!.x + a!.w);
    expect(b!.y).toBe(0);
    expect(s.width).toBe(1200);
  });

  test('a note box is scaled then fitted at the new width', () => {
    const s = setWidth(storyOf(withNotes(freeBundle('p', { a: B(0, 0, 600, 400) }), note())), 600);
    expect(notesOf(s)![0]!.box).toEqual({ x: 412, y: 462, w: 176, h: 510 });
    expect(s.width).toBe(600);
  });

  test('a note that gets too narrow widens to the minimum and stays inside', () => {
    const n = note({ box: B(0, 0, 200, 100), text: '글' });
    const s = setWidth(storyOf(withNotes(freeBundle('p', { a: B(0, 0, 600, 400) }), n)), 600);
    const box = notesOf(s)![0]!.box;
    expect(box.w).toBe(NOTE_MIN_W);
    expect(box.x + box.w).toBeLessThanOrEqual(600);
  });

  test('rejects bad and same widths', () => {
    const s = storyOf(freeBundle('p', { a: B(0, 0, 600, 400) }));
    for (const w of [599, 2001, 800.5]) expect(() => setWidth(s, w)).toThrow(new CommandError(WIDTH_BAD));
    expect(() => setWidth(s, 1200)).toThrow(new CommandError(WIDTH_SAME));
    expect(WIDTH_BAD).toBe('폭은 600~2000px 사이의 정수로 정하세요');
    expect(WIDTH_SAME).toBe('이미 그 폭입니다');
  });

  test('template bundles gain no boxes; labels, titles and note size stay', () => {
    const tpl = withNotes(layoutBundle('row', 2), note({ box: B(100, 700, 400, 100) }));
    const item = photoItem('f1', { box: B(0, 0, 600, 400), labels: [{ id: 'l', text: 'x', x: 0.3, y: 0.4, size: 40 } as never], title: { text: 't', size: 50, x: 0.5, y: 0.5 } as never });
    const free = withNotes({ ...bundle('q', [item]), layout: 'row' }, note({ id: 'n2', size: 44 }));
    const before = storyOf(tpl, free);
    const s = setWidth(before, 800);
    expect(boxesOf(s, 'p')).toEqual({ p1: undefined, p2: undefined });
    const f = s.blocks[1] as PhotosBlock;
    expect(f.items[0]!.labels).toEqual(item.labels);
    expect(f.items[0]!.title).toEqual(item.title);
    expect(f.notes![0]!.size).toBe(44);
    expect(notesOf(s, 'p')![0]!.size).toBe(30);
  });

  test('document version is unchanged by width', () => {
    const plain = storyOf(layoutBundle('row', 2));
    expect(plain.version).toBe(1);
    expect(setWidth(plain, 800).version).toBe(1);
    const free = storyOf(freeBundle('p', { a: B(0, 0, 600, 400) }));
    expect(setWidth(free, 800).version).toBe(free.version);
  });

  test('label and schema', () => {
    const s = storyOf(freeBundle('p', { a: B(0, 0, 600, 400) }));
    expect(commandLabel(s, { type: 'setWidth', width: 800 })).toBe('폭을 800px로 바꿈');
    expect(CommandSchema.parse({ type: 'setWidth', width: 800 })).toEqual({ type: 'setWidth', width: 800 });
  });
});
