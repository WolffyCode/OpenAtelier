import { describe, expect, test } from 'vitest';
import {
  pressedSelection,
  selectionKeysIn,
  startedSelection,
  type TreeSelection,
} from './tree-selection.ts';

const VISIBLE = ['a', 'b', 'c', 'd', 'e'];

function keysOf(selection: TreeSelection): string[] {
  return selection.keys.toSorted((left, right) => left.localeCompare(right));
}

describe('选择', () => {
  test('进选择模式时只选上那一个，它是起点', () => {
    expect(startedSelection('b')).toEqual({ keys: ['b'], anchorKey: 'b', rangeBaseKeys: null });
  });

  test('点一下选上或去掉，点的那个成了新起点', () => {
    const added = pressedSelection(startedSelection('b'), 'd', {
      isRange: false,
      visibleKeys: VISIBLE,
    });
    expect(keysOf(added)).toEqual(['b', 'd']);
    expect(added.anchorKey).toBe('d');
    const removed = pressedSelection(added, 'b', { isRange: false, visibleKeys: VISIBLE });
    expect(keysOf(removed)).toEqual(['d']);
    expect(removed.anchorKey).toBe('b');
  });

  test('⇧ 点从起点选到这一个；再 ⇧ 点近一点的，从这一串 ⇧ 点之前的样子重算，范围缩回来', () => {
    const start = pressedSelection(startedSelection('a'), 'b', {
      isRange: false,
      visibleKeys: VISIBLE,
    });
    const far = pressedSelection(start, 'e', { isRange: true, visibleKeys: VISIBLE });
    expect(keysOf(far)).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(far.anchorKey).toBe('b');
    const near = pressedSelection(far, 'c', { isRange: true, visibleKeys: VISIBLE });
    expect(keysOf(near)).toEqual(['a', 'b', 'c']);
    const upward = pressedSelection(near, 'a', { isRange: true, visibleKeys: VISIBLE });
    expect(keysOf(upward)).toEqual(['a', 'b']);
  });

  test('起点或这一个看不见了：⇧ 点只加上这一个，它成了新起点', () => {
    const hidden = pressedSelection(startedSelection('gone'), 'c', {
      isRange: true,
      visibleKeys: VISIBLE,
    });
    expect(keysOf(hidden)).toEqual(['c', 'gone']);
    expect(hidden.anchorKey).toBe('c');
  });

  test('还算数的只有列表里还在的：别处归档了的不算', () => {
    const selection = pressedSelection(startedSelection('a'), 'c', {
      isRange: false,
      visibleKeys: VISIBLE,
    });
    expect(selectionKeysIn(selection, ['c', 'd'])).toEqual(['c']);
  });
});
