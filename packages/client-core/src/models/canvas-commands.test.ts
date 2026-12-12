import { cardIdSchema, tabIdSchema } from '@openatelier/sdk';
import type { CardId, TabId } from '@openatelier/sdk';
import { describe, expect, test } from 'vitest';
import {
  CARD_GAP,
  cardPixelSize,
  HOME_CAMERA,
  rectsOverlap,
  type CanvasView,
  type CellSize,
  type WorldRect,
} from '../layout/world.ts';
import {
  activateTab,
  addTab,
  closeCard,
  closeOtherTabs,
  closeTab,
  createCard,
  fillBlankTab,
  maximizeCard,
  mergeCards,
  moveCard,
  moveCards,
  moveTab,
  raiseCard,
  renameTab,
  reopenClosed,
  setCamera,
} from './canvas-commands.ts';
import {
  BLANK_CARD_SIZE,
  RECENTLY_CLOSED_LIMIT,
  requireCard,
  requireTab,
  type CanvasState,
  type CardState,
} from './canvas-state.ts';

const NOTE = { kind: 'content', component: 'openatelier.test/note', params: {} } as const;
const BLANK = { kind: 'blank' } as const;
/** 一格 50 × 50 像素：格子换像素好算。 */
const CELL: CellSize = { w: 50, h: 50 };
/** 眼前是世界的 (0, 0) 起 1600 × 800 那一块。 */
const VIEW: CanvasView = { viewport: { x: 0, y: 0, w: 1600, h: 800 }, cell: CELL };
const EIGHT_BY_EIGHT = cardPixelSize({ w: 8, h: 8 }, CELL);

interface CardSpec {
  readonly name: string;
  readonly rect: WorldRect;
  /** 叠放先后，默认 1。 */
  readonly z?: number;
  /** 页签的名字，默认只有一个和卡同名的页签。 */
  readonly tabs?: readonly string[];
  /** 当前页签的名字，默认第一个。 */
  readonly active?: string;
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
    z: spec.z ?? 1,
    tabs: tabNames.map((name) => ({ id: tabId(name), ...NOTE })),
    activeTabId: tabId(spec.active ?? tabNames[0] ?? spec.name),
  };
}

function canvas(
  cards: readonly CardState[],
  options: { readonly maximized?: string } = {},
): CanvasState {
  const maximizedCardId = options.maximized === undefined ? null : cardId(options.maximized);
  return { camera: HOME_CAMERA, cards, groupCards: {}, maximizedCardId, recentlyClosed: [] };
}

