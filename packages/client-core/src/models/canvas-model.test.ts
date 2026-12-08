import { GRID_ROWS, MIN_CARD_SIZE, type CardId, type GridSize, type TabId } from '@openatelier/sdk';
import { Context as RootContext } from 'cordis';
import { describe, expect, test, vi } from 'vitest';
import { cardIdSchema, tabIdSchema } from '../ids.ts';
import { isInsideCanvas, rectsOverlap, VISIBLE_COLS, type GridRect } from '../layout/grid.ts';
import { closeGap, type InsertSide } from '../layout/insert-beside.ts';
import type { BesideTarget, TabDestination } from './canvas-commands.ts';
import { canvasModel } from './canvas-model.ts';
import {
  isOnGrid,
  requireCard,
  requireTab,
  type CanvasState,
  type CardPlacement,
  type CardState,
  type CardStatus,
  type FloatBox,
  type TabLocation,
} from './canvas-state.ts';
import { createModelInstance, type ModelInstanceOf } from './model-instance.ts';

type CanvasInstance = ModelInstanceOf<typeof canvasModel>;

const NOTE = { kind: 'content', component: 'openatelier.test/note', params: {} } as const;
const EMPTY_PARAMS = { scrollCol: 0, cards: [] };
// 用例只写关心的布局；组固定的卡（需求 0150）默认是空的
const NO_GROUPS = { groupCards: {} };
const MISSING_CARD = cardIdSchema.parse('card_missing');
const MISSING_TAB = tabIdSchema.parse('tab_missing');
const HALF_BOX: FloatBox = { left: 0.5, top: 0.25, width: 0.25, height: 0.5 };
/** {@link HALF_BOX} 在屏幕上盖住的格子：界面按像素量好交给模型。 */
const HALF_BOX_CELLS: GridRect = { col: 16, row: 4, w: 8, h: 8 };

/** 打开参数里的一张卡（id 是普通字符串，由模型按 schema 校验）。 */
function cardParams(name: string, placement: CardPlacement) {
  return {
    id: `card_${name}`,
    ...placement,
    tabs: [{ id: `tab_${name}`, ...NOTE }],
    activeTabId: `tab_${name}`,
  };
}

function normalAt(rect: GridRect): CardPlacement {
  return { status: 'normal', rect };
}

function startCanvas(
  params: Readonly<Record<string, unknown>> = EMPTY_PARAMS,
): Promise<CanvasInstance> {
  return createModelInstance({
    parent: new RootContext(),
    id: 'canvas_test',
    definition: canvasModel,
    params: { ...NO_GROUPS, ...params },
  });
}

function placementOf(card: CardState): CardPlacement {
  if (isOnGrid(card)) {
    return { status: card.status, rect: card.rect };
  }
  return { status: 'floating', box: card.box };
}

describe('画布模型的打开参数', () => {
  test('按参数建初始状态，三种状态的卡都认，没有放大的卡', async () => {
    const params = {
      scrollCol: 4,
      cards: [
        cardParams('a', normalAt({ col: 0, row: 0, w: 8, h: 6 })),
        cardParams('p', { status: 'pinned', rect: { col: 0, row: 0, w: 8, h: 6 } }),
        cardParams('f', { status: 'floating', box: HALF_BOX }),
      ],
    };
    const canvas = await startCanvas(params);
    expect(canvas.type).toBe('openatelier.core/canvas');
    expect(canvas.getState()).toEqual({ ...params, ...NO_GROUPS, maximizedCardId: null });
  });

  test.each([
    [
      '卡比最小尺寸小',
      { scrollCol: 0, cards: [cardParams('a', normalAt({ col: 0, row: 0, w: 3, h: 6 }))] },
    ],
    [
      '卡里没有页签',
      {
        scrollCol: 0,
        cards: [{ ...cardParams('a', normalAt({ col: 0, row: 0, w: 8, h: 6 })), tabs: [] }],
      },
    ],
    [
      '卡片 id 不带前缀',
      {
        scrollCol: 0,
        cards: [{ ...cardParams('a', normalAt({ col: 0, row: 0, w: 8, h: 6 })), id: 'a' }],
      },
    ],
    [
      '状态不是这三种',
      {
        scrollCol: 0,
        cards: [
          { ...cardParams('a', normalAt({ col: 0, row: 0, w: 8, h: 6 })), status: 'hovering' },
        ],
      },
    ],
    [
      '悬浮的卡的比例越界',
      {
        scrollCol: 0,
        cards: [cardParams('f', { status: 'floating', box: { ...HALF_BOX, left: 1.5 } })],
      },
    ],
    [
      '悬浮的卡没有比例位置',
      {
        scrollCol: 0,
        cards: [
          {
            id: 'card_f',
            status: 'floating',
            tabs: [{ id: 'tab_f', ...NOTE }],
            activeTabId: 'tab_f',
          },
        ],
      },
    ],
    ['滚动位置是负数', { scrollCol: -1, cards: [] }],
  ])('参数不合 schema（%s）时建不起来', async (_reason, params) => {
    await expect(startCanvas(params)).rejects.toThrow('建不起来');
  });
});

