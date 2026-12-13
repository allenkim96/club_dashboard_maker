import fs from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { GOLF_ROUND, templateOutline, type TemplateBlock } from '../../src/core/templates';
import { userDir } from '../../src/core/paths';
import { RefusedError } from '../../src/core/errors';
import {
  BUILTIN_FIXED, BUILTIN_NAME, NAME_RULE, NO_TEMPLATE, SAME_NAME,
  deleteTemplate, listTemplates, readTemplate, renameTemplate, saveTemplate,
} from '../../src/core/templateStore';

const dir = () => path.join(userDir(), 'templates');
const blocks: TemplateBlock[] = [{ type: 'text', paragraphs: ['hi'] }, { type: 'blank', want: 'photos', layout: 'grid3', hint: '식사' }];
const at = (iso: string) => ({ replace: false, now: () => new Date(iso) });

beforeEach(async () => { await fs.rm(dir(), { recursive: true, force: true }); });
afterEach(() => { vi.restoreAllMocks(); });

async function refused(p: Promise<unknown>, status: number, message: string) {
  const e = await p.then(() => null, (err) => err);
  expect(e).toBeInstanceOf(RefusedError);
  expect(e.status).toBe(status);
  expect(e.message).toBe(message);
}

test('처음에는 기본 틀 하나', async () =>
  expect(await listTemplates()).toEqual([{ id: 'golf-round', name: '골프 라운드', builtIn: true, outline: templateOutline(GOLF_ROUND.blocks) }]));

test('저장하면 userDir()/templates/<id>.json, 새것이 위에', async () => {
  const a = await saveTemplate('  첫째 ', blocks, at('2026-01-01T00:00:00.000Z'));
  const b = await saveTemplate('둘째', blocks, at('2026-02-01T00:00:00.000Z'));
  expect(a.id).toMatch(/^[a-z0-9]{12}$/);
  expect(a).toEqual({ id: a.id, name: '첫째', builtIn: false, savedAt: '2026-01-01T00:00:00.000Z', outline: templateOutline(blocks) });
  const file = JSON.parse(await fs.readFile(path.join(dir(), `${a.id}.json`), 'utf8'));
  expect(file).toEqual({ version: 1, name: '첫째', savedAt: '2026-01-01T00:00:00.000Z', blocks });
  expect((await listTemplates()).map((t) => t.id)).toEqual(['golf-round', b.id, a.id]);
  expect(await readTemplate(a.id)).toEqual({ id: a.id, name: '첫째', builtIn: false, savedAt: a.savedAt, blocks });
  expect((await fs.readdir(dir())).filter((n) => n.endsWith('.tmp'))).toEqual([]);
});

test('같은 이름이면 409, replace면 같은 id로 덮어쓴다', async () => {
  const a = await saveTemplate('틀', blocks, at('2026-01-01T00:00:00.000Z'));
  await refused(saveTemplate(' 틀 ', blocks, at('2026-01-02T00:00:00.000Z')), 409, SAME_NAME);
  const c = await saveTemplate(' 틀', [{ type: 'text', paragraphs: ['x'] }], { replace: true, now: () => new Date('2026-03-01T00:00:00.000Z') });
  expect(c.id).toBe(a.id);
  expect(c.savedAt).toBe('2026-03-01T00:00:00.000Z');
  expect((await readTemplate(a.id)).blocks).toEqual([{ type: 'text', paragraphs: ['x'] }]);
  expect((await listTemplates()).length).toBe(2);
  const d = await saveTemplate('새 이름', blocks, { replace: true });
  expect(d.id).not.toBe(a.id);
});

test('이름 규칙: 앞뒤 공백을 빼고 1~40자, 기본 틀 이름은 거절', async () => {
  await refused(saveTemplate('   ', blocks, { replace: false }), 400, NAME_RULE);
  await refused(saveTemplate('가'.repeat(41), blocks, { replace: false }), 400, NAME_RULE);
  await saveTemplate(` ${'가'.repeat(40)} `, blocks, { replace: false });
  await refused(saveTemplate(' 골프 라운드 ', blocks, { replace: false }), 400, BUILTIN_NAME);
  await refused(saveTemplate('골프 라운드', blocks, { replace: true }), 400, BUILTIN_NAME);
});

