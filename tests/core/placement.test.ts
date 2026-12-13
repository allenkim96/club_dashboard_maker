import { describe, expect, test } from 'vitest';
import { applyCommand, CommandError, CommandSchema, moveRefusal, storyFault, type Aspects, type Command } from '../../src/core/commands';
import { bundleGeometry, isFree, repairBoxes, swapChangesOrder } from '../../src/core/place';
import { StorySchema, type Box, type Label, type LayoutKind, type PhotoItem, type PhotosBlock, type Story, type TextBlock } from '../../src/core/types';
import { B, boxesOf, bundle, freeBundle, ids, photoItem, ref, storyOf } from '../helpers/bundles';

const tpl = storyOf(bundle('p', [photoItem('a'), photoItem('b'), photoItem('c')], 'row'));
const A = { a: 0.5, b: 0.5, c: 0.5 };
const move = (s: Story, itemId: string, box: Box, aspects?: Aspects) => applyCommand(s, { type: 'setItemBox', blockId: 'p', itemId, box, aspects }, ids());

/** 한 줄 묶음 a(0.1)·b·c·d(1.5): 얼리면 a의 폭이 26px이다. */
const narrowTpl = () => storyOf(bundle('p', ['a', 'b', 'c', 'd'].map((i) => photoItem(i)), 'row'));
const N = { a: 0.1, b: 1.5, c: 1.5, d: 1.5 };