describe('画布模型的命令', () => {
  test('createCard 返回新卡和新页签的 id，新卡是普通卡，订阅者收到一次通知', async () => {
    const canvas = await startCanvas();
    const listener = vi.fn<() => void>();
    canvas.subscribe(listener);
    const output = await canvas.dispatch('createCard', {
      tab: NOTE,
      size: { w: 6, h: 6 },
      viewCol: 3,
    });
    expect(output.cardId.startsWith('card_')).toBe(true);
    expect(output.tabId.startsWith('tab_')).toBe(true);
    expect(canvas.getState()).toEqual({
      scrollCol: 3,
      maximizedCardId: null,
      ...NO_GROUPS,
      cards: [
        {
          id: output.cardId,
          status: 'normal',
          rect: { col: 3, row: 0, w: 6, h: 6 },
          tabs: [{ id: output.tabId, ...NOTE }],
          activeTabId: output.tabId,
        },
      ],
    });
    expect(listener).toHaveBeenCalledTimes(1);
  });

  test('createCard 的大小小于最小尺寸、viewCol 是负数、组件 id 为空时被拒，状态不变', async () => {
    const canvas = await startCanvas();
    const before = canvas.getState();
    await expect(
      canvas.dispatch('createCard', { tab: NOTE, size: { w: 3, h: 6 }, viewCol: 0 }),
    ).rejects.toThrow('expected number to be >=4');
    await expect(
      canvas.dispatch('createCard', { tab: NOTE, size: { w: 6, h: 2 }, viewCol: 0 }),
    ).rejects.toThrow('expected number to be >=3');
    await expect(
      canvas.dispatch('createCard', { tab: NOTE, size: { w: 6, h: 6 }, viewCol: -1 }),
    ).rejects.toThrow('expected number to be >=0');
    await expect(
      canvas.dispatch('createCard', {
        tab: { kind: 'content', component: '', params: {} },
        size: { w: 6, h: 6 },
        viewCol: 0,
      }),
    ).rejects.toThrow('expected string to have >=1 characters');
    expect(canvas.getState()).toBe(before);
  });

  test('moveCard、resizeCard：rect 不合 schema、放不下、卡是悬浮的、id 格式不对时被拒', async () => {
    const canvas = await startCanvas({
      scrollCol: 0,
      cards: [
        cardParams('a', normalAt({ col: 0, row: 0, w: 8, h: 6 })),
        cardParams('b', normalAt({ col: 10, row: 0, w: 8, h: 6 })),
        cardParams('f', { status: 'floating', box: HALF_BOX }),
      ],
    });
    const cardA = cardIdSchema.parse('card_a');
    const before = canvas.getState();
    await expect(
      canvas.dispatch('moveCard', { cardId: cardA, rect: { col: 0, row: 8, w: 3, h: 6 } }),
    ).rejects.toThrow('expected number to be >=4');
    await expect(
      canvas.dispatch('resizeCard', { cardId: cardA, rect: { col: 0, row: 0, w: 8, h: 2 } }),
    ).rejects.toThrow('expected number to be >=3');
    await expect(
      canvas.dispatch('moveCard', { cardId: cardA, rect: { col: -1, row: 8, w: 8, h: 6 } }),
    ).rejects.toThrow('expected number to be >=0');
    await expect(
      canvas.dispatch('moveCard', { cardId: cardA, rect: { col: 0, row: 12, w: 8, h: 6 } }),
    ).rejects.toThrow('这里放不下');
    await expect(
      canvas.dispatch('moveCard', {
        cardId: cardIdSchema.parse('card_f'),
        rect: { col: 0, row: 8, w: 8, h: 6 },
      }),
    ).rejects.toThrow('是悬浮的，位置按比例算，不走网格');
    await expect(
      // @ts-expect-error 故意传不带前缀的卡片 id
      canvas.dispatch('closeCard', { cardId: 'a', viewCol: 0 }),
    ).rejects.toThrow('卡片 id 要以 card_ 开头');
    expect(canvas.getState()).toBe(before);
  });

  test('moveCard、resizeCard 压住别人时把别人向右挤开，一条命令里一起写下新位置', async () => {
    const canvas = await startCanvas({
      scrollCol: 0,
      cards: [
        cardParams('a', normalAt({ col: 0, row: 0, w: 8, h: 6 })),
        cardParams('b', normalAt({ col: 10, row: 0, w: 8, h: 6 })),
        cardParams('c', normalAt({ col: 20, row: 0, w: 8, h: 6 })),
      ],
    });
    const listener = vi.fn<() => void>();
    canvas.subscribe(listener);
    await canvas.dispatch('moveCard', {
      cardId: cardIdSchema.parse('card_a'),
      rect: { col: 8, row: 0, w: 8, h: 6 },
    });
    expect(columnsOf(canvas.getState())).toEqual({ card_a: 8, card_b: 16, card_c: 24 });
    expect(listener).toHaveBeenCalledTimes(1);
    await canvas.dispatch('resizeCard', {
      cardId: cardIdSchema.parse('card_a'),
      rect: { col: 8, row: 0, w: 12, h: 6 },
    });
    expect(columnsOf(canvas.getState())).toEqual({ card_a: 8, card_b: 20, card_c: 28 });
  });

  test('setCardStatus 在三种状态之间换，坐标跟着换算；换成同一个状态时不通知订阅者', async () => {
    const canvas = await startCanvas({
      scrollCol: 10,
      cards: [cardParams('a', normalAt({ col: 14, row: 2, w: 8, h: 6 }))],
    });
    const cardId = cardIdSchema.parse('card_a');
    const change = (status: CardStatus, box: FloatBox = HALF_BOX): Promise<void> =>
      canvas.dispatch('setCardStatus', {
        cardId,
        status,
        box,
        screenRect: HALF_BOX_CELLS,
        viewCol: 10,
      });
    await change('pinned');
    expect(placementOf(requireCard(canvas.getState(), cardId))).toEqual({
      status: 'pinned',
      rect: { col: 4, row: 2, w: 8, h: 6 },
    });
    await change('normal');
    expect(placementOf(requireCard(canvas.getState(), cardId))).toEqual({
      status: 'normal',
      rect: { col: 14, row: 2, w: 8, h: 6 },
    });
    await change('floating');
    expect(placementOf(requireCard(canvas.getState(), cardId))).toEqual({
      status: 'floating',
      box: HALF_BOX,
    });
    await change('normal');
    expect(placementOf(requireCard(canvas.getState(), cardId))).toEqual({
      status: 'normal',
      rect: { col: 26, row: 4, w: 8, h: 8 },
    });
    const listener = vi.fn<() => void>();
    canvas.subscribe(listener);
    await change('normal');
    expect(listener).not.toHaveBeenCalled();
  });

  test('setCardStatus 的状态不是这三种、比例越界时被拒', async () => {
    const canvas = await startCanvas({
      scrollCol: 0,
      cards: [cardParams('a', normalAt({ col: 0, row: 0, w: 8, h: 6 }))],
    });
    const cardId = cardIdSchema.parse('card_a');
    await expect(
      canvas.dispatch('setCardStatus', {
        cardId,
        // @ts-expect-error 故意传不存在的状态
        status: 'hovering',
        box: HALF_BOX,
        screenRect: HALF_BOX_CELLS,
        viewCol: 0,
      }),
    ).rejects.toThrow('Invalid option');
    await expect(
      canvas.dispatch('setCardStatus', {
        cardId,
        status: 'floating',
        box: { ...HALF_BOX, left: 1.5 },
        screenRect: HALF_BOX_CELLS,
        viewCol: 0,
      }),
    ).rejects.toThrow('expected number to be <=1');
  });

  test('floatCard 挪动悬浮的卡；对普通卡被拒', async () => {
    const canvas = await startCanvas({
      scrollCol: 0,
      cards: [
        cardParams('a', normalAt({ col: 0, row: 0, w: 8, h: 6 })),
        cardParams('f', { status: 'floating', box: HALF_BOX }),
      ],
    });
    const moved: FloatBox = { left: 0.1, top: 0.2, width: 0.3, height: 0.4 };
    await canvas.dispatch('floatCard', { cardId: cardIdSchema.parse('card_f'), box: moved });
    expect(placementOf(requireCard(canvas.getState(), cardIdSchema.parse('card_f')))).toEqual({
      status: 'floating',
      box: moved,
    });
    await expect(
      canvas.dispatch('floatCard', { cardId: cardIdSchema.parse('card_a'), box: moved }),
    ).rejects.toThrow('不是悬浮的，位置按网格算');
  });

  test('maximizeCard 放大和还原；放大不存在的卡时被拒', async () => {
    const canvas = await startCanvas({
      scrollCol: 0,
      cards: [cardParams('a', normalAt({ col: 0, row: 0, w: 8, h: 6 }))],
    });
    const cardA = cardIdSchema.parse('card_a');
    await canvas.dispatch('maximizeCard', { cardId: cardA });
    expect(canvas.getState().maximizedCardId).toBe(cardA);
    await canvas.dispatch('maximizeCard', { cardId: null });
    expect(canvas.getState().maximizedCardId).toBeNull();
    await expect(canvas.dispatch('maximizeCard', { cardId: MISSING_CARD })).rejects.toThrow(
      '画布上没有卡片 card_missing',
    );
  });

  test('addTab 返回新页签的 id；activateTab 切换；closeTab 关掉当前页签后切到前面那个', async () => {
    const canvas = await startCanvas({
      scrollCol: 0,
      cards: [cardParams('a', normalAt({ col: 0, row: 0, w: 8, h: 6 }))],
    });
    const cardA = cardIdSchema.parse('card_a');
    const tabA = tabIdSchema.parse('tab_a');
    const { tabId } = await canvas.dispatch('addTab', { cardId: cardA, tab: NOTE });
    expect(tabId.startsWith('tab_')).toBe(true);
    expect(requireCard(canvas.getState(), cardA).activeTabId).toBe(tabId);
    await canvas.dispatch('activateTab', { tabId: tabA });
    expect(requireCard(canvas.getState(), cardA).activeTabId).toBe(tabA);
    await canvas.dispatch('activateTab', { tabId });
    await canvas.dispatch('closeTab', { tabId, viewCol: 0 });
    expect(requireCard(canvas.getState(), cardA).tabs.map((tab) => tab.id)).toEqual([tabA]);
    expect(requireCard(canvas.getState(), cardA).activeTabId).toBe(tabA);
    await expect(canvas.dispatch('closeTab', { tabId: MISSING_TAB, viewCol: 0 })).rejects.toThrow(
      '画布上没有页签 tab_missing',
    );
  });

  test('mergeCards 后被拖的卡消失；closeCard 后剩下那张卡保持原来的位置和大小', async () => {
    const canvas = await startCanvas({
      scrollCol: 0,
      cards: [
        cardParams('a', normalAt({ col: 0, row: 0, w: 8, h: 6 })),
        cardParams('b', normalAt({ col: 10, row: 0, w: 8, h: 6 })),
        cardParams('c', normalAt({ col: 20, row: 0, w: 8, h: 6 })),
      ],
    });
    const cardB = cardIdSchema.parse('card_b');
    await canvas.dispatch('mergeCards', {
      sourceCardId: cardIdSchema.parse('card_a'),
      targetCardId: cardB,
      viewCol: 0,
    });
    expect(requireCard(canvas.getState(), cardB).tabs.map((tab) => tab.id)).toEqual([
      tabIdSchema.parse('tab_b'),
      tabIdSchema.parse('tab_a'),
    ]);
    await canvas.dispatch('closeCard', { cardId: cardIdSchema.parse('card_c'), viewCol: 0 });
    expect(canvas.getState().cards.map((card) => card.id)).toEqual([cardB]);
    expect(placementOf(requireCard(canvas.getState(), cardB))).toEqual({
      status: 'normal',
      rect: { col: 10, row: 0, w: 8, h: 6 },
    });
  });

  test('moveTab 换卡、拖出成新卡；目的地种类不对、新卡太小时被拒', async () => {
    const canvas = await startCanvas({
      scrollCol: 0,
      cards: [
        cardParams('a', normalAt({ col: 0, row: 0, w: 8, h: 6 })),
        cardParams('b', normalAt({ col: 10, row: 0, w: 8, h: 6 })),
      ],
    });
    const cardB = cardIdSchema.parse('card_b');
    const tabA = tabIdSchema.parse('tab_a');
    await canvas.dispatch('moveTab', {
      tabId: tabA,
      to: { kind: 'card', cardId: cardB, index: 0 },
      viewCol: 0,
    });
    expect(requireTab(canvas.getState(), tabA)).toMatchObject({ index: 0 });
    expect(requireTab(canvas.getState(), tabA).card.id).toBe(cardB);
    await expect(
      // @ts-expect-error 故意传不存在的目的地种类
      canvas.dispatch('moveTab', { tabId: tabA, to: { kind: 'sky' }, viewCol: 0 }),
    ).rejects.toThrow('Invalid discriminator value');
    await expect(
      canvas.dispatch('moveTab', {
        tabId: tabA,
        to: { kind: 'new-card', rect: { col: 0, row: 0, w: 2, h: 6 } },
        viewCol: 0,
      }),
    ).rejects.toThrow('expected number to be >=4');
    await canvas.dispatch('moveTab', {
      tabId: tabA,
      to: { kind: 'new-card', rect: { col: 40, row: 0, w: 6, h: 6 } },
      viewCol: 0,
    });
    const { card } = requireTab(canvas.getState(), tabA);
    expect(placementOf(card)).toEqual({
      status: 'normal',
      rect: { col: 40, row: 0, w: 6, h: 6 },
    });
    expect(canvas.getState().cards).toHaveLength(2);
  });

  test('scrollTo 记下滚动位置；负数被拒', async () => {
    const canvas = await startCanvas();
    await canvas.dispatch('scrollTo', { col: 12 });
    expect(canvas.getState().scrollCol).toBe(12);
    await expect(canvas.dispatch('scrollTo', { col: -1 })).rejects.toThrow(
      'expected number to be >=0',
    );
    expect(canvas.getState().scrollCol).toBe(12);
  });
});

