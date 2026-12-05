import { GRID_ROWS } from '@openatelier/sdk';
import { describe, expect, test } from 'vitest';
import { cardIdSchema } from '../ids.ts';
import { rectsOverlap, type GridRect } from './grid.ts';
import { canInsertBelow, closeGap, insertBeside, type InsertSide } from './insert-beside.ts';
import type { PlacedCard } from './push.ts';

/** 一张卡；行和大小不给就是第 0 行、8 列 × 8 行。 */
function card(
  name: string,
  col: number,
  shape: { readonly row?: number; readonly w?: number; readonly h?: number } = {},
): PlacedCard {
  const rect = { col, row: shape.row ?? 0, w: shape.w ?? 8, h: shape.h ?? 8 };
  return { id: cardIdSchema.parse(`card_${name}`), rect };
}

/** 按名字列出每张卡的左上角，方便一眼看出谁在哪。 */
function corners(cards: readonly PlacedCard[]): Record<string, string> {
  return Object.fromEntries(
    cards.map((each) => [
      each.id.replace('card_', ''),
      `${String(each.rect.col)},${String(each.rect.row)}`,
    ]),
  );
}

/**
 * 跟拖拽一样走一遍：拿起 `moving`（它那一排紧挨着的往左补上），插到 `target` 的 `side` 那一边；
 * 返回插完以后每张卡的左上角。
 */
function dragBeside(
  cards: readonly PlacedCard[],
  drag: { readonly moving: string; readonly target: string; readonly side: InsertSide },
): Record<string, string> {
  const moving = cards.find((each) => each.id === `card_${drag.moving}`);
  if (moving === undefined) {
    throw new Error(`没有卡 ${drag.moving}`);
  }
  const lifted = closeGap(
    cards.filter((each) => each !== moving),
    moving.rect,
  );
  const result = insertBeside({
    others: lifted,
    dragged: { id: moving.id, size: { w: moving.rect.w, h: moving.rect.h } },
    targetId: cardIdSchema.parse(`card_${drag.target}`),
    side: drag.side,
  });
  if (result === undefined) {
    throw new Error('没插进去');
  }
  const byId = new Map(result.map((placed) => [placed.id, placed.rect]));
  const final = [...lifted, moving].map((each) => ({
    id: each.id,
    rect: byId.get(each.id) ?? each.rect,
  }));
  expect(hasOverlap(final)).toBe(false);
  return corners(final);
}

function hasOverlap(cards: readonly PlacedCard[]): boolean {
  return cards.some((first, index) =>
    cards.slice(index + 1).some((second) => rectsOverlap(first.rect, second.rect)),
  );
}

// 两排：第一排 a b c d 挨着，第二排 e f g 挨着
const TWO_ROWS = [
  card('a', 0),
  card('b', 8),
  card('c', 16),
  card('d', 24),
  card('e', 0, { row: 8 }),
  card('f', 8, { row: 8 }),
  card('g', 16, { row: 8 }),
];

describe('拿走以后往左补上', () => {
  test('紧挨着的一串往左补上拿走那张的宽度；别的排不动', () => {
    const others = TWO_ROWS.filter((each) => each.id !== 'card_b');
    expect(corners(closeGap(others, { col: 8, row: 0, w: 8, h: 8 }))).toEqual({
      a: '0,0',
      c: '8,0',
      d: '16,0',
      e: '0,8',
      f: '8,8',
      g: '16,8',
    });
  });

  test('隔着空地方的卡不动', () => {
    const others = [card('a', 0), card('c', 20)];
    expect(corners(closeGap(others, { col: 8, row: 0, w: 8, h: 8 }))).toEqual({
      a: '0,0',
      c: '20,0',
    });
  });

  test('补的时候会压到别的卡：整串都不动', () => {
    // c 比拿走的 b 高，往左会压到 b 下面的 x
    const others = [card('c', 8, { h: 16 }), card('x', 0, { row: 8, w: 8 })];
    expect(corners(closeGap(others, { col: 0, row: 0, w: 8, h: 8 }))).toEqual({
      c: '8,0',
      x: '0,8',
    });
  });
});

