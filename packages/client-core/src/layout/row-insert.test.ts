import { GRID_ROWS } from '@openatelier/sdk';
import { describe, expect, test } from 'vitest';
import { cardIdSchema } from '../ids.ts';
import { rectsOverlap, type GridRect } from './grid.ts';
import type { PlacedCard } from './push.ts';
import { insertIntoRow, type InsertSide, type RowInsertion } from './row-insert.ts';

/** 一张卡；行和大小不给就是第 0 行、8 列 × 6 行。 */
function card(
  name: string,
  col: number,
  shape: { readonly row?: number; readonly w?: number; readonly h?: number } = {},
): PlacedCard {
  const rect = { col, row: shape.row ?? 0, w: shape.w ?? 8, h: shape.h ?? 6 };
  return { id: cardIdSchema.parse(`card_${name}`), rect };
}

/** 把 `moving` 从这一排里拿起来，插到 `target` 的 `side` 那一边；返回插完后每张卡的位置（按名字）。 */
function layoutAfter(
  cards: readonly PlacedCard[],
  insertion: { readonly moving: string; readonly target: string; readonly side: InsertSide },
): Record<string, GridRect> {
  const moving = cards.find((each) => each.id === `card_${insertion.moving}`);
  if (moving === undefined) {
    throw new Error(`没有卡 ${insertion.moving}`);
  }
  const others = cards.filter((each) => each !== moving);
  const result = insertIntoRow({
    others,
    dragged: { id: moving.id, size: { w: moving.rect.w, h: moving.rect.h }, origin: moving.rect },
    targetId: cardIdSchema.parse(`card_${insertion.target}`),
    side: insertion.side,
  });
  if (result === undefined) {
    throw new Error('没插进去');
  }
  const byId = new Map(result.map((placed) => [placed.id, placed.rect]));
  return Object.fromEntries(
    cards.map((each) => [each.id.replace('card_', ''), byId.get(each.id) ?? each.rect]),
  );
}

function colsOf(layout: Record<string, GridRect>): Record<string, number> {
  return Object.fromEntries(Object.entries(layout).map(([name, rect]) => [name, rect.col]));
}

// 一排四张一样大的卡，相邻两张之间空一列
const ROW = [card('a', 0), card('b', 9), card('c', 18), card('d', 27)];

describe('拖的卡原来就在这一排：中间的依次让一格', () => {
  test('挨着的两张往左插：就是互换', () => {
    expect(colsOf(layoutAfter(ROW, { moving: 'b', target: 'a', side: 'before' }))).toEqual({
      a: 9,
      b: 0,
      c: 18,
      d: 27,
    });
  });

  test('挨着的两张往右插：就是互换', () => {
    expect(colsOf(layoutAfter(ROW, { moving: 'b', target: 'c', side: 'after' }))).toEqual({
      a: 0,
      b: 18,
      c: 9,
      d: 27,
    });
  });

  test('隔着几张往左插到最前面：中间的各往右让一格', () => {
    expect(colsOf(layoutAfter(ROW, { moving: 'd', target: 'a', side: 'before' }))).toEqual({
      a: 9,
      b: 18,
      c: 27,
      d: 0,
    });
  });

  test('隔着几张往右插到最后面：中间的各往左让一格', () => {
    expect(colsOf(layoutAfter(ROW, { moving: 'a', target: 'd', side: 'after' }))).toEqual({
      a: 27,
      b: 0,
      c: 9,
      d: 18,
    });
  });

  test('这一段以外的卡不动', () => {
    const layout = colsOf(layoutAfter(ROW, { moving: 'c', target: 'b', side: 'before' }));
    expect(layout).toEqual({ a: 0, b: 18, c: 9, d: 27 });
  });

  test('大小不一：从最左边那张原来的位置按新顺序排，相邻之间的空隙照原样留', () => {
    // a 8 列在 0，空 1 列，b 12 列在 9，空 2 列，c 8 列在 23
    const cards = [card('a', 0), card('b', 9, { w: 12 }), card('c', 23)];
    expect(colsOf(layoutAfter(cards, { moving: 'b', target: 'a', side: 'before' }))).toEqual({
      a: 13,
      b: 0,
      c: 23,
    });
    expect(colsOf(layoutAfter(cards, { moving: 'a', target: 'c', side: 'after' }))).toEqual({
      a: 23,
      b: 0,
      c: 13,
    });
  });

  test('拖的卡上边跟目标卡对齐', () => {
    const cards = [card('a', 0, { row: 2 }), card('b', 9, { row: 4 })];
    const layout = layoutAfter(cards, { moving: 'b', target: 'a', side: 'before' });
    expect(layout.b).toEqual({ col: 0, row: 2, w: 8, h: 6 });
    expect(layout.a).toEqual({ col: 9, row: 2, w: 8, h: 6 });
  });

  test('上下错开、只跟目标卡重叠几行的卡也算这一排，跟着让一格', () => {
    const cards = [card('a', 0), card('half', 9, { row: 4 }), card('moving', 18)];
    expect(colsOf(layoutAfter(cards, { moving: 'moving', target: 'a', side: 'before' }))).toEqual({
      a: 9,
      half: 18,
      moving: 0,
    });
  });

  test('跟目标卡一行都不重叠的卡不算这一排，不动', () => {
    const cards = [card('a', 0), card('moving', 9), card('far', 9, { row: 8 })];
    expect(colsOf(layoutAfter(cards, { moving: 'moving', target: 'a', side: 'before' }))).toEqual({
      a: 9,
      far: 9,
      moving: 0,
    });
  });
});