/** 占网格的卡各自的左边在第几列。 */
function columnsOf(state: CanvasState): Record<string, number> {
  const columns: Record<string, number> = {};
  for (const card of state.cards) {
    if (isOnGrid(card)) {
      columns[card.id] = card.rect.col;
    }
  }
  return columns;
}

// ---------- 性质测试：固定种子的伪随机命令序列，每一步之后检查不变量 ----------

const SEEDS = [1, 42, 2026];
const STEPS_PER_SEED = 600;
const MIN_ACCEPTED_PER_COMMAND = 3;
const FEW_CARDS = 5;
const PERCENT = 100;
const STATUSES: readonly CardStatus[] = ['normal', 'pinned', 'floating'];

/** 被拒是正常的：随机挑的位置放不下、按错的坐标挪卡、并进自己、目标不存在。别的错误都算 bug。 */
const EXPECTED_REJECTIONS = [
  '这里放不下',
  '固定的卡放不下',
  '左边放不下',
  '是悬浮的，位置按比例算，不走网格',
  '不是悬浮的，位置按网格算',
  '不能把卡并进它自己',
  '画布上没有卡片',
  '画布上没有页签',
  '不能插到卡片',
  '插不到卡片',
  '是悬浮的，拖它不走网格',
];

interface Random {
  /** `[0, limit)` 里的整数。 */
  below(limit: number): number;
  /** `[low, high]` 里的整数。 */
  between(low: number, high: number): number;
}

/** 线性同余生成器（Numerical Recipes 的参数）：同一个种子每次跑出同样的序列，失败能复现。 */
function createRandom(seed: number): Random {
  let current = seed >>> 0;
  const next = (): number => {
    current = (Math.imul(current, 1_664_525) + 1_013_904_223) >>> 0;
    return current / 2 ** 32;
  };
  const below = (limit: number): number => Math.floor(next() * limit);
  return { below, between: (low, high) => low + below(high - low + 1) };
}

/** 一步命令前后的状态；`label` 写进断言消息，失败时知道是哪个种子的第几步、哪条命令。 */
interface Transition {
  readonly before: CanvasState;
  readonly after: CanvasState;
  readonly label: string;
}

/** 命令成功之后要检查的事。 */
type Verify = (transition: Transition) => void;

/** 已经按当前状态挑好输入的一条命令：执行它，成功时返回要检查的事。 */
type Trial = (canvas: CanvasInstance) => Promise<Verify>;

