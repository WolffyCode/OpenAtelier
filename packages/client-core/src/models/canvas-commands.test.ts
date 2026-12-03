import { GRID_ROWS, type CardId, type TabId } from '@openatelier/sdk';
import { describe, expect, test } from 'vitest';
import { cardIdSchema, tabIdSchema } from '../ids.ts';
import { PIN_MAX_COLS, VISIBLE_COLS, type GridRect } from '../layout/grid.ts';
import {
  activateTab,
  addTab,
  closeCard,
  closeTab,
  createCard,
  fillLoneScrollCard,
  maximizeCard,
  mergeCards,
  moveCard,
  moveTab,
  resizeCard,
  setCardPinned,
} from './canvas-commands.ts';
import {
  requireCard,
  requireTab,
  zoneColumnCount,
  type CanvasState,
  type CardState,
} from './canvas-state.ts';

const NOTE = { component: 'openatelier.test/note', params: {} };

interface CardSpec {
  readonly name: string;
  readonly rect: GridRect;
  /** 页签的名字，默认只有一个和卡同名的页签。 */
  readonly tabs?: readonly string[];
  /** 当前页签的名字，默认第一个。 */
  readonly active?: string;
  readonly isPinned?: boolean;
}

function cardId(name: string): CardId {
  return cardIdSchema.parse(`card_${name}`);
}

function tabId(name: string): TabId {
  return tabIdSchema.parse(`tab_${name}`);
}

function card(spec: CardSpec): CardState {
  const tabNames = spec.tabs ?? [spec.name];
  return {
    id: cardId(spec.name),
    rect: spec.rect,
    isPinned: spec.isPinned ?? false,
    tabs: tabNames.map((name) => ({ id: tabId(name), ...NOTE })),
    activeTabId: tabId(spec.active ?? tabNames[0] ?? spec.name),
  };
}

function canvas(
  cards: readonly CardState[],
  options: { readonly scrollCol?: number; readonly maximized?: string } = {},
): CanvasState {
  const maximizedCardId = options.maximized === undefined ? null : cardId(options.maximized);
  return { scrollCol: options.scrollCol ?? 0, cards, maximizedCardId };
}

function rectOf(state: CanvasState, name: string): GridRect {
  return requireCard(state, cardId(name)).rect;
}

function tabNamesOf(state: CanvasState, name: string): string[] {
  return requireCard(state, cardId(name)).tabs.map((tab) => tab.id.replace('tab_', ''));
}

function activeTabOf(state: CanvasState, name: string): TabId {
  return requireCard(state, cardId(name)).activeTabId;
}

function cardNamesOf(state: CanvasState): string[] {
  return state.cards.map((each) => each.id.replace('card_', ''));
}

/** 卡片左边在屏幕上是第几列：固定的卡按固定区算，其余按滚动画布的左边加上固定区的宽度算。 */
function screenColOf(state: CanvasState, name: string): number {
  const target = requireCard(state, cardId(name));
  if (target.isPinned) {
    return target.rect.col;
  }
  return zoneColumnCount(state.cards) + target.rect.col - state.scrollCol;
}

describe('fillLoneScrollCard', () => {
  test('只剩一张没固定的卡时，它铺满当前这一屏', () => {
    const state = canvas([card({ name: 'a', rect: { col: 3, row: 2, w: 6, h: 4 } })], {
      scrollCol: 10,
    });
    expect(rectOf(fillLoneScrollCard(state), 'a')).toEqual({
      col: 10,
      row: 0,
      w: VISIBLE_COLS,
      h: GRID_ROWS,
    });
  });

  test('有固定区时，铺满的宽度是一屏减去固定区，固定的卡不动', () => {
    const state = canvas([
      card({ name: 'pinned', rect: { col: 0, row: 0, w: 8, h: 16 }, isPinned: true }),
      card({ name: 'a', rect: { col: 3, row: 2, w: 6, h: 4 } }),
    ]);
    const next = fillLoneScrollCard(state);
    expect(rectOf(next, 'a')).toEqual({ col: 0, row: 0, w: VISIBLE_COLS - 8, h: GRID_ROWS });
    expect(rectOf(next, 'pinned')).toEqual({ col: 0, row: 0, w: 8, h: 16 });
  });

  test('没固定的卡有两张或一张都没有时，原样返回', () => {
    const twoCards = canvas([
      card({ name: 'a', rect: { col: 0, row: 0, w: 6, h: 4 } }),
      card({ name: 'b', rect: { col: 10, row: 0, w: 6, h: 4 } }),
    ]);
    const onlyPinned = canvas([
      card({ name: 'p', rect: { col: 0, row: 0, w: 6, h: 4 }, isPinned: true }),
    ]);
    expect(fillLoneScrollCard(twoCards)).toBe(twoCards);
    expect(fillLoneScrollCard(onlyPinned)).toBe(onlyPinned);
    expect(fillLoneScrollCard(canvas([]))).toEqual(canvas([]));
  });
});

