import { expect, test } from 'vitest';
import { assetLine } from '../../src/mcp/format';
import type { AssetInfo } from '../../src/core/library';

test('assetLine labels a meme as 짤', () => {
  const a: AssetInfo = {
    ref: { root: 'activity', path: '등록/_도구/짤/좌절.png' }, aliases: [], kind: 'meme', name: '좌절.png', bytes: 10,
    width: 40, height: 30, takenAt: null, topLuma: null,
  };
  expect(assetLine(3, a, false)).toContain('3. [짤] 등록/_도구/짤/좌절.png');
});