describe('插到缝里', () => {
  test('跨排插到最前：第一排第二张插到第二排第一张左边，第二排往右让，第一排往左补上', () => {
    expect(dragBeside(TWO_ROWS, { moving: 'b', target: 'e', side: 'left' })).toEqual({
      a: '0,0',
      c: '8,0',
      d: '16,0',
      b: '0,8',
      e: '8,8',
      f: '16,8',
      g: '24,8',
    });
  });

  test('同一排挨着的两张：插到对方右边就是互换', () => {
    const row = [card('a', 0), card('b', 8), card('c', 16), card('d', 24)];
    expect(dragBeside(row, { moving: 'b', target: 'c', side: 'right' })).toEqual({
      a: '0,0',
      c: '8,0',
      b: '16,0',
      d: '24,0',
    });
  });

  test('排到最前：最后一张插到第一张左边，其余往右让一格', () => {
    const row = [card('a', 0), card('b', 8), card('c', 16), card('d', 24)];
    expect(dragBeside(row, { moving: 'd', target: 'a', side: 'left' })).toEqual({
      d: '0,0',
      a: '8,0',
      b: '16,0',
      c: '24,0',
    });
  });

  test('左边本来空着放得下：直接放进去，谁都不挤', () => {
    const cards = [card('a', 0), card('b', 20), card('x', 0, { row: 8 })];
    expect(dragBeside(cards, { moving: 'x', target: 'b', side: 'left' })).toEqual({
      a: '0,0',
      x: '12,0',
      b: '20,0',
    });
  });

  test('上下换位：下面那张插到上面那张的上边', () => {
    const column = [card('a', 0), card('b', 0, { row: 8 }), card('c', 8, { h: 16 })];
    expect(dragBeside(column, { moving: 'b', target: 'a', side: 'top' })).toEqual({
      b: '0,0',
      a: '0,8',
      c: '8,0',
    });
  });

  test('插到一列两张中间：16 行放不下的那张往右让，后面的连锁往右让', () => {
    const cards = [
      card('a', 0),
      card('b', 0, { row: 8 }),
      card('c', 8, { h: 16 }),
      card('t', 20, { row: 2, h: 6 }),
    ];
    expect(dragBeside(cards, { moving: 't', target: 'a', side: 'bottom' })).toEqual({
      a: '0,0',
      t: '0,8',
      b: '8,8',
      c: '16,0',
    });
  });

  test('插到下面、下面还空着：直接放进去', () => {
    const cards = [card('a', 0, { h: 6 }), card('x', 10, { h: 6 })];
    expect(dragBeside(cards, { moving: 'x', target: 'a', side: 'bottom' })).toEqual({
      a: '0,0',
      x: '0,6',
    });
  });

  test('左右插入时被拖的卡比目标卡高、底边放不下：往上挪到放得下', () => {
    const cards = [card('a', 0, { row: 10, h: 6 }), card('x', 20, { h: 12 })];
    expect(dragBeside(cards, { moving: 'x', target: 'a', side: 'right' })).toEqual({
      a: '0,10',
      x: '8,4',
    });
  });
});

describe('下边那道缝', () => {
  test('目标卡底边加上被拖的东西的高不超过 16 行才有', () => {
    expect(canInsertBelow({ col: 0, row: 0, w: 8, h: 8 }, { w: 8, h: 8 })).toBe(true);
    expect(canInsertBelow({ col: 0, row: 0, w: 8, h: 9 }, { w: 8, h: 8 })).toBe(false);
  });

  test('放不下时插到下面返回 undefined，状态不动', () => {
    const others = [card('a', 0, { h: 12 })];
    const result = insertBeside({
      others,
      dragged: { id: cardIdSchema.parse('card_x'), size: { w: 8, h: 8 } },
      targetId: cardIdSchema.parse('card_a'),
      side: 'bottom',
    });
    expect(result).toBeUndefined();
  });
});

// 小的伪随机数：每次跑同一组，挂了能复现
function seededRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return state / 2_147_483_648;
  };
}

const RANDOM_ROUNDS = 300;
const SIDES: readonly InsertSide[] = ['left', 'right', 'top', 'bottom'];

/** 随手往画布上摆几张不重叠的卡。 */
function randomLayout(random: () => number): PlacedCard[] {
  const cards: PlacedCard[] = [];
  for (let index = 0; index < 8; index++) {
    const w = 4 + Math.floor(random() * 8);
    const h = 4 + Math.floor(random() * 8);
    const rect: GridRect = {
      col: Math.floor(random() * 40),
      row: Math.floor(random() * (GRID_ROWS - h + 1)),
      w,
      h,
    };
    if (!cards.some((each) => rectsOverlap(each.rect, rect))) {
      cards.push({ id: cardIdSchema.parse(`card_${String(index)}`), rect });
    }
  }
  return cards;
}

test('随便怎么拿起来、插到哪道缝：同一层的卡始终不重叠，都在 16 行里', () => {
  const random = seededRandom(13);
  for (let round = 0; round < RANDOM_ROUNDS; round++) {
    const cards = randomLayout(random);
    const [moving, ...rest] = cards;
    const target = rest[Math.floor(random() * rest.length)];
    const side = SIDES[Math.floor(random() * SIDES.length)];
    if (moving === undefined || target === undefined || side === undefined) {
      continue;
    }
    const lifted = closeGap(rest, moving.rect);
    expect(hasOverlap(lifted)).toBe(false);
    const result = insertBeside({
      others: lifted,
      dragged: { id: moving.id, size: { w: moving.rect.w, h: moving.rect.h } },
      targetId: target.id,
      side,
    });
    // 只有插到下面、下面又放不下时才插不进去
    expect(result === undefined && side !== 'bottom').toBe(false);
    if (result === undefined) {
      continue;
    }
    const byId = new Map(result.map((placed) => [placed.id, placed.rect]));
    const final = [...lifted, moving].map((each) => ({
      id: each.id,
      rect: byId.get(each.id) ?? each.rect,
    }));
    expect(hasOverlap(final)).toBe(false);
    expect(
      final.every((each) => each.rect.row >= 0 && each.rect.row + each.rect.h <= GRID_ROWS),
    ).toBe(true);
  }
});