describe('createCard', () => {
  test('空画布上新建时，卡铺满当前这一屏，里面只有新页签且是当前页签，滚动位置记成 viewCol', () => {
    const { state, output } = createCard(canvas([]), {
      tab: NOTE,
      size: { w: 8, h: 6 },
      viewCol: 5,
    });
    expect(output.cardId.startsWith('card_')).toBe(true);
    expect(output.tabId.startsWith('tab_')).toBe(true);
    expect(state.scrollCol).toBe(5);
    expect(state.cards).toEqual([
      {
        id: output.cardId,
        rect: { col: 5, row: 0, w: VISIBLE_COLS, h: GRID_ROWS },
        isPinned: false,
        tabs: [{ id: output.tabId, ...NOTE }],
        activeTabId: output.tabId,
      },
    ]);
  });

  test('已有卡、给了右键那一格时，盖住那一格按想要的大小放，不铺满，别的卡不动', () => {
    const before = canvas([card({ name: 'a', rect: { col: 0, row: 0, w: 8, h: 16 } })], {
      maximized: 'a',
    });
    const { state, output } = createCard(before, {
      tab: NOTE,
      size: { w: 8, h: 6 },
      at: { col: 10, row: 2 },
      viewCol: 0,
    });
    expect(requireCard(state, output.cardId).rect).toEqual({ col: 10, row: 2, w: 8, h: 6 });
    expect(state.cards[0]).toBe(before.cards[0]);
    expect(state.maximizedCardId).toBe(cardId('a'));
  });

  test('没给右键那一格时，在当前这一屏里找最大的空位', () => {
    const before = canvas([card({ name: 'a', rect: { col: 0, row: 0, w: 8, h: 16 } })]);
    const { state, output } = createCard(before, {
      tab: NOTE,
      size: { w: 8, h: 6 },
      viewCol: 0,
    });
    expect(requireCard(state, output.cardId).rect).toEqual({ col: 8, row: 0, w: 8, h: 6 });
  });

  test('当前这一屏没有空位时，接在最右边那张卡后面', () => {
    const before = canvas([
      card({ name: 'a', rect: { col: 0, row: 0, w: 32, h: 16 } }),
      card({ name: 'b', rect: { col: 40, row: 0, w: 6, h: 6 } }),
    ]);
    const { state, output } = createCard(before, {
      tab: NOTE,
      size: { w: 8, h: 6 },
      viewCol: 0,
    });
    expect(requireCard(state, output.cardId).rect).toEqual({ col: 46, row: 0, w: 8, h: 6 });
  });

  test('有固定区时，这一屏按一屏减去固定区算，固定的卡不挡滚动画布', () => {
    const pinned = card({ name: 'p', rect: { col: 0, row: 0, w: 8, h: 16 }, isPinned: true });
    const scroll = card({ name: 'a', rect: { col: 30, row: 0, w: 4, h: 3 } });
    const nearRightEdge = createCard(canvas([pinned, scroll]), {
      tab: NOTE,
      size: { w: 8, h: 6 },
      at: { col: 22, row: 0 },
      viewCol: 0,
    });
    expect(requireCard(nearRightEdge.state, nearRightEdge.output.cardId).rect).toEqual({
      col: 16,
      row: 0,
      w: 8,
      h: 6,
    });
    const underPinned = createCard(canvas([pinned, scroll]), {
      tab: NOTE,
      size: { w: 8, h: 6 },
      at: { col: 0, row: 0 },
      viewCol: 0,
    });
    expect(requireCard(underPinned.state, underPinned.output.cardId).rect).toEqual({
      col: 0,
      row: 0,
      w: 8,
      h: 6,
    });
  });

  test('每次新建的卡和页签 id 都不一样', () => {
    const first = createCard(canvas([]), { tab: NOTE, size: { w: 4, h: 3 }, viewCol: 0 });
    const second = createCard(first.state, { tab: NOTE, size: { w: 4, h: 3 }, viewCol: 0 });
    expect(second.output.cardId).not.toBe(first.output.cardId);
    expect(second.output.tabId).not.toBe(first.output.tabId);
    expect(second.state.cards).toHaveLength(2);
  });
});

describe('moveCard', () => {
  const left = card({ name: 'a', rect: { col: 0, row: 0, w: 8, h: 6 } });
  const right = card({ name: 'b', rect: { col: 10, row: 0, w: 8, h: 6 } });

  test('挪到空处时只改这张卡的位置，别的卡还是原来那个对象', () => {
    const before = canvas([left, right]);
    const next = moveCard(before, cardId('a'), { col: 0, row: 8, w: 8, h: 6 });
    expect(rectOf(next, 'a')).toEqual({ col: 0, row: 8, w: 8, h: 6 });
    expect(next.cards[1]).toBe(right);
  });

  test('画布上只有这一张卡时，挪完保持原来的大小，不铺满', () => {
    const next = moveCard(canvas([left]), cardId('a'), { col: 4, row: 4, w: 8, h: 6 });
    expect(rectOf(next, 'a')).toEqual({ col: 4, row: 4, w: 8, h: 6 });
  });

  test('落点跟别的卡重叠、越出画布上下边或左边、小于最小尺寸时报错，状态不动', () => {
    const before = canvas([left, right]);
    const badRects = [
      { col: 6, row: 0, w: 8, h: 6 },
      { col: 0, row: 12, w: 8, h: 6 },
      { col: -1, row: 8, w: 8, h: 6 },
      { col: 0, row: 8, w: 3, h: 6 },
    ];
    for (const badRect of badRects) {
      expect(() => moveCard(before, cardId('a'), badRect)).toThrow('这里放不下');
    }
    expect(rectOf(before, 'a')).toEqual({ col: 0, row: 0, w: 8, h: 6 });
  });

  test('紧贴着别的卡（只碰到边）可以放', () => {
    const next = moveCard(canvas([left, right]), cardId('a'), { col: 2, row: 0, w: 8, h: 6 });
    expect(rectOf(next, 'a')).toEqual({ col: 2, row: 0, w: 8, h: 6 });
  });

  test('固定区和滚动画布分开算：滚动画布的卡可以放在跟固定的卡同样的坐标上', () => {
    const pinned = card({ name: 'p', rect: { col: 0, row: 0, w: 8, h: 6 }, isPinned: true });
    const next = moveCard(canvas([pinned, right]), cardId('b'), { col: 0, row: 0, w: 8, h: 6 });
    expect(rectOf(next, 'b')).toEqual({ col: 0, row: 0, w: 8, h: 6 });
  });

  test('固定的卡不能拖动', () => {
    const pinned = card({ name: 'p', rect: { col: 0, row: 0, w: 8, h: 6 }, isPinned: true });
    expect(() => moveCard(canvas([pinned]), cardId('p'), { col: 0, row: 8, w: 8, h: 6 })).toThrow(
      '固定的卡不能拖动，先取消固定',
    );
  });

  test('卡不存在时报错', () => {
    expect(() =>
      moveCard(canvas([left]), cardId('missing'), { col: 0, row: 8, w: 8, h: 6 }),
    ).toThrow('画布上没有卡片 card_missing');
  });
});

