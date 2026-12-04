import type { CardId } from '@openatelier/sdk';
import { describe, expect, test } from 'vitest';
import { cardIdSchema } from '../ids.ts';
import type { GridRect } from '../layout/grid.ts';
import type { CardStatus } from './canvas-state.ts';
import { dropZoneAt, type DropZone, type ZoneSearch, type ZoneTarget } from './drop-zone.ts';

// 一列 30 像素、一行 30 像素、标题栏 30 像素高，画布区 1440 × 480；合并区最宽 8 列
const COL = 30;
const ROW = 30;
const HEADER = 30;
const AREA = { width: 1440, height: 480 };
const MERGE_REACH = 8 * COL;
const SPLIT_HYSTERESIS = 8;
const EDGE_HYSTERESIS = 4;

function cardId(name: string): CardId {
  return cardIdSchema.parse(`card_${name}`);
}

/** 一张占网格的卡：框就是它占的整格。 */
function gridTarget(name: string, layer: CardStatus, rect: GridRect): ZoneTarget {
  return {
    id: cardId(name),
    layer,
    box: { left: rect.col * COL, top: rect.row * ROW, width: rect.w * COL, height: rect.h * ROW },
    headerHeight: HEADER,
  };
}

function search(
  pointer: { x: number; y: number },
  targets: readonly ZoneTarget[],
  options: { readonly layer?: CardStatus; readonly scrollLeft?: number } = {},
): ZoneSearch {
  return {
    pointer,
    areaSize: AREA,
    scrollLeft: options.scrollLeft ?? 0,
    layer: options.layer ?? 'normal',
    targets,
    mergeReach: MERGE_REACH,
    splitHysteresis: SPLIT_HYSTERESIS,
    edgeHysteresis: EDGE_HYSTERESIS,
  };
}

/** 区的简写：`merge:a`、`insert-before:a`、`empty`。 */
function kindOf(zone: DropZone): string {
  if (zone.kind === 'merge') {
    return `merge:${zone.cardId.replace('card_', '')}`;
  }
  if (zone.kind === 'insert') {
    return `insert-${zone.side}:${zone.cardId.replace('card_', '')}`;
  }
  return zone.kind;
}

/** 指针按顺序走过这些点，每一步都把上一次的区交回去；返回每一步的区。 */
function walk(
  points: readonly { x: number; y: number }[],
  targets: readonly ZoneTarget[],
  options: { readonly layer?: CardStatus } = {},
): string[] {
  let previous: DropZone | undefined;
  return points.map((point) => {
    previous = dropZoneAt(search(point, targets, options), previous);
    return kindOf(previous);
  });
}

// A 在 0～9 列，B 在 9～18 列，C 在 18～27 列；都占 0～8 行。一张卡 270 像素宽，2/3 是 180 像素
const A = gridTarget('a', 'normal', { col: 0, row: 0, w: 9, h: 8 });
const B = gridTarget('b', 'normal', { col: 9, row: 0, w: 9, h: 8 });
const C = gridTarget('c', 'normal', { col: 18, row: 0, w: 9, h: 8 });
// 拖的是 B：它不在目标里，它原来的地方是空白
const ROW_OF_CARDS = [A, C];
const MID_Y = 4 * ROW;