interface TrialKind {
  readonly name: string;
  readonly prepare: (state: CanvasState, random: Random) => Trial;
}

function pickCard(state: CanvasState, random: Random): CardState | undefined {
  // 十次里有一次故意挑不存在的卡，走「找不到」那条路
  if (random.below(10) === 0) {
    return undefined;
  }
  return state.cards[random.below(state.cards.length)];
}

function pickCardId(state: CanvasState, random: Random): CardId {
  return pickCard(state, random)?.id ?? MISSING_CARD;
}

/** 挑一张悬浮的卡；画布上没有悬浮的卡、或者四次里有一次，故意挑别的卡走「不是悬浮的」那条路。 */
function pickFloatingCardId(state: CanvasState, random: Random): CardId {
  const floatingCards = state.cards.filter((card) => !isOnGrid(card));
  if (floatingCards.length === 0 || random.below(4) === 0) {
    return pickCardId(state, random);
  }
  return floatingCards[random.below(floatingCards.length)]?.id ?? MISSING_CARD;
}

function pickTabId(state: CanvasState, random: Random): TabId {
  const tabIds = allTabIdsOf(state);
  if (random.below(10) === 0) {
    return MISSING_TAB;
  }
  return tabIds[random.below(tabIds.length)] ?? MISSING_TAB;
}

function randomRect(state: CanvasState, random: Random): GridRect {
  const w = random.between(MIN_CARD_SIZE.w, 10);
  const h = random.between(MIN_CARD_SIZE.h, 8);
  return {
    col: state.scrollCol + random.below(VISIBLE_COLS),
    row: random.between(0, GRID_ROWS - h),
    w,
    h,
  };
}

function shiftedRect(original: GridRect, random: Random): GridRect {
  return {
    col: Math.max(0, original.col + random.between(-8, 8)),
    row: random.between(0, GRID_ROWS - original.h),
    w: original.w,
    h: original.h,
  };
}

function resizedRect(original: GridRect, random: Random): GridRect {
  const col = Math.max(0, original.col + random.between(-2, 2));
  const row = Math.min(
    Math.max(0, original.row + random.between(-2, 2)),
    GRID_ROWS - MIN_CARD_SIZE.h,
  );
  return {
    col,
    row,
    w: random.between(MIN_CARD_SIZE.w, 16),
    h: random.between(MIN_CARD_SIZE.h, GRID_ROWS - row),
  };
}

/** 界面量到的屏幕格子：故意让它有时越出一屏、小于最小尺寸，模型要夹回来。 */
function randomScreenRect(random: Random): GridRect {
  return {
    col: random.between(-4, VISIBLE_COLS),
    row: random.between(-2, GRID_ROWS),
    w: random.between(1, VISIBLE_COLS + 2),
    h: random.between(1, GRID_ROWS + 2),
  };
}

/** 界面量到的比例：每个数都在 schema 允许的范围里，宽高不为 0。 */
function randomBox(random: Random): FloatBox {
  return {
    left: random.below(PERCENT) / PERCENT,
    top: random.below(PERCENT) / PERCENT,
    width: (1 + random.below(PERCENT)) / PERCENT,
    height: (1 + random.below(PERCENT)) / PERCENT,
  };
}

function allTabIdsOf(state: CanvasState): TabId[] {
  return state.cards.flatMap((card) => card.tabs.map((tab) => tab.id));
}

function sortedTabIdsOf(state: CanvasState): TabId[] {
  return allTabIdsOf(state).toSorted();
}

function cardIdsOf(state: CanvasState): CardId[] {
  return state.cards.map((card) => card.id);
}

/** 页签从卡里拿掉之后这张卡的当前页签：拿掉的是当前页签就切到后面那个，没有就前面那个。 */
function activeTabAfterRemoval({ card, index }: TabLocation): TabId | undefined {
  const removedTab = card.tabs[index];
  if (removedTab?.id !== card.activeTabId) {
    return card.activeTabId;
  }
  return (card.tabs[index + 1] ?? card.tabs[index - 1])?.id;
}

function isSameRect(first: GridRect, second: GridRect): boolean {
  return (
    first.col === second.col &&
    first.row === second.row &&
    first.w === second.w &&
    first.h === second.h
  );
}

function isSameBox(first: FloatBox, second: FloatBox): boolean {
  return (
    first.left === second.left &&
    first.top === second.top &&
    first.width === second.width &&
    first.height === second.height
  );
}

/** 两张卡摆的位置一模一样：状态相同，坐标也相同。 */
function isSamePlacement(first: CardState, second: CardState): boolean {
  if (isOnGrid(first) && isOnGrid(second)) {
    return first.status === second.status && isSameRect(first.rect, second.rect);
  }
  if (!isOnGrid(first) && !isOnGrid(second)) {
    return isSameBox(first.box, second.box);
  }
  return false;
}

// ---------- 每一步之后都成立的不变量 ----------

function expectBoxWithinArea(box: FloatBox, where: string): void {
  for (const [name, ratio] of Object.entries(box)) {
    expect(ratio, `${where} 的 ${name} 不在 0～1 之间`).toBeGreaterThanOrEqual(0);
    expect(ratio, `${where} 的 ${name} 不在 0～1 之间`).toBeLessThanOrEqual(1);
  }
}

function expectValidCard(card: CardState, label: string): void {
  const where = `${label}：卡 ${card.id}`;
  expect(card.tabs.length, `${where} 没有页签`).toBeGreaterThan(0);
  expect(
    card.tabs.map((tab) => tab.id),
    `${where} 的当前页签不在它里面`,
  ).toContain(card.activeTabId);
  if (!isOnGrid(card)) {
    expectBoxWithinArea(card.box, where);
    return;
  }
  expect(isInsideCanvas(card.rect), `${where} 越出画布`).toBe(true);
  expect(card.rect.w, `${where} 比最小宽度窄`).toBeGreaterThanOrEqual(MIN_CARD_SIZE.w);
  expect(card.rect.h, `${where} 比最小高度矮`).toBeGreaterThanOrEqual(MIN_CARD_SIZE.h);
}

/** 碰撞只在同一层里算：普通卡跟普通卡、固定卡跟固定卡不许重叠，跨状态不管。 */
function expectNoOverlapWithinStatus(cards: readonly CardState[], label: string): void {
  const gridCards = cards.filter(isOnGrid);
  gridCards.forEach((card, index) => {
    const overlapping = gridCards
      .slice(index + 1)
      .filter((other) => other.status === card.status && rectsOverlap(card.rect, other.rect));
    expect(
      overlapping.map((other) => other.id),
      `${label}：${card.id} 跟同状态的卡重叠`,
    ).toEqual([]);
  });
}

function expectInvariants(state: CanvasState, label: string): void {
  const tabIds = allTabIdsOf(state);
  const cardIds = cardIdsOf(state);
  expect(new Set(tabIds).size, `${label}：有页签同时在两张卡里`).toBe(tabIds.length);
  expect(new Set(cardIds).size, `${label}：卡片 id 重复`).toBe(cardIds.length);
  for (const card of state.cards) {
    expectValidCard(card, label);
  }
  expectNoOverlapWithinStatus(state.cards, label);
  expect(state.scrollCol, `${label}：滚动位置是负数`).toBeGreaterThanOrEqual(0);
  if (state.maximizedCardId !== null) {
    expect(cardIds, `${label}：放大的卡已经不在画布上`).toContain(state.maximizedCardId);
  }
}