describe('resizeCard', () => {
  const left = card({ name: 'a', rect: { col: 0, row: 0, w: 8, h: 6 } });
  const right = card({ name: 'b', rect: { col: 10, row: 0, w: 8, h: 6 } });

  test('缩放到紧贴邻居时可以，别的卡不动', () => {
    const next = resizeCard(canvas([left, right]), cardId('a'), { col: 0, row: 0, w: 10, h: 8 });
    expect(rectOf(next, 'a')).toEqual({ col: 0, row: 0, w: 10, h: 8 });
    expect(next.cards[1]).toBe(right);
  });

  test('伸进邻居、小于最小尺寸、越出画布底边时报错', () => {
    const before = canvas([left, right]);
    expect(() => resizeCard(before, cardId('a'), { col: 0, row: 0, w: 11, h: 6 })).toThrow(
      '这里放不下',
    );
    expect(() => resizeCard(before, cardId('a'), { col: 0, row: 0, w: 8, h: 2 })).toThrow(
      '这里放不下',
    );
    expect(() => resizeCard(before, cardId('a'), { col: 0, row: 0, w: 8, h: 17 })).toThrow(
      '这里放不下',
    );
  });

  test('滚动画布的卡往右没有上限', () => {
    const next = resizeCard(canvas([left, right]), cardId('b'), { col: 10, row: 0, w: 100, h: 6 });
    expect(rectOf(next, 'b')).toEqual({ col: 10, row: 0, w: 100, h: 6 });
  });

  test('固定的卡右边最远到固定区的最大列数，超出就报错', () => {
    const pinned = card({ name: 'p', rect: { col: 0, row: 0, w: 8, h: 6 }, isPinned: true });
    const before = canvas([pinned]);
    expect(
      rectOf(resizeCard(before, cardId('p'), { col: 0, row: 0, w: PIN_MAX_COLS, h: 6 }), 'p'),
    ).toEqual({ col: 0, row: 0, w: PIN_MAX_COLS, h: 6 });
    expect(() =>
      resizeCard(before, cardId('p'), { col: 0, row: 0, w: PIN_MAX_COLS + 1, h: 6 }),
    ).toThrow('这里放不下');
    expect(() =>
      resizeCard(before, cardId('p'), { col: PIN_MAX_COLS - 3, row: 0, w: 4, h: 6 }),
    ).toThrow('这里放不下');
  });

  test('固定的卡只跟固定的卡比重叠，不管滚动画布的卡', () => {
    const pinned = card({ name: 'p', rect: { col: 0, row: 0, w: 8, h: 6 }, isPinned: true });
    const otherPinned = card({ name: 'q', rect: { col: 0, row: 6, w: 8, h: 6 }, isPinned: true });
    const before = canvas([pinned, otherPinned, left]);
    expect(rectOf(resizeCard(before, cardId('p'), { col: 0, row: 0, w: 12, h: 6 }), 'p')).toEqual({
      col: 0,
      row: 0,
      w: 12,
      h: 6,
    });
    expect(() => resizeCard(before, cardId('p'), { col: 0, row: 0, w: 8, h: 7 })).toThrow(
      '这里放不下',
    );
  });

  test('唯一那张卡缩小后保持缩小，不被重新撑满', () => {
    const filled = card({ name: 'a', rect: { col: 0, row: 0, w: VISIBLE_COLS, h: GRID_ROWS } });
    const next = resizeCard(canvas([filled]), cardId('a'), { col: 0, row: 0, w: 10, h: 8 });
    expect(rectOf(next, 'a')).toEqual({ col: 0, row: 0, w: 10, h: 8 });
  });

  test('卡不存在时报错', () => {
    expect(() =>
      resizeCard(canvas([left]), cardId('missing'), { col: 0, row: 0, w: 8, h: 6 }),
    ).toThrow('画布上没有卡片 card_missing');
  });
});

describe('closeCard', () => {
  test('关掉一张卡连同它的页签；还剩两张没固定的卡时，它们位置不变', () => {
    const before = canvas([
      card({ name: 'a', rect: { col: 0, row: 0, w: 8, h: 6 }, tabs: ['a1', 'a2'] }),
      card({ name: 'b', rect: { col: 10, row: 0, w: 8, h: 6 } }),
      card({ name: 'c', rect: { col: 20, row: 0, w: 8, h: 6 } }),
    ]);
    const next = closeCard(before, { cardId: cardId('a'), viewCol: 0 });
    expect(cardNamesOf(next)).toEqual(['b', 'c']);
    expect(next.cards).toEqual(before.cards.slice(1));
    expect(() => requireTab(next, tabId('a1'))).toThrow('画布上没有页签 tab_a1');
  });

  test('刚滚完还没记进模型时，关卡片按视口此刻看到的那一列铺满，并把滚动位置补上', () => {
    const before = canvas(
      [
        card({ name: 'a', rect: { col: 0, row: 0, w: 8, h: 6 } }),
        card({ name: 'b', rect: { col: 20, row: 0, w: 8, h: 6 } }),
      ],
      { scrollCol: 0 },
    );
    const next = closeCard(before, { cardId: cardId('a'), viewCol: 20 });
    expect(rectOf(next, 'b')).toEqual({ col: 20, row: 0, w: VISIBLE_COLS, h: GRID_ROWS });
    expect(next.scrollCol).toBe(20);
  });

  test('关完只剩一张没固定的卡时，它铺满视口此刻看到的这一屏', () => {
    const before = canvas(
      [
        card({ name: 'a', rect: { col: 0, row: 0, w: 8, h: 6 } }),
        card({ name: 'b', rect: { col: 20, row: 0, w: 8, h: 6 } }),
      ],
      { scrollCol: 10 },
    );
    expect(rectOf(closeCard(before, { cardId: cardId('a'), viewCol: 10 }), 'b')).toEqual({
      col: 10,
      row: 0,
      w: VISIBLE_COLS,
      h: GRID_ROWS,
    });
  });

  test('关掉固定的卡后只剩一张没固定的卡时，按变窄后的固定区铺满', () => {
    const before = canvas([
      card({ name: 'p', rect: { col: 0, row: 0, w: 10, h: 8 }, isPinned: true }),
      card({ name: 'q', rect: { col: 0, row: 8, w: 6, h: 8 }, isPinned: true }),
      card({ name: 'a', rect: { col: 3, row: 0, w: 8, h: 6 } }),
    ]);
    const next = closeCard(before, { cardId: cardId('p'), viewCol: 0 });
    expect(rectOf(next, 'a')).toEqual({ col: 0, row: 0, w: VISIBLE_COLS - 6, h: GRID_ROWS });
    expect(rectOf(next, 'q')).toEqual({ col: 0, row: 8, w: 6, h: 8 });
  });

  test('关掉的是放大的卡时清掉放大；关别的卡时放大不变', () => {
    const cards = [
      card({ name: 'a', rect: { col: 0, row: 0, w: 8, h: 6 } }),
      card({ name: 'b', rect: { col: 10, row: 0, w: 8, h: 6 } }),
    ];
    expect(
      closeCard(canvas(cards, { maximized: 'a' }), { cardId: cardId('a'), viewCol: 0 })
        .maximizedCardId,
    ).toBeNull();
    expect(
      closeCard(canvas(cards, { maximized: 'b' }), { cardId: cardId('a'), viewCol: 0 })
        .maximizedCardId,
    ).toBe(cardId('b'));
  });

  test('卡不存在时报错', () => {
    expect(() => closeCard(canvas([]), { cardId: cardId('missing'), viewCol: 0 })).toThrow(
      '画布上没有卡片 card_missing',
    );
  });
});