describe('setItemBox', () => {
  test('the first touch freezes every photo where the template drew it', () => {
    const s = move(tpl, 'b', B(400,300,400,800), A);
    expect(boxesOf(s, 'p')).toEqual({ a: B(0,0,400,800), b: B(400,300,400,800), c: B(800,0,400,800) });
    expect(s.version).toBe(2);
  });

  test('an impossible ratio freezes as 4/3, a huge one as 20, a tiny one as 0.05', () => {
    // 절반: 폭 600, 높이 round(600 / 비율). b를 오른쪽으로 옮기면 a는 얼린 자리 그대로 남는다.
    const half = storyOf(bundle('p', [photoItem('a'), photoItem('b')], 'half'));
    const aOf = (ratio: number) => boxesOf(move(half, 'b', B(600, 0, 600, 400), { a: ratio, b: 1.5 }), 'p').a;
    expect(aOf(0)).toEqual(B(0, 0, 600, 450));     // 4/3
    expect(aOf(-1)).toEqual(B(0, 0, 600, 450));    // 4/3
    expect(aOf(1e9)).toEqual(B(0, 0, 600, 30));    // 20
    expect(aOf(0.0001)).toEqual(B(0, 0, 600, 12000)); // 0.05
  });

  test('a turned photo freezes where the template drew its swapped ratio', () => {
    const turned = storyOf(bundle('p', [photoItem('a', { turn: 90 }), photoItem('b')], 'half'));
    const out = move(turned, 'b', B(600, 0, 600, 400), { a: 1.5, b: 1.5 });
    const drawn = bundleGeometry(turned.blocks[0] as PhotosBlock, [1.5, 1.5], 1200).rects[0];
    expect(drawn).toEqual(B(0, 0, 600, 900)); // 돌린 비율 2/3: 높이 600 / (2/3)
    expect(boxesOf(out, 'p').a).toEqual(drawn);
    expect((out.blocks[0] as PhotosBlock).items[0]!.turn).toBe(90);
  });

  test('refusals, each with its sentence', () => {
    expect(() => move(tpl, 'b', B(400,300,400,800))).toThrow('묶음의 사진이 바뀌었습니다. 다시 해 보세요');
    expect(() => move(tpl, 'b', B(400,300,400,800), { a: 0.5, b: 0.5 })).toThrow('묶음의 사진이 바뀌었습니다. 다시 해 보세요');
    expect(() => move(tpl, 'b', B(400,0,400,800), A)).toThrow('사진의 자리가 그대로입니다');
    expect(() => move(tpl, 'b', B(300,0,400,800), A)).toThrow('다른 사진과 겹쳐서 그 자리에 놓을 수 없습니다');
    expect(() => move(tpl, 'b', B(400,19300,400,800), A)).toThrow('묶음이 너무 길어집니다. 사진을 다른 묶음으로 나누세요');
  });

  test('aspects for a photo that is no longer in the bundle do not pair either (design 6.2: a photo was removed)', () => {
    expect(() => move(tpl, 'b', B(400,300,400,800), { ...A, gone: 1.5 })).toThrow('묶음의 사진이 바뀌었습니다. 다시 해 보세요');
  });

  test('a mixed bundle is frozen like a template bundle, its stray box ignored', () => {
    const s = structuredClone(tpl);
    (s.blocks[0] as PhotosBlock).items[0]!.box = B(5, 5, 10, 10);
    expect(() => move(s, 'b', B(400,300,400,800))).toThrow('묶음의 사진이 바뀌었습니다. 다시 해 보세요');
    expect(boxesOf(move(s, 'b', B(400,300,400,800), A), 'p')).toEqual({ a: B(0,0,400,800), b: B(400,300,400,800), c: B(800,0,400,800) });
  });

  test('the height limit is the larger of 20000 and the bundle as it is', () => {
    const tall = storyOf(freeBundle('p', { a: B(0, 0, 400, 300), b: B(400, 30000, 400, 300) }));
    expect(boxesOf(move(tall, 'a', B(0, 29900, 400, 400)), 'p').a).toEqual(B(0, 29900, 400, 400));
    expect(() => move(tall, 'a', B(0, 30001, 400, 300))).toThrow('묶음이 너무 길어집니다. 사진을 다른 묶음으로 나누세요');
    expect(boxesOf(move(tpl, 'b', B(400,19200,400,800), A), 'p').b).toEqual(B(400,19200,400,800));
  });

  test('what a hand would not send is fixed, not refused', () => {
    const one = storyOf(freeBundle('p', { a: B(0,0,400,300) }));
    expect(boxesOf(move(one, 'a', B(900.4,-3,400,300)), 'p').a).toEqual(B(800,0,400,300));
    expect(boxesOf(move(one, 'a', B(0,0,30,20)), 'p').a).toEqual(B(0,0,80,80));
    expect(boxesOf(move(one, 'a', B(0,0,5000,300)), 'p').a).toEqual(B(0,0,1200,300));
  });

  test('a side already under 80 stays but cannot shrink', () => {
    const s = narrowTpl();
    expect(boxesOf(move(s, 'a', B(0,300,26,260), N), 'p').a).toEqual(B(0,300,26,260));
    expect(boxesOf(move(s, 'a', B(0,300,10,260), N), 'p').a).toEqual(B(0,300,26,260));
  });

  test('a free bundle does not look at aspects', () => {
    const free = storyOf(freeBundle('p', { a: B(0, 0, 400, 300), b: B(400, 0, 400, 300) }));
    const want = move(free, 'b', B(400, 300, 400, 300));
    expect(boxesOf(want, 'p')).toEqual({ a: B(0, 0, 400, 300), b: B(400, 300, 400, 300) });
    expect(move(free, 'b', B(400, 300, 400, 300), { a: -1, zz: 1e9 })).toEqual(want);
    expect(move(free, 'b', B(400, 300, 400, 300), {})).toEqual(want);
  });

  test('labels ride along clamped to 0..1; unknown ids are skipped', () => {
    const lab = (id: string, x: number, y: number): Label => ({ id, text: id, x, y, rotate: 0, color: '#fff', size: 34 });
    const s = storyOf(freeBundle('p', { a: B(0, 0, 400, 300), b: B(400, 0, 400, 300) }));
    const [a, b] = (s.blocks[0] as PhotosBlock).items;
    a!.labels = [lab('L1', 0.5, 0.5), lab('L2', 0.2, 0.8), lab('L4', 0.6, 0.6)];
    b!.labels = [lab('L3', 0.5, 0.5)];
    const out = applyCommand(s, {
      type: 'setItemBox', blockId: 'p', itemId: 'a', box: B(0, 300, 200, 300),
      labels: [{ id: 'L1', x: 1.4, y: -0.2 }, { id: 'L2', x: 0.25, y: 0.75 }, { id: 'L3', x: 0.1, y: 0.1 }, { id: 'nope', x: 0.3, y: 0.3 }],
    }, ids());
    const [a2, b2] = (out.blocks[0] as PhotosBlock).items;
    expect(a2!.box).toEqual(B(0, 300, 200, 300));
    expect(a2!.labels).toEqual([lab('L1', 1, 0), lab('L2', 0.25, 0.75), lab('L4', 0.6, 0.6)]);
    expect(b2!.labels).toEqual([lab('L3', 0.5, 0.5)]); // 다른 사진의 글자는 이 사진의 글자가 아니다
  });

  const LAYOUTS: LayoutKind[] = ['auto', 'row', 'column', 'bigTop', 'grid', 'half'];
  const TARGETS = [B(0, 0, 100, 100), B(1100, 0, 100, 100), B(0, 0, 1200, 100), B(0, 2000, 1200, 100), B(600, 25000, 600, 100), B(-50, -50, 5000, 5000)];

  test.each([0, -1, 1e9, 0.0001, Infinity, NaN])('aspect %s: the schema refuses it or every written box is a fixed point of repairBoxes', (v) => {
    let sent = 0;
    let schemaRefused = 0;
    let written = 0;
    for (const layout of LAYOUTS) {
      for (const n of [1, 3, 4]) {
        const items = ['a', 'b', 'c', 'd'].slice(0, n).map((i) => photoItem(i));
        const s = storyOf(bundle('p', items, layout));
        const aspects = Object.fromEntries(items.map((it, i) => [it.id, i % 2 === 0 ? v : 1.5]));
        for (const box of TARGETS) {
          sent++;
          const parsed = CommandSchema.safeParse({ type: 'setItemBox', blockId: 'p', itemId: items[n - 1]!.id, box, aspects });
          if (!parsed.success) { schemaRefused++; continue; }
          let out: Story;
          try {
            out = applyCommand(s, parsed.data, ids());
          } catch (e) {
            expect(e).toBeInstanceOf(CommandError);
            continue;
          }
          const block = out.blocks[0] as PhotosBlock;
          expect(isFree(block)).toBe(true);
          const boxes = block.items.map((it) => it.box!);
          const at = JSON.stringify({ layout, n, box });
          // toEqual은 Infinity를 Infinity와 같다고 본다: 정수(유한)인지 따로 잰다(설계 11.6의 '정수')
          for (const b of boxes) for (const k of ['x', 'y', 'w', 'h'] as const) expect(Number.isInteger(b[k]), `${at} ${k}=${b[k]}`).toBe(true);
          expect(repairBoxes(boxes, 1200), at).toEqual(boxes);
          expect(storyFault(out)).toBeNull();
          expect(StorySchema.safeParse(JSON.parse(JSON.stringify(out))).success, at).toBe(true); // story.json에 적힌 그대로 읽힌다
          written++;
        }
      }
    }
    // 유한한 수는 스키마가 받는다(z.number()): 그때는 적힌 문서가 하나는 있어야 이 시험이 무언가를 잰다.
    if (Number.isFinite(v)) expect(written).toBeGreaterThan(0);
    else expect(schemaRefused === sent || written > 0).toBe(true);
  });

  test('setItemBox on text, sequence and gif blocks says 사진 블록이 아닙니다; it never mutates its input; the result passes StorySchema', () => {
    const s = storyOf(
      { id: 't', type: 'text', paragraphs: ['글'] },
      { id: 's', type: 'sequence', video: ref('v.mp4'), cuts: [1, 2, 3, 4].map((k) => ({ id: `c${k}`, src: ref(`등록/_도구/컷/${k}.jpg`), t: k })) },
      { id: 'g', type: 'gif', video: ref('v.mp4'), from: 0, to: 29, speed: 1, src: ref('등록/_도구/움짤/a.gif'), width: 360, height: 480, bytes: 1000 },
      bundle('p', [photoItem('a'), photoItem('b'), photoItem('c')], 'row'),
    );
    const cmd = (blockId: string, itemId = 'b') => ({ type: 'setItemBox' as const, blockId, itemId, box: B(400, 300, 400, 800), aspects: A });
    for (const blockId of ['t', 's', 'g']) expect(() => applyCommand(s, cmd(blockId), ids())).toThrow('사진 블록이 아닙니다');
    expect(() => applyCommand(s, cmd('nope'), ids())).toThrow('블록을 찾을 수 없습니다');
    expect(() => applyCommand(s, cmd('p', 'zz'), ids())).toThrow('사진을 찾을 수 없습니다');

    const before = structuredClone(s);
    const out = applyCommand(s, cmd('p'), ids());
    expect(s).toEqual(before);
    const again = applyCommand(out, { ...cmd('p'), box: B(400, 900, 400, 800) }, ids());
    expect(boxesOf(out, 'p').b).toEqual(B(400, 300, 400, 800));
    expect(boxesOf(again, 'p').b).toEqual(B(400, 900, 400, 800));
    for (const doc of [out, again]) {
      const parsed = StorySchema.safeParse(doc);
      expect(parsed.success).toBe(true);
      expect(parsed.data).toEqual(doc); // 스키마가 지우는 키가 없다
    }
  });

  test('storyFault accepts what setItemBox writes and refuses what it cannot write', () => {
    const frozen = move(tpl, 'b', B(400,300,400,800), A);
    expect(storyFault(frozen)).toBeNull();
    const narrow = move(narrowTpl(), 'a', B(0,300,26,260), N);
    expect(boxesOf(narrow, 'p').a).toEqual(B(0,300,26,260));
    expect(storyFault(narrow)).toBeNull();
    const edit = (fn: (items: PhotoItem[]) => void) => { const s = structuredClone(frozen); fn((s.blocks[0] as PhotosBlock).items); return storyFault(s); };
    expect(edit((it) => { delete it[0]!.box; })).toBe('사진 자리');             // 섞인 묶음
    expect(edit((it) => { it[1]!.box = { ...it[0]!.box! }; })).toBe('사진 자리'); // 겹침
    expect(edit((it) => { it[2]!.box = B(1000,0,400,800); })).toBe('사진 자리');  // 폭 밖
    expect(edit((it) => { it[2]!.box = B(800.5,0,399,800); })).toBe('사진 자리'); // 소수
    expect(edit((it) => { it[2]!.box = B(800,0,400,0); })).toBe('사진 자리');     // 0 크기
    expect(edit((it) => { it[2]!.box = B(800,0,400,25000); })).toBeNull();       // 높이는 보지 않는다
    expect(edit((it) => { for (const i of it) delete i.box; })).toBeNull();      // 템플릿 묶음
  });
});

