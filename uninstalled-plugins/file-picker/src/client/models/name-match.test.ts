import { describe, expect, test } from 'vitest';
import { findNameHit, findTypeAheadMatch, typeAhead } from './name-match.ts';

describe('按字母跳', () => {
  const names = ['codex', 'GlassBar', 'glow', 'liwa', 'OpenAtelier'];

  test('0.8 秒内连着打的字拼起来', () => {
    const first = typeAhead(undefined, { key: 'g', at: 1000 });
    const second = typeAhead(first, { key: 'l', at: 1500 });
    const third = typeAhead(second, { key: 'o', at: 2200 });
    expect(third.typed).toBe('glo');
  });

  test('隔久了重新开始', () => {
    const first = typeAhead(undefined, { key: 'g', at: 1000 });
    const later = typeAhead(first, { key: 'l', at: 1800 });
    expect(later).toEqual({ typed: 'l', at: 1800 });
  });

  test('不分大小写，从头找第一个以它开头的', () => {
    expect(findTypeAheadMatch(names, 'g')).toBe(1);
    expect(findTypeAheadMatch(names, 'GLO')).toBe(2);
    expect(findTypeAheadMatch(names, 'open')).toBe(4);
  });

  test('找不到就是 -1', () => {
    expect(findTypeAheadMatch(names, 'x')).toBe(-1);
  });

  test('NFC、NFD 两种写法认作同一个字', () => {
    expect(findTypeAheadMatch(['cafe\u0301 notes'], 'caf\u00e9')).toBe(0);
  });
});

describe('搜索当前目录', () => {
  test('名字里含查询词就算命中，给出命中的起止位置', () => {
    expect(findNameHit('OpenAtelier', 'atel')).toEqual({ start: 4, end: 8 });
  });

  test('不含就是 undefined', () => {
    expect(findNameHit('liwa', 'nowhere')).toBeUndefined();
  });

  test('空的查询词不算命中', () => {
    expect(findNameHit('liwa', '')).toBeUndefined();
  });

  test('NFD 写法的名字按 NFC 写法给位置', () => {
    const hit = findNameHit('Cafe\u0301 Menu', '\u00e9 m');
    expect(hit).toEqual({ start: 3, end: 6 });
    expect('Caf\u00e9 Menu'.slice(3, 6)).toBe('\u00e9 M');
  });

  test('小写后变长的字，位置照样落在原来的字上', () => {
    const name = 'xİstanbul';
    const hit = findNameHit(name, 'stan');
    expect(hit).toBeDefined();
    expect(name.slice(hit?.start, hit?.end)).toBe('stan');
  });
});