describe('setCardPinned 固定', () => {
  test('固定：卡挪进固定区第 0 列，保留行和高；滚动位置加上固定区变宽的列数，其他卡在屏幕上不动', () => {
    const before = canvas(
      [
        card({ name: 'a', rect: { col: 4, row: 2, w: 8, h: 6 } }),
        card({ name: 'b', rect: { col: 14, row: 0, w: 8, h: 6 } }),
        card({ name: 'c', rect: { col: 24, row: 8, w: 6, h: 6 } }),
      ],
      { scrollCol: 2 },
    );
    const { state, output } = setCardPinned(before, {
      cardId: cardId('a'),
      isPinned: true,
      viewCol: 2,
    });
    expect(output).toBe('pinned');
    expect(requireCard(state, cardId('a'))).toMatchObject({
      isPinned: true,
      rect: { col: 0, row: 2, w: 8, h: 6 },
    });
    expect(state.scrollCol).toBe(10);
    expect(screenColOf(state, 'b')).toBe(screenColOf(before, 'b'));
    expect(screenColOf(state, 'c')).toBe(screenColOf(before, 'c'));
    expect(rectOf(state, 'b')).toEqual({ col: 14, row: 0, w: 8, h: 6 });
  });

  test('滚动位置按 viewCol 算，不按状态里记的旧滚动位置', () => {
    const before = canvas(
      [
        card({ name: 'a', rect: { col: 4, row: 2, w: 8, h: 6 } }),
        card({ name: 'b', rect: { col: 14, row: 0, w: 8, h: 6 } }),
      ],
      { scrollCol: 0 },
    );
    const { state } = setCardPinned(before, { cardId: cardId('a'), isPinned: true, viewCol: 6 });
    expect(state.scrollCol).toBe(14);
  });

  test('固定区里已有卡时，从左往右找第一个放得下的列；固定区只按变宽的部分挪滚动位置', () => {
    const before = canvas(
      [
        card({ name: 'p', rect: { col: 0, row: 0, w: 6, h: 16 }, isPinned: true }),
        card({ name: 'a', rect: { col: 12, row: 0, w: 8, h: 6 } }),
        card({ name: 'b', rect: { col: 30, row: 0, w: 8, h: 6 } }),
      ],
      { scrollCol: 4 },
    );
    const { state } = setCardPinned(before, { cardId: cardId('a'), isPinned: true, viewCol: 4 });
    expect(rectOf(state, 'a')).toEqual({ col: 6, row: 0, w: 8, h: 6 });
    expect(state.scrollCol).toBe(4 + 8);
    expect(screenColOf(state, 'b')).toBe(screenColOf(before, 'b'));
  });

  test('越靠右能用的宽度越窄：卡收窄到固定区剩下的宽度，但不窄于最小宽度', () => {
    const before = canvas([
      card({ name: 'p', rect: { col: 0, row: 0, w: 20, h: 16 }, isPinned: true }),
      card({ name: 'a', rect: { col: 30, row: 3, w: 8, h: 6 } }),
    ]);
    const { state, output } = setCardPinned(before, {
      cardId: cardId('a'),
      isPinned: true,
      viewCol: 0,
    });
    expect(output).toBe('pinned');
    expect(rectOf(state, 'a')).toEqual({ col: 20, row: 3, w: PIN_MAX_COLS - 20, h: 6 });
  });

  test('比固定区还宽的卡，固定后收窄到固定区最多的列数', () => {
    const before = canvas([card({ name: 'a', rect: { col: 0, row: 0, w: 30, h: 6 } })]);
    const { state } = setCardPinned(before, { cardId: cardId('a'), isPinned: true, viewCol: 0 });
    expect(rectOf(state, 'a')).toEqual({ col: 0, row: 0, w: PIN_MAX_COLS, h: 6 });
    expect(state.scrollCol).toBe(PIN_MAX_COLS);
  });

  test('固定区放不下时返回 zone-full，状态原封不动，放大也保留', () => {
    const before = canvas(
      [
        card({ name: 'p', rect: { col: 0, row: 0, w: 21, h: 16 }, isPinned: true }),
        card({ name: 'a', rect: { col: 30, row: 0, w: 8, h: 6 } }),
      ],
      { scrollCol: 3, maximized: 'a' },
    );
    const { state, output } = setCardPinned(before, {
      cardId: cardId('a'),
      isPinned: true,
      viewCol: 3,
    });
    expect(output).toBe('zone-full');
    expect(state).toBe(before);
  });

  test('固定成功时清掉放大', () => {
    const before = canvas([card({ name: 'a', rect: { col: 0, row: 0, w: 8, h: 6 } })], {
      maximized: 'a',
    });
    const { state } = setCardPinned(before, { cardId: cardId('a'), isPinned: true, viewCol: 0 });
    expect(state.maximizedCardId).toBeNull();
  });

  test('固定后滚动画布只剩一张卡时，它不铺满', () => {
    const before = canvas([
      card({ name: 'a', rect: { col: 0, row: 0, w: 8, h: 6 } }),
      card({ name: 'b', rect: { col: 10, row: 0, w: 8, h: 6 } }),
    ]);
    const { state } = setCardPinned(before, { cardId: cardId('a'), isPinned: true, viewCol: 0 });
    expect(rectOf(state, 'b')).toEqual({ col: 10, row: 0, w: 8, h: 6 });
  });

  test('已经是要的状态时原样返回，放大也不清', () => {
    const before = canvas(
      [
        card({ name: 'p', rect: { col: 0, row: 0, w: 8, h: 6 }, isPinned: true }),
        card({ name: 'a', rect: { col: 0, row: 0, w: 8, h: 6 } }),
      ],
      { maximized: 'a' },
    );
    const pinAgain = setCardPinned(before, { cardId: cardId('p'), isPinned: true, viewCol: 0 });
    const unpinAgain = setCardPinned(before, { cardId: cardId('a'), isPinned: false, viewCol: 0 });
    expect(pinAgain).toEqual({ state: before, output: 'pinned' });
    expect(pinAgain.state).toBe(before);
    expect(unpinAgain).toEqual({ state: before, output: 'unpinned' });
    expect(unpinAgain.state).toBe(before);
  });

  test('卡不存在时报错', () => {
    expect(() =>
      setCardPinned(canvas([]), { cardId: cardId('missing'), isPinned: true, viewCol: 0 }),
    ).toThrow('画布上没有卡片 card_missing');
  });
});