// ---------- 按命令检查的规则 ----------

interface CardChange {
  readonly previous: CardState;
  readonly current: CardState;
}

/** 命令前后位置变了的卡，不含 `exceptCardId`，也不含这一步新建和删掉的卡。 */
function placementChangesOf(transition: Transition, exceptCardId: CardId): CardChange[] {
  const changes: CardChange[] = [];
  for (const current of transition.after.cards) {
    const previous = transition.before.cards.find((each) => each.id === current.id);
    const isMoved = previous !== undefined && !isSamePlacement(previous, current);
    if (isMoved && previous !== undefined && current.id !== exceptCardId) {
      changes.push({ previous, current });
    }
  }
  return changes;
}

/** 命令前就有、命令后还在、又不在 `changedCardIds` 里的卡，位置和状态都没变。 */
function expectOthersInPlace(transition: Transition, changedCardIds: readonly CardId[]): void {
  const unexpected = placementChangesOf(transition, MISSING_CARD).filter(
    (change) => !changedCardIds.includes(change.current.id),
  );
  expect(
    unexpected.map((change) => change.current.id),
    `${transition.label}：这些卡不该动`,
  ).toEqual([]);
}

interface Mover {
  readonly cardId: CardId;
  readonly status: 'normal' | 'pinned';
  /** 缩放时左边界往左伸：挡路的卡往左让，顶到墙还会变窄。默认往右挤。 */
  readonly isLeftEdgeGrowing?: boolean;
}

/** 一张卡被挤开只能是：跟挪动的那张同状态、行和大小都不变、沿 +列方向往右让。 */
function expectPushedRight(change: CardChange, mover: Mover, label: string): void {
  const { previous, current } = change;
  const where = `${label}：${current.id}`;
  if (!isOnGrid(previous) || !isOnGrid(current)) {
    throw new Error(`${where} 的位置变了，但悬浮的卡不参与挤占`);
  }
  expect(current.status, `${where} 被挤开不该换状态`).toBe(previous.status);
  expect(previous.status, `${where} 只有同状态的卡会被挤开`).toBe(mover.status);
  expect(
    { row: current.rect.row, w: current.rect.w, h: current.rect.h },
    `${where} 被挤开时行和大小都不该变`,
  ).toEqual({ row: previous.rect.row, w: previous.rect.w, h: previous.rect.h });
  expect(current.rect.col, `${where} 只能往右让`).toBeGreaterThan(previous.rect.col);
}

/** 一张卡被往左顶只能是：跟缩放的那张同状态、行和高度不变、右边界只往左退，宽度只会变窄、不小于最小宽度。 */
function expectPushedLeft(change: CardChange, mover: Mover, label: string): void {
  const { previous, current } = change;
  const where = `${label}：${current.id}`;
  if (!isOnGrid(previous) || !isOnGrid(current)) {
    throw new Error(`${where} 的位置变了，但悬浮的卡不参与挤占`);
  }
  expect(current.status, `${where} 被顶开不该换状态`).toBe(previous.status);
  expect(previous.status, `${where} 只有同状态的卡会被顶开`).toBe(mover.status);
  expect({ row: current.rect.row, h: current.rect.h }, `${where} 被顶开时行和高度都不该变`).toEqual(
    { row: previous.rect.row, h: previous.rect.h },
  );
  expect(current.rect.col + current.rect.w, `${where} 右边界只能往左退`).toBeLessThan(
    previous.rect.col + previous.rect.w,
  );
  expect(current.rect.w, `${where} 只会变窄`).toBeLessThanOrEqual(previous.rect.w);
  expect(current.rect.w, `${where} 不小于最小宽度`).toBeGreaterThanOrEqual(MIN_CARD_SIZE.w);
}

/** 这块卡是往左让的：位置往左挪了，或者变窄了。 */
function isPushedLeftward(change: CardChange): boolean {
  const { previous, current } = change;
  if (!isOnGrid(previous) || !isOnGrid(current)) {
    return false;
  }
  return current.rect.col < previous.rect.col || current.rect.w !== previous.rect.w;
}

/**
 * 这一步里除了 `mover` 自己，别的卡要么没动，要么是被它挤开的：往右挤的规则对所有命令都成立；
 * 只有缩放时左边界往左伸，才会有卡往左让、变窄。
 */
function expectOnlyPushedAside(transition: Transition, mover: Mover): void {
  for (const change of placementChangesOf(transition, mover.cardId)) {
    const isLeftward = mover.isLeftEdgeGrowing === true && isPushedLeftward(change);
    const expectPushed = isLeftward ? expectPushedLeft : expectPushedRight;
    expectPushed(change, mover, transition.label);
  }
}

/** 挪动、缩放成功之后：这张卡就在 `rect`，别人只可能被它挤开（缩放时左边界往左伸就是往左顶）。 */
function verifyPlacedOnGrid(
  transition: Transition,
  placed: { readonly cardId: CardId; readonly rect: GridRect; readonly kind: 'move' | 'resize' },
): void {
  const previous = requireCard(transition.before, placed.cardId);
  const card = requireCard(transition.after, placed.cardId);
  if (!isOnGrid(card) || !isOnGrid(previous)) {
    throw new Error(`${transition.label}：${placed.cardId} 摆之前和摆完都应该在网格上`);
  }
  expect(card.rect, `${transition.label}：${placed.cardId} 要摆到想去的位置`).toEqual(placed.rect);
  const isLeftEdgeGrowing = placed.kind === 'resize' && placed.rect.col < previous.rect.col;
  expectOnlyPushedAside(transition, { cardId: card.id, status: card.status, isLeftEdgeGrowing });
}

/** 拿掉了 `removedCardIds` 的命令之后：放大的卡被拿掉就清掉放大，否则放大不变。 */
function expectMaximizeAfterRemoval(
  transition: Transition,
  removedCardIds: readonly CardId[],
): void {
  const { before, after, label } = transition;
  const wasRemoved =
    before.maximizedCardId !== null && removedCardIds.includes(before.maximizedCardId);
  const expected = wasRemoved ? null : before.maximizedCardId;
  expect(after.maximizedCardId, `${label}：放大的卡`).toBe(expected);
}

interface GridStatusRequest {
  readonly status: 'normal' | 'pinned';
  readonly screenRect: GridRect;
  readonly viewCol: number;
}

/** 悬浮的卡回到网格时该落在哪几格：界面量到的屏幕格子夹回一屏里、不小于最小尺寸，普通卡再加上看到的第一列。 */
function rectFromScreenFor(request: GridStatusRequest): GridRect {
  const { screenRect } = request;
  const w = Math.min(Math.max(screenRect.w, MIN_CARD_SIZE.w), VISIBLE_COLS);
  const h = Math.min(Math.max(screenRect.h, MIN_CARD_SIZE.h), GRID_ROWS);
  const screenCol = Math.min(Math.max(screenRect.col, 0), VISIBLE_COLS - w);
  return {
    col: request.status === 'pinned' ? screenCol : screenCol + request.viewCol,
    row: Math.min(Math.max(screenRect.row, 0), GRID_ROWS - h),
    w,
    h,
  };
}

