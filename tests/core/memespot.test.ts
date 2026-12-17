import { describe, expect, test } from 'vitest';
import { isMemeRow, MEME_DIR_PREFIX, MEME_ROW_MAX, memeCommand, memeSpot } from '../../src/core/memeSpot';
import { emptyStory, type Block, type LayoutKind, type PhotoItem, type PhotosBlock, type Story } from '../../src/core/types';

const item = (id: string, path: string, box?: PhotoItem['box']): PhotoItem => ({ id, src: { root: 'activity', path }, focus: { x: 0.5, y: 0.5 }, labels: [], ...(box ? { box } : {}) });
const meme = (id: string) => item(id, `${MEME_DIR_PREFIX}${id}.png`);
const bundle = (id: string, layout: LayoutKind, items: PhotoItem[]): PhotosBlock => ({ id, type: 'photos', layout, items });
const text = (id: string): Block => ({ id, type: 'text', paragraphs: ['글'] });
const story = (...blocks: Block[]): Story => ({ ...emptyStory('t'), blocks });
const photo = { src: { root: 'activity' as const, path: `${MEME_DIR_PREFIX}new.png` }, takenAt: null, aspect: 1.6 };

describe('isMemeRow', () => {
  test('constants', () => {
    expect(MEME_DIR_PREFIX).toBe('등록/_도구/짤/');
    expect(MEME_ROW_MAX).toBe(3);
  });
  test('one half or two row memes can take more; three cannot', () => {
    expect(isMemeRow(bundle('a', 'half', [meme('1')]))).toBe(true);
    expect(isMemeRow(bundle('a', 'row', [meme('1'), meme('2')]))).toBe(true);
    expect(isMemeRow(bundle('a', 'row', [meme('1'), meme('2'), meme('3')]))).toBe(false);
  });
  test('refuses hand-placed, mixed, re-laid-out and non-photo blocks', () => {
    expect(isMemeRow(bundle('a', 'half', [item('1', `${MEME_DIR_PREFIX}1.png`, { x: 0, y: 0, w: 10, h: 10 })]))).toBe(false);
    expect(isMemeRow(bundle('a', 'row', [meme('1'), item('2', '사진.jpg')]))).toBe(false);
    expect(isMemeRow(bundle('a', 'grid', [meme('1'), meme('2')]))).toBe(false);
    expect(isMemeRow(bundle('a', 'row', [meme('1')]))).toBe(false);
    expect(isMemeRow(text('t'))).toBe(false);
  });
});

describe('memeSpot', () => {
  test('selected meme bundle with room: add', () => {
    expect(memeSpot(story(bundle('a', 'half', [meme('1')])), 'a', null)).toEqual({ kind: 'add', blockId: 'a' });
    expect(memeSpot(story(bundle('a', 'row', [meme('1'), meme('2')])), 'a', null)).toEqual({ kind: 'add', blockId: 'a' });
  });
  test('otherwise insert right after the selected block', () => {
    const next = { kind: 'insert', at: 2 };
    expect(memeSpot(story(text('t'), bundle('a', 'row', [meme('1'), meme('2'), meme('3')])), 'a', null)).toEqual({ kind: 'insert', at: 2 });
    expect(memeSpot(story(text('t'), bundle('a', 'half', [item('1', `${MEME_DIR_PREFIX}1.png`, { x: 0, y: 0, w: 1, h: 1 })])), 'a', null)).toEqual(next);
    expect(memeSpot(story(text('t'), bundle('a', 'row', [meme('1'), item('2', 'x.jpg')])), 'a', null)).toEqual(next);
    expect(memeSpot(story(text('t'), bundle('a', 'grid', [meme('1'), meme('2')])), 'a', null)).toEqual(next);
    expect(memeSpot(story(text('t'), text('u')), 't', null)).toEqual({ kind: 'insert', at: 1 });
  });
  test('a slot wins over the selection', () => {
    expect(memeSpot(story(bundle('a', 'half', [meme('1')])), 'a', 0)).toEqual({ kind: 'insert', at: 0 });
  });
  test('nothing selected (or unknown id): the end, before the logo', () => {
    expect(memeSpot(story(text('t'), text('u')), null, null)).toEqual({ kind: 'insert', at: 2 });
    expect(memeSpot(story(text('t'), { id: 'logo', type: 'logo' }), null, null)).toEqual({ kind: 'insert', at: 1 });
    expect(memeSpot(story(text('t')), 'gone', null)).toEqual({ kind: 'insert', at: 1 });
  });
});

describe('memeCommand', () => {
  test('add and insert', () => {
    expect(memeCommand({ kind: 'add', blockId: 'a' }, photo)).toEqual({ type: 'addPhotosToBlock', blockId: 'a', photos: [photo], layout: 'row' });
    expect(memeCommand({ kind: 'insert', at: 3 }, photo)).toEqual({ type: 'insertPhotos', at: 3, photos: [photo], layout: 'half' });
  });
});
