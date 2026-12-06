import { describe, expect, test } from 'vitest';
import { firstSorted, sortInSlices } from './sorting.ts';

interface Item {
  readonly key: number;
  readonly order: number;
}

function byKey(left: Item, right: Item): number {
  return left.key - right.key;
}

// 键只有 100 种，很多项相等：看得出稳不稳
function shuffled(count: number): Item[] {
  let seed = 7;
  return Array.from({ length: count }, (_, order) => {
    seed = (seed * 48_271) % 2_147_483_647;
    return { key: seed % 100, order };
  });
}

describe('分段排序', () => {
  test('结果跟一次排完的 toSorted 一样，相等的保持原来的先后；比一段长、不整除一段的都对', async () => {
    for (const count of [0, 1, 4096, 4097, 20_000]) {
      const items = shuffled(count);
      expect(await sortInSlices(items, byKey)).toEqual(items.toSorted(byKey));
    }
  });
});

describe('挑最前面几项', () => {
  test('跟排完再取前几项一样，相等的保持原来的先后；要的比有的多时全给', () => {
    const items = shuffled(5000);
    for (const count of [1, 200, 1000]) {
      expect(firstSorted(items, count, byKey)).toEqual(items.toSorted(byKey).slice(0, count));
    }
    expect(firstSorted(items.slice(0, 50), 200, byKey)).toEqual(items.slice(0, 50).toSorted(byKey));
  });
});