describe('setCardPinned 取消固定', () => {
  test('取消固定：卡回到它此刻在屏幕上的位置，滚动位置减去固定区变窄的列数，其他卡在屏幕上不动', () => {
    const before = canvas(
      [
        card({ name: 'p', rect: { col: 2, row: 1, w: 8, h: 6 }, isPinned: true }),
        card({ name: 'b', rect: { col: 20, row: 0, w: 6, h: 6 } }),
        card({ name: 'c', rect: { col: 30, row: 8, w: 6, h: 6 } }),
      ],
      { scrollCol: 15, maximized: 'p' },
    );
    const { state, output } = setCardPinned(before, {
      cardId: cardId('p'),
      isPinned: false,
      viewCol: 15,
    });
    expect(output).toBe('unpinned');
    expect(state.scrollCol).toBe(5);
    expect(requireCard(state, cardId('p'))).toMatchObject({
      isPinned: false,
      rect: { col: 7, row: 1, w: 8, h: 6 },
    });
    expect(screenColOf(state, 'p')).toBe(screenColOf(before, 'p'));
    expect(screenColOf(state, 'b')).toBe(screenColOf(before, 'b'));
    expect(screenColOf(state, 'c')).toBe(screenColOf(before, 'c'));
    expect(state.maximizedCardId).toBeNull();
  });

  test('固定区宽度没变（还有更宽的固定卡）时，滚动位置不动', () => {
    const before = canvas(
      [
        card({ name: 'p', rect: { col: 0, row: 0, w: 8, h: 6 }, isPinned: true }),
        card({ name: 'q', rect: { col: 0, row: 8, w: 12, h: 8 }, isPinned: true }),
        card({ name: 'b', rect: { col: 30, row: 0, w: 6, h: 6 } }),
      ],
      { scrollCol: 20 },
    );
    const { state } = setCardPinned(before, { cardId: cardId('p'), isPinned: false, viewCol: 20 });
    expect(state.scrollCol).toBe(20);
    expect(rectOf(state, 'p')).toEqual({ col: 20, row: 0, w: 8, h: 6 });
  });

  test('滚动位置减完小于 0 时停在 0', () => {
    const before = canvas(
      [
        card({ name: 'p', rect: { col: 2, row: 1, w: 8, h: 6 }, isPinned: true }),
        card({ name: 'b', rect: { col: 20, row: 0, w: 6, h: 6 } }),
      ],
      { scrollCol: 4 },
    );
    const { state } = setCardPinned(before, { cardId: cardId('p'), isPinned: false, viewCol: 4 });
    expect(state.scrollCol).toBe(0);
    expect(rectOf(state, 'p')).toEqual({ col: 2, row: 1, w: 8, h: 6 });
  });

  test('屏幕上原来的位置被占时，找 2 格以内的空位', () => {
    const before = canvas(
      [
        card({ name: 'p', rect: { col: 2, row: 0, w: 8, h: 6 }, isPinned: true }),
        card({ name: 'b', rect: { col: 9, row: 0, w: 6, h: 3 } }),
      ],
      { scrollCol: 10 },
    );
    const { state } = setCardPinned(before, { cardId: cardId('p'), isPinned: false, viewCol: 10 });
    expect(state.scrollCol).toBe(0);
    expect(rectOf(state, 'p')).toEqual({ col: 1, row: 0, w: 8, h: 6 });
  });

  test('2 格以内也没有空位时，按新建卡片的规则放', () => {
    const before = canvas(
      [
        card({ name: 'p', rect: { col: 0, row: 0, w: 8, h: 16 }, isPinned: true }),
        card({ name: 'b', rect: { col: 0, row: 0, w: 32, h: 16 } }),
      ],
      { scrollCol: 8 },
    );
    const { state } = setCardPinned(before, { cardId: cardId('p'), isPinned: false, viewCol: 8 });
    expect(state.scrollCol).toBe(0);
    expect(rectOf(state, 'p')).toEqual({ col: 32, row: 0, w: 8, h: 16 });
    expect(rectOf(state, 'b')).toEqual({ col: 0, row: 0, w: 32, h: 16 });
  });

  test('取消固定后它是唯一一张没固定的卡时，按剩下的固定区铺满', () => {
    const before = canvas(
      [
        card({ name: 'p', rect: { col: 3, row: 0, w: 8, h: 6 }, isPinned: true }),
        card({ name: 'q', rect: { col: 0, row: 8, w: 10, h: 8 }, isPinned: true }),
      ],
      { scrollCol: 5 },
    );
    const { state } = setCardPinned(before, { cardId: cardId('p'), isPinned: false, viewCol: 5 });
    expect(state.scrollCol).toBe(4);
    expect(rectOf(state, 'p')).toEqual({ col: 4, row: 0, w: VISIBLE_COLS - 10, h: GRID_ROWS });
  });
});

describe('maximizeCard', () => {
  const cards = [
    card({ name: 'a', rect: { col: 0, row: 0, w: 8, h: 6 } }),
    card({ name: 'b', rect: { col: 10, row: 0, w: 8, h: 6 } }),
  ];

  test('放大一张卡；再放大另一张时换成那张；传 null 还原；都不改卡的位置', () => {
    const first = maximizeCard(canvas(cards), cardId('a'));
    expect(first.maximizedCardId).toBe(cardId('a'));
    const second = maximizeCard(first, cardId('b'));
    expect(second.maximizedCardId).toBe(cardId('b'));
    const restored = maximizeCard(second, null);
    expect(restored.maximizedCardId).toBeNull();
    expect(restored.cards).toBe(cards);
  });

  test('放大不存在的卡时报错', () => {
    expect(() => maximizeCard(canvas(cards), cardId('missing'))).toThrow(
      '画布上没有卡片 card_missing',
    );
  });
});