const shot = (name: string, aspect = 1.5) => ({ src: ref(`${name}.jpg`), takenAt: null, aspect });

describe('existing commands on a free bundle', () => {
  test('setLayout on a free bundle drops every box and keeps the visible order', () => {
    const s = storyOf(freeBundle('p', { a: B(600,0,600,400), b: B(0,0,600,400), c: B(0,400,600,400) }));
    (s.blocks[0] as PhotosBlock).items[0]!.zoom = 2;
    const out = applyCommand(s, { type: 'setLayout', blockId: 'p', layout: 'grid' }, ids());
    const p = out.blocks[0] as PhotosBlock;
    expect(p.items.map((i) => i.id)).toEqual(['b', 'a', 'c']);
    expect(p.items.some((i) => i.box)).toBe(false);
    expect(p.layout).toBe('grid'); expect(p.items[1]!.zoom).toBe(2); expect(out.version).toBe(2);
  });

  test('setLayout on a template bundle keeps the items in order and stays version 1', () => {
    const out = applyCommand(tpl, { type: 'setLayout', blockId: 'p', layout: 'grid' }, ids());
    expect((out.blocks[0] as PhotosBlock).items.map((i) => i.id)).toEqual(['a', 'b', 'c']);
    expect((out.blocks[0] as PhotosBlock).layout).toBe('grid');
    expect(out.version).toBe(1);
  });

  test('addPhotosToBlock on a free bundle places the new photos below and moves nothing', () => {
    const s = storyOf(freeBundle('p', { a: B(0,0,400,600) }));
    const out = applyCommand(s, { type: 'addPhotosToBlock', blockId: 'p', photos: [shot('n', 1.5)] }, ids());
    const p = out.blocks[0] as PhotosBlock;
    expect(p.items).toHaveLength(2);
    expect(p.items[0]!.box).toEqual(B(0,0,400,600));
    expect(p.items[1]!.box).toEqual(B(0,600,1200,800));
    expect(isFree(p)).toBe(true);
  });

  test('addPhotosToBlock on a free bundle: the overflow becomes a template bundle right after', () => {
    const s = storyOf(freeBundle('p', { a: B(0,0,400,300), b: B(400,0,400,300), c: B(800,0,400,300) }));
    const out = applyCommand(s, { type: 'addPhotosToBlock', blockId: 'p', photos: Array.from({ length: 12 }, (_, k) => shot(`n${k}`)) }, ids());
    const p = out.blocks[0] as PhotosBlock;
    expect(p.items).toHaveLength(12);
    expect(p.items.every((i) => i.box !== undefined)).toBe(true);
    expect(p.items[3]!.box).toEqual(B(0,300,400,267)); // 새 사진 9장은 자동 배치(5장 이상: 가지런한 줄)로 놓인다
    const next = out.blocks[1] as PhotosBlock;
    expect(next.type).toBe('photos');
    expect(next.items).toHaveLength(3);
    expect(next.items.some((i) => i.box)).toBe(false);
    expect(next.layout).toBe('auto');
  });

  test('addPhotosToBlock on a template bundle writes no box', () => {
    const out = applyCommand(tpl, { type: 'addPhotosToBlock', blockId: 'p', photos: [shot('n')] }, ids());
    expect((out.blocks[0] as PhotosBlock).items.some((i) => i.box)).toBe(false);
    expect(out.version).toBe(1);
  });

  test('removePhoto on a free bundle leaves the other boxes; the last photo removes the block', () => {
    const s = storyOf(freeBundle('p', { a: B(0,0,400,300), b: B(400,0,400,300), c: B(800,0,400,300) }));
    const out = applyCommand(s, { type: 'removePhoto', blockId: 'p', itemId: 'b' }, ids());
    expect(boxesOf(out, 'p')).toEqual({ a: B(0,0,400,300), c: B(800,0,400,300) });
    const one = storyOf(freeBundle('p', { a: B(0,0,400,300) }));
    expect(applyCommand(one, { type: 'removePhoto', blockId: 'p', itemId: 'a' }, ids()).blocks).toHaveLength(0);
  });
});

