import { describe, expect, test } from 'vitest';
import { NOTHING_REVEALED, revealCountOf, revealRow } from './revealed-row.ts';

describe('要露出来的那一行（需求 0048）', () => {
  test('提示里写了哪一行就记下它；同一行再来一次，次数接着加，界面才会再亮一下', () => {
    const once = revealRow(NOTHING_REVEALED, { row: 'version' });
    expect(revealCountOf(once, 'version')).toBe(1);
    expect(revealCountOf(once, 'license')).toBe(0);
    const twice = revealRow(once, { row: 'version' });
    expect(revealCountOf(twice, 'version')).toBe(2);
    expect(revealCountOf(revealRow(twice, { row: 'license' }), 'version')).toBe(0);
  });

  test('没有提示、不认识的提示：不动', () => {
    const revealed = revealRow(NOTHING_REVEALED, { row: 'version' });
    expect(revealRow(revealed, null)).toBe(revealed);
    expect(revealRow(revealed, { line: 3 })).toBe(revealed);
  });
});