describe('mergeCards', () => {
  const source = card({
    name: 'a',
    rect: { col: 0, row: 0, w: 8, h: 6 },
    tabs: ['a1', 'a2'],
    active: 'a2',
  });
  const target = card({ name: 'b', rect: { col: 10, row: 0, w: 8, h: 6 }, tabs: ['b1', 'b2'] });
  const bystander = card({ name: 'c', rect: { col: 20, row: 0, w: 8, h: 6 } });

  test('页签按顺序接在目标卡后面，当前页签换成被拖的卡原来的当前页签，被拖的卡消失', () => {
    const next = mergeCards(canvas([source, target, bystander]), {
      sourceCardId: cardId('a'),
      targetCardId: cardId('b'),
      viewCol: 0,
    });
    expect(cardNamesOf(next)).toEqual(['b', 'c']);
    expect(tabNamesOf(next, 'b')).toEqual(['b1', 'b2', 'a1', 'a2']);
    expect(activeTabOf(next, 'b')).toBe(tabId('a2'));
    expect(rectOf(next, 'b')).toEqual({ col: 10, row: 0, w: 8, h: 6 });
    expect(next.cards[1]).toBe(bystander);
  });

  test('合并后只剩一张没固定的卡时，它铺满视口此刻看到的这一屏', () => {
    const next = mergeCards(canvas([source, target], { scrollCol: 3 }), {
      sourceCardId: cardId('a'),
      targetCardId: cardId('b'),
      viewCol: 3,
    });
    expect(rectOf(next, 'b')).toEqual({ col: 3, row: 0, w: VISIBLE_COLS, h: GRID_ROWS });
  });

  test('被并掉的是放大的卡时清掉放大；目标卡是放大的卡时保留', () => {
    const cards = [source, target, bystander];
    const sourceMaximized = canvas(cards, { maximized: 'a' });
    const targetMaximized = canvas(cards, { maximized: 'b' });
    expect(
      mergeCards(sourceMaximized, {
        sourceCardId: cardId('a'),
        targetCardId: cardId('b'),
        viewCol: 0,
      }).maximizedCardId,
    ).toBeNull();
    expect(
      mergeCards(targetMaximized, {
        sourceCardId: cardId('a'),
        targetCardId: cardId('b'),
        viewCol: 0,
      }).maximizedCardId,
    ).toBe(cardId('b'));
  });

  test('固定的卡并进滚动画布的卡时，按变窄后的固定区铺满', () => {
    const pinned = card({ name: 'p', rect: { col: 0, row: 0, w: 8, h: 6 }, isPinned: true });
    const next = mergeCards(canvas([pinned, target]), {
      sourceCardId: cardId('p'),
      targetCardId: cardId('b'),
      viewCol: 0,
    });
    expect(rectOf(next, 'b')).toEqual({ col: 0, row: 0, w: VISIBLE_COLS, h: GRID_ROWS });
    expect(tabNamesOf(next, 'b')).toEqual(['b1', 'b2', 'p']);
  });

  test('并进自己、任一张卡不存在时报错', () => {
    const before = canvas([source, target]);
    expect(() =>
      mergeCards(before, { sourceCardId: cardId('a'), targetCardId: cardId('a'), viewCol: 0 }),
    ).toThrow('不能把卡并进它自己');
    expect(() =>
      mergeCards(before, {
        sourceCardId: cardId('missing'),
        targetCardId: cardId('b'),
        viewCol: 0,
      }),
    ).toThrow('画布上没有卡片 card_missing');
    expect(() =>
      mergeCards(before, {
        sourceCardId: cardId('a'),
        targetCardId: cardId('missing'),
        viewCol: 0,
      }),
    ).toThrow('画布上没有卡片 card_missing');
  });
});

describe('addTab', () => {
  test('新页签接在最后并切过去，别的卡不动', () => {
    const other = card({ name: 'b', rect: { col: 10, row: 0, w: 8, h: 6 } });
    const before = canvas([card({ name: 'a', rect: { col: 0, row: 0, w: 8, h: 6 } }), other]);
    const { state, output } = addTab(before, cardId('a'), {
      component: 'openatelier.test/counter',
      params: { start: 1 },
    });
    const updated = requireCard(state, cardId('a'));
    expect(output.tabId.startsWith('tab_')).toBe(true);
    expect(updated.tabs).toEqual([
      { id: tabId('a'), ...NOTE },
      { id: output.tabId, component: 'openatelier.test/counter', params: { start: 1 } },
    ]);
    expect(updated.activeTabId).toBe(output.tabId);
    expect(updated.rect).toEqual({ col: 0, row: 0, w: 8, h: 6 });
    expect(state.cards[1]).toBe(other);
  });

  test('卡不存在时报错', () => {
    expect(() => addTab(canvas([]), cardId('missing'), NOTE)).toThrow(
      '画布上没有卡片 card_missing',
    );
  });
});

/** 画布上只有卡 a，里面三个页签 a1、a2、a3，当前页签是 `active`。 */
function oneCardWithThreeTabs(active: string): CanvasState {
  return canvas([
    card({ name: 'a', rect: { col: 0, row: 0, w: 8, h: 6 }, tabs: ['a1', 'a2', 'a3'], active }),
  ]);
}

describe('closeTab', () => {
  test('关当前页签后切到它后面那个', () => {
    const next = closeTab(oneCardWithThreeTabs('a2'), { tabId: tabId('a2'), viewCol: 0 });
    expect(tabNamesOf(next, 'a')).toEqual(['a1', 'a3']);
    expect(activeTabOf(next, 'a')).toBe(tabId('a3'));
  });

  test('关的当前页签是最后一个时，切到它前面那个', () => {
    const next = closeTab(oneCardWithThreeTabs('a3'), { tabId: tabId('a3'), viewCol: 0 });
    expect(tabNamesOf(next, 'a')).toEqual(['a1', 'a2']);
    expect(activeTabOf(next, 'a')).toBe(tabId('a2'));
  });

  test('关的不是当前页签时，当前页签不变', () => {
    const next = closeTab(oneCardWithThreeTabs('a1'), { tabId: tabId('a3'), viewCol: 0 });
    expect(activeTabOf(next, 'a')).toBe(tabId('a1'));
  });

  test('卡里还有别的页签时，唯一那张卡不被重新撑满', () => {
    const next = closeTab(oneCardWithThreeTabs('a1'), { tabId: tabId('a1'), viewCol: 0 });
    expect(rectOf(next, 'a')).toEqual({ col: 0, row: 0, w: 8, h: 6 });
  });

  test('关掉卡里最后一个页签时卡一起关掉；剩一张没固定的卡就铺满；关掉的是放大的卡就清掉放大', () => {
    const before = canvas(
      [
        card({ name: 'a', rect: { col: 0, row: 0, w: 8, h: 6 } }),
        card({ name: 'b', rect: { col: 10, row: 0, w: 8, h: 6 } }),
      ],
      { scrollCol: 7, maximized: 'a' },
    );
    const next = closeTab(before, { tabId: tabId('a'), viewCol: 7 });
    expect(cardNamesOf(next)).toEqual(['b']);
    expect(rectOf(next, 'b')).toEqual({ col: 7, row: 0, w: VISIBLE_COLS, h: GRID_ROWS });
    expect(next.maximizedCardId).toBeNull();
  });

  test('页签不存在时报错', () => {
    expect(() =>
      closeTab(oneCardWithThreeTabs('a1'), { tabId: tabId('missing'), viewCol: 0 }),
    ).toThrow('画布上没有页签 tab_missing');
  });
});