describe('a command tidies the bundle it touches (설계 6.10)', () => {
  const mixed = () => {
    const p = freeBundle('p', { a: B(0,0,600,400), b: B(600,0,600,400) });
    delete p.items[1]!.box;
    return storyOf(p, { id: 't', type: 'text', paragraphs: ['x'] });
  };
  const overlapped = () => storyOf(freeBundle('p', { a: B(0,0,600,400), b: B(300,200,600,400) }));

  test('a command on a mixed bundle clears every box', () => {
    const out = applyCommand(mixed(), { type: 'setFocus', blockId: 'p', itemId: 'a', focus: { x: 0.2, y: 0.2 } }, ids());
    expect(boxesOf(out, 'p')).toEqual({ a: undefined, b: undefined });
  });

  test('a command on an overlapping free bundle writes the repaired boxes (예 9)', () => {
    const out = applyCommand(overlapped(), { type: 'setTitle', blockId: 'p', itemId: 'a', title: { text: 't', color: 'auto', size: 30 } }, ids());
    expect(boxesOf(out, 'p')).toEqual({ a: B(0,0,600,400), b: B(300,400,600,400) });
  });

  test('removePhoto tidies the boxes that stay: the leftover overlap is pushed down', () => {
    const s = storyOf(freeBundle('p', { a: B(0,0,200,200), b: B(300,200,600,400), c: B(500,300,300,300) }));
    const out = applyCommand(s, { type: 'removePhoto', blockId: 'p', itemId: 'a' }, ids());
    expect(boxesOf(out, 'p')).toEqual({ b: B(300,200,600,400), c: B(500,600,300,300) });
  });

  test('removePhoto of the only unboxed photo of a mixed bundle does not make the bundle free', () => {
    const out = applyCommand(mixed(), { type: 'removePhoto', blockId: 'p', itemId: 'b' }, ids());
    expect(boxesOf(out, 'p')).toEqual({ a: undefined });
    expect(out.version).toBe(1);
  });

  test('addPhotosToBlock tidies the old overlap and places the new photo below it', () => {
    const out = applyCommand(overlapped(), { type: 'addPhotosToBlock', blockId: 'p', photos: [shot('n')] }, ids());
    expect(boxesOf(out, 'p').b).toEqual(B(300,400,600,400));
    expect((out.blocks[0] as PhotosBlock).items[2]!.box!.y).toBe(800);
  });

  test('setLayout on a mixed bundle drops the boxes', () => {
    const out = applyCommand(mixed(), { type: 'setLayout', blockId: 'p', layout: 'row' }, ids());
    expect(boxesOf(out, 'p')).toEqual({ a: undefined, b: undefined });
  });

  test('updateLabel and removeLabel tidy; textToTitle and titleToText tidy their bundle', () => {
    const base = overlapped();
    (base.blocks[0] as PhotosBlock).items[0]!.labels.push({ id: 'L', text: 'x', x: 0.5, y: 0.5, rotate: 0, color: '#fff', size: 30 });
    const up = applyCommand(base, { type: 'updateLabel', blockId: 'p', itemId: 'a', labelId: 'L', patch: { x: 0.1 } }, ids());
    expect(boxesOf(up, 'p').b).toEqual(B(300,400,600,400));
    const rm = applyCommand(base, { type: 'removeLabel', blockId: 'p', itemId: 'a', labelId: 'L' }, ids());
    expect(boxesOf(rm, 'p').b).toEqual(B(300,400,600,400));
    const withText = structuredClone(base);
    withText.blocks.push({ id: 't', type: 'text', paragraphs: ['제목', '글'] });
    const toTitle = applyCommand(withText, { type: 'textToTitle', blockId: 't' }, ids());
    expect(boxesOf(toTitle, 'p').b).toEqual(B(300,400,600,400));
    const titled = structuredClone(toTitle);
    for (const it of (titled.blocks[0] as PhotosBlock).items) it.box = { ...(it.box!) , ...(it.id === 'b' ? { y: 200 } : {}) };
    const down = applyCommand(titled, { type: 'titleToText', blockId: 'p' }, ids());
    expect(boxesOf(down, 'p').b).toEqual(B(300,400,600,400));
  });

  test('a command on a bundle tidies a hand-edited bundle; a command elsewhere does not', () => {
    const cleared = applyCommand(mixed(), { type: 'setFocus', blockId: 'p', itemId: 'a', focus: { x: 0.2, y: 0.2 } }, ids());
    expect(boxesOf(cleared, 'p')).toEqual({ a: undefined, b: undefined });
    const tidied = applyCommand(overlapped(), { type: 'setTitle', blockId: 'p', itemId: 'a', title: { text: 't', color: 'auto', size: 30 } }, ids());
    expect(boxesOf(tidied, 'p').b).toEqual(B(300,400,600,400));
    const withText = (s: Story) => ({ ...s, blocks: [...s.blocks, { id: 't', type: 'text' as const, paragraphs: ['x'] }, { id: 'u', type: 'text' as const, paragraphs: ['y'] }] });
    const m = withText(mixed());
    const o = withText(overlapped());
    const elsewhere: Command[] = [
      { type: 'moveBlock', blockId: 'p', to: 1 },
      { type: 'updateText', blockId: 't', paragraphs: ['z'] },
      { type: 'removeBlock', blockId: 'u' },
    ];
    for (const cmd of elsewhere) {
      expect(boxesOf(applyCommand(m, cmd, ids()), 'p').a).toEqual(B(0,0,600,400));
      expect(boxesOf(applyCommand(o, cmd, ids()), 'p').b).toEqual(B(300,200,600,400));
    }
  });
});

describe('reorderPhoto and tidyBlock', () => {
  const order = (s: Story) => (s.blocks[0] as PhotosBlock).items.map((i) => i.id);
  const reorder = (s: Story, itemId: string, to: number, aspects?: Aspects) =>
    applyCommand(s, { type: 'reorderPhoto', blockId: 'p', itemId, to, aspects }, ids());
  const refuse = (fn: () => unknown, message: string) => {
    try { fn(); } catch (e) { expect(e).toBeInstanceOf(CommandError); expect((e as Error).message).toBe(message); return; }
    throw new Error(`expected refusal: ${message}`);
  };

  test('reorderPhoto in a template bundle rewrites items; without aspects it is refused', () => {
    const out = reorder(tpl, 'c', 0, A);
    expect(order(out)).toEqual(['c', 'a', 'b']);
    expect(boxesOf(out, 'p')).toEqual({ c: undefined, a: undefined, b: undefined });
    refuse(() => reorder(tpl, 'c', 0), '묶음의 사진이 바뀌었습니다. 다시 해 보세요');
    refuse(() => reorder(tpl, 'c', 0, { a: 1, b: 1 }), '묶음의 사진이 바뀌었습니다. 다시 해 보세요');
  });

  test('reorderPhoto in a free bundle keeps the boxes and reseats the photos', () => {
    const s = storyOf(freeBundle('p', { a: B(0,0,400,300), b: B(400,0,400,300), c: B(0,300,400,300) }));
    const out = applyCommand(s, { type: 'reorderPhoto', blockId: 'p', itemId: 'c', to: 0 }, ids());
    expect((out.blocks[0] as PhotosBlock).items.map((i) => i.id)).toEqual(['c', 'a', 'b']);
    expect(boxesOf(out, 'p')).toEqual({ c: B(0,0,400,300), a: B(400,0,400,300), b: B(0,300,400,300) });
  });

  test('reorderPhoto refusals', () => {
    refuse(() => reorder(storyOf(bundle('p', [photoItem('a')], 'row')), 'a', 0, { a: 1 }), '순서를 바꿀 사진이 하나뿐입니다');
    refuse(() => reorder(tpl, 'a', 0, A), '사진의 순서가 그대로입니다');
    const big = storyOf(bundle('p', [photoItem('P1'), photoItem('L2'), photoItem('P3')], 'bigTop'));
    const BA = { P1: 0.75, L2: 1.5, P3: 0.75 };
    refuse(() => reorder(big, 'P1', 0, BA), '사진의 순서가 그대로입니다');
    refuse(() => reorder(big, 'L2', 1, BA), '사진의 순서가 그대로입니다');
    expect(order(reorder(big, 'P3', 1, BA))).toEqual(['L2', 'P3', 'P1']);
    expect(order(reorder(tpl, 'a', 99, A))).toEqual(['b', 'c', 'a']);
    refuse(() => reorder(tpl, 'zzz', 0, A), '사진을 찾을 수 없습니다');
  });

  test('reorderPhoto never mutates its input and the result passes StorySchema and storyFault', () => {
    const s = storyOf(freeBundle('p', { a: B(0,0,400,300), b: B(400,0,400,300) }));
    const copy = structuredClone(s);
    const out = reorder(s, 'b', 0);
    expect(s).toEqual(copy);
    expect(StorySchema.safeParse(out).success).toBe(true);
    expect(storyFault(out)).toBeNull();
    expect(CommandSchema.safeParse({ type: 'reorderPhoto', blockId: 'p', itemId: 'a', to: 1, aspects: { a: 1 } }).success).toBe(true);
    expect(CommandSchema.safeParse({ type: 'tidyBlock', blockId: 'p' }).success).toBe(true);
  });

  test('tidyBlock writes tidyBoxes; a template bundle or nothing to tidy is refused', () => {
    const s = storyOf(freeBundle('p', { a: B(0,0,400,300), b: B(600,100,400,300), c: B(0,500,400,300) }));
    const out = applyCommand(s, { type: 'tidyBlock', blockId: 'p' }, ids());
    expect(boxesOf(out, 'p')).toEqual({ a: B(0,0,400,300), b: B(400,0,400,300), c: B(0,300,400,300) });
    expect(out.version).toBe(2);
    const tidy = (st: Story) => () => applyCommand(st, { type: 'tidyBlock', blockId: 'p' }, ids());
    refuse(tidy(out), '정리할 빈틈이 없습니다');
    refuse(tidy(tpl), '정리할 빈틈이 없습니다');
  });
});

