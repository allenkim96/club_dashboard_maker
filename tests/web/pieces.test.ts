import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { afterEach, describe, expect, test } from 'vitest';
import { shootStory } from '../../src/core/export';
import { listAssets } from '../../src/core/library';
import { gifsDir } from '../../src/core/paths';
import type { Block, GifBlock, Story } from '../../src/core/types';
import { assetKey, type RenderCtx } from '../../src/render/StoryView';
import { piecesOf, unsavedIn } from '../../src/web/pieces';
import { makeClub } from '../helpers/fixtures';

const text = (id: string): Block => ({ id, type: 'text', paragraphs: [`${id} 글`] });
const gif = (id: string, name = `${id}.gif`): GifBlock => ({
  id, type: 'gif', video: { root: 'activity', path: '스윙.mp4' }, from: 0, to: 29, speed: 1,
  src: { root: 'activity', path: `등록/_도구/움짤/${name}` }, width: 36, height: 64, bytes: 100,
});
const logo: Block = { id: 'logo', type: 'logo' };
const shape = (blocks: Block[], skip?: (b: Block) => boolean) =>
  piecesOf(blocks, skip).map((p) => `${p.number}:${p.kind}:${p.blockIds.join(',')}`);

describe('piecesOf', () => {
  test('piecesOf: no gif is one image piece', () => {
    expect(piecesOf([text('t1'), text('t2')])).toEqual([{ kind: 'image', number: 1, blockIds: ['t1', 't2'] }]);
    expect(piecesOf([])).toEqual([]);
  });

  test('piecesOf: a gif in the middle gives image 1, gif 2, image 3', () => {
    expect(shape([text('t1'), gif('g1'), text('t2'), text('t3')])).toEqual(['1:image:t1', '2:gif:g1', '3:image:t2,t3']);
  });

  test('piecesOf: gifs at the ends or in a row make no empty image piece', () => {
    expect(shape([gif('g1'), text('t1'), gif('g2'), gif('g3')])).toEqual(['1:gif:g1', '2:image:t1', '3:gif:g2', '4:gif:g3']);
    expect(shape([gif('g1')])).toEqual(['1:gif:g1']);
  });

  test('a block that saves nothing adds no piece; a gif that saves nothing still cuts', () => {
    const missing = (b: Block) => b.type === 'gif' && b.id === 'g1';
    // 빠진 움짤의 위와 아래는 서로 다른 이미지다(내보내기와 같다)
    expect(shape([text('t1'), gif('g1'), text('t2')], missing)).toEqual(['1:image:t1', '2:image:t2']);
    // 로고 그림이 없으면 로고 블록은 아무것도 저장하지 않는다
    const noLogo = (b: Block) => b.type === 'logo';
    expect(shape([text('t1'), gif('g2'), logo], noLogo)).toEqual(['1:image:t1', '2:gif:g2']);
  });

  test('moving a gif from the middle to the end re-forms the pieces', () => {
    expect(shape([text('t1'), gif('g1'), text('t2')])).toEqual(['1:image:t1', '2:gif:g1', '3:image:t2']);
    expect(shape([text('t1'), text('t2'), gif('g1')])).toEqual(['1:image:t1,t2', '2:gif:g1']);
  });

  test('unsavedIn: a logo without a picture and a gif missing from the asset list', () => {
    const ctx = (logoUrl: string | null, listed: GifBlock[]): RenderCtx => ({
      assets: new Map(listed.map((g) => [assetKey(g.src), { ref: g.src, aliases: [], kind: 'gif' as const, name: 'x', bytes: 1, width: 36, height: 64, takenAt: null, topLuma: null }])),
      urlFor: () => '', logoUrl,
    });
    expect(unsavedIn(ctx(null, []))(logo)).toBe(true);
    expect(unsavedIn(ctx('/logo', []))(logo)).toBe(false);
    expect(unsavedIn(ctx(null, []))(gif('g1'))).toBe(true);
    expect(unsavedIn(ctx(null, [gif('g1')]))(gif('g1'))).toBe(false);
    expect(unsavedIn(ctx(null, []))(text('t1'))).toBe(false);
  });

  test('unsavedIn은 빈 자리를 저장하지 않는 블록으로 본다', () => {
    const ctx: RenderCtx = { assets: new Map(), urlFor: () => '', logoUrl: '/logo' };
    const spot: Block = { id: 'x', type: 'blank', want: 'photos', layout: 'circles', hint: '조 편성' };
    const seqSpot: Block = { id: 's', type: 'blank', want: 'sequence', hint: '' };
    expect(unsavedIn(ctx)(spot)).toBe(true);
    expect(unsavedIn(ctx)(seqSpot)).toBe(true);
    expect(shape([text('t1'), spot, text('t2'), seqSpot], unsavedIn(ctx))).toEqual(['1:image:t1,t2']);
    expect(shape([spot, gif('g1'), seqSpot], unsavedIn(ctx))).toEqual([]);
  });
});

describe('piecesOf and the export', () => {
  const clubs: Awaited<ReturnType<typeof makeClub>>[] = [];
  afterEach(async () => {
    await Promise.all(clubs.splice(0).map((c) => c.cleanup()));
  });

  test('piecesOf agrees with the export on every arrangement', async () => {
    const c = await makeClub();
    clubs.push(c);
    const dir = gifsDir(c.roots.activityDir);
    await fs.mkdir(dir, { recursive: true });
    for (const n of ['g1.gif', 'g2.gif', 'g3.gif']) {
      await fs.writeFile(path.join(dir, n), await sharp({ create: { width: 36, height: 64, channels: 3, background: '#22aa44' } }).gif().toBuffer());
    }
    await fs.writeFile(path.join(dir, 'broken.gif'), 'not a gif');

    const arrangements: Block[][] = [
      [text('t1'), text('t2')],
      [text('t1'), gif('g1'), text('t2')],
      [gif('g1'), text('t1'), gif('g2'), gif('g3')],
      [text('t1'), gif('g1')],
      [text('t1'), gif('gone', '지워진 움짤.gif'), text('t2')],
      [text('t1'), gif('bad', 'broken.gif'), gif('g2')],
      [gif('g1'), text('t1'), { id: 'own-logo', type: 'logo' }],
    ];
    const assets = new Map((await listAssets(c.roots.activityDir)).map((a) => [assetKey(a.ref), a]));
    // 화면과 같은 판단: 자료 목록을 보고, 로고는 그리지 않는다(로고는 뺐다). 예전 문서에 남은 로고 블록도 아무것도 저장하지 않는다.
    const ctx: RenderCtx = { assets, urlFor: () => '', logoUrl: null };
    for (const blocks of arrangements) {
      const story: Story = { version: 1, rev: 1, title: 't', width: 1200, blocks, exports: [] };
      const { parts } = await shootStory(story, c.roots);
      const exported = parts.map((p) => (p.kind === 'gif' ? `gif:${p.blockId}` : `image:${p.shots.map((s) => s.blockId).join(',')}`));
      const pieces = piecesOf(blocks, unsavedIn(ctx)).map((p) => `${p.kind}:${p.blockIds.join(',')}`);
      expect(pieces, JSON.stringify(blocks.map((b) => b.id))).toEqual(exported);
    }
  }, 120_000);
});