describe('activateTab', () => {
  test('切到某个页签，只改它所在那张卡的当前页签', () => {
    const other = card({ name: 'b', rect: { col: 10, row: 0, w: 8, h: 6 }, tabs: ['b1', 'b2'] });
    const before = canvas([
      card({ name: 'a', rect: { col: 0, row: 0, w: 8, h: 6 }, tabs: ['a1', 'a2'] }),
      other,
    ]);
    const next = activateTab(before, tabId('a2'));
    expect(activeTabOf(next, 'a')).toBe(tabId('a2'));
    expect(next.cards[1]).toBe(other);
  });

  test('页签不存在时报错', () => {
    expect(() => activateTab(canvas([]), tabId('missing'))).toThrow('画布上没有页签 tab_missing');
  });
});

/** 三张卡：a 有 a1、a2、a3（当前 a2），b 有 b1、b2，c 只有一个页签。 */
function threeCardsWithTabs(): CanvasState {
  return canvas([
    card({
      name: 'a',
      rect: { col: 0, row: 0, w: 8, h: 6 },
      tabs: ['a1', 'a2', 'a3'],
      active: 'a2',
    }),
    card({ name: 'b', rect: { col: 10, row: 0, w: 8, h: 6 }, tabs: ['b1', 'b2'] }),
    card({ name: 'c', rect: { col: 20, row: 0, w: 8, h: 6 } }),
  ]);
}

describe('moveTab 换到别的卡', () => {
  test('插到目标卡的第 index 个，成为它的当前页签；原卡切到后面那个页签；页签还是原来那个对象', () => {
    const before = threeCardsWithTabs();
    const movedTab = requireTab(before, tabId('a2'));
    const next = moveTab(before, {
      tabId: tabId('a2'),
      to: { kind: 'card', cardId: cardId('b'), index: 1 },
      viewCol: 0,
    });
    expect(tabNamesOf(next, 'b')).toEqual(['b1', 'a2', 'b2']);
    expect(activeTabOf(next, 'b')).toBe(tabId('a2'));
    expect(tabNamesOf(next, 'a')).toEqual(['a1', 'a3']);
    expect(activeTabOf(next, 'a')).toBe(tabId('a3'));
    expect(requireCard(next, cardId('b')).tabs[1]).toBe(movedTab.card.tabs[movedTab.index]);
    expect(rectOf(next, 'a')).toEqual({ col: 0, row: 0, w: 8, h: 6 });
    expect(rectOf(next, 'b')).toEqual({ col: 10, row: 0, w: 8, h: 6 });
  });

  test('不给 index 时接在最后；index 越界时夹到两头', () => {
    const appended = moveTab(threeCardsWithTabs(), {
      tabId: tabId('a1'),
      to: {
        kind: 'card',
        cardId: cardId('b'),
      },
      viewCol: 0,
    });
    expect(tabNamesOf(appended, 'b')).toEqual(['b1', 'b2', 'a1']);
    const atFront = moveTab(threeCardsWithTabs(), {
      tabId: tabId('a1'),
      to: {
        kind: 'card',
        cardId: cardId('b'),
        index: -3,
      },
      viewCol: 0,
    });
    expect(tabNamesOf(atFront, 'b')).toEqual(['a1', 'b1', 'b2']);
    const atEnd = moveTab(threeCardsWithTabs(), {
      tabId: tabId('a1'),
      to: {
        kind: 'card',
        cardId: cardId('b'),
        index: 99,
      },
      viewCol: 0,
    });
    expect(tabNamesOf(atEnd, 'b')).toEqual(['b1', 'b2', 'a1']);
  });

  test('挪走的不是原卡的当前页签时，原卡的当前页签不变', () => {
    const next = moveTab(threeCardsWithTabs(), {
      tabId: tabId('a3'),
      to: { kind: 'card', cardId: cardId('b') },
      viewCol: 0,
    });
    expect(activeTabOf(next, 'a')).toBe(tabId('a2'));
  });

  test('原卡只剩这一个页签时原卡消失；放大的是原卡就清掉放大；剩一张没固定的卡就铺满', () => {
    const before = canvas(
      [
        card({ name: 'a', rect: { col: 0, row: 0, w: 8, h: 6 } }),
        card({ name: 'b', rect: { col: 10, row: 0, w: 8, h: 6 } }),
      ],
      { scrollCol: 2, maximized: 'a' },
    );
    const next = moveTab(before, {
      tabId: tabId('a'),
      to: { kind: 'card', cardId: cardId('b') },
      viewCol: 2,
    });
    expect(cardNamesOf(next)).toEqual(['b']);
    expect(tabNamesOf(next, 'b')).toEqual(['b', 'a']);
    expect(next.maximizedCardId).toBeNull();
    expect(rectOf(next, 'b')).toEqual({ col: 2, row: 0, w: VISIBLE_COLS, h: GRID_ROWS });
  });

  test('原卡没消失时，唯一那张没固定的卡不被重新撑满', () => {
    const before = canvas([
      card({ name: 'a', rect: { col: 0, row: 0, w: 8, h: 6 }, tabs: ['a1', 'a2'] }),
      card({ name: 'p', rect: { col: 0, row: 0, w: 8, h: 6 }, isPinned: true }),
    ]);
    const next = moveTab(before, {
      tabId: tabId('a1'),
      to: { kind: 'card', cardId: cardId('p') },
      viewCol: 0,
    });
    expect(rectOf(next, 'a')).toEqual({ col: 0, row: 0, w: 8, h: 6 });
    expect(tabNamesOf(next, 'p')).toEqual(['p', 'a1']);
  });

  test('目标卡不存在、页签不存在时报错', () => {
    const before = threeCardsWithTabs();
    expect(() =>
      moveTab(before, {
        tabId: tabId('a1'),
        to: { kind: 'card', cardId: cardId('missing') },
        viewCol: 0,
      }),
    ).toThrow('画布上没有卡片 card_missing');
    expect(() =>
      moveTab(before, {
        tabId: tabId('missing'),
        to: { kind: 'card', cardId: cardId('b') },
        viewCol: 0,
      }),
    ).toThrow('画布上没有页签 tab_missing');
  });
});