describe('swapPhotos', () => {
  const swap = (s: Story, a: string, b: string, aspects?: Aspects) =>
    applyCommand(s, { type: 'swapPhotos', blockId: 'p', a, b, aspects }, ids());
  const order = (s: Story) => (s.blocks[0] as PhotosBlock).items.map((i) => i.id);
  const refuse = (fn: () => unknown, message: string) => {
    try { fn(); } catch (e) { expect(e).toBeInstanceOf(CommandError); expect((e as Error).message).toBe(message); return; }
    throw new Error(`expected refusal: ${message}`);
  };

  test('swapPhotos in a template bundle swaps the two places in items and writes no box', () => {
    const grid = storyOf(bundle('p', ['a', 'b', 'c', 'd'].map((i) => photoItem(i)), 'grid'));
    const G = { a: 1, b: 1, c: 1, d: 1 };
    const out = swap(grid, 'a', 'd', G);
    expect(order(out)).toEqual(['d', 'b', 'c', 'a']);
    for (const it of (out.blocks[0] as PhotosBlock).items) expect('box' in it).toBe(false);
    expect(out.version).toBe(1);
    refuse(() => swap(grid, 'a', 'd'), '묶음의 사진이 바뀌었습니다. 다시 해 보세요');
  });

  test('swapPhotos in a free bundle swaps the two boxes and the two places in items (설계 5.4)', () => {
    const s = storyOf(freeBundle('p', { a: B(0,0,400,300), b: B(400,0,800,600) }));
    const out = swap(s, 'a', 'b');
    expect(boxesOf(out, 'p')).toEqual({ a: B(400,0,800,600), b: B(0,0,400,300) });
    expect(order(out)).toEqual(['b', 'a']);
    expect(out.version).toBe(2);
    expect(storyFault(out)).toBeNull();
    expect(CommandSchema.safeParse({ type: 'swapPhotos', blockId: 'p', a: 'a', b: 'b', aspects: { a: 1 } }).success).toBe(true);
  });

  test('swapPhotos refusals', () => {
    refuse(() => swap(tpl, 'a', 'a', A), '같은 사진입니다');
    const big = storyOf(bundle('p', [photoItem('P1'), photoItem('L2'), photoItem('P3')], 'bigTop'));
    refuse(() => swap(big, 'P1', 'L2', { P1: 0.75, L2: 1.5, P3: 0.75 }), '사진의 순서가 그대로입니다');
    refuse(() => swap(tpl, 'a', 'zzz', A), '사진을 찾을 수 없습니다');
  });
});

describe('swapChangesOrder', () => {
  const big = storyOf(bundle('p', [photoItem('P1'), photoItem('L2'), photoItem('P3')], 'bigTop')).blocks[0] as PhotosBlock;
  const BA = [0.75, 1.5, 0.75];
  test('a template swap that leaves the visible order alone is not a change', () => {
    expect(swapChangesOrder(big, BA, 1200, 'P1', 'L2')).toBe(false);
    expect(swapChangesOrder(big, BA, 1200, 'L2', 'P1')).toBe(false);
    expect(swapChangesOrder(big, BA, 1200, 'P1', 'P3')).toBe(true);
    expect(swapChangesOrder(big, BA, 1200, 'L2', 'P3')).toBe(false);
  });
  test('a free bundle always changes; the same or an unknown photo never does', () => {
    const free = freeBundle('p', { a: B(0, 0, 400, 300), b: B(400, 0, 400, 300) });
    expect(swapChangesOrder(free, [1, 1], 1200, 'a', 'b')).toBe(true);
    expect(swapChangesOrder(free, [1, 1], 1200, 'a', 'a')).toBe(false);
    expect(swapChangesOrder(free, [1, 1], 1200, 'a', 'zzz')).toBe(false);
  });
  test('a bad aspect is read like the command does (4/3)', () => {
    const grid = bundle('p', ['a', 'b', 'c', 'd'].map((i) => photoItem(i)), 'grid');
    expect(swapChangesOrder(grid, [Number.NaN, 0, -1, 1], 1200, 'a', 'd')).toBe(true);
  });
});

