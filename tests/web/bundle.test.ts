// @vitest-environment jsdom
import { describe, expect, test } from 'vitest';
import { indexAssets } from '../../src/core/assetIndex';
import type { LayoutKind } from '../../src/core/types';
import { BIGCENTER_ORDER, BIGSIDE_ORDER, BIGTOP_ORDER, canTidy, orderStep } from '../../src/web/bundle';
import { B, bundle, freeBundle, photoItem, ref } from '../helpers/bundles';
import { photoAsset } from '../helpers/weblayout';

const assets = indexAssets([photoAsset('가로.jpg', 1600, 1200), photoAsset('세로.jpg', 900, 1600)]);
/** id가 L로 시작하면 가로 사진, P면 세로 사진 */
const shot = (id: string) => photoItem(id, { src: ref(id.startsWith('L') ? '가로.jpg' : '세로.jpg') });
const tpl = (layout: LayoutKind, ...ids: string[]) => bundle('p', ids.map(shot), layout);

describe('orderStep: the reason on an order button a ruled layout turns off', () => {
  test('the sentences', () => {
    expect(BIGTOP_ORDER).toBe('이 배치에서는 가로 사진이 늘 위에 놓입니다');
    expect(BIGSIDE_ORDER).toBe('이 배치에서는 가로 사진이 늘 왼쪽에 크게 놓입니다');
    expect(BIGCENTER_ORDER).toBe('이 배치에서는 세로 사진이 늘 가운데 크게 놓입니다');
  });

  test('큰 사진+옆: the big landscape photo cannot trade places with the photos beside it', () => {
    // P1, L2, P3: 큰 사진은 L2, 옆에 P1·P3. 보이는 순서 L2, P1, P3
    const block = tpl('bigSide', 'P1', 'L2', 'P3');
    expect(orderStep(block, assets, 1200, 'L2', 1)).toEqual({ move: null, why: BIGSIDE_ORDER });
    expect(orderStep(block, assets, 1200, 'P1', -1)).toEqual({ move: null, why: BIGSIDE_ORDER });
    expect(orderStep(block, assets, 1200, 'L2', -1)).toEqual({ move: null, why: '순서 앞으로' }); // 보이는 순서의 첫째: 끝이다
    // 옆의 두 사진끼리는 순서를 바꾼다
    expect(orderStep(block, assets, 1200, 'P3', -1).move).toEqual({ to: 1, aspects: { P1: 900 / 1600, L2: 1600 / 1200, P3: 900 / 1600 } });
  });

  test('가운데 큰 사진: the portrait photo in the middle stays in the middle', () => {
    // L1, P2, L3: 가운데는 P2, 왼쪽 L1, 오른쪽 L3. 보이는 순서 L1, P2, L3
    const block = tpl('bigCenter', 'L1', 'P2', 'L3');
    expect(orderStep(block, assets, 1200, 'P2', -1)).toEqual({ move: null, why: BIGCENTER_ORDER });
    expect(orderStep(block, assets, 1200, 'P2', 1)).toEqual({ move: null, why: BIGCENTER_ORDER });
    expect(orderStep(block, assets, 1200, 'L3', 1)).toEqual({ move: null, why: '순서 뒤로' }); // 끝
  });

  test('a direct-placed bundle with the same layout name has no rule: its buttons move', () => {
    const free = freeBundle('p', { P1: B(768, 0, 432, 307), L2: B(0, 0, 768, 614), P3: B(768, 307, 432, 307) }, 'bigSide');
    expect(orderStep(free, assets, 1200, 'L2', 1)).toEqual({ move: { to: 1 }, why: '순서 뒤로' });
  });
});

describe('canTidy', () => {
  const cards = { p1: B(40, 124, 238, 322), p2: B(334, 24, 238, 322), p3: B(628, 24, 238, 322) };

  test('a face-card bundle never offers 빈틈 정리, even with a gap', () => {
    expect(canTidy(freeBundle('p', cards, 'circles'), 1200)).toBe(false);
    expect(canTidy(freeBundle('p', cards, 'row'), 1200)).toBe(true); // 같은 칸이라도 다른 배치면 켜진다
  });

  test('framed photos of a free inset do not count as a gap and do not block one', () => {
    const framed = { p2: B(788, 368, 360, 480), p3: B(52, 368, 360, 480) };
    expect(canTidy(freeBundle('p', { p1: B(0, 0, 1200, 800), ...framed }, 'inset'), 1200)).toBe(false);
    expect(canTidy(freeBundle('p', { p1: B(0, 100, 1200, 800), ...framed }, 'inset'), 1200)).toBe(true);
  });
});