describe('moveTab 在自己的卡里调顺序', () => {
  const lone = card({ name: 'a', rect: { col: 0, row: 0, w: 8, h: 6 }, tabs: ['a1', 'a2', 'a3'] });

  test('挪到第 index 个，它成为当前页签，卡的位置不变、不铺满', () => {
    const next = moveTab(canvas([lone]), {
      tabId: tabId('a1'),
      to: {
        kind: 'card',
        cardId: cardId('a'),
        index: 2,
      },
      viewCol: 0,
    });
    expect(tabNamesOf(next, 'a')).toEqual(['a2', 'a3', 'a1']);
    expect(activeTabOf(next, 'a')).toBe(tabId('a1'));
    expect(rectOf(next, 'a')).toEqual({ col: 0, row: 0, w: 8, h: 6 });
  });

  test('往前挪：挪到第 0 个', () => {
    const next = moveTab(canvas([lone]), {
      tabId: tabId('a3'),
      to: {
        kind: 'card',
        cardId: cardId('a'),
        index: 0,
      },
      viewCol: 0,
    });
    expect(tabNamesOf(next, 'a')).toEqual(['a3', 'a1', 'a2']);
    expect(activeTabOf(next, 'a')).toBe(tabId('a3'));
  });

  test('卡里只有这一个页签时原样返回', () => {
    const before = canvas([card({ name: 'a', rect: { col: 0, row: 0, w: 8, h: 6 } })]);
    expect(
      moveTab(before, {
        tabId: tabId('a'),
        to: { kind: 'card', cardId: cardId('a'), index: 3 },
        viewCol: 0,
      }),
    ).toBe(before);
  });
});

describe('moveTab 拖出来变成新卡', () => {
  test('在给的位置建一张新卡，里面只有这个页签；原卡留下其余页签，别的卡不动', () => {
    const other = card({ name: 'b', rect: { col: 10, row: 0, w: 8, h: 6 } });
    const before = canvas([
      card({ name: 'a', rect: { col: 0, row: 0, w: 8, h: 6 }, tabs: ['a1', 'a2'], active: 'a2' }),
      other,
    ]);
    const next = moveTab(before, {
      tabId: tabId('a2'),
      to: {
        kind: 'new-card',
        rect: { col: 0, row: 8, w: 6, h: 5 },
      },
      viewCol: 0,
    });
    expect(next.cards).toHaveLength(3);
    const { card: newCard } = requireTab(next, tabId('a2'));
    expect(newCard.id.startsWith('card_')).toBe(true);
    expect([cardId('a'), cardId('b')]).not.toContain(newCard.id);
    expect(newCard).toMatchObject({
      rect: { col: 0, row: 8, w: 6, h: 5 },
      isPinned: false,
      tabs: [{ id: tabId('a2'), ...NOTE }],
      activeTabId: tabId('a2'),
    });
    expect(tabNamesOf(next, 'a')).toEqual(['a1']);
    expect(activeTabOf(next, 'a')).toBe(tabId('a1'));
    expect(next.cards[1]).toBe(other);
  });

  test('原卡只有这一个页签时原卡消失、新卡出现；新卡可以压在原卡的位置上，也不铺满', () => {
    const before = canvas([card({ name: 'a', rect: { col: 0, row: 0, w: 8, h: 6 } })], {
      maximized: 'a',
    });
    const next = moveTab(before, {
      tabId: tabId('a'),
      to: {
        kind: 'new-card',
        rect: { col: 2, row: 2, w: 6, h: 6 },
      },
      viewCol: 0,
    });
    expect(next.cards).toHaveLength(1);
    const { card: newCard } = requireTab(next, tabId('a'));
    expect(newCard.id).not.toBe(cardId('a'));
    expect(newCard.rect).toEqual({ col: 2, row: 2, w: 6, h: 6 });
    expect(next.maximizedCardId).toBeNull();
  });

  test('从固定的卡拖出来的新卡在滚动画布里，可以放在跟固定的卡同样的坐标上', () => {
    const before = canvas([
      card({ name: 'p', rect: { col: 0, row: 0, w: 8, h: 6 }, tabs: ['p1', 'p2'], isPinned: true }),
    ]);
    const next = moveTab(before, {
      tabId: tabId('p2'),
      to: {
        kind: 'new-card',
        rect: { col: 0, row: 0, w: 8, h: 6 },
      },
      viewCol: 0,
    });
    expect(requireTab(next, tabId('p2')).card).toMatchObject({
      isPinned: false,
      rect: { col: 0, row: 0, w: 8, h: 6 },
    });
    expect(tabNamesOf(next, 'p')).toEqual(['p1']);
  });

  test('新卡的位置跟别的卡、跟还留着的原卡重叠，或者小于最小尺寸时报错', () => {
    const before = canvas([
      card({ name: 'a', rect: { col: 0, row: 0, w: 8, h: 6 }, tabs: ['a1', 'a2'] }),
      card({ name: 'b', rect: { col: 10, row: 0, w: 8, h: 6 } }),
    ]);
    expect(() =>
      moveTab(before, {
        tabId: tabId('a2'),
        to: { kind: 'new-card', rect: { col: 12, row: 4, w: 6, h: 6 } },
        viewCol: 0,
      }),
    ).toThrow('这里放不下');
    expect(() =>
      moveTab(before, {
        tabId: tabId('a2'),
        to: { kind: 'new-card', rect: { col: 4, row: 4, w: 6, h: 6 } },
        viewCol: 0,
      }),
    ).toThrow('这里放不下');
    expect(() =>
      moveTab(before, {
        tabId: tabId('a2'),
        to: { kind: 'new-card', rect: { col: 0, row: 8, w: 3, h: 6 } },
        viewCol: 0,
      }),
    ).toThrow('这里放不下');
  });
});