describe('从左右进来：近端 2/3 合并，远端插进去', () => {
  test('从右边进来（往左拖）：右 2/3 是合并区，左 1/3 插到它前面', () => {
    const zones = walk(
      [
        { x: 280, y: MID_Y },
        { x: 260, y: MID_Y },
        { x: 100, y: MID_Y },
        { x: 80, y: MID_Y },
      ],
      ROW_OF_CARDS,
    );
    expect(zones).toEqual(['empty', 'merge:a', 'merge:a', 'insert-before:a']);
  });

  test('从左边进来（往右拖）：左 2/3 是合并区，右 1/3 插到它后面', () => {
    // C 在 540～810
    const zones = walk(
      [
        { x: 530, y: MID_Y },
        { x: 550, y: MID_Y },
        { x: 710, y: MID_Y },
        { x: 730, y: MID_Y },
      ],
      ROW_OF_CARDS,
    );
    expect(zones).toEqual(['empty', 'merge:c', 'merge:c', 'insert-after:c']);
  });

  test('标题栏和卡身一样分：标题栏上越过 2/3 也是插入', () => {
    const zones = walk(
      [
        { x: 260, y: HEADER / 2 },
        { x: 60, y: HEADER / 2 },
      ],
      ROW_OF_CARDS,
    );
    expect(zones).toEqual(['merge:a', 'insert-before:a']);
  });

  test('进来的方向一直沿用：从右边进来后在卡里往回走，还是右 2/3 合并', () => {
    const zones = walk(
      [
        { x: 260, y: MID_Y },
        { x: 40, y: MID_Y },
        { x: 200, y: MID_Y },
      ],
      ROW_OF_CARDS,
    );
    expect(zones).toEqual(['merge:a', 'insert-before:a', 'merge:a']);
  });

  test('按跨过哪条边算，不按离哪条边近算：贴着上边横着拖进来也是从右边进来', () => {
    // 指针走在标题栏高度上（离上边只有 15 像素，比离右边近），从 A 的右边横着进来
    const zones = walk(
      [
        { x: 290, y: HEADER / 2 },
        { x: 260, y: HEADER / 2 },
        { x: 40, y: HEADER / 2 },
      ],
      ROW_OF_CARDS,
    );
    expect(zones).toEqual(['empty', 'merge:a', 'insert-before:a']);
  });

  test('出去再进来才重新定方向：绕到下面再从左边进来，左 2/3 变成合并区', () => {
    const zones = walk(
      [
        { x: 260, y: MID_Y },
        { x: 40, y: MID_Y },
        { x: 40, y: 8 * ROW + 2 },
        { x: 40, y: 9 * ROW },
        { x: 10, y: MID_Y },
      ],
      ROW_OF_CARDS,
    );
    // 第 3 步还在 A 的框外扩 4 像素以内，第 4 步走到 A 下面才算离开
    expect(zones).toEqual(['merge:a', 'insert-before:a', 'insert-before:a', 'empty', 'merge:a']);
  });

  test('宽卡的合并区封顶 8 列：24 列宽的卡从右边进来，右边 8 列合并，再往里都是插入', () => {
    const wide = gridTarget('wide', 'normal', { col: 0, row: 0, w: 24, h: 8 });
    const right = 24 * COL;
    const zones = walk(
      [
        { x: right - 10, y: MID_Y },
        { x: right - MERGE_REACH + 10, y: MID_Y },
        { x: right - MERGE_REACH - 20, y: MID_Y },
      ],
      [wide],
    );
    expect(zones).toEqual(['merge:wide', 'merge:wide', 'insert-before:wide']);
  });

  test('窄卡照旧按 2/3：4 列宽（120 像素）的卡，离进来那边 80 像素以内合并', () => {
    const narrow = gridTarget('narrow', 'normal', { col: 0, row: 0, w: 4, h: 8 });
    expect(
      walk(
        [
          { x: 110, y: MID_Y },
          { x: 50, y: MID_Y },
        ],
        [narrow],
      ),
    ).toEqual(['merge:narrow', 'merge:narrow']);
    expect(
      walk(
        [
          { x: 110, y: MID_Y },
          { x: 30, y: MID_Y },
        ],
        [narrow],
      ),
    ).toEqual(['merge:narrow', 'insert-before:narrow']);
  });
});

describe('合并区带着指针在不在标题栏上', () => {
  test('标题栏上是 true，卡身上是 false', () => {
    const onHeader = dropZoneAt(search({ x: 260, y: HEADER / 2 }, ROW_OF_CARDS));
    const onBody = dropZoneAt(search({ x: 260, y: MID_Y }, ROW_OF_CARDS));
    expect(onHeader).toMatchObject({ kind: 'merge', isOnHeader: true });
    expect(onBody).toMatchObject({ kind: 'merge', isOnHeader: false });
  });
});