test('깨진 파일·모양이 다른 파일·version 2 파일은 목록에서 빠지고 그대로 남는다', async () => {
  const ok = await saveTemplate('정상', blocks, { replace: false });
  const files: Record<string, string> = {
    'aaaaaaaaaaaa.json': '{ not json',
    'bbbbbbbbbbbb.json': JSON.stringify({ version: 1, name: 'x', savedAt: 's', blocks: [{ type: 'nope' }] }),
    'cccccccccccc.json': JSON.stringify({ version: 2, name: 'x', savedAt: 's', blocks }),
    'dddddddddddd.json': JSON.stringify({ version: 1, name: '', savedAt: 's', blocks }),
    'bad-id.json': JSON.stringify({ version: 1, name: 'x', savedAt: 's', blocks }),
  };
  const before: Record<string, { bytes: string; mtime: number }> = {};
  for (const [n, body] of Object.entries(files)) {
    await fs.writeFile(path.join(dir(), n), body);
    await fs.utimes(path.join(dir(), n), new Date('2020-01-01'), new Date('2020-01-01'));
    before[n] = { bytes: body, mtime: (await fs.stat(path.join(dir(), n))).mtimeMs };
  }
  const log = vi.fn();
  expect((await listTemplates(log)).map((t) => t.id)).toEqual(['golf-round', ok.id]);
  expect(log).toHaveBeenCalled();
  for (const n of Object.keys(files)) {
    expect(await fs.readFile(path.join(dir(), n), 'utf8')).toBe(before[n]!.bytes);
    expect((await fs.stat(path.join(dir(), n))).mtimeMs).toBe(before[n]!.mtime);
  }
  await refused(readTemplate('cccccccccccc'), 404, NO_TEMPLATE);
  // 깨진 파일이 이름을 막지 않는다
  await saveTemplate('x', blocks, { replace: false });
});

test('id 모양이 아니면 404 (../ 같은 길을 읽지 않는다)', async () => {
  await fs.writeFile(path.join(userDir(), 'config.json'), JSON.stringify({ version: 1, name: 'x', savedAt: 's', blocks }));
  await expect(readTemplate('../config')).rejects.toThrow(NO_TEMPLATE);
  await expect(readTemplate('..\\config')).rejects.toThrow(NO_TEMPLATE);
  await expect(readTemplate('ABCDEFGHIJKL')).rejects.toThrow(NO_TEMPLATE);
  await refused(readTemplate('abcdefabcdef'), 404, NO_TEMPLATE);
  expect((await readTemplate('golf-round')).blocks).toEqual(GOLF_ROUND.blocks);
  await refused(renameTemplate('../config', 'a'), 404, NO_TEMPLATE);
  await refused(deleteTemplate('../config'), 404, NO_TEMPLATE);
});

test('이름 바꾸기와 지우기', async () => {
  const a = await saveTemplate('하나', blocks, at('2026-01-01T00:00:00.000Z'));
  const b = await saveTemplate('둘', blocks, at('2026-01-02T00:00:00.000Z'));
  await refused(renameTemplate(a.id, ' 둘 '), 409, SAME_NAME);
  expect((await renameTemplate(a.id, ' 하나 ')).name).toBe('하나');
  await refused(renameTemplate(a.id, ' '), 400, NAME_RULE);
  await refused(renameTemplate(a.id, '골프 라운드'), 400, BUILTIN_NAME);
  const r = await renameTemplate(a.id, '셋');
  expect(r).toEqual({ id: a.id, name: '셋', builtIn: false, savedAt: a.savedAt, outline: a.outline });
  expect((await readTemplate(a.id)).name).toBe('셋');
  await deleteTemplate(b.id);
  await refused(readTemplate(b.id), 404, NO_TEMPLATE);
  await refused(deleteTemplate(b.id), 404, NO_TEMPLATE);
  await refused(renameTemplate(b.id, 'z'), 404, NO_TEMPLATE);
});

test('기본 틀은 이름 바꾸기·지우기가 거절된다', async () => {
  await refused(renameTemplate('golf-round', '다른'), 400, BUILTIN_FIXED);
  await refused(deleteTemplate('golf-round'), 400, BUILTIN_FIXED);
});

test('임시 CLUB_POST_MAKER_HOME 밖에는 쓰지 않는다', async () => {
  expect(userDir().startsWith(process.env.CLUB_POST_MAKER_HOME!)).toBe(true);
  const a = await saveTemplate('안', blocks, { replace: false });
  const written = (await fs.readdir(userDir(), { recursive: true })).map((n) => path.join(userDir(), n));
  expect(written).toContain(path.join(dir(), `${a.id}.json`));
  expect(userDir()).not.toBe(path.join((await import('node:os')).homedir(), '.club-post-maker'));
});

test('동시에 저장해도 같은 이름이 둘 생기지 않는다', async () => {
  const r = await Promise.allSettled([saveTemplate('같음', blocks, { replace: false }), saveTemplate('같음', blocks, { replace: false })]);
  expect(r.map((x) => x.status).sort()).toEqual(['fulfilled', 'rejected']);
});
