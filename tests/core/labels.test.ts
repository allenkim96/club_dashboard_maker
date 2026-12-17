import { expect, test } from 'vitest';
import { commandLabel, IMPORT_LABEL, restoreLabel } from '../../src/core/labels';
import type { Command } from '../../src/core/commands';
import { emptyStory, type Story } from '../../src/core/types';

const ref = (p: string) => ({ root: 'activity' as const, path: p });
const story: Story = {
  ...emptyStory('t'),
  blocks: [
    { id: 'p', type: 'photos', layout: 'auto', items: [{ id: 'i', src: ref('a.jpg'), focus: { x: 0.5, y: 0.5 }, labels: [] }, { id: 'j', src: ref('b.jpg'), focus: { x: 0.5, y: 0.5 }, labels: [], title: { text: '사진 제목', color: 'auto', size: 34 } }] },
    { id: 't', type: 'text', paragraphs: ['글'] },
    { id: 's', type: 'sequence', video: ref('v.mp4'), cuts: [], title: { text: '스윙', color: 'auto', size: 34 } },
    { id: 'g', type: 'gif', video: ref('v.mp4'), from: 0, to: 29, speed: 1, src: ref('등록/_도구/움짤/a.gif'), width: 1, height: 1, bytes: 1 },
    { id: 'b', type: 'blank', want: 'photos', layout: 'circles', hint: '조 편성', title: { text: '✍ 제목', color: 'auto', size: 34 } },
    { id: 'l', type: 'logo' },
  ],
};
const photo = { src: ref('a.jpg'), takenAt: null, aspect: 1 };
const overlay = (text: string) => ({ text, color: 'auto', size: 34 });