describe('movePhoto', () => {
  const txt = (id: string): TextBlock => ({ id, type: 'text', paragraphs: ['글'] });
  const four = (n: 1 | 2) => storyOf(txt('t0'), bundle('p1', n === 1 ? [photoItem('x')] : [photoItem('x'), photoItem('y')]), txt('t2'), bundle('p3', [photoItem('z')]));
  const order = (s: Story) => s.blocks.map((b) => (['t0', 'p1', 't2', 'p3'].includes(b.id) ? b.id : 'new'));
  const mv = (s: Story, to: { blockId: string } | { at: number }, itemId = 'x', blockId = 'p1', aspect = 1.5) =>
    applyCommand(s, { type: 'movePhoto', blockId, itemId, to, aspect }, ids());
  const refusal = (fn: () => unknown, message: string) => {
    try { fn(); } catch (e) { expect(e).toBeInstanceOf(CommandError); expect((e as Error).message).toBe(message); return; }
    throw new Error(`expected refusal: ${message}`);
  };
  const items = (s: Story, id: string) => (s.blocks.find((b) => b.id === id) as PhotosBlock).items;

  test.each([
    [2, 0, ['new', 't0', 'p1', 't2', 'p3']], [2, 1, ['t0', 'new', 'p1', 't2', 'p3']], [2, 3, ['t0', 'p1', 't2', 'new', 'p3']],
    [1, 0, ['new', 't0', 't2', 'p3']], [1, 3, ['t0', 't2', 'new', 'p3']],
  ] as const)('a bundle of %i, boundary %i (설계 6.6의 표)', (n, at, want) =>
    expect(order(mv(four(n), { at }))).toEqual(want));

  test.each([1, 2])('the only photo of a bundle to boundary %i is refused', (at) =>
    refusal(() => mv(four(1), { at }), '사진이 이미 그 자리에 있습니다'));

  test('the new bundle is one photo, layout auto, no box, and lands before the logo', () => {
    const s = storyOf(bundle('p1', [photoItem('x', { box: B(0, 0, 400, 300) }), photoItem('y', { box: B(400, 0, 400, 300) })]), { id: 'logo', type: 'logo' });
    const out = mv(s, { at: 99 });
    expect(out.blocks.map((b) => b.type)).toEqual(['photos', 'photos', 'logo']);
    const made = out.blocks[1] as PhotosBlock;
    expect(made.layout).toBe('auto');
    expect(made.items.map((i) => i.id)).toEqual(['x']);
    expect(made.items[0]!.box).toBeUndefined();
    expect(items(out, 'p1').map((i) => i.id)).toEqual(['y']);
    expect(storyFault(out)).toBeNull();
  });

  test('a newly created bundle that did not exist before and an emptied bundle do not crash the tail', () => {
    const out = mv(four(1), { at: 3 });
    expect(out.blocks.some((b) => b.id === 'p1')).toBe(false);
    expect(out.blocks.filter((b) => b.type === 'photos').length).toBe(2);
    expect(storyFault(out)).toBeNull();
  });

  test('into a template bundle: appended, no box; id, focus, zoom, turn, title and labels come along', () => {
    const label: Label = { id: 'l1', text: 'hi', x: 0.2, y: 0.3, rotate: 0, color: '#fff', size: 20 };
    const x = photoItem('x', { box: B(0, 0, 400, 300), focus: { x: 0.2, y: 0.8 }, zoom: 2, turn: 90, title: { text: 'T', color: 'auto', size: 30 }, labels: [label] });
    const s = storyOf(bundle('p1', [x, photoItem('y')]), bundle('q', [photoItem('z')]));
    const out = mv(s, { blockId: 'q' });
    const moved = items(out, 'q');
    expect(moved.map((i) => i.id)).toEqual(['z', 'x']);
    expect(moved[1]).toEqual({ ...x, box: undefined });
    expect('box' in moved[1]!).toBe(false);
    expect(items(out, 'p1').map((i) => i.id)).toEqual(['y']);
    expect(boxesOf(out, 'p1')).toEqual({ y: undefined }); // 섞인 묶음에 남은 칸은 지운다
  });

  test('into a free bundle: placed below with its turned aspect; nothing else moves', () => {
    const s = storyOf(
      freeBundle('a', { a1: B(0, 0, 400, 600) }),
      bundle('p1', [photoItem('x', { turn: 90 }), photoItem('y')]),
    );
    const out = applyCommand(s, { type: 'movePhoto', blockId: 'p1', itemId: 'x', to: { blockId: 'a' }, aspect: 1.5 }, ids());
    expect(boxesOf(out, 'a')).toEqual({ a1: B(0, 0, 400, 600), x: B(0, 600, 600, 900) });
    expect(isFree(out.blocks[0] as PhotosBlock)).toBe(true);
    expect(storyFault(out)).toBeNull();
  });

  test('leaving a free bundle keeps the other boxes; leaving it empty removes the block', () => {
    const s = storyOf(
      freeBundle('a', { a1: B(0, 0, 400, 300), a2: B(400, 0, 400, 300), a3: B(0, 300, 400, 300) }),
      bundle('q', [photoItem('z')]),
    );
    const out = applyCommand(s, { type: 'movePhoto', blockId: 'a', itemId: 'a2', to: { blockId: 'q' }, aspect: 1 }, ids());
    expect(boxesOf(out, 'a')).toEqual({ a1: B(0, 0, 400, 300), a3: B(0, 300, 400, 300) });
    expect(items(out, 'q').map((i) => i.box)).toEqual([undefined, undefined]);
    const solo = storyOf(freeBundle('a', { a1: B(0, 0, 400, 300) }), bundle('q', [photoItem('z')]));
    const gone = applyCommand(solo, { type: 'movePhoto', blockId: 'a', itemId: 'a1', to: { blockId: 'q' }, aspect: 1 }, ids());
    expect(gone.blocks.map((b) => b.id)).toEqual(['q']);
    expect(storyFault(gone)).toBeNull();
  });

  test('leaving a mixed bundle leaves no boxes', () => {
    const s = storyOf(
      bundle('a', [photoItem('a1', { box: B(0, 0, 400, 300) }), photoItem('a2'), photoItem('a3')]),
      bundle('q', [photoItem('z')]),
    );
    const out = applyCommand(s, { type: 'movePhoto', blockId: 'a', itemId: 'a2', to: { blockId: 'q' }, aspect: 1 }, ids());
    expect(boxesOf(out, 'a')).toEqual({ a1: undefined, a3: undefined });
  });

  test('refusals', () => {
    refusal(() => mv(four(2), { blockId: 'p1' }), '같은 묶음입니다');
    const full = storyOf(bundle('p1', [photoItem('x'), photoItem('y')]), bundle('q', Array.from({ length: 12 }, (_, k) => photoItem(`q${k}`))));
    refusal(() => mv(full, { blockId: 'q' }), '한 묶음에는 사진을 12장까지 넣을 수 있습니다');
    refusal(() => mv(four(2), { blockId: 't0' }), '사진 블록이 아닙니다');
    refusal(() => mv(four(2), { blockId: 'nope' }), '블록을 찾을 수 없습니다');
    refusal(() => mv(four(2), { blockId: 'p3' }, 'zzz'), '사진을 찾을 수 없습니다');
  });

  test('moveRefusal names each refusal in the order the command refuses, so the screen offers none of them', () => {
    const s = storyOf(txt('t0'), bundle('p1', [photoItem('x'), photoItem('y')]), bundle('q', Array.from({ length: 12 }, (_, k) => photoItem(`q${k}`))), bundle('p3', [photoItem('z')]));
    expect(moveRefusal(s.blocks, 'p1', { blockId: 'p1' })).toBe('same');
    expect(moveRefusal(s.blocks, 'p1', { blockId: 't0' })).toBe('notPhotos'); // 명령: 사진 블록이 아닙니다
    expect(moveRefusal(s.blocks, 'p1', { blockId: 'nope' })).toBe('notPhotos'); // 명령: 블록을 찾을 수 없습니다
    expect(moveRefusal(s.blocks, 'p1', { blockId: 'q' })).toBe('full');
    expect(moveRefusal(s.blocks, 'p3', { at: 3 })).toBe('inPlace');
    expect(moveRefusal(s.blocks, 'p1', { blockId: 'p3' })).toBeNull();
    expect(moveRefusal(s.blocks, 'p1', { at: 0 })).toBeNull();
  });

  test('never mutates its input; the schema takes both shapes and nothing else', () => {
    const s = four(2);
    const copy = structuredClone(s);
    mv(s, { at: 0 });
    expect(s).toEqual(copy);
    const base = { type: 'movePhoto', blockId: 'p1', itemId: 'x', aspect: 1 };
    expect(CommandSchema.safeParse({ ...base, to: { blockId: 'q' } }).success).toBe(true);
    expect(CommandSchema.safeParse({ ...base, to: { at: 2 } }).success).toBe(true);
    expect(CommandSchema.safeParse({ ...base, to: { at: 2, blockId: 'q' } }).success).toBe(false);
  });
});