/** 换状态之后该在的网格位置：从网格来的差一个 viewCol，从悬浮来的按界面量到的屏幕格子算。 */
function expectedRectFor(previous: CardState, request: GridStatusRequest): GridRect {
  if (!isOnGrid(previous)) {
    return rectFromScreenFor(request);
  }
  const shift = request.status === 'pinned' ? -request.viewCol : request.viewCol;
  return { ...previous.rect, col: Math.max(0, previous.rect.col + shift) };
}

interface StatusRequest {
  readonly cardId: CardId;
  readonly status: CardStatus;
  readonly box: FloatBox;
  readonly screenRect: GridRect;
  readonly viewCol: number;
}

function verifyStatusChange(transition: Transition, request: StatusRequest): void {
  const { before, after, label } = transition;
  const previous = requireCard(before, request.cardId);
  if (previous.status === request.status) {
    expect(after, `${label}：换成同一个状态时原样返回`).toBe(before);
    return;
  }
  const current = requireCard(after, request.cardId);
  expect(current.status, `${label}：状态要换过去`).toBe(request.status);
  expect(after.scrollCol, `${label}：滚动位置要记成 viewCol`).toBe(request.viewCol);
  expect(after.maximizedCardId, `${label}：换状态要清掉放大`).toBeNull();
  if (!isOnGrid(current)) {
    expect(current.box, `${label}：换成悬浮用界面量到的比例`).toEqual(request.box);
    expectOthersInPlace(transition, [request.cardId]);
    return;
  }
  const wanted = expectedRectFor(previous, {
    status: current.status,
    screenRect: request.screenRect,
    viewCol: request.viewCol,
  });
  expect(current.rect, `${label}：换状态后的网格位置`).toEqual(wanted);
  expectOnlyPushedAside(transition, { cardId: current.id, status: current.status });
}

function verifyCloseTab(transition: Transition, tabId: TabId): void {
  const { before, after, label } = transition;
  const location = requireTab(before, tabId);
  expect(sortedTabIdsOf(after)).toEqual(sortedTabIdsOf(before).filter((id) => id !== tabId));
  if (location.card.tabs.length === 1) {
    expect(cardIdsOf(after), `${label}：最后一个页签关掉，卡也关掉`).not.toContain(
      location.card.id,
    );
    expectMaximizeAfterRemoval(transition, [location.card.id]);
    expectOthersInPlace(transition, []);
    return;
  }
  expect(
    requireCard(after, location.card.id).activeTabId,
    `${label}：关当前页签后切到后面那个，没有就前面那个`,
  ).toBe(activeTabAfterRemoval(location));
  expectMaximizeAfterRemoval(transition, []);
  expectOthersInPlace(transition, []);
}

function verifyTabInserted(
  transition: Transition,
  source: TabLocation,
  destination: Extract<TabDestination, { kind: 'card' }>,
): void {
  const { after, label } = transition;
  const tabId = source.card.tabs[source.index]?.id;
  const target = requireCard(after, destination.cardId);
  const tabIds = target.tabs.map((tab) => tab.id);
  const lastIndex = tabIds.length - 1;
  const expectedIndex = Math.min(Math.max(destination.index ?? lastIndex, 0), lastIndex);
  expect(tabIds[expectedIndex], `${label}：页签要插到第 index 个`).toBe(tabId);
  expect(target.activeTabId, `${label}：挪进来的页签成为当前页签`).toBe(tabId);
  const isSourceStillThere = cardIdsOf(after).includes(source.card.id);
  const isOtherCard = destination.cardId !== source.card.id;
  if (isSourceStillThere && isOtherCard) {
    expect(requireCard(after, source.card.id).activeTabId).toBe(activeTabAfterRemoval(source));
  }
  // 挪页签从不改布局：原卡消失也只是少一张卡，剩下的都在原地
  expectOthersInPlace(transition, []);
}

function verifyTabDetached(transition: Transition, tabId: TabId, rect: GridRect): void {
  const { before, after, label } = transition;
  const { card } = requireTab(after, tabId);
  expect(cardIdsOf(before), `${label}：拖出来要是一张新卡`).not.toContain(card.id);
  expect(placementOf(card), `${label}：拖出来的新卡是普通卡`).toEqual({ status: 'normal', rect });
  expect(card.tabs.map((tab) => tab.id)).toEqual([tabId]);
  expect(card.activeTabId).toBe(tabId);
  expectOnlyPushedAside(transition, { cardId: card.id, status: 'normal' });
}

/**
 * 插到缝里之后，插的卡在目标卡要求的那一边，大小不变：左右插入上边跟目标卡对齐（底边放不下就往上挪）；
 * 插到下面左边对齐、紧贴目标卡底边；插到上面在目标卡上头，或者目标卡往下放不下、让到了右边。
 */
function isOnRequestedSide(card: GridRect, target: GridRect, side: InsertSide): boolean {
  if (side === 'left' || side === 'right') {
    const isRowAligned = card.row === Math.min(target.row, GRID_ROWS - card.h);
    const isBeside =
      side === 'left' ? card.col + card.w <= target.col : card.col === target.col + target.w;
    return isRowAligned && isBeside;
  }
  if (side === 'bottom') {
    return card.col === target.col && card.row === target.row + target.h;
  }
  const isStackedAbove = card.col === target.col && card.row + card.h <= target.row;
  const isTargetMovedRight = card.row <= target.row && target.col >= card.col + card.w;
  return isStackedAbove || isTargetMovedRight;
}

function expectBesideTarget(
  transition: Transition,
  inserted: { readonly card: CardState; readonly size: GridSize } & BesideTarget,
): void {
  const { after, label } = transition;
  const { card } = inserted;
  const target = requireCard(after, inserted.targetCardId);
  if (!isOnGrid(card) || !isOnGrid(target)) {
    throw new Error(`${label}：插到缝里的卡和目标卡都应该在网格上`);
  }
  expect(card.status, `${label}：插到缝里的是普通卡`).toBe('normal');
  expect({ w: card.rect.w, h: card.rect.h }, `${label}：插进去大小不变`).toEqual(inserted.size);
  expect(
    isOnRequestedSide(card.rect, target.rect, inserted.side),
    `${label}：要插在目标卡的 ${inserted.side} 那一边`,
  ).toBe(true);
}

/**
 * 拖走普通卡的最后一个页签时原卡没了，它那一排紧挨着的先往左补上（closeGap 有自己的用例）：
 * 把补完的样子当作「之前」，再查新卡只挤开了谁。
 */
function withGapClosed(transition: Transition, source: CardState): Transition {
  if (source.tabs.length !== 1 || source.status !== 'normal' || !isOnGrid(source)) {
    return transition;
  }
  const normalOthers = transition.before.cards.flatMap((card) =>
    card.id !== source.id && card.status === 'normal' && isOnGrid(card)
      ? [{ id: card.id, rect: card.rect }]
      : [],
  );
  const rectById = new Map(closeGap(normalOthers, source.rect).map((each) => [each.id, each.rect]));
  const cards = transition.before.cards.map((card) => {
    const rect = rectById.get(card.id);
    return rect === undefined || !isOnGrid(card) ? card : { ...card, rect };
  });
  return { ...transition, before: { ...transition.before, cards } };
}

