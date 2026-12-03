import { GRID_ROWS, MIN_CARD_SIZE, type CardId, type TabId } from '@openatelier/sdk';
import { Context as RootContext } from 'cordis';
import { describe, expect, test, vi } from 'vitest';
import { cardIdSchema, tabIdSchema } from '../ids.ts';
import {
  isInsideCanvas,
  PIN_MAX_COLS,
  rectsOverlap,
  VISIBLE_COLS,
  type GridRect,
} from '../layout/grid.ts';
import { fillScreenRect } from '../layout/placement.ts';
import type { TabDestination } from './canvas-commands.ts';
import { canvasModel } from './canvas-model.ts';
import {
  requireCard,
  requireTab,
  scrollViewOf,
  zoneColumnCount,
  type CanvasState,
  type CardState,
  type TabLocation,
} from './canvas-state.ts';
import { createModelInstance, type ModelInstanceOf } from './model-instance.ts';

type CanvasInstance = ModelInstanceOf<typeof canvasModel>;

const NOTE = { component: 'openatelier.test/note', params: {} };
const EMPTY_PARAMS = { scrollCol: 0, cards: [] };
const MISSING_CARD = cardIdSchema.parse('card_missing');
const MISSING_TAB = tabIdSchema.parse('tab_missing');

/** 打开参数里的一张卡（id 是普通字符串，由模型按 schema 校验）。 */
function cardParams(name: string, cardRect: GridRect, isPinned = false) {
  return {
    id: `card_${name}`,
    rect: cardRect,
    isPinned,
    tabs: [{ id: `tab_${name}`, ...NOTE }],
    activeTabId: `tab_${name}`,
  };
}

function startCanvas(params: unknown = EMPTY_PARAMS): Promise<CanvasInstance> {
  return createModelInstance({
    parent: new RootContext(),
    id: 'canvas_test',
    definition: canvasModel,
    params,
  });
}

describe('画布模型的打开参数', () => {
  test('按参数建初始状态，没有放大的卡', async () => {
    const params = { scrollCol: 4, cards: [cardParams('a', { col: 0, row: 0, w: 8, h: 6 })] };
    const canvas = await startCanvas(params);
    expect(canvas.type).toBe('openatelier.core/canvas');
    expect(canvas.getState()).toEqual({ ...params, maximizedCardId: null });
  });

  test.each([
    ['卡比最小尺寸小', { scrollCol: 0, cards: [cardParams('a', { col: 0, row: 0, w: 3, h: 6 })] }],
    [
      '卡里没有页签',
      { scrollCol: 0, cards: [{ ...cardParams('a', { col: 0, row: 0, w: 8, h: 6 }), tabs: [] }] },
    ],
    [
      '卡片 id 不带前缀',
      { scrollCol: 0, cards: [{ ...cardParams('a', { col: 0, row: 0, w: 8, h: 6 }), id: 'a' }] },
    ],
    ['滚动位置是负数', { scrollCol: -1, cards: [] }],
  ])('参数不合 schema（%s）时建不起来', async (_reason, params) => {
    await expect(startCanvas(params)).rejects.toThrow('建不起来');
  });
});