describe('replacePhoto, setZoom and turnPhoto', () => {
  const newSrc = ref('new.jpg');
  const rich = () => storyOf(bundle('p', [
    photoItem('a', { box: B(0, 0, 400, 300), title: { text: 't', color: 'auto', size: 30 }, focus: { x: 0.2, y: 0.8 }, zoom: 2, turn: 90,
      labels: [{ id: 'l1', text: 'x', x: 0.1, y: 0.1, rotate: 0, color: 'auto', size: 20 }] }),
    photoItem('b', { box: B(400, 0, 400, 300) }),
  ], 'row'));

  test('replacePhoto keeps the place and the words, and resets the view', () => {
    const s = applyCommand(rich(), { type: 'replacePhoto', blockId: 'p', itemId: 'a', src: newSrc }, ids());
    const a = (s.blocks[0] as PhotosBlock).items[0]!;
    expect(a.src).toEqual(newSrc);
    expect(a.id).toBe('a');
    expect(a.box).toEqual(B(0, 0, 400, 300));
    expect(a.title).toEqual({ text: 't', color: 'auto', size: 30 });
    expect(a.labels.map((l) => l.id)).toEqual(['l1']);
    expect(a.focus).toEqual({ x: 0.5, y: 0.5 });
    expect('zoom' in a).toBe(false);
    expect('turn' in a).toBe(false);
  });

  test('replacePhoto refuses the same photo and drops the version when only zoom was left', () => {
    expect(() => applyCommand(rich(), { type: 'replacePhoto', blockId: 'p', itemId: 'a', src: ref('a.jpg') }, ids())).toThrow('같은 사진입니다');
    const zoomed = storyOf(bundle('p', [photoItem('a', { zoom: 2 })]));
    expect(zoomed.version).toBe(2);
    const s = applyCommand(zoomed, { type: 'replacePhoto', blockId: 'p', itemId: 'a', src: newSrc }, ids());
    expect(s.version).toBe(1);
  });

  test('replacePhoto in a mixed bundle loses the stray boxes', () => {
    const mixed = storyOf(bundle('p', [photoItem('a'), photoItem('b', { box: B(0, 0, 100, 100) })]));
    const s = applyCommand(mixed, { type: 'replacePhoto', blockId: 'p', itemId: 'a', src: newSrc }, ids());
    expect((s.blocks[0] as PhotosBlock).items.some((i) => 'box' in i)).toBe(false);
  });

  const zoomOn = (zoom: number, focus?: { x: number; y: number }, from = tpl) =>
    (applyCommand(from, { type: 'setZoom', blockId: 'p', itemId: 'a', zoom, focus }, ids()).blocks[0] as PhotosBlock).items[0]!;

  test('setZoom rounds, clamps, drops 1, and takes a focus with it', () => {
    expect(zoomOn(2.348).zoom).toBe(2.35);
    expect(zoomOn(9).zoom).toBe(4);
    const two = applyCommand(tpl, { type: 'setZoom', blockId: 'p', itemId: 'a', zoom: 2 }, ids());
    const back = (applyCommand(two, { type: 'setZoom', blockId: 'p', itemId: 'a', zoom: 1 }, ids()).blocks[0] as PhotosBlock).items[0]!;
    expect('zoom' in back).toBe(false);
    expect(zoomOn(2, { x: 1.5, y: -1 }).focus).toEqual({ x: 1, y: 0 });
    expect(zoomOn(2).focus).toEqual({ x: 0.5, y: 0.5 });
    expect(applyCommand(tpl, { type: 'setZoom', blockId: 'p', itemId: 'a', zoom: 2 }, ids()).version).toBe(2);
  });

  test('setZoom finds its photo', () => {
    expect(() => applyCommand(tpl, { type: 'setZoom', blockId: 'p', itemId: 'zz', zoom: 2 }, ids())).toThrow('사진을 찾을 수 없습니다');
  });

  const turnOnce = (s: Story, itemId = 'a') => applyCommand(s, { type: 'turnPhoto', blockId: 'p', itemId }, ids());
  const itemOf = (s: Story, itemId = 'a') => (s.blocks[0] as PhotosBlock).items.find((i) => i.id === itemId)!;

  test('turnPhoto turns the focus with the picture (예 14) and four turns are none', () => {
    const start = storyOf(bundle('p', [photoItem('a', { focus: { x: 0.2, y: 0.5 } }), photoItem('b')]));
    const one = turnOnce(start);
    expect(itemOf(one).turn).toBe(90);
    expect(itemOf(one).focus).toEqual({ x: 0.5, y: 0.2 });
    expect(one.version).toBe(2);
    const four = turnOnce(turnOnce(turnOnce(one)));
    expect('turn' in itemOf(four)).toBe(false);
    expect(itemOf(four).focus).toEqual({ x: 0.2, y: 0.5 });
    expect(four.version).toBe(1);
  });

  test('turnPhoto goes 90, 180, 270 and keeps zoom, title and labels', () => {
    const start = storyOf(bundle('p', [photoItem('a', { zoom: 1.5, title: { text: 't', color: 'auto', size: 30 } })]));
    const turns = [turnOnce(start)];
    turns.push(turnOnce(turns[0]!), turnOnce(turnOnce(turns[0]!)));
    expect(turns.map((s) => itemOf(s).turn)).toEqual([90, 180, 270]);
    expect(itemOf(turns[2]!).zoom).toBe(1.5);
    expect(itemOf(turns[2]!).title?.text).toBe('t');
  });

  test('turnPhoto in a free bundle swaps the sides about the centre when it fits, else keeps the box', () => {
    const roomy = storyOf(freeBundle('p', { a: B(400, 100, 300, 500) }));
    expect(itemOf(turnOnce(roomy)).box).toEqual(B(300, 200, 500, 300));
    const tight = storyOf(freeBundle('p', { a: B(0, 0, 400, 800), b: B(400, 0, 400, 800) }));
    const t = turnOnce(tight);
    expect(itemOf(t).box).toEqual(B(0, 0, 400, 800));
    expect(itemOf(t).turn).toBe(90);
  });

  test('turnPhoto keeps the box when the swap would leave the top, the width or the height limit', () => {
    expect(itemOf(turnOnce(storyOf(freeBundle('p', { a: B(0, 0, 100, 500) })))).box).toEqual(B(0, 0, 100, 500)); // x < 0
    expect(itemOf(turnOnce(storyOf(freeBundle('p', { a: B(1100, 0, 100, 500) })))).box).toEqual(B(1100, 0, 100, 500)); // 폭 밖
    expect(itemOf(turnOnce(storyOf(freeBundle('p', { a: B(400, 0, 500, 300) })))).box).toEqual(B(400, 0, 500, 300)); // y < 0
    const tall = storyOf(freeBundle('p', { a: B(400, 19000, 300, 1000) }));
    expect(itemOf(turnOnce(tall)).box).toEqual(B(50, 19350, 1000, 300)); // 20000 안
    const over = storyOf(freeBundle('p', { a: B(300, 19800, 400, 100) }));
    expect(itemOf(turnOnce(over)).box).toEqual(B(300, 19800, 400, 100)); // 아래 끝 20050
  });

  test('turnPhoto turns a template bundle without boxes and a mixed bundle loses its boxes', () => {
    const mixed = storyOf(bundle('p', [photoItem('a'), photoItem('b', { box: B(0, 0, 100, 100) })]));
    const s = turnOnce(mixed);
    expect(itemOf(s).turn).toBe(90);
    expect((s.blocks[0] as PhotosBlock).items.some((i) => 'box' in i)).toBe(false);
  });

  test('storyFault accepts every zoom setZoom writes and refuses the others', () => {
    for (const z of [1.01, 2.35, 4]) expect(storyFault(applyCommand(tpl, { type: 'setZoom', blockId: 'p', itemId: 'a', zoom: z }, ids()))).toBeNull();
    for (const z of [1, 2.345, 4.5]) {
      const hand = storyOf(bundle('p', [photoItem('a', { zoom: z })]));
      expect(storyFault(hand)).toBe('사진 확대');
    }
  });
});

