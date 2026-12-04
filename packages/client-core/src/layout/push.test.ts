import { MIN_CARD_SIZE } from '@openatelier/sdk';
import { describe, expect, test } from 'vitest';
import { cardIdSchema } from '../ids.ts';
import { rectsOverlap } from './grid.ts';
import { pushAside, pushLeftAside, type PlacedCard } from './push.ts';

/** 一张摆在第 `col` 列的卡；行和大小不给就用默认的 4 列 3 行。 */
function at(
  name: string,
  col: number,
  shape: { readonly row?: number; readonly w?: number; readonly h?: number } = {},
): PlacedCard {
  const rect = { col, row: shape.row ?? 0, w: shape.w ?? 4, h: shape.h ?? 3 };
  return { id: cardIdSchema.parse(`card_${name}`), rect };
}

function colsOf(result: readonly PlacedCard[]): Record<string, number> {
  return Object.fromEntries(
    result.map((placed) => [placed.id.replace('card_', ''), placed.rect.col]),
  );
}

function layoutAfter(moving: PlacedCard, others: readonly PlacedCard[]): PlacedCard[] {
  const byId = new Map(pushAside([moving], others).map((placed) => [placed.id, placed.rect]));
  return [moving, ...others].map((card) => ({ id: card.id, rect: byId.get(card.id) ?? card.rect }));
}

function hasOverlap(cards: readonly PlacedCard[]): boolean {
  return cards.some((card, index) =>
    cards.slice(index + 1).some((other) => rectsOverlap(card.rect, other.rect)),
  );
}

describe('挤占', () => {
  test('没压住谁时谁都不动，只返回被拖的那张', () => {
    const result = pushAside([at('moving', 0)], [at('a', 10), at('b', 20)]);
    expect(result).toEqual([at('moving', 0)]);
  });

  test('压住一张卡时，那张卡向右让到刚好不重叠', () => {
    const result = pushAside([at('moving', 8)], [at('a', 10)]);
    expect(colsOf(result)).toEqual({ moving: 8, a: 12 });
  });

  test('被让开的卡压住了更右边的卡，就连锁让下去', () => {
    const result = pushAside([at('moving', 8)], [at('a', 10), at('b', 14), at('c', 30)]);
    // a 让到 12，压住 14 的 b；b 让到 16；c 在 30，没被碰到
    expect(colsOf(result)).toEqual({ moving: 8, a: 12, b: 16 });
  });

  test('中间有缝隙时，让到缝隙里就停，不再往下推', () => {
    const result = pushAside([at('moving', 8)], [at('a', 10), at('b', 20)]);
    expect(colsOf(result)).toEqual({ moving: 8, a: 12 });
  });

  test('上下错开的卡不受影响', () => {
    const result = pushAside([at('moving', 8)], [at('a', 8, { row: 4 }), at('b', 10)]);
    expect(colsOf(result)).toEqual({ moving: 8, b: 12 });
  });

  test('从左往右处理：先被推的卡去推更右边的，不会来回推', () => {
    const result = pushAside([at('moving', 0, { w: 10 })], [at('b', 14), at('a', 6)]);
    // a 在 6 被压住让到 10，又压住 14 的 b，b 让到 14 之后的 14（a 右边界 14），所以 b 让到 14 不变？
    // a: 6 → 10（moving 右边界 10）；a 右边界 14 正好挨着 b，不重叠，所以 b 不动
    expect(colsOf(result)).toEqual({ moving: 0, a: 10 });
  });

  test('挤完之后整张布局都不重叠', () => {
    const others = [at('a', 10), at('b', 12, { w: 6 }), at('c', 16), at('d', 18, { row: 1 })];
    expect(hasOverlap(layoutAfter(at('moving', 9, { w: 6, h: 16 }), others))).toBe(false);
  });

  test('只向右推：被拖的卡本身的位置一点不变', () => {
    const moving = at('moving', 5, { row: 2, w: 6, h: 8 });
    const [placed] = pushAside([moving], [at('a', 6), at('b', 7, { row: 10 })]);
    expect(placed).toEqual(moving);
  });

  test('随机摆一批卡反复挤，布局始终不重叠', () => {
    let seed = 2026;
    const nextInt = (limit: number): number => {
      seed = (seed * 48_271) % 2_147_483_647;
      return seed % limit;
    };
    let cards = Array.from({ length: 8 }, (_, index) =>
      at(`c${index}`, index * 5, { row: nextInt(12), h: 4 }),
    );
    for (let step = 0; step < 200; step += 1) {
      const target = cards[nextInt(cards.length)];
      if (target === undefined) {
        continue;
      }
      const moving = {
        id: target.id,
        rect: { ...target.rect, col: nextInt(30), row: nextInt(12) },
      };
      cards = layoutAfter(
        moving,
        cards.filter((card) => card.id !== target.id),
      );
      expect(hasOverlap(cards)).toBe(false);
      expect(cards.every((card) => card.rect.col >= 0 && card.rect.row >= 0)).toBe(true);
    }
  });
});

