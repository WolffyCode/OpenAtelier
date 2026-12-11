import { describe, expect, test } from 'vitest';
import {
  clickItem,
  EMPTY_SELECTION,
  moveFocus,
  type Selection,
  type SelectionScope,
} from './selection.ts';

const ORDER = ['dir', 'a.png', 'b.png', 'notes.txt', 'c.png', 'd.png'];

// 选多张图片：目录能点开、不能交出去，txt 不符合筛选
const IMAGES: SelectionScope = {
  order: ORDER,
  isMultiple: true,
  canPick: (id) => id.endsWith('.png'),
};
const SINGLE: SelectionScope = { ...IMAGES, isMultiple: false };

function selectedOf(selection: Selection): string[] {
  return ORDER.filter((id) => selection.selected.has(id));
}

describe('点击', () => {
  test('点一下只选它，它成了锚点和焦点', () => {
    const selection = clickItem(EMPTY_SELECTION, { id: 'b.png', gesture: 'single' }, IMAGES);
    expect(selectedOf(selection)).toEqual(['b.png']);
    expect(selection).toMatchObject({ anchor: 'b.png', focus: 'b.png' });
  });

  test('选多个文件时 ⌘ 点加上，再点一下去掉', () => {
    const first = clickItem(EMPTY_SELECTION, { id: 'a.png', gesture: 'single' }, IMAGES);
    const added = clickItem(first, { id: 'c.png', gesture: 'toggle' }, IMAGES);
    expect(selectedOf(added)).toEqual(['a.png', 'c.png']);
    const removed = clickItem(added, { id: 'a.png', gesture: 'toggle' }, IMAGES);
    expect(selectedOf(removed)).toEqual(['c.png']);
  });

  test('⇧ 点从锚点连选到这一项，只选得上能选的', () => {
    const first = clickItem(EMPTY_SELECTION, { id: 'a.png', gesture: 'single' }, IMAGES);
    const range = clickItem(first, { id: 'd.png', gesture: 'range' }, IMAGES);
    expect(selectedOf(range)).toEqual(['a.png', 'b.png', 'c.png', 'd.png']);
    expect(range).toMatchObject({ anchor: 'a.png', focus: 'd.png' });
  });

  test('⇧ 点往锚点上面也连得上', () => {
    const first = clickItem(EMPTY_SELECTION, { id: 'c.png', gesture: 'single' }, IMAGES);
    const range = clickItem(first, { id: 'a.png', gesture: 'range' }, IMAGES);
    expect(selectedOf(range)).toEqual(['a.png', 'b.png', 'c.png']);
  });

  test('只选一个时 ⌘ 点、⇧ 点都当普通的点', () => {
    const first = clickItem(EMPTY_SELECTION, { id: 'a.png', gesture: 'single' }, SINGLE);
    expect(selectedOf(clickItem(first, { id: 'c.png', gesture: 'toggle' }, SINGLE))).toEqual([
      'c.png',
    ]);
    expect(selectedOf(clickItem(first, { id: 'd.png', gesture: 'range' }, SINGLE))).toEqual([
      'd.png',
    ]);
  });
});

describe('方向键', () => {
  test('还没选中时往下选第一项，往上选最后一项', () => {
    expect(
      selectedOf(moveFocus(EMPTY_SELECTION, { delta: 1, isExtending: false }, IMAGES)),
    ).toEqual(['dir']);
    expect(
      selectedOf(moveFocus(EMPTY_SELECTION, { delta: -1, isExtending: false }, IMAGES)),
    ).toEqual(['d.png']);
  });

  test('移动一格，到头停住', () => {
    const atLast = clickItem(EMPTY_SELECTION, { id: 'd.png', gesture: 'single' }, IMAGES);
    expect(selectedOf(moveFocus(atLast, { delta: 1, isExtending: false }, IMAGES))).toEqual([
      'd.png',
    ]);
    expect(selectedOf(moveFocus(atLast, { delta: -2, isExtending: false }, IMAGES))).toEqual([
      'notes.txt',
    ]);
  });

  test('图标里一次走一行的格数，越过头停在最后一项', () => {
    const atFirst = clickItem(EMPTY_SELECTION, { id: 'dir', gesture: 'single' }, IMAGES);
    const columns = 4;
    expect(selectedOf(moveFocus(atFirst, { delta: columns, isExtending: false }, IMAGES))).toEqual([
      'c.png',
    ]);
    const atSecondRow = clickItem(EMPTY_SELECTION, { id: 'c.png', gesture: 'single' }, IMAGES);
    expect(
      selectedOf(moveFocus(atSecondRow, { delta: columns, isExtending: false }, IMAGES)),
    ).toEqual(['d.png']);
  });

  test('选多个文件时 ⇧ 方向键从锚点连选，往回走缩回来', () => {
    const start = clickItem(EMPTY_SELECTION, { id: 'a.png', gesture: 'single' }, IMAGES);
    const twoDown = moveFocus(
      moveFocus(start, { delta: 1, isExtending: true }, IMAGES),
      { delta: 1, isExtending: true },
      IMAGES,
    );
    expect(selectedOf(twoDown)).toEqual(['a.png', 'b.png']);
    expect(twoDown).toMatchObject({ anchor: 'a.png', focus: 'notes.txt' });
    const backOne = moveFocus(twoDown, { delta: -1, isExtending: true }, IMAGES);
    expect(selectedOf(backOne)).toEqual(['a.png', 'b.png']);
    const backTwo = moveFocus(backOne, { delta: -1, isExtending: true }, IMAGES);
    expect(selectedOf(backTwo)).toEqual(['a.png']);
  });

  test('只选一个时 ⇧ 方向键当普通的方向键', () => {
    const start = clickItem(EMPTY_SELECTION, { id: 'a.png', gesture: 'single' }, SINGLE);
    expect(selectedOf(moveFocus(start, { delta: 1, isExtending: true }, SINGLE))).toEqual([
      'b.png',
    ]);
  });

  test('目录是空的时不动', () => {
    const empty: SelectionScope = { ...IMAGES, order: [] };
    expect(moveFocus(EMPTY_SELECTION, { delta: 1, isExtending: false }, empty)).toBe(
      EMPTY_SELECTION,
    );
  });
});