describe('画布模型的命令', () => {
  test('createCard 返回新卡和新页签的 id，状态里多了这张卡，订阅者收到一次通知', async () => {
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
      cards: [
        {
          id: output.cardId,
          rect: { col: 3, row: 0, w: VISIBLE_COLS, h: GRID_ROWS },
          isPinned: false,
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
        tab: { component: '', params: {} },
        size: { w: 6, h: 6 },
        viewCol: 0,
      }),
    ).rejects.toThrow('expected string to have >=1 characters');
    expect(canvas.getState()).toBe(before);
  });

  test('moveCard、resizeCard 的 rect 小于最小尺寸时被 schema 拒；放不下、固定的卡、id 格式不对时被拒', async () => {
    const canvas = await startCanvas({
      scrollCol: 0,
      cards: [
        cardParams('a', { col: 0, row: 0, w: 8, h: 6 }),
        cardParams('b', { col: 10, row: 0, w: 8, h: 6 }),
        cardParams('p', { col: 0, row: 0, w: 8, h: 6 }, true),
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
      canvas.dispatch('moveCard', { cardId: cardA, rect: { col: 6, row: 0, w: 8, h: 6 } }),
    ).rejects.toThrow('这里放不下');
    await expect(
      canvas.dispatch('moveCard', {
        cardId: cardIdSchema.parse('card_p'),
        rect: { col: 0, row: 8, w: 8, h: 6 },
      }),
    ).rejects.toThrow('固定的卡不能拖动');
    await expect(
      // @ts-expect-error 故意传不带前缀的卡片 id
      canvas.dispatch('closeCard', { cardId: 'a', viewCol: 0 }),
    ).rejects.toThrow('卡片 id 要以 card_ 开头');
    expect(canvas.getState()).toBe(before);
    await canvas.dispatch('moveCard', { cardId: cardA, rect: { col: 0, row: 8, w: 8, h: 6 } });
    await canvas.dispatch('resizeCard', { cardId: cardA, rect: { col: 0, row: 8, w: 10, h: 8 } });
    expect(requireCard(canvas.getState(), cardA).rect).toEqual({ col: 0, row: 8, w: 10, h: 8 });
  });

  test('pinCard 返回 pinned、unpinned；固定区放不下时返回 zone-full，状态不变、不通知订阅者', async () => {
    const canvas = await startCanvas({
      scrollCol: 24,
      cards: [
        cardParams('p', { col: 0, row: 0, w: PIN_MAX_COLS, h: 16 }, true),
        cardParams('a', { col: 30, row: 0, w: 8, h: 6 }),
        cardParams('b', { col: 40, row: 0, w: 8, h: 6 }),
      ],
    });
    const cardA = cardIdSchema.parse('card_a');
    const cardP = cardIdSchema.parse('card_p');
    await canvas.dispatch('maximizeCard', { cardId: cardA });
    const beforeFull = canvas.getState();
    const listener = vi.fn<() => void>();
    canvas.subscribe(listener);
    await expect(
      canvas.dispatch('pinCard', { cardId: cardA, isPinned: true, viewCol: 24 }),
    ).resolves.toBe('zone-full');
    expect(canvas.getState()).toBe(beforeFull);
    expect(listener).not.toHaveBeenCalled();

    await expect(
      canvas.dispatch('pinCard', { cardId: cardP, isPinned: false, viewCol: 24 }),
    ).resolves.toBe('unpinned');
    expect(canvas.getState().scrollCol).toBe(0);
    expect(canvas.getState().maximizedCardId).toBeNull();
    expect(requireCard(canvas.getState(), cardP).isPinned).toBe(false);

    await expect(
      canvas.dispatch('pinCard', { cardId: cardA, isPinned: true, viewCol: 0 }),
    ).resolves.toBe('pinned');
    expect(requireCard(canvas.getState(), cardA)).toMatchObject({
      isPinned: true,
      rect: { col: 0, row: 0, w: 8, h: 6 },
    });
    expect(canvas.getState().scrollCol).toBe(8);
  });

  test('maximizeCard 放大和还原；放大不存在的卡时被拒', async () => {
    const canvas = await startCanvas({
      scrollCol: 0,
      cards: [cardParams('a', { col: 0, row: 0, w: 8, h: 6 })],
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
      cards: [cardParams('a', { col: 0, row: 0, w: 8, h: 6 })],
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

  test('mergeCards 后被拖的卡消失；closeCard 后剩下那张铺满', async () => {
    const canvas = await startCanvas({
      scrollCol: 0,
      cards: [
        cardParams('a', { col: 0, row: 0, w: 8, h: 6 }),
        cardParams('b', { col: 10, row: 0, w: 8, h: 6 }),
        cardParams('c', { col: 20, row: 0, w: 8, h: 6 }),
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
    expect(requireCard(canvas.getState(), cardB).rect).toEqual({
      col: 0,
      row: 0,
      w: VISIBLE_COLS,
      h: GRID_ROWS,
    });
  });

  test('moveTab 换卡、拖出成新卡；目的地种类不对、新卡太小时被拒', async () => {
    const canvas = await startCanvas({
      scrollCol: 0,
      cards: [
        cardParams('a', { col: 0, row: 0, w: 8, h: 6 }),
        cardParams('b', { col: 10, row: 0, w: 8, h: 6 }),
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
    expect(card.rect).toEqual({ col: 40, row: 0, w: 6, h: 6 });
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

// ---------- 性质测试：固定种子的伪随机命令序列，每一步之后检查不变量 ----------

const SEEDS = [1, 42, 2026];
const STEPS_PER_SEED = 600;
const MIN_ACCEPTED_PER_COMMAND = 3;
const FEW_CARDS = 5;

/** 被拒是正常的：随机挑的位置放不下、拖固定的卡、并进自己、目标不存在。别的错误都算 bug。 */
const EXPECTED_REJECTIONS = [
  '这里放不下',
  '固定的卡不能拖动',
  '不能把卡并进它自己',
  '画布上没有卡片',
  '画布上没有页签',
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

function resizedRect(card: CardState, random: Random): GridRect {
  const col = Math.max(0, card.rect.col + random.between(-2, 2));
  const row = Math.min(
    Math.max(0, card.rect.row + random.between(-2, 2)),
    GRID_ROWS - MIN_CARD_SIZE.h,
  );
  // 固定的卡故意偶尔超出固定区 2 列，走「超出固定区」那条路
  const widestW = card.isPinned ? PIN_MAX_COLS + 2 - col : 16;
  const w = random.between(MIN_CARD_SIZE.w, Math.max(MIN_CARD_SIZE.w, widestW));
  return { col, row, w, h: random.between(MIN_CARD_SIZE.h, GRID_ROWS - row) };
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

// ---------- 每一步之后都成立的不变量 ----------

function expectValidCard(card: CardState, label: string): void {
  const where = `${label}：卡 ${card.id}`;
  expect(card.tabs.length, `${where} 没有页签`).toBeGreaterThan(0);
  expect(
    card.tabs.map((tab) => tab.id),
    `${where} 的当前页签不在它里面`,
  ).toContain(card.activeTabId);
  expect(isInsideCanvas(card.rect), `${where} 越出画布`).toBe(true);
  expect(card.rect.w, `${where} 比最小宽度窄`).toBeGreaterThanOrEqual(MIN_CARD_SIZE.w);
  expect(card.rect.h, `${where} 比最小高度矮`).toBeGreaterThanOrEqual(MIN_CARD_SIZE.h);
}

function expectNoOverlapWithinZones(cards: readonly CardState[], label: string): void {
  cards.forEach((card, index) => {
    const overlapping = cards
      .slice(index + 1)
      .filter((other) => other.isPinned === card.isPinned && rectsOverlap(card.rect, other.rect));
    expect(
      overlapping.map((other) => other.id),
      `${label}：${card.id} 跟同一区的卡重叠`,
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
  expectNoOverlapWithinZones(state.cards, label);
  expect(zoneColumnCount(state.cards), `${label}：固定区超宽`).toBeLessThanOrEqual(PIN_MAX_COLS);
  expect(state.scrollCol, `${label}：滚动位置是负数`).toBeGreaterThanOrEqual(0);
  if (state.maximizedCardId !== null) {
    expect(cardIds, `${label}：放大的卡已经不在画布上`).toContain(state.maximizedCardId);
  }
}

// ---------- 按命令检查的规则 ----------

/** 命令前就有、命令后还在、又不在 `changedCardIds` 里的卡，位置和是否固定都没变。 */
function expectOthersInPlace(transition: Transition, changedCardIds: readonly CardId[]): void {
  const { before, after, label } = transition;
  const keptCards = after.cards.filter((card) => !changedCardIds.includes(card.id));
  for (const card of keptCards) {
    const previous = before.cards.find((each) => each.id === card.id);
    if (previous === undefined) {
      continue;
    }
    expect({ rect: card.rect, isPinned: card.isPinned }, `${label}：${card.id} 不该动`).toEqual({
      rect: previous.rect,
      isPinned: previous.isPinned,
    });
  }
}

/** 会铺满的命令之后：只剩一张没固定的卡时它铺满当前这一屏；别的卡（除了 `changedCardIds`）不动。 */
function expectFilledLayout(transition: Transition, changedCardIds: readonly CardId[]): void {
  const { after, label } = transition;
  const scrollCards = after.cards.filter((card) => !card.isPinned);
  const [loneCard] = scrollCards;
  if (scrollCards.length !== 1 || loneCard === undefined) {
    expectOthersInPlace(transition, changedCardIds);
    return;
  }
  const filledRect = fillScreenRect(scrollViewOf(after.cards, after.scrollCol));
  expect(loneCard.rect, `${label}：唯一那张没固定的卡要铺满这一屏`).toEqual(filledRect);
  expectOthersInPlace(transition, [...changedCardIds, loneCard.id]);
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

/** 固定、取消固定前后，滚动画布里其他卡在屏幕上不动：滚动位置随固定区宽度同步移动。 */
function expectScrollCardsStillOnScreen(
  transition: Transition,
  request: { readonly cardId: CardId; readonly viewCol: number },
): void {
  const { before, after, label } = transition;
  const zoneBefore = zoneColumnCount(before.cards);
  const zoneAfter = zoneColumnCount(after.cards);
  const shiftedCol = request.viewCol + zoneAfter - zoneBefore;
  expect(after.scrollCol, `${label}：滚动位置要随固定区宽度同步移动`).toBe(Math.max(0, shiftedCol));
  // 滚到最左边只能停在 0，这时滚动画布里的卡会跟着挪，按设计不检查
  if (shiftedCol < 0) {
    return;
  }
  const otherScrollCards = after.cards.filter(
    (card) => !card.isPinned && card.id !== request.cardId,
  );
  for (const card of otherScrollCards) {
    const previous = requireCard(before, card.id);
    const screenColBefore = zoneBefore + previous.rect.col - request.viewCol;
    const screenColAfter = zoneAfter + card.rect.col - after.scrollCol;
    expect(screenColAfter, `${label}：${card.id} 在屏幕上动了`).toBe(screenColBefore);
  }
}

interface PinRequest {
  readonly cardId: CardId;
  readonly isPinned: boolean;
  readonly viewCol: number;
  readonly status: 'pinned' | 'unpinned' | 'zone-full';
}

function verifyPin(transition: Transition, request: PinRequest): void {
  const { before, after, label } = transition;
  const target = requireCard(before, request.cardId);
  if (target.isPinned === request.isPinned) {
    expect(after, `${label}：已经是要的状态时原样返回`).toBe(before);
    return;
  }
  if (request.status === 'zone-full') {
    expect(request.isPinned, `${label}：只有固定才会放不下`).toBe(true);
    expect(after, `${label}：固定区放不下时状态不变`).toBe(before);
    return;
  }
  expect(request.status).toBe(request.isPinned ? 'pinned' : 'unpinned');
  expect(requireCard(after, request.cardId).isPinned).toBe(request.isPinned);
  expect(after.maximizedCardId, `${label}：固定、取消固定要清掉放大`).toBeNull();
  expectScrollCardsStillOnScreen(transition, request);
  if (!request.isPinned) {
    expectFilledLayout(transition, [request.cardId]);
    return;
  }
  const pinned = requireCard(after, request.cardId);
  expect({ row: pinned.rect.row, h: pinned.rect.h }, `${label}：固定保留行和高`).toEqual({
    row: target.rect.row,
    h: target.rect.h,
  });
  expectOthersInPlace(transition, [request.cardId]);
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
    expectFilledLayout(transition, []);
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
  if (isSourceStillThere) {
    expectOthersInPlace(transition, []);
    return;
  }
  expectFilledLayout(transition, []);
}

function verifyTabDetached(transition: Transition, tabId: TabId, newRect: GridRect): void {
  const { before, after, label } = transition;
  const { card } = requireTab(after, tabId);
  expect(cardIdsOf(before), `${label}：拖出来要是一张新卡`).not.toContain(card.id);
  expect(card).toMatchObject({ rect: newRect, isPinned: false, activeTabId: tabId });
  expect(card.tabs.map((tab) => tab.id)).toEqual([tabId]);
  // 拖出成新卡不铺满：原来的卡都不动
  expectOthersInPlace(transition, []);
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
    verifyTabDetached(transition, tabId, destination.rect);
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
        expect(requireCard(transition.after, cardId).tabs.map((tab) => tab.id)).toEqual([tabId]);
        expect(sortedTabIdsOf(transition.after)).toEqual(
          [...sortedTabIdsOf(transition.before), tabId].toSorted(),
        );
        expectMaximizeAfterRemoval(transition, []);
        expectFilledLayout(transition, [cardId]);
      };
    };
  },
};

const TRIAL_KINDS: readonly TrialKind[] = [
  createCardKind,
  {
    name: 'moveCard',
    prepare(state, random) {
      const target = pickCard(state, random);
      const cardId = target?.id ?? MISSING_CARD;
      const newRect =
        target === undefined ? randomRect(state, random) : shiftedRect(target.rect, random);
      return async (canvas) => {
        await canvas.dispatch('moveCard', { cardId, rect: newRect });
        return (transition) => {
          expect(requireCard(transition.after, cardId).rect).toEqual(newRect);
          expectOthersInPlace(transition, [cardId]);
        };
      };
    },
  },
  {
    name: 'resizeCard',
    prepare(state, random) {
      const target = pickCard(state, random);
      const cardId = target?.id ?? MISSING_CARD;
      const newRect =
        target === undefined ? randomRect(state, random) : resizedRect(target, random);
      return async (canvas) => {
        await canvas.dispatch('resizeCard', { cardId, rect: newRect });
        return (transition) => {
          expect(requireCard(transition.after, cardId).rect).toEqual(newRect);
          expectOthersInPlace(transition, [cardId]);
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
          expectFilledLayout(transition, []);
        };
      };
    },
  },
  {
    name: 'pinCard',
    prepare(state, random) {
      const cardId = pickCardId(state, random);
      // 多固定少取消，固定区才会被占满，走到「放不下」那条路
      const isPinned = random.below(4) !== 0;
      const viewCol = state.scrollCol;
      return async (canvas) => {
        const status = await canvas.dispatch('pinCard', { cardId, isPinned, viewCol });
        return (transition) => verifyPin(transition, { cardId, isPinned, viewCol, status });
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
          expect(cardIdsOf(transition.after)).not.toContain(sourceCardId);
          expect(sortedTabIdsOf(transition.after)).toEqual(sortedTabIdsOf(transition.before));
          expectMaximizeAfterRemoval(transition, [sourceCardId]);
          expectFilledLayout(transition, []);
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

function randomDestination(state: CanvasState, random: Random): TabDestination {
  if (random.below(3) === 0) {
    return { kind: 'new-card', rect: randomRect(state, random) };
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
    '种子 %i：随机连续调几百条命令，每一步之后页签、卡片、重叠、铺满、固定的规则都成立',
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
