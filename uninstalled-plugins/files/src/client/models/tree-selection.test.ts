import { describe, expect, test } from 'vitest';
import {
  clickSelection,
  keepVisible,
  moveSelection,
  NO_SELECTION,
  selectOnly,
} from './tree-selection.ts';

const KEYS = ['a', 'b', 'c', 'd', 'e'];

function selectedOf(selection: { readonly selected: ReadonlySet<string> }): string[] {
  return [...selection.selected].toSorted();
}

describe('点选', () => {
  test('点一行只选它；⌘ 点加选、再点去掉', () => {
    const one = clickSelection(NO_SELECTION, { key: 'b', isToggle: false, isRange: false }, KEYS);
    expect(one).toEqual(selectOnly('b'));
    const two = clickSelection(one, { key: 'd', isToggle: true, isRange: false }, KEYS);
    expect(selectedOf(two)).toEqual(['b', 'd']);
    expect(two).toMatchObject({ anchor: 'd', focus: 'd' });
    const back = clickSelection(two, { key: 'b', isToggle: true, isRange: false }, KEYS);
    expect(selectedOf(back)).toEqual(['d']);
  });

  test('⇧ 点从上次点的那一行连选到这一行，往上往下都行；起点不变', () => {
    const start = selectOnly('b');
    const down = clickSelection(start, { key: 'd', isToggle: false, isRange: true }, KEYS);
    expect(selectedOf(down)).toEqual(['b', 'c', 'd']);
    const up = clickSelection(down, { key: 'a', isToggle: false, isRange: true }, KEYS);
    expect(selectedOf(up)).toEqual(['a', 'b']);
    expect(up).toMatchObject({ anchor: 'b', focus: 'a' });
    const noAnchor = clickSelection(
      NO_SELECTION,
      { key: 'c', isToggle: false, isRange: true },
      KEYS,
    );
    expect(selectedOf(noAnchor)).toEqual(['c']);
  });
});

describe('键盘走', () => {
  test('走到哪就只选哪；按着 ⇧ 从起点连选；越界停在两头', () => {
    expect(moveSelection(selectOnly('a'), KEYS, { index: 2, isExtend: false })).toEqual(
      selectOnly('c'),
    );
    const extended = moveSelection(selectOnly('b'), KEYS, { index: 3, isExtend: true });
    expect(selectedOf(extended)).toEqual(['b', 'c', 'd']);
    expect(moveSelection(selectOnly('a'), KEYS, { index: 99, isExtend: false }).focus).toBe('e');
    expect(moveSelection(selectOnly('a'), KEYS, { index: -5, isExtend: false }).focus).toBe('a');
    expect(moveSelection(NO_SELECTION, [], { index: 0, isExtend: false })).toBe(NO_SELECTION);
  });
});

describe('行变了以后', () => {
  test('看不见的不再选中；键盘停的那一行看不见了停到给的那一行', () => {
    const selection = { selected: new Set(['b', 'c']), anchor: 'b', focus: 'c' };
    const kept = keepVisible(selection, new Set(['a', 'b']), 'a');
    expect(selectedOf(kept)).toEqual(['b']);
    expect(kept).toMatchObject({ focus: 'a', anchor: 'b' });
    const visibleAll = new Set(['a', 'b', 'c']);
    expect(keepVisible(selection, visibleAll, null)).toBe(selection);
  });
});