describe('duplicateBlock', () => {
  const dup = (s: Story, blockId: string) => applyCommand(s, { type: 'duplicateBlock', blockId }, ids());
  const label = (id: string): Label => ({ id, text: '예스', x: 0.5, y: 0.5, rotate: -12, color: '#F2792B', size: 34 });
  const idsOf = (b: PhotosBlock) => [b.id, ...b.items.flatMap((i) => [i.id, ...i.labels.map((l) => l.id)])];
  const stripIds = (b: PhotosBlock) => ({
    ...b, id: '', items: b.items.map((i) => ({ ...i, id: '', labels: i.labels.map((l) => ({ ...l, id: '' })) })),
  });

  test('duplicateBlock puts a deep copy right below with every id new', () => {
    const original: PhotosBlock = {
      ...freeBundle('p', { a: B(0, 0, 500, 400), b: B(500, 0, 500, 400) }),
      title: { text: '제목', color: 'auto', size: 34 },
    };
    original.items[0] = { ...original.items[0]!, zoom: 2, turn: 90, labels: [label('L1')] };
    const story = storyOf(original, { id: 't', type: 'text', paragraphs: ['글'] });
    const frozen = structuredClone(story);
    const out = dup(story, 'p');
    expect(story).toEqual(frozen); // 입력은 그대로
    expect(out.blocks.map((b) => b.id)).toEqual(['p', expect.any(String), 't']);
    expect(out.blocks).toHaveLength(3);
    const copy = out.blocks[1] as PhotosBlock;
    expect(out.blocks[0]).toEqual(original); // 원본은 그대로
    const all = idsOf(original).concat(idsOf(copy));
    expect(new Set(all).size).toBe(all.length); // 어느 것과도 겹치지 않고 서로 다르다
    expect(stripIds(copy)).toEqual(stripIds(original));
    expect(copy.items[0]).toMatchObject({ zoom: 2, turn: 90, box: B(0, 0, 500, 400) });
    expect(out.version).toBe(2);
  });

  test('a copy of a hand-edited mixed bundle is tidied; the original is left as it is', () => {
    // 설계 6.10의 목록에 duplicateBlock(복사본)이 있다. 원본은 다듬지 않는다(6.10의 "다듬지 않는 명령"에도 없다).
    const mixed = bundle('p', [photoItem('a'), photoItem('b', { box: B(0, 0, 100, 100) })]);
    const out = dup(storyOf(mixed), 'p');
    const [orig, copy] = out.blocks as PhotosBlock[];
    expect(orig).toEqual(mixed);
    expect(orig!.items[1]).toHaveProperty('box');
    expect(copy!.items.some((i) => 'box' in i)).toBe(false);
    // 바른 직접 놓은 묶음의 칸은 그대로 남는다(복사본의 box가 지워지지 않는다)
    const free = dup(storyOf(freeBundle('q', { a: B(0, 0, 500, 400) })), 'q').blocks[1] as PhotosBlock;
    expect(free.items[0]!.box).toEqual(B(0, 0, 500, 400));
  });

  test('text, sequence and gif blocks are duplicated; a logo block is refused', () => {
    const video = ref('v.mp4');
    const seq = { id: 's', type: 'sequence' as const, video, cuts: ['c1', 'c2', 'c3', 'c4'].map((id, k) => ({ id, src: ref(`${id}.jpg`), t: k })) };
    const gif = { id: 'g', type: 'gif' as const, video, from: 0, to: 29, speed: 1 as const, src: ref('등록/_도구/움짤/a.gif'), width: 10, height: 10, bytes: 5 };
    const story = storyOf({ id: 't', type: 'text', paragraphs: ['가', '나'] }, seq, gif, { id: 'l', type: 'logo' });
    const t = dup(story, 't').blocks[1] as TextBlock;
    expect(t).toEqual({ id: expect.any(String), type: 'text', paragraphs: ['가', '나'] });
    expect(t.id).not.toBe('t');
    const s = dup(story, 's').blocks[2] as typeof seq;
    expect(s.cuts.map((c) => c.src)).toEqual(seq.cuts.map((c) => c.src));
    const used = new Set(['s', 'c1', 'c2', 'c3', 'c4']);
    for (const id of [s.id, ...s.cuts.map((c) => c.id)]) expect(used.has(id)).toBe(false);
    expect(new Set(s.cuts.map((c) => c.id)).size).toBe(4);
    const g = dup(story, 'g').blocks[3] as typeof gif;
    expect(g).toEqual({ ...gif, id: g.id });
    expect(g.id).not.toBe('g');
    expect(() => dup(story, 'l')).toThrow(new CommandError('로고 블록은 복제할 수 없습니다'));
    expect(() => dup(story, 'nope')).toThrow(CommandError);
    expect(CommandSchema.safeParse({ type: 'duplicateBlock', blockId: 'p' }).success).toBe(true);
  });

  test('storyFault is null after duplicating a free bundle', () => {
    const out = dup(storyOf(freeBundle('p', { a: B(0, 0, 500, 400), b: B(500, 0, 500, 400) })), 'p');
    expect(storyFault(out)).toBeNull();
    expect(StorySchema.safeParse(out).success).toBe(true);
    // 섞인 묶음의 복사본은 다듬어져 있어서 그 자리만 보면 문제가 없다(원본은 손으로 어긋난 채로 남는다)
    const copy = dup(storyOf(bundle('m', [photoItem('x'), photoItem('y', { box: B(0, 0, 10, 10) })])), 'm').blocks[1]!;
    expect(storyFault({ ...out, blocks: [copy] })).toBeNull();
  });
});
