import { describe, expect, test } from 'vitest';
import { nameHitsOf, piecesOf, scoreTarget, type MatchTarget } from './name-match.ts';

function targetOf(relative: string): MatchTarget {
  const nameStart = relative.lastIndexOf('/') + 1;
  return { relative, lowerRelative: relative.toLowerCase(), nameStart };
}

function match(relative: string, query: string, isContiguous = false) {
  const target = targetOf(relative);
  const parsed = { pieces: piecesOf(query), isContiguous };
  const score = scoreTarget(target, parsed);
  return score === null ? null : { score, hits: nameHitsOf(target, parsed) };
}

function scoreOf(relative: string, query: string): number {
  return match(relative, query)?.score ?? -1;
}

describe('驼峰匹配', () => {
  test('第一个字落在词首，之后紧跟上一个或者落在词首：fpm 对上 file-picker-menu 和 FilePickerMenu', () => {
    expect(match('src/file-picker-menu.ts', 'fpm')?.hits).toEqual([0, 5, 12]);
    expect(match('src/FilePickerMenu.tsx', 'fpm')?.hits).toEqual([0, 4, 10]);
    expect(match('src/file-picker-menu.ts', 'fipime')?.hits).toEqual([0, 1, 5, 6, 12, 13]);
  });

  test('字只是按顺序出现、不落在词首时对不上：watch 对不上 raw-chat', () => {
    expect(match('views/raw-chat.tsx', 'watch')).toBeNull();
    expect(match('views/raw-chat.tsx', 'watch', true)).toBeNull();
  });

  test('要求连续时只认连着的一段', () => {
    expect(match('src/file-picker-menu.ts', 'fpm', true)).toBeNull();
    expect(match('src/file-picker-menu.ts', 'picker', true)?.hits).toEqual([5, 6, 7, 8, 9, 10]);
  });

  test('空格分开的几段都要对上，命中的位置合在一起', () => {
    expect(match('src/file-picker-menu.ts', 'menu file')?.hits).toEqual([
      0, 1, 2, 3, 12, 13, 14, 15,
    ]);
    expect(match('src/file-picker-menu.ts', 'menu zebra')).toBeNull();
  });

  test('带 / 的一段对路径，名字里没有命中位置', () => {
    expect(match('plugins/files/src/tree.ts', 'files/tree')).toMatchObject({ hits: [] });
    expect(match('plugins/files/src/tree.ts', 'agents/tree')).toBeNull();
  });
});

describe('排名', () => {
  test('名字全对上 > 开头对上 > 名字里对上 > 驼峰对上 > 只在路径里对上', () => {
    const exact = scoreOf('a/tree.ts', 'tree.ts');
    const prefix = scoreOf('a/tree-rows.ts', 'tree');
    const inside = scoreOf('a/file-tree.ts', 'tree');
    const hump = scoreOf('a/the-real-entry.ts', 'tre');
    const pathOnly = scoreOf('tree/index.ts', 'tree');
    expect(exact).toBeGreaterThan(prefix);
    expect(prefix).toBeGreaterThan(inside);
    expect(inside).toBeGreaterThan(hump);
    expect(hump).toBeGreaterThan(pathOnly);
    expect(pathOnly).toBeGreaterThan(0);
  });

  test('开头对上时查询占名字越多越靠前；名字里对上时落在词首的靠前', () => {
    expect(scoreOf('a/tree.ts', 'tree')).toBeGreaterThan(scoreOf('a/tree-selection.ts', 'tree'));
    expect(scoreOf('a/file-tree.ts', 'tree')).toBeGreaterThan(scoreOf('a/street.ts', 'tree'));
  });

  test('查询拆段：去掉首尾空白、转小写，全是空白时没有段', () => {
    expect(piecesOf('  Tree  Rows ')).toEqual(['tree', 'rows']);
    expect(piecesOf('   ')).toEqual([]);
  });
});