function rectOf(state: CanvasState, name: string): WorldRect {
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

function newCardOf(state: CanvasState, created: CardId): CardState {
  return requireCard(state, created);
}

describe('createCard（需求 0186）', () => {
  test('新卡里可以是一个空白页签；大小按格子换成像素，每格一份、扣掉一个缝；排在最上面', () => {
    const below = card({ name: 'a', rect: { x: 0, y: 0, w: 300, h: 300 }, z: 4 });
    const { state, output } = createCard(canvas([below]), {
      tab: BLANK,
      size: BLANK_CARD_SIZE,
      view: VIEW,
    });
    const created = newCardOf(state, output.cardId);
    expect(created.tabs).toEqual([{ id: output.tabId, kind: 'blank' }]);
    expect(created.rect).toMatchObject({ w: 8 * 50 - CARD_GAP, h: 8 * 50 - CARD_GAP });
    expect(created.z).toBe(5);
  });

  test('空画布上新建：放在眼前这一屏的左上角，离视口边一个缝', () => {
    const view = { ...VIEW, viewport: { x: 3000, y: -200, w: 1600, h: 800 } };
    const { state, output } = createCard(canvas([]), { tab: NOTE, size: { w: 8, h: 8 }, view });
    expect(rectOf(state, output.cardId.replace('card_', ''))).toEqual({
      x: 3000 + CARD_GAP,
      y: -200 + CARD_GAP,
      ...EIGHT_BY_EIGHT,
    });
  });

  test('眼前有卡时找空位：先上后下、先左后右，不跟谁重叠、都隔一个缝', () => {
    const cards = [
      card({ name: 'a', rect: { x: 12, y: 12, w: 600, h: 300 } }),
      card({ name: 'b', rect: { x: 700, y: 12, w: 500, h: 700 } }),
    ];
    const { state, output } = createCard(canvas(cards), {
      tab: NOTE,
      size: { w: 6, h: 6 },
      view: VIEW,
    });
    const created = newCardOf(state, output.cardId).rect;
    expect(created).toEqual({ x: 1200 + CARD_GAP, y: 12, ...cardPixelSize({ w: 6, h: 6 }, CELL) });
    for (const other of cards) {
      expect(rectsOverlap(created, other.rect)).toBe(false);
    }
  });

  test('眼前这一屏放不下：接在这条横带上最右边那张卡的右边，照样不叠', () => {
    const wall = card({ name: 'wall', rect: { x: 0, y: 0, w: 1600, h: 800 } });
    const { state, output } = createCard(canvas([wall]), {
      tab: NOTE,
      size: { w: 8, h: 8 },
      view: VIEW,
    });
    expect(newCardOf(state, output.cardId).rect).toEqual({
      x: 1600 + CARD_GAP,
      y: CARD_GAP,
      ...EIGHT_BY_EIGHT,
    });
  });

  test('右键点的地方空着：左上角就在那里；被占了在 300 像素内找最近的空位', () => {
    const cards = [card({ name: 'a', rect: { x: 0, y: 0, w: 400, h: 400 } })];
    const free = createCard(canvas(cards), {
      tab: BLANK,
      size: BLANK_CARD_SIZE,
      view: VIEW,
      at: { x: 600, y: 100 },
    });
    expect(newCardOf(free.state, free.output.cardId).rect).toMatchObject({ x: 600, y: 100 });
    const taken = createCard(canvas(cards), {
      tab: BLANK,
      size: BLANK_CARD_SIZE,
      view: VIEW,
      at: { x: 300, y: 50 },
    });
    const moved = newCardOf(taken.state, taken.output.cardId).rect;
    expect(moved).toMatchObject({ x: 400 + CARD_GAP, y: 50 });
    expect(rectsOverlap(moved, cards[0]?.rect ?? moved)).toBe(false);
  });

  test('右键点在一片挤满的地方、300 像素内都没空位：就照点的地方放，叠在上面', () => {
    const wall = card({ name: 'wall', rect: { x: -2000, y: -2000, w: 4000, h: 4000 } });
    const { state, output } = createCard(canvas([wall]), {
      tab: BLANK,
      size: BLANK_CARD_SIZE,
      view: VIEW,
      at: { x: 100, y: 100 },
    });
    expect(newCardOf(state, output.cardId).rect).toMatchObject({ x: 100, y: 100 });
  });

  test('⌘D、⇧⌘D：放在一张卡右边（顶对齐）或下面（左对齐），挡路的卡跳过去接着找', () => {
    const source = card({ name: 'src', rect: { x: 0, y: 0, w: 400, h: 300 } });
    const blocker = card({ name: 'block', rect: { x: 420, y: 100, w: 200, h: 100 } });
    const right = createCard(canvas([source, blocker]), {
      tab: BLANK,
      size: BLANK_CARD_SIZE,
      view: VIEW,
      beside: { cardId: cardId('src'), side: 'right' },
    });
    expect(newCardOf(right.state, right.output.cardId).rect).toMatchObject({
      x: 620 + CARD_GAP,
      y: 0,
    });
    const below = createCard(canvas([source]), {
      tab: BLANK,
      size: BLANK_CARD_SIZE,
      view: VIEW,
      beside: { cardId: cardId('src'), side: 'bottom' },
    });
    expect(newCardOf(below.state, below.output.cardId).rect).toMatchObject({
      x: 0,
      y: 300 + CARD_GAP,
    });
  });

  test('接连在同一张卡右边开五张：排成一行，都不叠', () => {
    let state = canvas([card({ name: 'src', rect: { x: 0, y: 0, w: 300, h: 300 } })]);
    for (let index = 0; index < 5; index += 1) {
      state = createCard(state, {
        tab: NOTE,
        size: { w: 4, h: 4 },
        view: VIEW,
        beside: { cardId: cardId('src'), side: 'right' },
      }).state;
    }
    const rects = state.cards.map((each) => each.rect);
    expect(new Set(rects.map((rect) => rect.y))).toEqual(new Set([0]));
    for (const [index, rect] of rects.entries()) {
      for (const other of rects.slice(index + 1)) {
        expect(rectsOverlap(rect, other)).toBe(false);
      }
    }
  });

  test('beside 指的卡不在画布上时报错；每次新建的卡和页签 id 都不一样', () => {
    expect(() =>
      createCard(canvas([]), {
        tab: BLANK,
        size: BLANK_CARD_SIZE,
        view: VIEW,
        beside: { cardId: cardId('missing'), side: 'right' },
      }),
    ).toThrow('画布上没有卡片 card_missing');
    const first = createCard(canvas([]), { tab: NOTE, size: BLANK_CARD_SIZE, view: VIEW });
    const second = createCard(first.state, { tab: NOTE, size: BLANK_CARD_SIZE, view: VIEW });
    expect(second.output.cardId).not.toBe(first.output.cardId);
    expect(second.output.tabId).not.toBe(first.output.tabId);
  });
});

describe('moveCards（需求 0194）', () => {
  const left = card({ name: 'a', rect: { x: 0, y: 0, w: 400, h: 300 } });
  const middle = card({ name: 'b', rect: { x: 500, y: 0, w: 400, h: 300 } });
  const right = card({ name: 'c', rect: { x: 1000, y: 0, w: 400, h: 300 } });

  test('一次摆好几张，只动给了的；没给的还是原来那个对象', () => {
    const next = moveCards(canvas([left, middle, right]), [
      { cardId: cardId('a'), rect: { x: 0, y: 500, w: 400, h: 300 } },
      { cardId: cardId('c'), rect: { x: 412, y: 500, w: 400, h: 300 } },
    ]);
    expect(rectOf(next, 'a')).toEqual({ x: 0, y: 500, w: 400, h: 300 });
    expect(rectOf(next, 'c')).toEqual({ x: 412, y: 500, w: 400, h: 300 });
    expect(next.cards[1]).toBe(middle);
  });

  test('都没挪地方时原样返回；有一张卡不在就整批不改、报错', () => {
    const before = canvas([left, middle]);
    expect(moveCards(before, [{ cardId: cardId('a'), rect: { ...left.rect } }])).toBe(before);
    expect(() =>
      moveCards(before, [
        { cardId: cardId('a'), rect: { x: 9, y: 9, w: 400, h: 300 } },
        { cardId: cardId('missing'), rect: left.rect },
      ]),
    ).toThrow('画布上没有卡片 card_missing');
    expect(rectOf(before, 'a')).toEqual(left.rect);
  });
});

describe('moveCard（需求 0186）', () => {
  const left = card({ name: 'a', rect: { x: 0, y: 0, w: 400, h: 300 } });
  const right = card({ name: 'b', rect: { x: 500, y: 0, w: 400, h: 300 } });

  test('挪位置、改大小都只动这一张，别的卡还是原来那个对象；盖到别的卡上也行', () => {
    const over = { x: 300, y: 100, w: 640.5, h: 280 };
    const next = moveCard(canvas([left, right]), cardId('a'), over);
    expect(rectOf(next, 'a')).toEqual(over);
    expect(next.cards[1]).toBe(right);
  });

  test('没挪地方时原样返回；卡不存在时报错', () => {
    const before = canvas([left]);
    expect(moveCard(before, cardId('a'), { ...left.rect })).toBe(before);
    expect(() => moveCard(before, cardId('missing'), left.rect)).toThrow(
      '画布上没有卡片 card_missing',
    );
  });
});

describe('raiseCard 和 setCamera（需求 0186）', () => {
  test('点一下排到最上面；已经独自在最上面就原样返回；跟别的卡一样高时也往上排', () => {
    const cards = [
      card({ name: 'a', rect: { x: 0, y: 0, w: 100, h: 100 }, z: 1 }),
      card({ name: 'b', rect: { x: 50, y: 50, w: 100, h: 100 }, z: 3 }),
      card({ name: 'c', rect: { x: 90, y: 90, w: 100, h: 100 }, z: 3 }),
    ];
    const raised = raiseCard(canvas(cards), cardId('a'));
    expect(requireCard(raised, cardId('a')).z).toBe(4);
    expect(raiseCard(raised, cardId('a'))).toBe(raised);
    expect(requireCard(raiseCard(canvas(cards), cardId('b')), cardId('b')).z).toBe(4);
  });

  test('setCamera 只换镜头，卡不动', () => {
    const before = canvas([card({ name: 'a', rect: { x: 0, y: 0, w: 100, h: 100 } })]);
    const next = setCamera(before, { x: -40, y: 300, zoom: 0.5 });
    expect(next.camera).toEqual({ x: -40, y: 300, zoom: 0.5 });
    expect(next.cards).toBe(before.cards);
  });
});

describe('closeCard', () => {
  const cards = [
    card({ name: 'a', rect: { x: 0, y: 0, w: 400, h: 300 } }),
    card({ name: 'b', rect: { x: 500, y: 0, w: 400, h: 300 } }),
  ];

  test('关掉一张卡连同它的页签，别的卡不动；关掉的是放大的卡时清掉放大，关别的卡时放大不变', () => {
    const next = closeCard(canvas(cards), cardId('a'));
    expect(cardNamesOf(next)).toEqual(['b']);
    expect(next.cards[0]).toBe(cards[1]);
    expect(closeCard(canvas(cards, { maximized: 'a' }), cardId('a')).maximizedCardId).toBeNull();
    expect(closeCard(canvas(cards, { maximized: 'b' }), cardId('a')).maximizedCardId).toBe(
      cardId('b'),
    );
  });

  test('卡不存在时报错', () => {
    expect(() => closeCard(canvas(cards), cardId('missing'))).toThrow(
      '画布上没有卡片 card_missing',
    );
  });
});

describe('maximizeCard', () => {
  const cards = [
    card({ name: 'a', rect: { x: 0, y: 0, w: 400, h: 300 } }),
    card({ name: 'b', rect: { x: 500, y: 0, w: 400, h: 300 } }),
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

function mergeAIntoB(state: CanvasState): CanvasState {
  return mergeCards(state, { sourceCardId: cardId('a'), targetCardId: cardId('b') });
}

describe('mergeCards', () => {
  const source = card({
    name: 'a',
    rect: { x: 0, y: 0, w: 400, h: 300 },
    tabs: ['a1', 'a2'],
    active: 'a2',
  });
  const target = card({ name: 'b', rect: { x: 500, y: 0, w: 400, h: 300 }, tabs: ['b1', 'b2'] });
  const bystander = card({ name: 'c', rect: { x: 1000, y: 0, w: 400, h: 300 } });

  test('页签按顺序接在目标卡后面，当前页签换成被拖的卡原来的当前页签，被拖的卡消失，目标卡位置不变', () => {
    const next = mergeAIntoB(canvas([source, target, bystander]));
    expect(cardNamesOf(next)).toEqual(['b', 'c']);
    expect(tabNamesOf(next, 'b')).toEqual(['b1', 'b2', 'a1', 'a2']);
    expect(activeTabOf(next, 'b')).toBe(tabId('a2'));
    expect(rectOf(next, 'b')).toEqual(target.rect);
    expect(next.cards[1]).toBe(bystander);
  });

  test('给了插入位置：页签按顺序插在目标卡页签条的那个位置；位置超过页签数就排到最后', () => {
    const state = canvas([source, target]);
    const atFront = mergeCards(state, {
      sourceCardId: cardId('a'),
      targetCardId: cardId('b'),
      index: 0,
    });
    expect(tabNamesOf(atFront, 'b')).toEqual(['a1', 'a2', 'b1', 'b2']);
    const between = mergeCards(state, {
      sourceCardId: cardId('a'),
      targetCardId: cardId('b'),
      index: 1,
    });
    expect(tabNamesOf(between, 'b')).toEqual(['b1', 'a1', 'a2', 'b2']);
    const beyond = mergeCards(state, {
      sourceCardId: cardId('a'),
      targetCardId: cardId('b'),
      index: 9,
    });
    expect(tabNamesOf(beyond, 'b')).toEqual(['b1', 'b2', 'a1', 'a2']);
  });

  test('被并掉的是放大的卡时清掉放大；目标卡是放大的卡时保留', () => {
    const cards = [source, target, bystander];
    expect(mergeAIntoB(canvas(cards, { maximized: 'a' })).maximizedCardId).toBeNull();
    expect(mergeAIntoB(canvas(cards, { maximized: 'b' })).maximizedCardId).toBe(cardId('b'));
  });

  test('并进自己、任一张卡不存在时报错', () => {
    const before = canvas([source, target]);
    expect(() =>
      mergeCards(before, { sourceCardId: cardId('a'), targetCardId: cardId('a') }),
    ).toThrow('不能把卡并进它自己');
    expect(() =>
      mergeCards(before, { sourceCardId: cardId('missing'), targetCardId: cardId('b') }),
    ).toThrow('画布上没有卡片 card_missing');
    expect(() =>
      mergeCards(before, { sourceCardId: cardId('a'), targetCardId: cardId('missing') }),
    ).toThrow('画布上没有卡片 card_missing');
  });
});

describe('addTab', () => {
  test('新页签接在最后并切过去，别的卡不动', () => {
    const other = card({ name: 'b', rect: { x: 500, y: 0, w: 400, h: 300 } });
    const before = canvas([card({ name: 'a', rect: { x: 0, y: 0, w: 400, h: 300 } }), other]);
    const { state, output } = addTab(before, cardId('a'), {
      kind: 'content',
      component: 'openatelier.test/counter',
      params: { start: 1 },
    });
    const updated = requireCard(state, cardId('a'));
    expect(output.tabId.startsWith('tab_')).toBe(true);
    expect(updated.tabs).toEqual([
      { id: tabId('a'), ...NOTE },
      {
        id: output.tabId,
        kind: 'content',
        component: 'openatelier.test/counter',
        params: { start: 1 },
      },
    ]);
    expect(updated.activeTabId).toBe(output.tabId);
    expect(rectOf(state, 'a')).toEqual({ x: 0, y: 0, w: 400, h: 300 });
    expect(state.cards[1]).toBe(other);
  });

  test('加空白页签：接在最后并切过去，它只有 id', () => {
    const before = canvas([card({ name: 'a', rect: { x: 0, y: 0, w: 400, h: 300 } })]);
    const { state, output } = addTab(before, cardId('a'), BLANK);
    const updated = requireCard(state, cardId('a'));
    expect(updated.tabs).toEqual([
      { id: tabId('a'), ...NOTE },
      { id: output.tabId, kind: 'blank' },
    ]);
    expect(updated.activeTabId).toBe(output.tabId);
  });

  test('卡不存在时报错', () => {
    expect(() => addTab(canvas([]), cardId('missing'), NOTE)).toThrow(
      '画布上没有卡片 card_missing',
    );
  });
});

const COUNTER = { kind: 'content', component: 'openatelier.test/counter', params: {} } as const;
/** 计数器想要的大小：比空白卡高，占满一屏高。 */
const TALL = { w: 8, h: 16 } as const;

/** 只有一个空白页签（页签和卡同名）的卡。 */
function blankCard(spec: CardSpec): CardState {
  return { ...card(spec), tabs: [{ id: tabId(spec.name), ...BLANK }] };
}

const BLANK_PX = cardPixelSize(BLANK_CARD_SIZE, CELL);

describe('fillBlankTab', () => {
  test('空白页签原地换成内容页签：id 和在页签条里的位置不变，切成当前页签；卡里还有别的页签，位置大小都不变', () => {
    const base = card({
      name: 'a',
      rect: { x: 100, y: 50, ...BLANK_PX },
      tabs: ['a1', 'a2', 'a3'],
      active: 'a3',
    });
    const before = canvas([
      { ...base, tabs: base.tabs.with(1, { id: tabId('a2'), kind: 'blank' }) },
    ]);
    const next = fillBlankTab(before, { tabId: tabId('a2'), tab: COUNTER, size: TALL, cell: CELL });
    const filled = requireCard(next, cardId('a'));
    expect(filled.tabs[1]).toEqual({ id: tabId('a2'), ...COUNTER });
    expect(filled.activeTabId).toBe(tabId('a2'));
    expect(filled.rect).toEqual(base.rect);
  });

  test('刚新增的空白卡长到这种卡想要的大小：左上角不动，往右往下长，不挤别的卡（需求 0153）', () => {
    const neighbor = card({ name: 'n', rect: { x: 400, y: 0, w: 300, h: 300 } });
    const before = canvas([blankCard({ name: 'a', rect: { x: 0, y: 0, ...BLANK_PX } }), neighbor]);
    const next = fillBlankTab(before, { tabId: tabId('a'), tab: COUNTER, size: TALL, cell: CELL });
    expect(rectOf(next, 'a')).toEqual({ x: 0, y: 0, ...cardPixelSize(TALL, CELL) });
    expect(next.cards[1]).toBe(neighbor);
  });

  test('空白卡大小被调过（不是新增时的大小）就不改大小', () => {
    const resized = { x: 0, y: 0, w: BLANK_PX.w + 40, h: BLANK_PX.h };
    const next = fillBlankTab(canvas([blankCard({ name: 'a', rect: resized })]), {
      tabId: tabId('a'),
      tab: COUNTER,
      size: TALL,
      cell: CELL,
    });
    expect(rectOf(next, 'a')).toEqual(resized);
  });

  test('不是空白页签、页签不在画布上时报错', () => {
    const before = canvas([card({ name: 'a', rect: { x: 0, y: 0, ...BLANK_PX } })]);
    expect(() =>
      fillBlankTab(before, { tabId: tabId('a'), tab: COUNTER, size: TALL, cell: CELL }),
    ).toThrow('页签 tab_a 不是空白页签');
    expect(() =>
      fillBlankTab(before, { tabId: tabId('missing'), tab: COUNTER, size: TALL, cell: CELL }),
    ).toThrow('画布上没有页签 tab_missing');
  });
});

function oneCardWithThreeTabs(active: string): CanvasState {
  return canvas([
    card({ name: 'a', rect: { x: 0, y: 0, w: 400, h: 300 }, tabs: ['a1', 'a2', 'a3'], active }),
  ]);
}

describe('closeTab', () => {
  test('关当前页签后切到它后面那个', () => {
    const next = closeTab(oneCardWithThreeTabs('a2'), tabId('a2'));
    expect(tabNamesOf(next, 'a')).toEqual(['a1', 'a3']);
    expect(activeTabOf(next, 'a')).toBe(tabId('a3'));
  });

  test('关的当前页签是最后一个时，切到它前面那个', () => {
    const next = closeTab(oneCardWithThreeTabs('a3'), tabId('a3'));
    expect(tabNamesOf(next, 'a')).toEqual(['a1', 'a2']);
    expect(activeTabOf(next, 'a')).toBe(tabId('a2'));
  });

  test('关的不是当前页签时，当前页签不变；卡的位置也不变', () => {
    const next = closeTab(oneCardWithThreeTabs('a1'), tabId('a3'));
    expect(activeTabOf(next, 'a')).toBe(tabId('a1'));
    expect(rectOf(next, 'a')).toEqual({ x: 0, y: 0, w: 400, h: 300 });
  });

  test('关掉卡里最后一个页签时卡一起关掉；剩下那张卡不被撑满；放大的是它就清掉放大', () => {
    const before = canvas(
      [
        card({ name: 'a', rect: { x: 0, y: 0, w: 400, h: 300 } }),
        card({ name: 'b', rect: { x: 500, y: 0, w: 400, h: 300 } }),
      ],
      { maximized: 'a' },
    );
    const next = closeTab(before, tabId('a'));
    expect(cardNamesOf(next)).toEqual(['b']);
    expect(rectOf(next, 'b')).toEqual({ x: 500, y: 0, w: 400, h: 300 });
    expect(next.maximizedCardId).toBeNull();
  });

  test('页签不存在时报错', () => {
    expect(() => closeTab(oneCardWithThreeTabs('a1'), tabId('missing'))).toThrow(
      '画布上没有页签 tab_missing',
    );
  });
});

describe('closeOtherTabs（需求 0075）', () => {
  test('卡里只留这个页签，它成了当前页签；卡的位置不变，别的卡不动', () => {
    const other = card({ name: 'b', rect: { x: 500, y: 0, w: 400, h: 300 }, tabs: ['b1', 'b2'] });
    const before = canvas([
      card({
        name: 'a',
        rect: { x: 0, y: 0, w: 400, h: 300 },
        tabs: ['a1', 'a2', 'a3'],
        active: 'a1',
      }),
      other,
    ]);
    const next = closeOtherTabs(before, tabId('a2'));
    expect(tabNamesOf(next, 'a')).toEqual(['a2']);
    expect(activeTabOf(next, 'a')).toBe(tabId('a2'));
    expect(rectOf(next, 'a')).toEqual({ x: 0, y: 0, w: 400, h: 300 });
    expect(tabNamesOf(next, 'b')).toEqual(['b1', 'b2']);
  });

  test('卡里本来就只有它时什么都不变', () => {
    const before = canvas([card({ name: 'a', rect: { x: 0, y: 0, w: 400, h: 300 } })]);
    const next = closeOtherTabs(before, tabId('a'));
    expect(tabNamesOf(next, 'a')).toEqual(['a']);
  });

  test('页签不存在时报错', () => {
    expect(() => closeOtherTabs(oneCardWithThreeTabs('a1'), tabId('missing'))).toThrow(
      '画布上没有页签 tab_missing',
    );
  });
});

describe('activateTab', () => {
  test('切到某个页签，只改它所在那张卡的当前页签', () => {
    const other = card({ name: 'b', rect: { x: 500, y: 0, w: 400, h: 300 }, tabs: ['b1', 'b2'] });
    const before = canvas([
      card({ name: 'a', rect: { x: 0, y: 0, w: 400, h: 300 }, tabs: ['a1', 'a2'] }),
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
      rect: { x: 0, y: 0, w: 400, h: 300 },
      tabs: ['a1', 'a2', 'a3'],
      active: 'a2',
    }),
    card({ name: 'b', rect: { x: 500, y: 0, w: 400, h: 300 }, tabs: ['b1', 'b2'] }),
    card({ name: 'c', rect: { x: 1000, y: 0, w: 400, h: 300 } }),
  ]);
}

/** 这个页签现在的别名；没有时是 `undefined`。 */
function aliasOf(state: CanvasState, name: string): string | undefined {
  const { card: owner, index } = requireTab(state, tabId(name));
  const tab = owner.tabs[index];
  return tab?.kind === 'content' ? tab.alias : undefined;
}

describe('renameTab（需求 0151）', () => {
  test('改别名去掉前后空白；再改一次换成新的', () => {
    const named = renameTab(threeCardsWithTabs(), { tabId: tabId('a2'), alias: '  周报  ' });
    expect(aliasOf(named, 'a2')).toBe('周报');
    expect(aliasOf(named, 'a1')).toBeUndefined();
    expect(aliasOf(renameTab(named, { tabId: tabId('a2'), alias: '月报' }), 'a2')).toBe('月报');
  });

  test('null、空串、只有空白：去掉别名，页签上不留这一项', () => {
    const named = renameTab(threeCardsWithTabs(), { tabId: tabId('a2'), alias: '周报' });
    for (const alias of [null, '', '   ']) {
      const cleared = renameTab(named, { tabId: tabId('a2'), alias });
      const { card: owner, index } = requireTab(cleared, tabId('a2'));
      expect(owner.tabs[index]).not.toHaveProperty('alias');
    }
  });

  test('最多 60 个字：正好 60 个照收，多一个报错', () => {
    const longest = '字'.repeat(60);
    const named = renameTab(threeCardsWithTabs(), { tabId: tabId('a2'), alias: longest });
    expect(aliasOf(named, 'a2')).toBe(longest);
    expect(() =>
      renameTab(threeCardsWithTabs(), { tabId: tabId('a2'), alias: `${longest}字` }),
    ).toThrow('最多 60 个字');
  });

  test('空白页签、画布上没有的页签：报错', () => {
    const withBlank = canvas([card({ name: 'x', rect: { x: 0, y: 0, w: 400, h: 300 } })]);
    const { state: blank, output } = addTab(withBlank, cardId('x'), BLANK);
    expect(() => renameTab(blank, { tabId: output.tabId, alias: '周报' })).toThrow('不是内容页签');
    expect(() => renameTab(withBlank, { tabId: tabId('missing'), alias: '周报' })).toThrow(
      '画布上没有页签 tab_missing',
    );
  });

  test('别名跟着页签走：挪到别的卡、拖出来变成新卡都还在', () => {
    const named = renameTab(threeCardsWithTabs(), { tabId: tabId('a2'), alias: '周报' });
    const moved = moveTab(named, {
      tabId: tabId('a2'),
      to: { kind: 'card', cardId: cardId('b') },
    });
    expect(aliasOf(moved, 'a2')).toBe('周报');
    const pulledOut = moveTab(named, {
      tabId: tabId('a2'),
      to: { kind: 'new-card', rect: { x: 1500, y: 0, w: 400, h: 300 } },
    });
    expect(aliasOf(pulledOut, 'a2')).toBe('周报');
  });
});

describe('moveTab 换到别的卡', () => {
  test('插到目标卡的第 index 个，成为它的当前页签；原卡切到后面那个页签；页签还是原来那个对象', () => {
    const before = threeCardsWithTabs();
    const movedTab = requireTab(before, tabId('a2'));
    const next = moveTab(before, {
      tabId: tabId('a2'),
      to: { kind: 'card', cardId: cardId('b'), index: 1 },
    });
    expect(tabNamesOf(next, 'b')).toEqual(['b1', 'a2', 'b2']);
    expect(activeTabOf(next, 'b')).toBe(tabId('a2'));
    expect(tabNamesOf(next, 'a')).toEqual(['a1', 'a3']);
    expect(activeTabOf(next, 'a')).toBe(tabId('a3'));
    expect(requireCard(next, cardId('b')).tabs[1]).toBe(movedTab.card.tabs[movedTab.index]);
    expect(rectOf(next, 'a')).toEqual({ x: 0, y: 0, w: 400, h: 300 });
    expect(rectOf(next, 'b')).toEqual({ x: 500, y: 0, w: 400, h: 300 });
  });

  test('不给 index 时接在最后；index 越界时夹到两头', () => {
    const appended = moveTab(threeCardsWithTabs(), {
      tabId: tabId('a1'),
      to: { kind: 'card', cardId: cardId('b') },
    });
    expect(tabNamesOf(appended, 'b')).toEqual(['b1', 'b2', 'a1']);
    const atFront = moveTab(threeCardsWithTabs(), {
      tabId: tabId('a1'),
      to: { kind: 'card', cardId: cardId('b'), index: -3 },
    });
    expect(tabNamesOf(atFront, 'b')).toEqual(['a1', 'b1', 'b2']);
    const atEnd = moveTab(threeCardsWithTabs(), {
      tabId: tabId('a1'),
      to: { kind: 'card', cardId: cardId('b'), index: 99 },
    });
    expect(tabNamesOf(atEnd, 'b')).toEqual(['b1', 'b2', 'a1']);
  });

  test('挪走的不是原卡的当前页签时，原卡的当前页签不变', () => {
    const next = moveTab(threeCardsWithTabs(), {
      tabId: tabId('a3'),
      to: { kind: 'card', cardId: cardId('b') },
    });
    expect(activeTabOf(next, 'a')).toBe(tabId('a2'));
  });

  test('原卡只剩这一个页签时原卡消失；放大的是原卡就清掉放大；剩下那张卡不被撑满', () => {
    const before = canvas(
      [
        card({ name: 'a', rect: { x: 0, y: 0, w: 400, h: 300 } }),
        card({ name: 'b', rect: { x: 500, y: 0, w: 400, h: 300 } }),
      ],
      { maximized: 'a' },
    );
    const next = moveTab(before, {
      tabId: tabId('a'),
      to: { kind: 'card', cardId: cardId('b') },
    });
    expect(cardNamesOf(next)).toEqual(['b']);
    expect(tabNamesOf(next, 'b')).toEqual(['b', 'a']);
    expect(next.maximizedCardId).toBeNull();
    expect(rectOf(next, 'b')).toEqual({ x: 500, y: 0, w: 400, h: 300 });
  });

  test('目标卡不存在、页签不存在时报错', () => {
    const before = threeCardsWithTabs();
    expect(() =>
      moveTab(before, {
        tabId: tabId('a1'),
        to: { kind: 'card', cardId: cardId('missing') },
      }),
    ).toThrow('画布上没有卡片 card_missing');
    expect(() =>
      moveTab(before, {
        tabId: tabId('missing'),
        to: { kind: 'card', cardId: cardId('b') },
      }),
    ).toThrow('画布上没有页签 tab_missing');
  });
});

describe('moveTab 在自己的卡里调顺序', () => {
  const lone = card({ name: 'a', rect: { x: 0, y: 0, w: 400, h: 300 }, tabs: ['a1', 'a2', 'a3'] });

  test('挪到第 index 个，它成为当前页签，卡的位置不变', () => {
    const next = moveTab(canvas([lone]), {
      tabId: tabId('a1'),
      to: { kind: 'card', cardId: cardId('a'), index: 2 },
    });
    expect(tabNamesOf(next, 'a')).toEqual(['a2', 'a3', 'a1']);
    expect(activeTabOf(next, 'a')).toBe(tabId('a1'));
    expect(rectOf(next, 'a')).toEqual({ x: 0, y: 0, w: 400, h: 300 });
  });

  test('往前挪：挪到第 0 个', () => {
    const next = moveTab(canvas([lone]), {
      tabId: tabId('a3'),
      to: { kind: 'card', cardId: cardId('a'), index: 0 },
    });
    expect(tabNamesOf(next, 'a')).toEqual(['a3', 'a1', 'a2']);
    expect(activeTabOf(next, 'a')).toBe(tabId('a3'));
  });

  test('卡里只有这一个页签时原样返回', () => {
    const before = canvas([card({ name: 'a', rect: { x: 0, y: 0, w: 400, h: 300 } })]);
    expect(
      moveTab(before, {
        tabId: tabId('a'),
        to: { kind: 'card', cardId: cardId('a'), index: 3 },
      }),
    ).toBe(before);
  });
});

describe('moveTab 拖出来变成新卡（需求 0186）', () => {
  const source = card({
    name: 'a',
    rect: { x: 0, y: 0, w: 400, h: 300 },
    tabs: ['a1', 'a2'],
    z: 2,
  });
  const other = card({ name: 'b', rect: { x: 500, y: 0, w: 400, h: 300 }, z: 5 });
  const dropAt = { x: 200, y: 150, w: 360, h: 240 };

  test('在给的位置建一张新卡，里面只有这个页签，排在最上面；原卡留下其余页签；叠在别的卡上也行', () => {
    const next = moveTab(canvas([source, other]), {
      tabId: tabId('a2'),
      to: { kind: 'new-card', rect: dropAt },
    });
    const created = next.cards.find((each) => each.tabs.some((tab) => tab.id === tabId('a2')));
    expect(created).toMatchObject({ rect: dropAt, z: 6, activeTabId: tabId('a2') });
    expect(created?.tabs).toHaveLength(1);
    expect(tabNamesOf(next, 'a')).toEqual(['a1']);
    expect(rectOf(next, 'b')).toEqual(other.rect);
  });

  test('原卡只有这一个页签时原卡消失、新卡出现', () => {
    const single = card({ name: 'solo', rect: { x: 0, y: 0, w: 400, h: 300 } });
    const next = moveTab(canvas([single, other]), {
      tabId: tabId('solo'),
      to: { kind: 'new-card', rect: dropAt },
    });
    expect(next.cards.map((each) => each.id)).not.toContain(cardId('solo'));
    expect(requireTab(next, tabId('solo')).card.rect).toEqual(dropAt);
  });
});

describe('记下关掉的页签和卡（需求 0198）', () => {
  const A_RECT: WorldRect = { x: 120, y: -80, w: 400, h: 300 };
  const B_RECT: WorldRect = { x: 900, y: 40, w: 300, h: 300 };

  test('关一个页签记下它原来在哪张卡的第几个、那张卡在哪；关最后一个页签记的是整张卡', () => {
    const cards = [card({ name: 'a', rect: A_RECT, tabs: ['a1', 'a2'] })];
    const afterTab = closeTab(canvas(cards), tabId('a2'));
    expect(afterTab.recentlyClosed).toEqual([
      {
        kind: 'tab',
        tab: { id: tabId('a2'), ...NOTE },
        cardId: cardId('a'),
        index: 1,
        cardRect: A_RECT,
      },
    ]);
    const lastCard = requireCard(afterTab, cardId('a'));
    const afterCard = closeTab(afterTab, tabId('a1'));
    expect(afterCard.recentlyClosed.at(-1)).toEqual({ kind: 'card', card: lastCard });
  });

  test('关整张卡记下整张卡；只有空白页签的卡、空白页签不记：没有东西可找回', () => {
    const note = card({ name: 'a', rect: A_RECT });
    expect(closeCard(canvas([note]), cardId('a')).recentlyClosed).toEqual([
      { kind: 'card', card: note },
    ]);
    const onlyBlank: CardState = { ...note, tabs: [{ id: tabId('a'), ...BLANK }] };
    expect(closeCard(canvas([onlyBlank]), cardId('a')).recentlyClosed).toEqual([]);
    const mixed: CardState = { ...note, tabs: [...note.tabs, { id: tabId('blank'), ...BLANK }] };
    expect(closeTab(canvas([mixed]), tabId('blank')).recentlyClosed).toEqual([]);
  });

  test('合并、拖出、挪页签不算关，不记', () => {
    const cards = [
      card({ name: 'a', rect: A_RECT, tabs: ['a1', 'a2'] }),
      card({ name: 'b', rect: B_RECT }),
    ];
    const merged = mergeCards(canvas(cards), {
      sourceCardId: cardId('b'),
      targetCardId: cardId('a'),
    });
    const dragged = moveTab(merged, { tabId: tabId('a1'), to: { kind: 'new-card', rect: B_RECT } });
    expect(dragged.recentlyClosed).toEqual([]);
  });

  test('只留最近的 20 个，再关就把最早的挤掉', () => {
    const names = Array.from({ length: RECENTLY_CLOSED_LIMIT + 2 }, (_each, index) => `n${index}`);
    const many = canvas(names.map((name) => card({ name, rect: A_RECT })));
    const closedAll = names.reduce((state, name) => closeCard(state, cardId(name)), many);
    expect(closedAll.recentlyClosed).toHaveLength(RECENTLY_CLOSED_LIMIT);
    const oldest = closedAll.recentlyClosed[0];
    expect(oldest?.kind === 'card' && oldest.card.id).toBe(cardId('n2'));
  });
});

describe('reopenClosed（需求 0198）', () => {
  const A_RECT: WorldRect = { x: 120, y: -80, w: 400, h: 300 };
  const B_RECT: WorldRect = { x: 900, y: 40, w: 300, h: 300 };

  test('卡开回原来的世界坐标，排在最上面，卡 id 照旧，当前页签照旧；页签换了新 id', () => {
    const closing = card({ name: 'a', rect: A_RECT, tabs: ['a1', 'a2'], active: 'a2' });
    const other = card({ name: 'b', rect: B_RECT, z: 7 });
    const closed = closeCard(canvas([closing, other]), cardId('a'));
    const { state, output } = reopenClosed(closed);
    const reopened = requireCard(state, cardId('a'));
    expect(reopened.rect).toEqual(A_RECT);
    expect(reopened.z).toBe(8);
    expect(reopened.tabs).toHaveLength(2);
    expect(reopened.tabs.map((tab) => tab.id)).not.toContain(tabId('a1'));
    expect(reopened.activeTabId).toBe(reopened.tabs[1]?.id);
    expect(output).toEqual({ cardId: cardId('a'), tabId: reopened.activeTabId });
    expect(state.recentlyClosed).toEqual([]);
  });

  test('页签插回原来那张卡的第几个并切过去', () => {
    const cards = [card({ name: 'a', rect: A_RECT, tabs: ['a1', 'a2', 'a3'] })];
    const { state, output } = reopenClosed(closeTab(canvas(cards), tabId('a2')));
    const tabs = requireCard(state, cardId('a')).tabs;
    expect(tabs).toHaveLength(3);
    expect(tabs[0]?.id).toBe(tabId('a1'));
    expect(tabs[2]?.id).toBe(tabId('a3'));
    expect(output).toEqual({ cardId: cardId('a'), tabId: tabs[1]?.id });
    expect(activeTabOf(state, 'a')).toBe(tabs[1]?.id);
  });

  test('原来那张卡并进别的卡、不在了：带着它原来的位置和大小在原处开一张', () => {
    const cards = [
      card({ name: 'a', rect: A_RECT, tabs: ['a1', 'a2'] }),
      card({ name: 'b', rect: B_RECT }),
    ];
    const closed = closeTab(canvas(cards), tabId('a2'));
    const merged = mergeCards(closed, { sourceCardId: cardId('a'), targetCardId: cardId('b') });
    const { state } = reopenClosed(merged);
    expect(rectOf(state, 'a')).toEqual(A_RECT);
    expect(tabNamesOf(state, 'b')).toEqual(['b', 'a1']);
  });

  test('「关闭其他页签」关掉的，倒着一个个开回原来的位置', () => {
    const cards = [card({ name: 'a', rect: A_RECT, tabs: ['a1', 'a2', 'a3', 'a4'] })];
    const kept = closeOtherTabs(canvas(cards), tabId('a2'));
    const thrice = [1, 2, 3].reduce((state) => reopenClosed(state).state, kept);
    const keptTabMarks = requireCard(thrice, cardId('a')).tabs.map((tab) => tab.id === tabId('a2'));
    expect(keptTabMarks).toEqual([false, true, false, false]);
    expect(thrice.recentlyClosed).toEqual([]);
  });

  test('别的卡放大着就还原，开回来的看得见', () => {
    const cards = [card({ name: 'a', rect: A_RECT }), card({ name: 'b', rect: B_RECT })];
    const closed = closeCard(canvas(cards, { maximized: 'b' }), cardId('a'));
    expect(reopenClosed(closed).state.maximizedCardId).toBeNull();
  });

  test('什么都没关过：输出 null，状态不动', () => {
    const untouched = canvas([card({ name: 'a', rect: A_RECT })]);
    expect(reopenClosed(untouched)).toEqual({ state: untouched, output: null });
  });
});