describe('拖的卡来自别的排、或者是新卡：插入点后面的往右让', () => {
  test('从第二排拖到第一排 A 的前面：A 和它后面压到的卡往右让，第二排原来的位置空着', () => {
    const cards = [card('a', 0), card('b', 8), card('x', 0, { row: 8 })];
    const layout = layoutAfter(cards, { moving: 'x', target: 'a', side: 'before' });
    expect(layout.x).toEqual({ col: 0, row: 0, w: 8, h: 6 });
    expect(colsOf(layout)).toEqual({ a: 8, b: 16, x: 0 });
  });

  test('插到 A 后面：A 不动，紧贴它的右边，后面压到的往右让', () => {
    const cards = [card('a', 0), card('b', 8), card('x', 0, { row: 8 })];
    expect(colsOf(layoutAfter(cards, { moving: 'x', target: 'a', side: 'after' }))).toEqual({
      a: 0,
      b: 16,
      x: 8,
    });
  });

  test('新卡没有原来的位置：插进去，后面的往右让', () => {
    const others = [card('a', 0), card('b', 9)];
    const fresh = cardIdSchema.parse('card_fresh');
    const result = insertIntoRow({
      others,
      dragged: { id: fresh, size: { w: 6, h: 6 } },
      targetId: cardIdSchema.parse('card_b'),
      side: 'before',
    });
    expect(result?.map((placed) => [placed.id, placed.rect.col])).toEqual([
      [fresh, 9],
      [cardIdSchema.parse('card_b'), 15],
    ]);
  });

  test('拖出来的页签是原卡最后一个、原卡在这一排：原卡空出来的位置照样补', () => {
    // 原卡 source 在 9～17 列，它的最后一个页签拖到 a 前面，变成 6 列宽的新卡
    const others = [card('a', 0), card('c', 18)];
    const fresh = cardIdSchema.parse('card_fresh');
    const result = insertIntoRow({
      others,
      dragged: { id: fresh, size: { w: 6, h: 6 }, origin: card('source', 9).rect },
      targetId: cardIdSchema.parse('card_a'),
      side: 'before',
    });
    expect(result?.map((placed) => [placed.id, placed.rect.col])).toEqual([
      [fresh, 0],
      [cardIdSchema.parse('card_a'), 7],
    ]);
  });
});

describe('边界', () => {
  test('目标卡底边靠着画布下边、拖的卡更高：往上挪到放得下', () => {
    const cards = [card('a', 0, { row: 12, h: 4 }), card('x', 20, { h: 8 })];
    const layout = layoutAfter(cards, { moving: 'x', target: 'a', side: 'before' });
    expect(layout.x?.row).toBe(GRID_ROWS - 8);
  });

  test('目标卡不在这一层：返回 undefined', () => {
    const insertion: RowInsertion = {
      others: [card('a', 0)],
      dragged: { id: cardIdSchema.parse('card_x'), size: { w: 8, h: 6 } },
      targetId: cardIdSchema.parse('card_gone'),
      side: 'before',
    };
    expect(insertIntoRow(insertion)).toBeUndefined();
  });

  test('拖的卡比这一排高：压到下面一排的卡，那张往右让开', () => {
    const cards = [
      card('a', 0),
      card('b', 9),
      card('below', 0, { row: 8 }),
      card('tall', 30, { h: 12 }),
    ];
    const layout = layoutAfter(cards, { moving: 'tall', target: 'a', side: 'before' });
    expect(layout.tall).toEqual({ col: 0, row: 0, w: 8, h: 12 });
    expect(layout.below?.col).toBeGreaterThanOrEqual(8);
  });
});

// 固定种子的伪随机数：每次跑都一样，挂了能复现
function randomFrom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return state / 2_147_483_648;
  };
}

describe('性质：插完同一层的卡都不重叠', () => {
  test('随便摆几张不重叠的卡，随便挑一张插到另一张的前后，结果都不重叠', () => {
    const random = randomFrom(7);
    for (let round = 0; round < 300; round += 1) {
      const placed: PlacedCard[] = [];
      for (let index = 0; index < 6; index += 1) {
        const rect = {
          col: Math.floor(random() * 40),
          row: Math.floor(random() * 10),
          w: 4 + Math.floor(random() * 8),
          h: 3 + Math.floor(random() * 6),
        };
        if (placed.every((other) => !rectsOverlap(rect, other.rect))) {
          placed.push({ id: cardIdSchema.parse(`card_c${String(index)}`), rect });
        }
      }
      if (placed.length < 2) {
        continue;
      }
      const moving = placed[Math.floor(random() * placed.length)];
      const target = placed.filter((each) => each !== moving)[0];
      if (moving === undefined || target === undefined) {
        continue;
      }
      const side = random() < 0.5 ? 'before' : 'after';
      const layout = Object.values(
        layoutAfter(placed, {
          moving: moving.id.replace('card_', ''),
          target: target.id.replace('card_', ''),
          side,
        }),
      );
      const overlapping = layout.some((rect, index) =>
        layout.slice(index + 1).some((other) => rectsOverlap(rect, other)),
      );
      expect(overlapping, `第 ${String(round)} 轮：${JSON.stringify(layout)}`).toBe(false);
    }
  });
});