function sizesOf(result: readonly PlacedCard[]): Record<string, string> {
  return Object.fromEntries(
    result.map((placed) => [
      placed.id.replace('card_', ''),
      `${placed.rect.col}..${placed.rect.col + placed.rect.w}`,
    ]),
  );
}

function leftLayoutAfter(moving: PlacedCard, others: readonly PlacedCard[]): PlacedCard[] {
  const pushed = pushLeftAside(moving, others);
  if (pushed === undefined) {
    throw new Error('这一步本该放得下');
  }
  const byId = new Map(pushed.map((placed) => [placed.id, placed.rect]));
  return [moving, ...others].map((card) => ({ id: card.id, rect: byId.get(card.id) ?? card.rect }));
}

describe('向左挤', () => {
  test('左边有空地时，挡路的卡整张往左让，宽度不变', () => {
    const result = pushLeftAside(at('moving', 6, { w: 10 }), [at('a', 10)]);
    expect(sizesOf(result ?? [])).toEqual({ moving: '6..16', a: '2..6' });
  });

  test('被顶的卡又压住更左边的卡，就连锁顶下去', () => {
    const result = pushLeftAside(at('moving', 8, { w: 8 }), [at('a', 8), at('b', 4)]);
    expect(sizesOf(result ?? [])).toEqual({ moving: '8..16', a: '4..8', b: '0..4' });
  });

  test('上下错开的卡不受影响', () => {
    const result = pushLeftAside(at('moving', 0, { w: 10 }), [at('a', 4, { row: 5 })]);
    expect(result?.map((placed) => placed.id)).toEqual([at('moving', 0).id]);
  });

  test('顶到第 0 列放不下时，从近到远逐张缩小宽度', () => {
    const result = pushLeftAside(at('moving', 8, { w: 20 }), [
      at('a', 8, { w: 8 }),
      at('b', 0, { w: 8 }),
    ]);
    expect(sizesOf(result ?? [])).toEqual({ moving: '8..28', a: '4..8', b: '0..4' });
  });

  test('近的那张先缩，够了就不动远的那张（没动的卡不在结果里）', () => {
    const result = pushLeftAside(at('moving', 10, { w: 10 }), [
      at('a', 8, { w: 8 }),
      at('b', 0, { w: 6 }),
    ]);
    expect(sizesOf(result ?? [])).toEqual({ moving: '10..20', a: '6..10' });
  });

  test('只缩挡路的那一串：右边的卡、错开行的卡离得再近也不缩', () => {
    const result = pushLeftAside(at('moving', 8, { w: 20 }), [
      at('right', 30, { w: 8 }),
      at('apart', 6, { w: 8, row: 10 }),
      at('a', 8, { w: 8 }),
      at('b', 0, { w: 8 }),
    ]);
    expect(sizesOf(result ?? [])).toEqual({ moving: '8..28', a: '4..8', b: '0..4' });
  });

  test('全缩到最小还放不下时放不下，返回 undefined', () => {
    expect(
      pushLeftAside(at('moving', 7, { w: 10 }), [at('a', 8, { w: 8 }), at('b', 0, { w: 8 })]),
    ).toBeUndefined();
  });

  test('挤完之后整张布局都不重叠，而且都在画布里、不小于最小宽度', () => {
    const layout = leftLayoutAfter(at('moving', 9, { w: 12 }), [
      at('a', 9, { w: 7 }),
      at('b', 2, { w: 7 }),
      at('c', 16, { w: 5, row: 4 }),
    ]);
    expect(hasOverlap(layout)).toBe(false);
    expect(layout.every((card) => card.rect.col >= 0 && card.rect.w >= MIN_CARD_SIZE.w)).toBe(true);
  });
});