describe('从上下进来：整张都是合并区', () => {
  test('从上面进来，一直走到靠左的底边附近也是合并', () => {
    const below = gridTarget('below', 'normal', { col: 0, row: 8, w: 9, h: 8 });
    const zones = walk(
      [
        { x: 130, y: 8 * ROW + 2 },
        { x: 130, y: 15 * ROW },
        { x: 10, y: 15 * ROW },
      ],
      [below],
    );
    expect(zones).toEqual(['merge:below', 'merge:below', 'merge:below']);
  });
});

describe('迟滞：停在分界上不来回跳', () => {
  test('合并区和插入区的分界越过 8 像素才换，退回来也要越过 8 像素', () => {
    // A 从右边进来，分界在离右边 180 像素处，也就是 x = 90
    const zones = walk(
      [
        { x: 260, y: MID_Y },
        { x: 88, y: MID_Y },
        { x: 81, y: MID_Y },
        { x: 92, y: MID_Y },
        { x: 99, y: MID_Y },
      ],
      ROW_OF_CARDS,
    );
    expect(zones).toEqual(['merge:a', 'merge:a', 'insert-before:a', 'insert-before:a', 'merge:a']);
  });

  test('两张挨着的卡：从 A 走到 B 要越过交界 4 像素才换到 B', () => {
    const zones = walk(
      [
        { x: 260, y: MID_Y },
        { x: 272, y: MID_Y },
        { x: 275, y: MID_Y },
      ],
      [A, B],
    );
    expect(zones).toEqual(['merge:a', 'merge:a', 'merge:b']);
  });
});

describe('别的层的卡', () => {
  const pinned = gridTarget('pinned', 'pinned', { col: 0, row: 0, w: 9, h: 8 });
  const floating = gridTarget('floating', 'floating', { col: 0, row: 0, w: 9, h: 8 });

  test('固定卡、悬浮卡当目标时整张都是合并区，从右边进来走到左边也不插入', () => {
    const across = [
      { x: 260, y: MID_Y },
      { x: 10, y: MID_Y },
    ];
    expect(walk(across, [pinned])).toEqual(['merge:pinned', 'merge:pinned']);
    expect(walk(across, [floating], { layer: 'pinned' })).toEqual([
      'merge:floating',
      'merge:floating',
    ]);
  });

  test('拖固定卡、悬浮卡经过下层的普通卡：标题栏合并，卡身当空白', () => {
    expect(walk([{ x: 100, y: HEADER / 2 }], [A], { layer: 'pinned' })).toEqual(['merge:a']);
    expect(walk([{ x: 100, y: MID_Y }], [A], { layer: 'pinned' })).toEqual(['empty']);
    expect(walk([{ x: 100, y: MID_Y }], [A], { layer: 'floating' })).toEqual(['empty']);
  });

  test('叠在一起时只认最上面那张：悬浮的盖住普通的', () => {
    expect(walk([{ x: 100, y: MID_Y }], [A, floating])).toEqual(['merge:floating']);
  });

  test('悬浮卡互相叠着：后画的那张在上面', () => {
    const lower = gridTarget('lower', 'floating', { col: 0, row: 0, w: 9, h: 8 });
    const upper = gridTarget('upper', 'floating', { col: 3, row: 0, w: 9, h: 8 });
    expect(walk([{ x: 150, y: MID_Y }], [lower, upper])).toEqual(['merge:upper']);
  });
});

describe('画布外和滚动', () => {
  test('出了画布区就是画布外', () => {
    expect(walk([{ x: -5, y: MID_Y }], ROW_OF_CARDS)).toEqual(['outside']);
    expect(walk([{ x: 100, y: AREA.height + 1 }], ROW_OF_CARDS)).toEqual(['outside']);
  });

  test('普通卡跟着滚动：画布滚了 270 像素，A 已经滚出去了，B 在画布区最左边', () => {
    const zone = dropZoneAt(search({ x: 10, y: MID_Y }, [A, B], { scrollLeft: 270 }));
    expect(kindOf(zone)).toBe('merge:b');
  });

  test('固定卡、悬浮卡不跟着滚动', () => {
    const pinned = gridTarget('pinned', 'pinned', { col: 0, row: 0, w: 9, h: 8 });
    const zone = dropZoneAt(search({ x: 10, y: MID_Y }, [pinned], { scrollLeft: 270 }));
    expect(kindOf(zone)).toBe('merge:pinned');
  });
});