function verifyMoveTab(transition: Transition, tabId: TabId, destination: TabDestination): void {
  const { before, after, label } = transition;
  const source = requireTab(before, tabId);
  expect(sortedTabIdsOf(after), `${label}：挪页签不增不减、id 不变`).toEqual(
    sortedTabIdsOf(before),
  );
  const isSourceLastTab = source.card.tabs.length === 1;
  const isToOwnCard = destination.kind === 'card' && destination.cardId === source.card.id;
  if (isSourceLastTab && isToOwnCard) {
    expect(after).toBe(before);
    return;
  }
  expectMaximizeAfterRemoval(transition, isSourceLastTab ? [source.card.id] : []);
  if (destination.kind === 'new-card') {
    verifyTabDetached(withGapClosed(transition, source.card), tabId, destination.rect);
    return;
  }
  if (destination.kind === 'beside') {
    const { card } = requireTab(transition.after, tabId);
    expect(cardIdsOf(transition.before), `${transition.label}：插到缝里的是一张新卡`).not.toContain(
      card.id,
    );
    expectBesideTarget(transition, { ...destination, card });
    return;
  }
  verifyTabInserted(transition, source, destination);
}

// ---------- 每种命令怎么挑输入、成功后查什么 ----------

const createCardKind: TrialKind = {
  name: 'createCard',
  prepare(state, random) {
    const viewCol = random.below(4) === 0 ? random.below(48) : state.scrollCol;
    const size = {
      w: random.between(MIN_CARD_SIZE.w, 20),
      h: random.between(MIN_CARD_SIZE.h, GRID_ROWS),
    };
    const at =
      random.below(2) === 0
        ? undefined
        : { col: viewCol + random.below(VISIBLE_COLS), row: random.below(GRID_ROWS) };
    return async (canvas) => {
      const { cardId, tabId } = await canvas.dispatch('createCard', {
        tab: NOTE,
        size,
        at,
        viewCol,
      });
      return (transition) => {
        expect(transition.after.scrollCol).toBe(viewCol);
        const created = requireCard(transition.after, cardId);
        expect(created.tabs.map((tab) => tab.id)).toEqual([tabId]);
        expect(created.status, '新建的卡是普通卡').toBe('normal');
        expect(sortedTabIdsOf(transition.after)).toEqual(
          [...sortedTabIdsOf(transition.before), tabId].toSorted(),
        );
        expectMaximizeAfterRemoval(transition, []);
        expectOnlyPushedAside(transition, { cardId, status: 'normal' });
      };
    };
  },
};

interface GridPlacementCommand {
  readonly name: string;
  readonly kind: 'move' | 'resize';
  readonly send: (
    canvas: CanvasInstance,
    input: { readonly cardId: CardId; readonly rect: GridRect },
  ) => Promise<void>;
  /** 按挑中的卡（可能挑到不存在的卡）算出这次要摆到哪。 */
  readonly pickRect: (state: CanvasState, random: Random, card: CardState | undefined) => GridRect;
}

/** 挪动和缩放只差「要去的位置怎么挑」：都是把一张占网格的卡摆到一个 rect，摆不下就报错。 */
function gridPlacementKind(command: GridPlacementCommand): TrialKind {
  return {
    name: command.name,
    prepare(state, random) {
      const target = pickCard(state, random);
      const cardId = target?.id ?? MISSING_CARD;
      const rect = command.pickRect(state, random, target);
      return async (canvas) => {
        await command.send(canvas, { cardId, rect });
        return (transition) => verifyPlacedOnGrid(transition, { cardId, rect, kind: command.kind });
      };
    },
  };
}

const TRIAL_KINDS: readonly TrialKind[] = [
  createCardKind,
  gridPlacementKind({
    name: 'moveCard',
    kind: 'move',
    send: (canvas, input) => canvas.dispatch('moveCard', input),
    pickRect: (state, random, card) => {
      if (card === undefined || !isOnGrid(card)) {
        return randomRect(state, random);
      }
      return shiftedRect(card.rect, random);
    },
  }),
  gridPlacementKind({
    name: 'resizeCard',
    kind: 'resize',
    send: (canvas, input) => canvas.dispatch('resizeCard', input),
    pickRect: (state, random, card) => {
      if (card === undefined || !isOnGrid(card)) {
        return randomRect(state, random);
      }
      return resizedRect(card.rect, random);
    },
  }),
  {
    // 拖整张卡放到空白处、并进别的卡分别由 moveCard、mergeCards 覆盖，这里只随机插到缝里
    name: 'dropCard',
    prepare(state, random) {
      const cardId = pickCardId(state, random);
      const to = {
        kind: 'beside',
        targetCardId: pickCardId(state, random),
        side: randomSide(random),
      } as const;
      return async (canvas) => {
        await canvas.dispatch('dropCard', { cardId, to, viewCol: state.scrollCol });
        return (transition) => {
          const card = requireCard(transition.after, cardId);
          const before = requireCard(transition.before, cardId);
          const size = isOnGrid(before) ? { w: before.rect.w, h: before.rect.h } : { w: 0, h: 0 };
          expectBesideTarget(transition, { ...to, card, size });
          expect(sortedTabIdsOf(transition.after), `${transition.label}：插到缝里不动页签`).toEqual(
            sortedTabIdsOf(transition.before),
          );
        };
      };
    },
  },
  {
    name: 'closeCard',
    prepare(state, random) {
      const cardId = pickCardId(state, random);
      return async (canvas) => {
        await canvas.dispatch('closeCard', { cardId, viewCol: 0 });
        return (transition) => {
          const closedTabIds = requireCard(transition.before, cardId).tabs.map((tab) => tab.id);
          expect(cardIdsOf(transition.after)).not.toContain(cardId);
          expect(sortedTabIdsOf(transition.after)).toEqual(
            sortedTabIdsOf(transition.before).filter((id) => !closedTabIds.includes(id)),
          );
          expectMaximizeAfterRemoval(transition, [cardId]);
          expectOthersInPlace(transition, []);
        };
      };
    },
  },
  {
    name: 'setCardStatus',
    prepare(state, random) {
      const cardId = pickCardId(state, random);
      const status = STATUSES[random.below(STATUSES.length)] ?? 'normal';
      const box = randomBox(random);
      const screenRect = randomScreenRect(random);
      const viewCol = random.below(4) === 0 ? random.below(48) : state.scrollCol;
      const request = { cardId, status, box, screenRect, viewCol };
      return async (canvas) => {
        await canvas.dispatch('setCardStatus', request);
        return (transition) => verifyStatusChange(transition, request);
      };
    },
  },
  {
    name: 'floatCard',
    prepare(state, random) {
      const cardId = pickFloatingCardId(state, random);
      const box = randomBox(random);
      return async (canvas) => {
        await canvas.dispatch('floatCard', { cardId, box });
        return (transition) => {
          const card = requireCard(transition.after, cardId);
          expect(placementOf(card), `${transition.label}：floatCard 只挪悬浮的卡`).toEqual({
            status: 'floating',
            box,
          });
          expectOthersInPlace(transition, [cardId]);
        };
      };
    },
  },
  {
    name: 'maximizeCard',
    prepare(state, random) {
      const cardId = random.below(3) === 0 ? null : pickCardId(state, random);
      return async (canvas) => {
        await canvas.dispatch('maximizeCard', { cardId });
        return (transition) => {
          expect(transition.after.maximizedCardId).toBe(cardId);
          expectOthersInPlace(transition, []);
        };
      };
    },
  },
  {
    name: 'mergeCards',
    prepare(state, random) {
      const sourceCardId = pickCardId(state, random);
      const targetCardId = pickCardId(state, random);
      return async (canvas) => {
        await canvas.dispatch('mergeCards', { sourceCardId, targetCardId, viewCol: 0 });
        return (transition) => {
          const source = requireCard(transition.before, sourceCardId);
          const target = requireCard(transition.before, targetCardId);
          const merged = requireCard(transition.after, targetCardId);
          expect(merged.tabs).toEqual([...target.tabs, ...source.tabs]);
          expect(merged.activeTabId).toBe(source.activeTabId);
          expect(placementOf(merged), '目标卡的位置不变').toEqual(placementOf(target));
          expect(cardIdsOf(transition.after)).not.toContain(sourceCardId);
          expect(sortedTabIdsOf(transition.after)).toEqual(sortedTabIdsOf(transition.before));
          expectMaximizeAfterRemoval(transition, [sourceCardId]);
          expectOthersInPlace(transition, []);
        };
      };
    },
  },
  {
    name: 'addTab',
    prepare(state, random) {
      const cardId = pickCardId(state, random);
      return async (canvas) => {
        const { tabId } = await canvas.dispatch('addTab', { cardId, tab: NOTE });
        return (transition) => {
          const before = requireCard(transition.before, cardId);
          const after = requireCard(transition.after, cardId);
          expect(after.tabs.map((tab) => tab.id)).toEqual([
            ...before.tabs.map((tab) => tab.id),
            tabId,
          ]);
          expect(after.activeTabId).toBe(tabId);
          expectOthersInPlace(transition, []);
        };
      };
    },
  },
  {
    name: 'closeTab',
    prepare(state, random) {
      const tabId = pickTabId(state, random);
      return async (canvas) => {
        await canvas.dispatch('closeTab', { tabId, viewCol: 0 });
        return (transition) => verifyCloseTab(transition, tabId);
      };
    },
  },
  {
    name: 'activateTab',
    prepare(state, random) {
      const tabId = pickTabId(state, random);
      return async (canvas) => {
        await canvas.dispatch('activateTab', { tabId });
        return (transition) => {
          expect(requireTab(transition.after, tabId).card.activeTabId).toBe(tabId);
          expectOthersInPlace(transition, []);
        };
      };
    },
  },
  {
    name: 'moveTab',
    prepare(state, random) {
      const tabId = pickTabId(state, random);
      const destination = randomDestination(state, random);
      return async (canvas) => {
        await canvas.dispatch('moveTab', { tabId, to: destination, viewCol: 0 });
        return (transition) => verifyMoveTab(transition, tabId, destination);
      };
    },
  },
  {
    name: 'scrollTo',
    prepare(_state, random) {
      const col = random.below(60);
      return async (canvas) => {
        await canvas.dispatch('scrollTo', { col });
        return (transition) => {
          expect(transition.after.scrollCol).toBe(col);
          expectOthersInPlace(transition, []);
        };
      };
    },
  },
];

