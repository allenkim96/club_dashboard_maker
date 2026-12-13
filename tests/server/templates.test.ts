import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { writeUserConfig } from '../../src/core/config';
import { BUILTIN_FIXED, NAME_RULE, NO_TEMPLATE, SAME_NAME } from '../../src/core/templateStore';
import { GOLF_ROUND } from '../../src/core/templates';
import { buildApp } from '../../src/server/app';
import { NOTHING_TO_SAVE } from '../../src/server/templates';
import { makeClub, openFolderId } from '../helpers/fixtures';

type Club = Awaited<ReturnType<typeof makeClub>>;
let c: Club;
let app: FastifyInstance;
let base: string;

beforeEach(async () => {
  await writeUserConfig({ recent: [] });
  c = await makeClub();
  app = await buildApp();
  base = `/api/activities/${await openFolderId(c.roots.activityDir)}`;
});
afterEach(async () => {
  await app.close();
  await c.cleanup();
});

const command = (payload: object) => app.inject({ method: 'POST', url: `${base}/commands`, payload });
const save = (payload: object) => app.inject({ method: 'POST', url: `${base}/templates`, payload });

describe('template routes', () => {
  test('GET /api/templates는 기본 틀부터', async () => {
    const res = await app.inject({ url: '/api/templates' });
    expect(res.statusCode).toBe(200);
    expect(res.json()[0]).toMatchObject({ id: 'golf-round', name: '골프 라운드', builtIn: true });
    const one = await app.inject({ url: '/api/templates/golf-round' });
    expect(one.json()).toMatchObject({ id: 'golf-round', blocks: GOLF_ROUND.blocks });
    expect((await app.inject({ url: '/api/templates/nope' })).statusCode).toBe(404);
  });

  test('POST /api/activities/:a/templates: 지금 이야기를 틀로, 같은 이름 409, replace로 덮기', async () => {
    await command({ type: 'insertText', at: 0, text: '안녕' });
    const res = await save({ name: ' 내 틀 ', keepText: false });
    expect(res.statusCode).toBe(200);
    const made = res.json();
    expect(made).toMatchObject({ name: '내 틀', builtIn: false });
    expect((await app.inject({ url: `/api/templates/${made.id}` })).json().blocks[0].paragraphs[0]).not.toBe('안녕');

    const dup = await save({ name: '내 틀', keepText: true });
    expect(dup.statusCode).toBe(409);
    expect(dup.json().error).toBe(SAME_NAME);
    const over = await save({ name: '내 틀', keepText: true, replace: true });
    expect(over.statusCode).toBe(200);
    expect(over.json().id).toBe(made.id);
    expect((await app.inject({ url: `/api/templates/${made.id}` })).json().blocks[0].paragraphs).toEqual(['안녕']);

    expect((await save({ name: '   ', keepText: true })).json().error).toBe(NAME_RULE);
    expect((await save({ name: 'x' })).statusCode).toBe(400);
  });

  test('빈 이야기를 틀로 저장하면 NOTHING_TO_SAVE', async () => {
    const res = await save({ name: '빈 틀', keepText: true });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe(NOTHING_TO_SAVE);
    expect(NOTHING_TO_SAVE).toBe('틀로 저장할 블록이 없습니다');
  });

  test('PATCH·DELETE 길, 기본 틀은 400', async () => {
    await command({ type: 'insertText', at: 0, text: '안녕' });
    const { id } = (await save({ name: '첫 이름', keepText: true })).json();
    const renamed = await app.inject({ method: 'PATCH', url: `/api/templates/${id}`, payload: { name: '새 이름' } });
    expect(renamed.statusCode).toBe(200);
    expect(renamed.json().name).toBe('새 이름');
    expect((await app.inject({ method: 'PATCH', url: `/api/templates/${id}`, payload: {} })).statusCode).toBe(400);

    const builtIn = await app.inject({ method: 'PATCH', url: '/api/templates/golf-round', payload: { name: '다른 이름' } });
    expect(builtIn.statusCode).toBe(400);
    expect(builtIn.json().error).toBe(BUILTIN_FIXED);
    expect((await app.inject({ method: 'DELETE', url: '/api/templates/golf-round' })).statusCode).toBe(400);

    expect((await app.inject({ method: 'DELETE', url: `/api/templates/${id}` })).statusCode).toBe(200);
    const gone = await app.inject({ method: 'DELETE', url: `/api/templates/${id}` });
    expect(gone.statusCode).toBe(404);
    expect(gone.json().error).toBe(NO_TEMPLATE);
  });
});
