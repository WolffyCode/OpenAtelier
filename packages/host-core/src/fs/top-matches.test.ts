import { describe, expect, test } from 'vitest';
import { TopMatches } from './top-matches.ts';

describe('只留前 N 名', () => {
  test('分高的在前，同分时路径短的在前、再按路径；记着一共对上了几项', () => {
    const top = new TopMatches<string>(3);
    const ranked = [
      { item: 'c', score: 5, relative: 'c/long/path' },
      { item: 'a', score: 9, relative: 'a' },
      { item: 'd', score: 1, relative: 'd' },
      { item: 'b', score: 5, relative: 'b' },
      { item: 'e', score: 7, relative: 'e' },
      { item: 'f', score: 5, relative: 'aa' },
    ];
    ranked.forEach((each) => top.add(each));
    expect(top.sorted().map((each) => each.item)).toEqual(['a', 'e', 'b']);
    expect(top.count).toBe(6);
  });

  test('不到 N 项时全留下', () => {
    const top = new TopMatches<number>(10);
    [3, 1, 2].forEach((score) => top.add({ item: score, score, relative: String(score) }));
    expect(top.sorted().map((each) => each.item)).toEqual([3, 2, 1]);
  });
});