test.each<[Command, string]>([
  [{ type: 'insertPhotos', at: 0, photos: [photo, photo, photo] }, '사진 3장 넣음'],
  [{ type: 'addPhotosToBlock', blockId: 'p', photos: [photo] }, '묶음에 사진 1장 더함'],
  [{ type: 'addPhotosToBlock', blockId: 'p', photos: [photo, photo] }, '묶음에 사진 2장 더함'],
  [{ type: 'addPhotosToBlock', blockId: 'p', photos: Array(10).fill(photo) }, '묶음에 사진 10장 더함'], // 2 + 10 = 12장: 다 들어간다
  [{ type: 'addPhotosToBlock', blockId: 'p', photos: Array(11).fill(photo) }, '사진 11장 더함'], // 넘친 한 장은 새 묶음이 된다
  [{ type: 'insertSequence', at: 0, video: ref('v.mp4'), cuts: [] }, '연속 컷 넣음'],
  [{ type: 'setSequenceCuts', blockId: 's', cuts: [] }, '연속 컷 바꿈'],
  [{ type: 'insertGif', at: 0, gif: { video: ref('v.mp4'), from: 0, to: 1, speed: 1, src: ref('x'), width: 1, height: 1, bytes: 1 } }, '움짤 넣음'],
  [{ type: 'setGifRange', blockId: 'g', gif: { video: ref('v.mp4'), from: 0, to: 1, speed: 1, src: ref('x'), width: 1, height: 1, bytes: 1 } }, '움짤 구간 바꿈'],
  [{ type: 'insertText', at: 0, text: '안녕' }, '글 넣음'],
  [{ type: 'updateText', blockId: 't', paragraphs: ['a'] }, '글 고침'],
  [{ type: 'removeBlock', blockId: 'p' }, '사진 묶음 지움'],
  [{ type: 'removeBlock', blockId: 't' }, '글 지움'],
  [{ type: 'removeBlock', blockId: 's' }, '연속 컷 지움'],
  [{ type: 'removeBlock', blockId: 'g' }, '움짤 지움'],
  [{ type: 'removeBlock', blockId: 'l' }, '로고 지움'],
  [{ type: 'removeBlock', blockId: 'nope' }, '고침'],
  [{ type: 'moveBlock', blockId: 't', to: 0 }, '순서 바꿈'],
  [{ type: 'removePhoto', blockId: 'p', itemId: 'i' }, '사진 뺌'],
  [{ type: 'setLayout', blockId: 'p', layout: 'row' }, '한 줄로 자리 다시 잡음'],
  [{ type: 'setLayout', blockId: 'p', layout: 'column' }, '쌓기로 자리 다시 잡음'],
  [{ type: 'setLayout', blockId: 'p', layout: 'bigTop' }, '큰 사진+아래로 자리 다시 잡음'],
  [{ type: 'setLayout', blockId: 'p', layout: 'grid' }, '격자로 자리 다시 잡음'],
  [{ type: 'setLayout', blockId: 'p', layout: 'half' }, '절반으로 자리 다시 잡음'],
  [{ type: 'setLayout', blockId: 'p', layout: 'auto' }, '자동으로 자리 다시 잡음'],
  [{ type: 'setFocus', blockId: 'p', itemId: 'i', focus: { x: 0, y: 0 } }, '사진 보이는 부분 옮김'],
  [{ type: 'setTitle', blockId: 'p', title: overlay('새 제목') }, '제목 넣음'],
  [{ type: 'setTitle', blockId: 'p', itemId: 'i', title: overlay('새 제목') }, '제목 넣음'],
  [{ type: 'setTitle', blockId: 'p', itemId: 'j', title: overlay('바뀐 제목') }, '제목 고침'],
  [{ type: 'setTitle', blockId: 'p', itemId: 'j', title: null }, '제목 지움'],
  [{ type: 'setTitle', blockId: 'p', itemId: 'j', title: overlay('  ') }, '제목 지움'],
  [{ type: 'setTitle', blockId: 's', title: overlay('바뀐 스윙') }, '제목 고침'],
  [{ type: 'setTitle', blockId: 's', title: null }, '제목 지움'],
  [{ type: 'textToTitle', blockId: 't' }, '글을 제목으로 바꿈'],
  [{ type: 'titleToText', blockId: 's' }, '제목을 글로 바꿈'],
  [{ type: 'addLabel', blockId: 'p', itemId: 'i', label: { text: 'a', x: 0, y: 0, rotate: 0, color: '#fff', size: 34 } }, '사진 위 글자 넣음'],
  [{ type: 'updateLabel', blockId: 'p', itemId: 'i', labelId: 'x', patch: { text: 'b' } }, '사진 위 글자 고침'],
  [{ type: 'removeLabel', blockId: 'p', itemId: 'i', labelId: 'x' }, '사진 위 글자 지움'],
  [{ type: 'addLogo' }, '로고 넣음'],
  [{ type: 'setTitleText', title: '새 활동 제목' }, '활동 제목 고침'],
  [{ type: 'setItemBox', blockId: 'p', itemId: 'i', box: { x: 0, y: 0, w: 100, h: 100 } }, '사진 자리·크기 바꿈'],
  [{ type: 'replacePhoto', blockId: 'p', itemId: 'i', src: { root: 'activity', path: 'n.jpg' } }, '사진 바꿈'],
  [{ type: 'setZoom', blockId: 'p', itemId: 'i', zoom: 2 }, '사진 확대 바꿈'],
  [{ type: 'turnPhoto', blockId: 'p', itemId: 'i' }, '사진 돌림'],
  [{ type: 'duplicateBlock', blockId: 'p' }, '사진 묶음 복제함'],
  [{ type: 'duplicateBlock', blockId: 't' }, '글 복제함'],
  [{ type: 'duplicateBlock', blockId: 's' }, '연속 컷 복제함'],
  [{ type: 'duplicateBlock', blockId: 'g' }, '움짤 복제함'],
  [{ type: 'duplicateBlock', blockId: 'nope' }, '고침'],
  [{ type: 'removeBlock', blockId: 'b' }, '빈 자리 지움'],
  [{ type: 'duplicateBlock', blockId: 'b' }, '빈 자리 복제함'],
  [{ type: 'setTitle', blockId: 'b', title: overlay('조 편성') }, '제목 고침'],
  [{ type: 'applyTemplate', at: 0, blocks: [{ type: 'text', paragraphs: ['글'] }], members: [] }, '틀로 시작함'],
  [{ type: 'fillBlank', blockId: 'b', photos: [photo, photo, photo] }, '빈 자리에 사진 3장 넣음'],
  [{ type: 'fillBlank', blockId: 'b', photos: Array(14).fill(photo) }, '빈 자리에 사진 14장 넣음'],
  [{ type: 'fillBlank', blockId: 'b', sequence: { video: ref('v.mp4'), cuts: [] } }, '빈 자리에 연속 컷 넣음'],
  [{ type: 'tidyBlock', blockId: 'p' }, '빈틈 정리함'],
  [{ type: 'reorderPhoto', blockId: 'p', itemId: 'i', to: 1 }, '사진 순서 바꿈'],
  [{ type: 'swapPhotos', blockId: 'p', a: 'i', b: 'j' }, '사진 자리 맞바꿈'],
  [{ type: 'movePhoto', blockId: 'p', itemId: 'i', to: { blockId: 'q' }, aspect: 1 }, '사진을 다른 묶음으로 옮김'],
  [{ type: 'movePhoto', blockId: 'p', itemId: 'i', to: { at: 0 }, aspect: 1 }, '사진을 새 묶음으로 옮김'],
  [{ type: 'addNote', blockId: 'p', note: { text: '글', box: { x: 0, y: 0, w: 200, h: 48 }, size: 30, color: '#111111', align: 'left' } }, '글 상자 넣음'],
  [{ type: 'updateNote', blockId: 'p', noteId: 'n', patch: { text: '새 글' } }, '글 상자 고침'],
  [{ type: 'removeNote', blockId: 'p', noteId: 'n' }, '글 상자 지움'],
  [{ type: 'setWidth', width: 800 }, '폭을 800px로 바꿈'],
])('%j → %s', (cmd, label) => {
  expect(commandLabel(story, cmd)).toBe(label);
});

test('unknown and future commands', () => {
  expect(commandLabel(story, { type: 'somethingNew' })).toBe('고침');
  expect(commandLabel(story, { type: 'setItemBox', blockId: 'p' })).toBe('사진 자리·크기 바꿈');
});

test('restore and import labels', () => {
  expect(restoreLabel(new Date(2026, 11, 12, 14, 5))).toBe('12월 12일 14:05 버전으로 되돌림');
  expect(restoreLabel(new Date(2026, 0, 3, 9, 7))).toBe('1월 3일 09:07 버전으로 되돌림');
  expect(IMPORT_LABEL).toBe('작업 파일 불러옴');
});