const INSERT_SIDES: readonly InsertSide[] = ['left', 'right', 'top', 'bottom'];

function randomSide(random: Random): InsertSide {
  return INSERT_SIDES[random.below(INSERT_SIDES.length)] ?? 'left';
}

function randomDestination(state: CanvasState, random: Random): TabDestination {
  const choice = random.below(4);
  if (choice === 0) {
    return { kind: 'new-card', rect: randomRect(state, random) };
  }
  if (choice === 1) {
    const size = {
      w: random.between(MIN_CARD_SIZE.w, 12),
      h: random.between(MIN_CARD_SIZE.h, GRID_ROWS),
    };
    return {
      kind: 'beside',
      targetCardId: pickCardId(state, random),
      side: randomSide(random),
      size,
    };
  }
  const index = random.below(2) === 0 ? undefined : random.between(-1, 5);
  return { kind: 'card', cardId: pickCardId(state, random), index };
}

function expectCleanRejection(error: unknown, transition: Transition): void {
  const message = error instanceof Error ? error.message : String(error);
  const isExpected = EXPECTED_REJECTIONS.some((reason) => message.includes(reason));
  expect(isExpected, `${transition.label}：意外的错误 ${message}`).toBe(true);
  expect(transition.after, `${transition.label}：被拒的命令不该改状态`).toBe(transition.before);
}

/** 跑一步：挑一种命令、按当前状态挑输入、执行、检查。返回这条命令有没有被接受。 */
async function runStep(
  canvas: CanvasInstance,
  kind: TrialKind,
  context: { readonly random: Random; readonly label: string },
): Promise<boolean> {
  const before = canvas.getState();
  const trial = kind.prepare(before, context.random);
  let verify: Verify | undefined;
  try {
    verify = await trial(canvas);
  } catch (error) {
    expectCleanRejection(error, { before, after: canvas.getState(), label: context.label });
  }
  verify?.({ before, after: canvas.getState(), label: context.label });
  expectInvariants(canvas.getState(), context.label);
  return verify !== undefined;
}

function pickTrialKind(state: CanvasState, random: Random): TrialKind | undefined {
  // 卡少时多建卡：关卡、关页签、合并都会减少卡，不加偏向的话画布大多时候只有零到两张卡，合并、挪页签没有对象
  const isShortOfCards = state.cards.length < FEW_CARDS;
  if (isShortOfCards && random.below(2) === 0) {
    return createCardKind;
  }
  return TRIAL_KINDS[random.below(TRIAL_KINDS.length)];
}

/** 用一个种子随机连续调 `STEPS_PER_SEED` 条命令；返回每种命令被接受了几次。 */
async function runRandomSession(seed: number): Promise<Map<string, number>> {
  const random = createRandom(seed);
  const canvas = await startCanvas();
  const acceptedCounts = new Map<string, number>();
  for (let step = 0; step < STEPS_PER_SEED; step++) {
    const kind = pickTrialKind(canvas.getState(), random);
    if (kind === undefined) {
      continue;
    }
    const label = `种子 ${seed} 第 ${step} 步 ${kind.name}`;
    const isAccepted = await runStep(canvas, kind, { random, label });
    if (isAccepted) {
      acceptedCounts.set(kind.name, (acceptedCounts.get(kind.name) ?? 0) + 1);
    }
  }
  return acceptedCounts;
}

describe('画布模型的性质', () => {
  test.each(SEEDS)(
    '种子 %i：随机连续调几百条命令，每一步之后页签、卡片、重叠、挤占、三种状态的规则都成立',
    async (seed) => {
      const acceptedCounts = await runRandomSession(seed);
      for (const kind of TRIAL_KINDS) {
        expect(
          acceptedCounts.get(kind.name) ?? 0,
          `${kind.name} 被接受的次数太少，随机输入要调`,
        ).toBeGreaterThanOrEqual(MIN_ACCEPTED_PER_COMMAND);
      }
    },
  );
});
