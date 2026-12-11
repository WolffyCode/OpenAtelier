import { expect, test } from 'vitest';
import { matchOf, rankedBy } from './match-rank.ts';

const NAMES = ['code-review', 'preview', 'review', 'review-pr', 'rapid-view', 'deploy'];

test('一样的、开头的、词头的、中间的、挑着中的，依次往后；对不上的没有', () => {
  const names = rankedBy(NAMES, 'review', (name) => name).map(({ item }) => item);
  expect(names).toEqual(['review', 'review-pr', 'code-review', 'preview']);
  const scattered = rankedBy(NAMES, 'rvw', (name) => name).map(({ item }) => item);
  expect(scattered).toEqual(['code-review', 'preview', 'rapid-view', 'review', 'review-pr']);
});

test('没打字时全都在，保持原来的先后', () => {
  expect(rankedBy(NAMES, ' ', (name) => name).map(({ item }) => item)).toEqual(NAMES);
});

test('命中的位置拿来标亮：连着的合成一段，不分大小写', () => {
  expect(matchOf('src/App.tsx', 'app')?.hits).toEqual([{ start: 4, length: 3 }]);
  expect(matchOf('src/client/app.ts', 'srcapp')?.hits).toEqual([
    { start: 0, length: 3 },
    { start: 11, length: 3 },
  ]);
  expect(matchOf('src', 'zz')).toBeNull();
});
