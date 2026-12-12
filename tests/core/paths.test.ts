import { expect, test } from 'vitest';
import path from 'node:path';
import os from 'node:os';
import {
  PathError, assertWritable, clubToolDir, outputDir, resolveAsset, toolDir, userDir, versionsDir, workFilesDir,
} from '../../src/core/paths';
import { emptyStory } from '../../src/core/types';

const roots = { clubRoot: 'C:/t/내 드라이브/300야드 동호회', activityDir: 'C:/t/내 드라이브/300야드 동호회/20260524 베르힐 영종 CC' };

test('resolves asset inside activity', () =>
  expect(resolveAsset({ root: 'activity', path: '등록/a b.jpg' }, roots)).toBe(path.resolve(roots.activityDir, '등록/a b.jpg')));
test('resolves asset inside club', () =>
  expect(resolveAsset({ root: 'club', path: '_등록도구/logo.png' }, roots)).toBe(path.resolve(roots.clubRoot, '_등록도구/logo.png')));
test('rejects escaping ref', () =>
  expect(() => resolveAsset({ root: 'activity', path: '../다른 폴더/x.jpg' }, roots)).toThrow(PathError));
test('rejects absolute ref', () =>
  expect(() => resolveAsset({ root: 'club', path: 'C:/Windows/x.jpg' }, roots)).toThrow(PathError));

test('tool/output dir names', () => {
  expect(toolDir(roots.activityDir)).toBe(path.join(path.resolve(roots.activityDir), '등록', '_도구'));
  expect(outputDir(roots.activityDir)).toBe(path.join(path.resolve(roots.activityDir), '등록'));
  expect(clubToolDir(roots.clubRoot)).toBe(path.join(path.resolve(roots.clubRoot), '_등록도구'));
});

test('allows tool dirs, refuses originals', () => {
  assertWritable(path.join(toolDir(roots.activityDir), 'story.json'), roots);
  assertWritable(path.join(toolDir(roots.activityDir), 'sub', 'x.json'), roots);
  expect(() => assertWritable(path.join(clubToolDir(roots.clubRoot), 'club.json'), roots)).toThrow(PathError); // 옛 동호회 도구 폴더 규칙은 없다
  assertWritable(path.join(userDir(), 'settings.json'), roots);
  expect(() => assertWritable(path.join(roots.activityDir, '20260508_170619.jpg'), roots)).toThrow(PathError);
  expect(() => assertWritable(path.join(outputDir(roots.activityDir), '300야드 베르힐 영종.docx'), roots)).toThrow(PathError);
});

test('allows output only when story lists it', () => {
  const s = { ...emptyStory('베르힐'), exports: ['베르힐.png'] };
  assertWritable(path.join(outputDir(roots.activityDir), '베르힐.png'), roots, s);
  expect(() => assertWritable(path.join(outputDir(roots.activityDir), '다른.png'), roots, s)).toThrow(PathError);
  expect(() => assertWritable(path.join(outputDir(roots.activityDir), '베르힐.png'), roots)).toThrow(PathError);
  expect(() => assertWritable(path.join(outputDir(roots.activityDir), 'sub', '베르힐.png'), roots, s)).toThrow(PathError);
});

test('versions live in the tool folder; work files directly in 등록\\작업 파일 and nowhere below it', () => {
  expect(versionsDir(roots.activityDir)).toBe(path.join(toolDir(roots.activityDir), '버전'));
  expect(workFilesDir(roots.activityDir)).toBe(path.join(outputDir(roots.activityDir), '작업 파일'));
  assertWritable(path.join(versionsDir(roots.activityDir), '20261212T052000000Z.json'), roots);
  assertWritable(path.join(workFilesDir(roots.activityDir), '1차 정리.cpm.json'), roots);
  expect(() => assertWritable(workFilesDir(roots.activityDir), roots)).toThrow(PathError);
  for (const name of ['메모.txt', 'x.cpm.json.tmp', 'x.json', 'cpm.json', '사용자 문서.docx', '.cpm.json', '.CPM.JSON', 'memo.docx:x.cpm.json', 'a:b.cpm.json']) {
    expect(() => assertWritable(path.join(workFilesDir(roots.activityDir), name), roots), name).toThrow(PathError);
  }
  expect(() => assertWritable(path.join(workFilesDir(roots.activityDir), '하위', 'x.cpm.json'), roots)).toThrow(PathError);
  expect(() => assertWritable(path.join(workFilesDir(roots.activityDir), '..', 'x.cpm.json'), roots)).toThrow(PathError);
  expect(() => assertWritable(path.join(outputDir(roots.activityDir), '작업 파일2', 'x.cpm.json'), roots)).toThrow(PathError);
});

test('rejects traversal out of a writable dir', () => {
  expect(() => assertWritable(path.join(toolDir(roots.activityDir), '..', '..', 'x.jpg'), roots)).toThrow(PathError);
});

test('compares case-insensitively on Windows', () => {
  if (process.platform !== 'win32') return;
  const s = { ...emptyStory('x'), exports: ['A.png'] };
  assertWritable(path.join(outputDir(roots.activityDir).toUpperCase(), 'a.PNG'), roots, s);
  assertWritable(path.join(toolDir(roots.activityDir).toLowerCase(), 'x.json'), roots);
});


test('userDir honours CLUB_POST_MAKER_HOME (set by test setup, not the real home)', () => {
  expect(userDir()).toBe(path.resolve(process.env.CLUB_POST_MAKER_HOME!));
  expect(userDir().startsWith(path.resolve(os.tmpdir()))).toBe(true);
  expect(userDir()).toContain('동호회 홈 ');
});

test('userDir falls back to ~/.club-post-maker', () => {
  const saved = process.env.CLUB_POST_MAKER_HOME;
  delete process.env.CLUB_POST_MAKER_HOME;
  try {
    expect(userDir()).toBe(path.join(os.homedir(), '.club-post-maker'));
  } finally {
    process.env.CLUB_POST_MAKER_HOME = saved;
  }
});
