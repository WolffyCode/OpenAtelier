import { type CardId, type TabId } from '@openatelier/sdk';
import { describe, expect, test } from 'vitest';
import { cardIdSchema, tabIdSchema } from '../ids.ts';
import type { GridRect } from '../layout/grid.ts';
import {
  activateTab,
  addTab,
  closeCard,
  closeOtherTabs,
  closeTab,
  createCard,
  dropCard,
  fillBlankTab,
  floatCard,
  maximizeCard,
  mergeCards,
  moveCard,
  moveTab,
  renameTab,
  resizeCard,
  setCardStatus,
} from './canvas-commands.ts';
import {
  BLANK_CARD_SIZE,
  isOnGrid,
  requireCard,
  requireTab,
  type CanvasState,
  type CardState,
  type CardStatus,
  type FloatBox,
} from './canvas-state.ts';

const NOTE = { kind: 'content', component: 'openatelier.test/note', params: {} } as const;
const BLANK = { kind: 'blank' } as const;

/** 换状态时界面量到的比例；用例不关心它换算出什么位置时就用这个。 */
const MEASURED_BOX: FloatBox = { left: 0, top: 0, width: 0.25, height: 0.25 };
/** {@link MEASURED_BOX} 在屏幕上盖住的格子。 */
const MEASURED_CELLS: GridRect = { col: 0, row: 0, w: 8, h: 4 };

interface CardTabs {
  readonly name: string;
  /** 页签的名字，默认只有一个和卡同名的页签。 */
  readonly tabs?: readonly string[];
  /** 当前页签的名字，默认第一个。 */
  readonly active?: string;
}

/** 占网格的卡：普通卡按画布坐标，固定卡按屏幕坐标。默认普通。 */
interface GridCardSpec extends CardTabs {
  readonly status?: 'normal' | 'pinned';
  readonly rect: GridRect;
}

/** 悬浮的卡：画布区里的比例。 */
interface FloatCardSpec extends CardTabs {
  readonly box: FloatBox;
}

type CardSpec = GridCardSpec | FloatCardSpec;

function cardId(name: string): CardId {
  return cardIdSchema.parse(`card_${name}`);
}

function tabId(name: string): TabId {
  return tabIdSchema.parse(`tab_${name}`);
}

function card(spec: CardSpec): CardState {
  const tabNames = spec.tabs ?? [spec.name];
  const body = {
    id: cardId(spec.name),
    tabs: tabNames.map((name) => ({ id: tabId(name), ...NOTE })),
    activeTabId: tabId(spec.active ?? tabNames[0] ?? spec.name),
  };
  if ('box' in spec) {
    return { ...body, status: 'floating', box: spec.box };
  }
  return { ...body, status: spec.status ?? 'normal', rect: spec.rect };
}

function canvas(
  cards: readonly CardState[],
  options: { readonly scrollCol?: number; readonly maximized?: string } = {},
): CanvasState {
  const maximizedCardId = options.maximized === undefined ? null : cardId(options.maximized);
  return { scrollCol: options.scrollCol ?? 0, cards, groupCards: {}, maximizedCardId };
}

function rectOf(state: CanvasState, name: string): GridRect {
  const target = requireCard(state, cardId(name));
  if (!isOnGrid(target)) {
    throw new Error(`卡片 ${target.id} 是悬浮的，没有网格位置`);
  }
  return target.rect;
}

function boxOf(state: CanvasState, name: string): FloatBox {
  const target = requireCard(state, cardId(name));
  if (isOnGrid(target)) {
    throw new Error(`卡片 ${target.id} 不是悬浮的，没有比例位置`);
  }
  return target.box;
}

/** 占网格的卡各自的左边在第几列，用来一眼看出挤占把谁推到哪。 */
function colsOf(state: CanvasState): Record<string, number> {
  const cols: Record<string, number> = {};
  for (const each of state.cards) {
    if (isOnGrid(each)) {
      cols[each.id.replace('card_', '')] = each.rect.col;
    }
  }
  return cols;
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

interface StatusChange {
  readonly name: string;
  readonly status: CardStatus;
  /** 视口此刻看到的第一列，默认 0。 */
  readonly viewCol?: number;
  /** 界面量到的比例，默认 {@link MEASURED_BOX}。 */
  readonly box?: FloatBox;
  /** 界面量到的屏幕格子，默认 {@link MEASURED_CELLS}。 */
  readonly screenRect?: GridRect;
}

function changeStatus(state: CanvasState, change: StatusChange): CanvasState {
  return setCardStatus(state, {
    cardId: cardId(change.name),
    status: change.status,
    box: change.box ?? MEASURED_BOX,
    screenRect: change.screenRect ?? MEASURED_CELLS,
    viewCol: change.viewCol ?? 0,
  });
}

describe('createCard', () => {
  test('新卡里可以是一个空白页签', () => {
    const { state, output } = createCard(canvas([]), {
      tab: BLANK,
      size: { w: 8, h: 8 },
      at: { col: 3, row: 2 },
      viewCol: 0,
    });
    expect(state.cards).toEqual([
      {
        id: output.cardId,
        status: 'normal',
        rect: { col: 3, row: 2, w: 8, h: 8 },
        tabs: [{ id: output.tabId, kind: 'blank' }],
        activeTabId: output.tabId,
      },
    ]);
  });

  test('空画布上新建时，按想要的大小放在这一屏左上角，滚动位置记成 viewCol', () => {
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
        status: 'normal',
        rect: { col: 5, row: 0, w: 8, h: 6 },
        tabs: [{ id: output.tabId, ...NOTE }],
        activeTabId: output.tabId,
      },
    ]);
  });

  test('给了右键那一格时盖住那一格，放大和别的卡都不动', () => {
    const before = canvas([card({ name: 'a', rect: { col: 0, row: 0, w: 8, h: 16 } })], {
      maximized: 'a',
    });
    const { state, output } = createCard(before, {
      tab: NOTE,
      size: { w: 8, h: 6 },
      at: { col: 10, row: 2 },
      viewCol: 0,
    });
    expect(requireCard(state, output.cardId)).toMatchObject({
      status: 'normal',
      rect: { col: 10, row: 2, w: 8, h: 6 },
    });
    expect(state.cards[0]).toBe(before.cards[0]);
    expect(state.maximizedCardId).toBe(cardId('a'));
  });

  test('没给右键那一格时，在当前这一屏里找最大的空位', () => {
    const before = canvas([card({ name: 'a', rect: { col: 0, row: 0, w: 8, h: 16 } })]);
    const { state, output } = createCard(before, { tab: NOTE, size: { w: 8, h: 6 }, viewCol: 0 });
    expect(requireCard(state, output.cardId)).toMatchObject({
      rect: { col: 8, row: 0, w: 8, h: 6 },
    });
  });

  test('当前这一屏没有空位时，接在最右边那张卡后面', () => {
    const before = canvas([
      card({ name: 'a', rect: { col: 0, row: 0, w: 32, h: 16 } }),
      card({ name: 'b', rect: { col: 40, row: 0, w: 6, h: 6 } }),
    ]);
    const { state, output } = createCard(before, { tab: NOTE, size: { w: 8, h: 6 }, viewCol: 0 });
    expect(requireCard(state, output.cardId)).toMatchObject({
      rect: { col: 46, row: 0, w: 8, h: 6 },
    });
  });

  test('右键点在挤满的地方时，新卡就下在点的那一格，压住的卡向右让开', () => {
    const before = canvas([
      card({ name: 'a', rect: { col: 0, row: 0, w: 8, h: 16 } }),
      card({ name: 'b', rect: { col: 8, row: 0, w: 8, h: 16 } }),
    ]);
    const { state, output } = createCard(before, {
      tab: NOTE,
      size: { w: 8, h: 6 },
      at: { col: 4, row: 4 },
      viewCol: 0,
    });
    expect(requireCard(state, output.cardId)).toMatchObject({
      rect: { col: 4, row: 4, w: 8, h: 6 },
    });
    // a 压在 4～8 上，让到新卡右边 12；b 原来在 8 被 a 压住，接着让到 20
    expect(colsOf(state)).toMatchObject({ a: 12, b: 20 });
  });

  test('右键点在底边附近时，新卡往上挪，不越出画布下边', () => {
    const { state, output } = createCard(canvas([]), {
      tab: NOTE,
      size: { w: 8, h: 6 },
      at: { col: 2, row: 15 },
      viewCol: 0,
    });
    expect(requireCard(state, output.cardId)).toMatchObject({
      rect: { col: 2, row: 10, w: 8, h: 6 },
    });
  });

  test('固定的卡不占网格位置：新卡可以放在它的坐标上', () => {
    const pinned = card({ name: 'p', status: 'pinned', rect: { col: 0, row: 0, w: 8, h: 16 } });
    const { state, output } = createCard(canvas([pinned]), {
      tab: NOTE,
      size: { w: 8, h: 6 },
      at: { col: 0, row: 0 },
      viewCol: 0,
    });
    expect(requireCard(state, output.cardId)).toMatchObject({
      rect: { col: 0, row: 0, w: 8, h: 6 },
    });
    expect(rectOf(state, 'p')).toEqual({ col: 0, row: 0, w: 8, h: 16 });
  });

  test('插到一张卡右边的缝里：紧贴它右边，挡路的卡往右让开（需求 0025）', () => {
    const before = canvas([
      card({ name: 'a', rect: { col: 0, row: 0, w: 8, h: 8 } }),
      card({ name: 'b', rect: { col: 8, row: 0, w: 8, h: 8 } }),
    ]);
    const { state, output } = createCard(before, {
      tab: BLANK,
      size: { w: 8, h: 8 },
      beside: { targetCardId: cardId('a'), side: 'right' },
      viewCol: 0,
    });
    expect(requireCard(state, output.cardId)).toMatchObject({
      rect: { col: 8, row: 0, w: 8, h: 8 },
    });
    expect(colsOf(state)).toMatchObject({ a: 0, b: 16 });
  });

  test('插到下面：下面够 8 行就是 8 行，不够就按剩下的行数截短，不到 3 行放不下', () => {
    const roomy = canvas([card({ name: 'a', rect: { col: 2, row: 0, w: 8, h: 8 } })]);
    const below = { targetCardId: cardId('a'), side: 'bottom' } as const;
    const create = (before: CanvasState) =>
      createCard(before, { tab: BLANK, size: { w: 8, h: 8 }, beside: below, viewCol: 0 });
    const fits = create(roomy);
    expect(requireCard(fits.state, fits.output.cardId)).toMatchObject({
      rect: { col: 2, row: 8, w: 8, h: 8 },
    });
    const tall = create(canvas([card({ name: 'a', rect: { col: 2, row: 0, w: 8, h: 12 } })]));
    expect(requireCard(tall.state, tall.output.cardId)).toMatchObject({
      rect: { col: 2, row: 12, w: 8, h: 4 },
    });
    expect(() =>
      create(canvas([card({ name: 'a', rect: { col: 2, row: 0, w: 8, h: 14 } })])),
    ).toThrow('下面放不下新卡了：只剩 2 行');
  });

  test('插到固定卡旁边时报错：只有普通卡有缝', () => {
    const pinned = card({ name: 'p', status: 'pinned', rect: { col: 0, row: 0, w: 8, h: 8 } });
    expect(() =>
      createCard(canvas([pinned]), {
        tab: BLANK,
        size: { w: 8, h: 8 },
        beside: { targetCardId: cardId('p'), side: 'right' },
        viewCol: 0,
      }),
    ).toThrow('不是普通卡');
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

  test('画布上只有一张卡时照样能挪，大小不变', () => {
    const next = moveCard(canvas([left]), cardId('a'), { col: 4, row: 4, w: 8, h: 6 });
    expect(rectOf(next, 'a')).toEqual({ col: 4, row: 4, w: 8, h: 6 });
  });

  test('压住别人时，被压住的卡向右让到刚好不重叠', () => {
    const next = moveCard(canvas([left, right]), cardId('a'), { col: 8, row: 0, w: 8, h: 6 });
    expect(colsOf(next)).toEqual({ a: 8, b: 16 });
    expect(rectOf(next, 'b')).toEqual({ col: 16, row: 0, w: 8, h: 6 });
  });

  test('被让开的卡又压住更右边的卡时，连锁让下去', () => {
    const before = canvas([
      left,
      right,
      card({ name: 'c', rect: { col: 20, row: 0, w: 8, h: 6 } }),
    ]);
    const next = moveCard(before, cardId('a'), { col: 8, row: 0, w: 8, h: 6 });
    expect(colsOf(next)).toEqual({ a: 8, b: 16, c: 24 });
  });

  test('只碰到边不算压住，谁都不让', () => {
    const next = moveCard(canvas([left, right]), cardId('a'), { col: 2, row: 0, w: 8, h: 6 });
    expect(rectOf(next, 'a')).toEqual({ col: 2, row: 0, w: 8, h: 6 });
    expect(next.cards[1]).toBe(right);
  });

  test('越出画布上下边或左边、小于最小尺寸时报错，状态不动', () => {
    const before = canvas([left, right]);
    const badRects = [
      { col: 0, row: 12, w: 8, h: 6 },
      { col: -1, row: 8, w: 8, h: 6 },
      { col: 0, row: 8, w: 3, h: 6 },
      { col: 0, row: 8, w: 8, h: 2 },
    ];
    for (const badRect of badRects) {
      expect(() => moveCard(before, cardId('a'), badRect)).toThrow('这里放不下');
    }
    expect(rectOf(before, 'a')).toEqual({ col: 0, row: 0, w: 8, h: 6 });
  });

  test('固定的卡也能挪动，挪的是它在屏幕上的位置', () => {
    const pinned = card({ name: 'p', status: 'pinned', rect: { col: 0, row: 0, w: 8, h: 6 } });
    const next = moveCard(canvas([pinned]), cardId('p'), { col: 4, row: 2, w: 8, h: 6 });
    expect(requireCard(next, cardId('p'))).toMatchObject({
      status: 'pinned',
      rect: { col: 4, row: 2, w: 8, h: 6 },
    });
  });

  test('悬浮的卡不能按网格挪', () => {
    const floater = card({ name: 'f', box: MEASURED_BOX });
    expect(() => moveCard(canvas([floater]), cardId('f'), { col: 0, row: 0, w: 8, h: 6 })).toThrow(
      '卡片 card_f 是悬浮的，位置按比例算，不走网格',
    );
  });

  test('卡不存在时报错', () => {
    expect(() =>
      moveCard(canvas([left]), cardId('missing'), { col: 0, row: 8, w: 8, h: 6 }),
    ).toThrow('画布上没有卡片 card_missing');
  });
});

/** 一排三张 8 列宽、紧挨着的卡。 */
function packedRow(): CanvasState {
  return canvas([
    card({ name: 'a', rect: { col: 0, row: 0, w: 8, h: 6 } }),
    card({ name: 'b', rect: { col: 8, row: 0, w: 8, h: 6 } }),
    card({ name: 'c', rect: { col: 16, row: 0, w: 8, h: 6 } }),
  ]);
}

describe('dropCard', () => {
  test('插到缝里：同一排挨着的两张，插到对方左边就是互换', () => {
    const next = dropCard(packedRow(), {
      cardId: cardId('b'),
      to: { kind: 'beside', targetCardId: cardId('a'), side: 'left' },
      viewCol: 0,
    });
    expect(colsOf(next)).toEqual({ a: 8, b: 0, c: 16 });
  });

  test('插到最后面：拿起时后面的往左补上，再插到最后一张右边', () => {
    const next = dropCard(packedRow(), {
      cardId: cardId('a'),
      to: { kind: 'beside', targetCardId: cardId('c'), side: 'right' },
      viewCol: 0,
    });
    expect(colsOf(next)).toEqual({ a: 16, b: 0, c: 8 });
  });

  test('放到空白处：拿起时后面的往左补上', () => {
    const next = dropCard(packedRow(), {
      cardId: cardId('a'),
      to: { kind: 'rect', rect: { col: 30, row: 0, w: 8, h: 6 } },
      viewCol: 0,
    });
    expect(colsOf(next)).toEqual({ a: 30, b: 0, c: 8 });
  });

  test('并进别的卡：页签接到目标卡后面，原来那一排往左补上', () => {
    const next = dropCard(packedRow(), {
      cardId: cardId('a'),
      to: { kind: 'merge', targetCardId: cardId('c') },
      viewCol: 0,
    });
    expect(cardNamesOf(next)).toEqual(['b', 'c']);
    expect(tabNamesOf(next, 'c')).toEqual(['c', 'a']);
    expect(colsOf(next)).toEqual({ b: 0, c: 8 });
  });

  test('固定的卡拿起来不补位：别的固定卡不动', () => {
    const before = canvas([
      card({ name: 'p', status: 'pinned', rect: { col: 0, row: 0, w: 8, h: 6 } }),
      card({ name: 'q', status: 'pinned', rect: { col: 8, row: 0, w: 8, h: 6 } }),
    ]);
    const next = dropCard(before, {
      cardId: cardId('p'),
      to: { kind: 'rect', rect: { col: 0, row: 8, w: 8, h: 6 } },
      viewCol: 0,
    });
    expect(colsOf(next)).toEqual({ p: 0, q: 8 });
    expect(rectOf(next, 'p')).toEqual({ col: 0, row: 8, w: 8, h: 6 });
  });

  test('只有普通卡能插到普通卡的缝里：固定的卡、插到自己旁边、目标是固定卡都报错', () => {
    const before = canvas([
      card({ name: 'a', rect: { col: 0, row: 0, w: 8, h: 6 } }),
      card({ name: 'pinned', status: 'pinned', rect: { col: 10, row: 0, w: 8, h: 6 } }),
    ]);
    expect(() =>
      dropCard(before, {
        cardId: cardId('pinned'),
        to: { kind: 'beside', targetCardId: cardId('a'), side: 'left' },
        viewCol: 0,
      }),
    ).toThrow(/只有普通卡/);
    expect(() =>
      dropCard(before, {
        cardId: cardId('a'),
        to: { kind: 'beside', targetCardId: cardId('a'), side: 'right' },
        viewCol: 0,
      }),
    ).toThrow(/只有普通卡/);
    expect(() =>
      dropCard(before, {
        cardId: cardId('a'),
        to: { kind: 'beside', targetCardId: cardId('pinned'), side: 'left' },
        viewCol: 0,
      }),
    ).toThrow(/插不到/);
  });

  test('悬浮的卡不走网格，拖它报错', () => {
    const floater = card({ name: 'f', box: MEASURED_BOX });
    expect(() =>
      dropCard(canvas([floater]), {
        cardId: cardId('f'),
        to: { kind: 'rect', rect: { col: 0, row: 0, w: 8, h: 6 } },
        viewCol: 0,
      }),
    ).toThrow('卡片 card_f 是悬浮的，拖它不走网格');
  });
});

describe('resizeCard', () => {
  const left = card({ name: 'a', rect: { col: 0, row: 0, w: 8, h: 6 } });
  const right = card({ name: 'b', rect: { col: 10, row: 0, w: 8, h: 6 } });

  test('缩放到紧贴邻居时谁都不让', () => {
    const next = resizeCard(canvas([left, right]), cardId('a'), { col: 0, row: 0, w: 10, h: 8 });
    expect(rectOf(next, 'a')).toEqual({ col: 0, row: 0, w: 10, h: 8 });
    expect(next.cards[1]).toBe(right);
  });

  test('伸进邻居时把邻居向右挤开', () => {
    const next = resizeCard(canvas([left, right]), cardId('a'), { col: 0, row: 0, w: 11, h: 6 });
    expect(colsOf(next)).toEqual({ a: 0, b: 11 });
  });

  test('伸进两张挨着的卡时，连锁挤开', () => {
    const before = canvas([
      left,
      right,
      card({ name: 'c', rect: { col: 18, row: 0, w: 8, h: 6 } }),
    ]);
    const next = resizeCard(before, cardId('a'), { col: 0, row: 0, w: 12, h: 6 });
    expect(colsOf(next)).toEqual({ a: 0, b: 12, c: 20 });
  });

  test('左边界往左伸进邻居时，邻居整张往左让，宽度不变', () => {
    const before = canvas([card({ name: 'a', rect: { col: 4, row: 0, w: 6, h: 6 } }), right]);
    const next = resizeCard(before, cardId('b'), { col: 8, row: 0, w: 10, h: 6 });
    expect(rectOf(next, 'b')).toEqual({ col: 8, row: 0, w: 10, h: 6 });
    expect(rectOf(next, 'a')).toEqual({ col: 2, row: 0, w: 6, h: 6 });
  });

  test('左边顶到墙时由近到远缩小挡路的卡，不挡路的卡不动', () => {
    const before = canvas([
      card({ name: 'far', rect: { col: 0, row: 0, w: 6, h: 6 } }),
      card({ name: 'near', rect: { col: 6, row: 0, w: 6, h: 6 } }),
      card({ name: 'apart', rect: { col: 8, row: 8, w: 6, h: 6 } }),
      card({ name: 'b', rect: { col: 12, row: 0, w: 8, h: 6 } }),
    ]);
    const next = resizeCard(before, cardId('b'), { col: 9, row: 0, w: 11, h: 6 });
    expect(rectOf(next, 'near')).toEqual({ col: 5, row: 0, w: 4, h: 6 });
    expect(rectOf(next, 'far')).toEqual({ col: 0, row: 0, w: 5, h: 6 });
    expect(next.cards[2]).toBe(before.cards[2]);
  });

  test('左边挡路的卡全缩到最小还放不下时报错，状态不动', () => {
    const before = canvas([
      card({ name: 'far', rect: { col: 0, row: 0, w: 6, h: 6 } }),
      card({ name: 'near', rect: { col: 6, row: 0, w: 6, h: 6 } }),
      card({ name: 'b', rect: { col: 12, row: 0, w: 8, h: 6 } }),
    ]);
    expect(() => resizeCard(before, cardId('b'), { col: 7, row: 0, w: 13, h: 6 })).toThrow(
      '左边放不下',
    );
  });

  test('左边界往右退（变窄）时谁都不动', () => {
    const before = canvas([left, right]);
    const next = resizeCard(before, cardId('b'), { col: 12, row: 0, w: 6, h: 6 });
    expect(rectOf(next, 'b')).toEqual({ col: 12, row: 0, w: 6, h: 6 });
    expect(next.cards[0]).toBe(left);
  });

  test('往右没有上限', () => {
    const next = resizeCard(canvas([left, right]), cardId('b'), { col: 10, row: 0, w: 100, h: 6 });
    expect(rectOf(next, 'b')).toEqual({ col: 10, row: 0, w: 100, h: 6 });
  });

  test('画布上只有一张卡时照样能缩放，不被重新撑满', () => {
    const next = resizeCard(canvas([left]), cardId('a'), { col: 0, row: 0, w: 10, h: 8 });
    expect(rectOf(next, 'a')).toEqual({ col: 0, row: 0, w: 10, h: 8 });
  });

  test('小于最小尺寸、越出画布底边时报错', () => {
    const before = canvas([left, right]);
    expect(() => resizeCard(before, cardId('a'), { col: 0, row: 0, w: 8, h: 2 })).toThrow(
      '这里放不下',
    );
    expect(() => resizeCard(before, cardId('a'), { col: 0, row: 0, w: 8, h: 17 })).toThrow(
      '这里放不下',
    );
  });

  test('卡不存在时报错', () => {
    expect(() =>
      resizeCard(canvas([left]), cardId('missing'), { col: 0, row: 0, w: 8, h: 6 }),
    ).toThrow('画布上没有卡片 card_missing');
  });
});

describe('floatCard', () => {
  const floater = card({ name: 'f', box: { left: 0.1, top: 0.1, width: 0.2, height: 0.2 } });
  const neighbor = card({ name: 'a', rect: { col: 0, row: 0, w: 8, h: 6 } });
  const moved: FloatBox = { left: 0.5, top: 0.25, width: 0.3, height: 0.4 };

  test('挪动悬浮的卡只换它的比例位置，谁都不挤', () => {
    const before = canvas([floater, neighbor]);
    const next = floatCard(before, cardId('f'), moved);
    expect(boxOf(next, 'f')).toEqual(moved);
    expect(requireCard(next, cardId('f')).tabs).toBe(floater.tabs);
    expect(next.cards[1]).toBe(neighbor);
  });

  test('普通卡和固定卡都不能按比例挪', () => {
    const pinned = card({ name: 'p', status: 'pinned', rect: { col: 0, row: 0, w: 8, h: 6 } });
    const before = canvas([neighbor, pinned]);
    expect(() => floatCard(before, cardId('a'), moved)).toThrow(
      '卡片 card_a 不是悬浮的，位置按网格算',
    );
    expect(() => floatCard(before, cardId('p'), moved)).toThrow(
      '卡片 card_p 不是悬浮的，位置按网格算',
    );
  });

  test('卡不存在时报错', () => {
    expect(() => floatCard(canvas([floater]), cardId('missing'), moved)).toThrow(
      '画布上没有卡片 card_missing',
    );
  });
});

describe('setCardStatus 普通和固定', () => {
  test('普通 → 固定：画布坐标减去看到的第一列，卡钉在屏幕上此刻的位置', () => {
    const before = canvas(
      [
        card({ name: 'a', rect: { col: 14, row: 2, w: 8, h: 6 } }),
        card({ name: 'b', rect: { col: 0, row: 0, w: 8, h: 6 } }),
      ],
      { scrollCol: 0 },
    );
    const next = changeStatus(before, { name: 'a', status: 'pinned', viewCol: 10 });
    expect(requireCard(next, cardId('a'))).toMatchObject({
      status: 'pinned',
      rect: { col: 4, row: 2, w: 8, h: 6 },
    });
    expect(next.scrollCol).toBe(10);
    expect(next.cards[1]).toBe(before.cards[1]);
  });

  test('普通 → 固定：卡的左边在视口左边以外时，钉在第 0 列', () => {
    const before = canvas([card({ name: 'a', rect: { col: 2, row: 0, w: 8, h: 6 } })]);
    const next = changeStatus(before, { name: 'a', status: 'pinned', viewCol: 10 });
    expect(rectOf(next, 'a')).toEqual({ col: 0, row: 0, w: 8, h: 6 });
  });

  test('固定 → 普通：加回看到的第一列，回到画布上对应的位置', () => {
    const before = canvas([
      card({ name: 'p', status: 'pinned', rect: { col: 4, row: 2, w: 8, h: 6 } }),
    ]);
    const next = changeStatus(before, { name: 'p', status: 'normal', viewCol: 10 });
    expect(requireCard(next, cardId('p'))).toMatchObject({
      status: 'normal',
      rect: { col: 14, row: 2, w: 8, h: 6 },
    });
  });

  test('固定 → 普通后压住普通卡时，把它向右挤开', () => {
    const before = canvas([
      card({ name: 'p', status: 'pinned', rect: { col: 4, row: 0, w: 8, h: 6 } }),
      card({ name: 'b', rect: { col: 14, row: 0, w: 8, h: 6 } }),
    ]);
    const next = changeStatus(before, { name: 'p', status: 'normal', viewCol: 10 });
    expect(colsOf(next)).toEqual({ p: 14, b: 22 });
  });

  test('换状态时清掉放大，并把滚动位置记成 viewCol', () => {
    const before = canvas([card({ name: 'a', rect: { col: 12, row: 0, w: 8, h: 6 } })], {
      scrollCol: 0,
      maximized: 'a',
    });
    const next = changeStatus(before, { name: 'a', status: 'pinned', viewCol: 12 });
    expect(next.maximizedCardId).toBeNull();
    expect(next.scrollCol).toBe(12);
  });

  test('换成同一个状态时原样返回', () => {
    const before = canvas([
      card({ name: 'a', rect: { col: 0, row: 0, w: 8, h: 6 } }),
      card({ name: 'p', status: 'pinned', rect: { col: 0, row: 0, w: 8, h: 6 } }),
      card({ name: 'f', box: MEASURED_BOX }),
    ]);
    expect(changeStatus(before, { name: 'a', status: 'normal' })).toBe(before);
    expect(changeStatus(before, { name: 'p', status: 'pinned' })).toBe(before);
    expect(changeStatus(before, { name: 'f', status: 'floating' })).toBe(before);
  });

  test('卡不存在时报错', () => {
    expect(() => changeStatus(canvas([]), { name: 'missing', status: 'pinned' })).toThrow(
      '画布上没有卡片 card_missing',
    );
  });
});

describe('setCardStatus 悬浮', () => {
  const box: FloatBox = { left: 0.5, top: 0.25, width: 0.25, height: 0.5 };
  const screenRect: GridRect = { col: 16, row: 4, w: 8, h: 8 };

  test('换成悬浮：位置就是界面量到的比例，网格位置不再留着', () => {
    const before = canvas([card({ name: 'a', rect: { col: 4, row: 0, w: 8, h: 6 } })]);
    const next = changeStatus(before, { name: 'a', status: 'floating', box });
    expect(requireCard(next, cardId('a'))).toEqual({
      id: cardId('a'),
      status: 'floating',
      box,
      tabs: [{ id: tabId('a'), ...NOTE }],
      activeTabId: tabId('a'),
    });
    expect(isOnGrid(requireCard(next, cardId('a')))).toBe(false);
  });

  test('悬浮 → 普通：用界面量到的屏幕格子，再加上看到的第一列；比例位置不再留着', () => {
    const before = canvas([card({ name: 'f', box })]);
    const next = changeStatus(before, { name: 'f', status: 'normal', viewCol: 10, screenRect });
    expect(requireCard(next, cardId('f'))).toEqual({
      id: cardId('f'),
      status: 'normal',
      rect: { col: 26, row: 4, w: 8, h: 8 },
      tabs: [{ id: tabId('f'), ...NOTE }],
      activeTabId: tabId('f'),
    });
  });

  test('悬浮 → 固定：就是界面量到的屏幕格子，不加看到的第一列', () => {
    const before = canvas([card({ name: 'f', box })]);
    const next = changeStatus(before, { name: 'f', status: 'pinned', viewCol: 10, screenRect });
    expect(rectOf(next, 'f')).toEqual({ col: 16, row: 4, w: 8, h: 8 });
  });

  test('悬浮 → 普通压住别人时，把别人向右挤开', () => {
    const before = canvas([
      card({ name: 'f', box: { left: 0.25, top: 0, width: 0.25, height: 0.25 } }),
      card({ name: 'b', rect: { col: 10, row: 0, w: 8, h: 6 } }),
    ]);
    const next = changeStatus(before, {
      name: 'f',
      status: 'normal',
      screenRect: { col: 8, row: 0, w: 8, h: 4 },
    });
    expect(rectOf(next, 'f')).toEqual({ col: 8, row: 0, w: 8, h: 4 });
    expect(colsOf(next)).toEqual({ f: 8, b: 16 });
  });

  test('量到的格子小于最小尺寸、越出一屏时先夹回来：不小于最小尺寸，也不越出画布和屏幕', () => {
    const tiny: FloatBox = { left: 0, top: 0.95, width: 0.01, height: 0.01 };
    const before = canvas([card({ name: 'f', box: tiny })]);
    const shrunk = changeStatus(before, {
      name: 'f',
      status: 'normal',
      screenRect: { col: -1, row: 15, w: 1, h: 1 },
    });
    expect(rectOf(shrunk, 'f')).toEqual({ col: 0, row: 13, w: 4, h: 3 });
    const tall = changeStatus(before, {
      name: 'f',
      status: 'pinned',
      screenRect: { col: 30, row: 5, w: 6, h: 20 },
    });
    expect(rectOf(tall, 'f')).toEqual({ col: 26, row: 0, w: 6, h: 16 });
  });

  test('悬浮的卡不参与挤占：普通卡挤占时碰不到它', () => {
    const floater = card({ name: 'f', box: MEASURED_BOX });
    const before = canvas([
      card({ name: 'a', rect: { col: 0, row: 0, w: 8, h: 6 } }),
      floater,
      card({ name: 'b', rect: { col: 10, row: 0, w: 8, h: 6 } }),
    ]);
    const next = moveCard(before, cardId('a'), { col: 8, row: 0, w: 8, h: 6 });
    expect(colsOf(next)).toEqual({ a: 8, b: 16 });
    expect(next.cards[1]).toBe(floater);
  });
});

describe('只有同状态的卡互相挤占', () => {
  const normalCard = card({ name: 'a', rect: { col: 0, row: 0, w: 8, h: 6 } });
  const pinnedCard = card({ name: 'p', status: 'pinned', rect: { col: 0, row: 0, w: 8, h: 6 } });

  test('普通卡挪到固定卡的坐标上，两张都不动位置', () => {
    const next = moveCard(canvas([normalCard, pinnedCard]), cardId('a'), {
      col: 0,
      row: 0,
      w: 8,
      h: 6,
    });
    expect(colsOf(next)).toEqual({ a: 0, p: 0 });
    expect(next.cards[1]).toBe(pinnedCard);
  });

  test('固定卡挤开的是固定卡，普通卡不受影响', () => {
    const before = canvas([
      pinnedCard,
      card({ name: 'q', status: 'pinned', rect: { col: 10, row: 0, w: 8, h: 6 } }),
      card({ name: 'a', rect: { col: 10, row: 0, w: 8, h: 6 } }),
    ]);
    const next = moveCard(before, cardId('p'), { col: 8, row: 0, w: 8, h: 6 });
    expect(colsOf(next)).toEqual({ p: 8, q: 16, a: 10 });
    expect(next.cards[2]).toBe(before.cards[2]);
  });

  test('固定卡挤开别的固定卡时，被挤的那张越出画布区右边就整条命令被拒', () => {
    const before = canvas([
      pinnedCard,
      card({ name: 'q', status: 'pinned', rect: { col: 20, row: 0, w: 8, h: 6 } }),
    ]);
    expect(() => moveCard(before, cardId('p'), { col: 20, row: 0, w: 8, h: 6 })).toThrow(
      '固定的卡放不下',
    );
    expect(() => resizeCard(before, cardId('p'), { col: 0, row: 0, w: 25, h: 6 })).toThrow(
      '固定的卡放不下',
    );
    const pushedToEdge = resizeCard(before, cardId('p'), { col: 0, row: 0, w: 24, h: 6 });
    expect(colsOf(pushedToEdge)).toEqual({ p: 0, q: 24 });
  });

  test('固定一张卡会把别的固定卡挤出画布区时被拒', () => {
    const before = canvas([
      card({ name: 'a', rect: { col: 20, row: 0, w: 8, h: 6 } }),
      card({ name: 'q', status: 'pinned', rect: { col: 24, row: 0, w: 8, h: 6 } }),
    ]);
    expect(() => changeStatus(before, { name: 'a', status: 'pinned' })).toThrow('固定的卡放不下');
  });

  test('挪动悬浮的卡时，普通卡和固定卡都不动', () => {
    const floater = card({ name: 'f', box: MEASURED_BOX });
    const before = canvas([floater, normalCard, pinnedCard]);
    const next = floatCard(before, cardId('f'), { left: 0.5, top: 0.5, width: 0.2, height: 0.2 });
    expect(next.cards[1]).toBe(normalCard);
    expect(next.cards[2]).toBe(pinnedCard);
  });
});

describe('closeCard', () => {
  test('关掉一张卡连同它的页签，别的卡位置不变', () => {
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

  test('关完只剩一张卡时，它保持原来的位置和大小；滚动位置记成 viewCol', () => {
    const before = canvas(
      [
        card({ name: 'a', rect: { col: 0, row: 0, w: 8, h: 6 } }),
        card({ name: 'b', rect: { col: 20, row: 0, w: 8, h: 6 } }),
      ],
      { scrollCol: 0 },
    );
    const next = closeCard(before, { cardId: cardId('a'), viewCol: 20 });
    expect(rectOf(next, 'b')).toEqual({ col: 20, row: 0, w: 8, h: 6 });
    expect(next.scrollCol).toBe(20);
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

  test('合并后只剩一张卡时，它保持原来的位置和大小；滚动位置记成 viewCol', () => {
    const next = mergeCards(canvas([source, target], { scrollCol: 0 }), {
      sourceCardId: cardId('a'),
      targetCardId: cardId('b'),
      viewCol: 3,
    });
    expect(rectOf(next, 'b')).toEqual({ col: 10, row: 0, w: 8, h: 6 });
    expect(next.scrollCol).toBe(3);
  });

  test('被并掉的是放大的卡时清掉放大；目标卡是放大的卡时保留', () => {
    const cards = [source, target, bystander];
    const merge = (state: CanvasState): CanvasState =>
      mergeCards(state, {
        sourceCardId: cardId('a'),
        targetCardId: cardId('b'),
        viewCol: 0,
      });
    expect(merge(canvas(cards, { maximized: 'a' })).maximizedCardId).toBeNull();
    expect(merge(canvas(cards, { maximized: 'b' })).maximizedCardId).toBe(cardId('b'));
  });

  test('固定的卡并进普通卡、页签并进悬浮的卡时，目标卡的位置都不变', () => {
    const pinned = card({ name: 'p', status: 'pinned', rect: { col: 0, row: 0, w: 8, h: 6 } });
    const intoNormal = mergeCards(canvas([pinned, target]), {
      sourceCardId: cardId('p'),
      targetCardId: cardId('b'),
      viewCol: 0,
    });
    expect(rectOf(intoNormal, 'b')).toEqual({ col: 10, row: 0, w: 8, h: 6 });
    expect(tabNamesOf(intoNormal, 'b')).toEqual(['b1', 'b2', 'p']);
    const floater = card({ name: 'f', box: MEASURED_BOX });
    const intoFloating = mergeCards(canvas([source, floater]), {
      sourceCardId: cardId('a'),
      targetCardId: cardId('f'),
      viewCol: 0,
    });
    expect(boxOf(intoFloating, 'f')).toEqual(MEASURED_BOX);
    expect(tabNamesOf(intoFloating, 'f')).toEqual(['f', 'a1', 'a2']);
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
    expect(rectOf(state, 'a')).toEqual({ col: 0, row: 0, w: 8, h: 6 });
    expect(state.cards[1]).toBe(other);
  });

  test('加空白页签：接在最后并切过去，它只有 id', () => {
    const before = canvas([card({ name: 'a', rect: { col: 0, row: 0, w: 8, h: 6 } })]);
    const { state, output } = addTab(before, cardId('a'), BLANK);
    const updated = requireCard(state, cardId('a'));
    expect(updated.tabs).toEqual([
      { id: tabId('a'), ...NOTE },
      { id: output.tabId, kind: 'blank' },
    ]);
    expect(updated.activeTabId).toBe(output.tabId);
  });

  test('悬浮的卡也能加页签，位置不变', () => {
    const before = canvas([card({ name: 'f', box: MEASURED_BOX })]);
    const { state, output } = addTab(before, cardId('f'), NOTE);
    expect(requireCard(state, cardId('f')).tabs.map((tab) => tab.id)).toEqual([
      tabId('f'),
      output.tabId,
    ]);
    expect(boxOf(state, 'f')).toEqual(MEASURED_BOX);
  });

  test('卡不存在时报错', () => {
    expect(() => addTab(canvas([]), cardId('missing'), NOTE)).toThrow(
      '画布上没有卡片 card_missing',
    );
  });
});

/** 卡 a 里三个页签：便签 a1、空白页签 a2、便签 a3，当前页签是 a3。 */
function cardWithBlankInTheMiddle(): CanvasState {
  const base = card({
    name: 'a',
    rect: { col: 2, row: 1, w: 8, h: 8 },
    tabs: ['a1', 'a2', 'a3'],
    active: 'a3',
  });
  const tabs = base.tabs.with(1, { id: tabId('a2'), kind: 'blank' });
  return canvas([{ ...base, tabs }]);
}

const COUNTER = { kind: 'content', component: 'openatelier.test/counter', params: {} } as const;
/** 计数器想要的大小：比空白卡高，占满画布高。 */
const TALL = { w: 8, h: 16 } as const;
/** 比空白卡宽的大小。 */
const WIDE = { w: 14, h: 8 } as const;

/** 只有一个空白页签（页签和卡同名）的卡。 */
function blankCard(spec: CardSpec): CardState {
  return { ...card(spec), tabs: [{ id: tabId(spec.name), ...BLANK }] };
}

describe('fillBlankTab', () => {
  test('空白页签原地换成内容页签：id 和在页签条里的位置不变，切成当前页签；卡里还有别的页签，位置大小都不变', () => {
    const before = cardWithBlankInTheMiddle();
    const state = fillBlankTab(before, { tabId: tabId('a2'), tab: COUNTER, size: TALL });
    const updated = requireCard(state, cardId('a'));
    expect(updated.tabs).toEqual([
      { id: tabId('a1'), ...NOTE },
      { id: tabId('a2'), ...COUNTER },
      { id: tabId('a3'), ...NOTE },
    ]);
    expect(updated.activeTabId).toBe(tabId('a2'));
    expect(rectOf(state, 'a')).toEqual({ col: 2, row: 1, w: 8, h: 8 });
  });

  test('刚新增的空白卡按这种卡想要的大小摆：左上角不动，超出底边往上挪，压住的卡向右让开（需求 0153）', () => {
    const before = canvas([
      blankCard({ name: 'a', rect: { col: 2, row: 4, ...BLANK_CARD_SIZE } }),
      card({ name: 'b', rect: { col: 12, row: 6, w: 6, h: 3 } }),
      card({ name: 'c', rect: { col: 20, row: 0, w: 6, h: 6 } }),
    ]);
    const size = { w: 12, h: 16 };
    const state = fillBlankTab(before, { tabId: tabId('a'), tab: COUNTER, size });
    expect(rectOf(state, 'a')).toEqual({ col: 2, row: 0, ...size });
    expect(requireCard(state, cardId('a')).tabs).toEqual([{ id: tabId('a'), ...COUNTER }]);
    // 上面空着，a 整张往上挪到第 0 行；b 在 a 右边，a 往右长压住了它
    expect(colsOf(state)).toEqual({ a: 2, b: 14, c: 20 });
  });

  test('插在一张卡下面的空白卡（⇧⌘D）长大时不往上挪，高只长到画布底，上面那张卡不动', () => {
    const above = { col: 0, row: 0, w: 8, h: 8 };
    const created = createCard(canvas([card({ name: 'b', rect: above })]), {
      tab: BLANK,
      size: BLANK_CARD_SIZE,
      beside: { targetCardId: cardId('b'), side: 'bottom' },
      viewCol: 0,
    });
    const { cardId: blankId, tabId: blankTabId } = created.output;
    const state = fillBlankTab(created.state, {
      tabId: blankTabId,
      tab: COUNTER,
      size: { w: 14, h: 16 },
    });
    expect(rectOf(state, 'b')).toEqual(above);
    expect(rectOf(state, blankId.replace('card_', ''))).toEqual({ col: 0, row: 8, w: 14, h: 8 });
  });

  test('往上挪会压到右上方的卡时也不挪：只往右、往下长，右上那张不动', () => {
    const upperRight = { col: 10, row: 0, w: 6, h: 4 };
    const before = canvas([
      blankCard({ name: 'a', rect: { col: 4, row: 6, ...BLANK_CARD_SIZE } }),
      card({ name: 'c', rect: upperRight }),
    ]);
    const state = fillBlankTab(before, { tabId: tabId('a'), tab: COUNTER, size: { w: 12, h: 16 } });
    expect(rectOf(state, 'a')).toEqual({ col: 4, row: 6, w: 12, h: 10 });
    expect(rectOf(state, 'c')).toEqual(upperRight);
  });

  test('空白卡大小被调过（不是新增时的 8 × 8）就不改大小', () => {
    const resized = { col: 2, row: 1, w: 10, h: 8 };
    const before = canvas([blankCard({ name: 'a', rect: resized })]);
    const state = fillBlankTab(before, { tabId: tabId('a'), tab: COUNTER, size: TALL });
    expect(rectOf(state, 'a')).toEqual(resized);
  });

  test('悬浮的空白卡不按网格大小摆，比例位置不变', () => {
    const before = canvas([blankCard({ name: 'a', box: MEASURED_BOX })]);
    const state = fillBlankTab(before, { tabId: tabId('a'), tab: COUNTER, size: TALL });
    expect(boxOf(state, 'a')).toEqual(MEASURED_BOX);
  });

  test('固定的空白卡放大会把同层固定卡挤出画布区时，保持原来的大小，照样换成内容页签', () => {
    const before = canvas([
      blankCard({ name: 'a', status: 'pinned', rect: { col: 16, row: 0, ...BLANK_CARD_SIZE } }),
      card({ name: 'b', status: 'pinned', rect: { col: 24, row: 0, w: 8, h: 6 } }),
    ]);
    const state = fillBlankTab(before, { tabId: tabId('a'), tab: COUNTER, size: WIDE });
    expect(rectOf(state, 'a')).toEqual({ col: 16, row: 0, ...BLANK_CARD_SIZE });
    expect(rectOf(state, 'b')).toEqual({ col: 24, row: 0, w: 8, h: 6 });
    expect(requireCard(state, cardId('a')).tabs).toEqual([{ id: tabId('a'), ...COUNTER }]);
  });

  test('不是空白页签时报错，状态不动', () => {
    const before = cardWithBlankInTheMiddle();
    expect(() => fillBlankTab(before, { tabId: tabId('a1'), tab: COUNTER, size: TALL })).toThrow(
      '页签 tab_a1 不是空白页签',
    );
  });

  test('页签不在画布上时报错', () => {
    expect(() =>
      fillBlankTab(cardWithBlankInTheMiddle(), {
        tabId: tabId('missing'),
        tab: COUNTER,
        size: TALL,
      }),
    ).toThrow('画布上没有页签 tab_missing');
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

  test('关的不是当前页签时，当前页签不变；卡的位置也不变', () => {
    const next = closeTab(oneCardWithThreeTabs('a1'), { tabId: tabId('a3'), viewCol: 0 });
    expect(activeTabOf(next, 'a')).toBe(tabId('a1'));
    expect(rectOf(next, 'a')).toEqual({ col: 0, row: 0, w: 8, h: 6 });
  });

  test('关掉卡里最后一个页签时卡一起关掉；剩下那张卡不被撑满；放大的是它就清掉放大', () => {
    const before = canvas(
      [
        card({ name: 'a', rect: { col: 0, row: 0, w: 8, h: 6 } }),
        card({ name: 'b', rect: { col: 10, row: 0, w: 8, h: 6 } }),
      ],
      { scrollCol: 0, maximized: 'a' },
    );
    const next = closeTab(before, { tabId: tabId('a'), viewCol: 7 });
    expect(cardNamesOf(next)).toEqual(['b']);
    expect(rectOf(next, 'b')).toEqual({ col: 10, row: 0, w: 8, h: 6 });
    expect(next.scrollCol).toBe(7);
    expect(next.maximizedCardId).toBeNull();
  });

  test('页签不存在时报错', () => {
    expect(() =>
      closeTab(oneCardWithThreeTabs('a1'), { tabId: tabId('missing'), viewCol: 0 }),
    ).toThrow('画布上没有页签 tab_missing');
  });
});

describe('closeOtherTabs（需求 0075）', () => {
  test('卡里只留这个页签，它成了当前页签；卡的位置不变，别的卡不动', () => {
    const other = card({ name: 'b', rect: { col: 10, row: 0, w: 8, h: 6 }, tabs: ['b1', 'b2'] });
    const before = canvas([
      card({
        name: 'a',
        rect: { col: 0, row: 0, w: 8, h: 6 },
        tabs: ['a1', 'a2', 'a3'],
        active: 'a1',
      }),
      other,
    ]);
    const next = closeOtherTabs(before, { tabId: tabId('a2'), viewCol: 3 });
    expect(tabNamesOf(next, 'a')).toEqual(['a2']);
    expect(activeTabOf(next, 'a')).toBe(tabId('a2'));
    expect(rectOf(next, 'a')).toEqual({ col: 0, row: 0, w: 8, h: 6 });
    expect(tabNamesOf(next, 'b')).toEqual(['b1', 'b2']);
    expect(next.scrollCol).toBe(3);
  });

  test('卡里本来就只有它时什么都不变', () => {
    const before = canvas([card({ name: 'a', rect: { col: 0, row: 0, w: 8, h: 6 } })]);
    const next = closeOtherTabs(before, { tabId: tabId('a'), viewCol: 0 });
    expect(tabNamesOf(next, 'a')).toEqual(['a']);
  });

  test('页签不存在时报错', () => {
    expect(() =>
      closeOtherTabs(oneCardWithThreeTabs('a1'), { tabId: tabId('missing'), viewCol: 0 }),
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
    const withBlank = canvas([card({ name: 'x', rect: { col: 0, row: 0, w: 8, h: 6 } })]);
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
      viewCol: 0,
    });
    expect(aliasOf(moved, 'a2')).toBe('周报');
    const pulledOut = moveTab(named, {
      tabId: tabId('a2'),
      to: { kind: 'new-card', rect: { col: 30, row: 0, w: 8, h: 6 } },
      viewCol: 0,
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
      to: { kind: 'card', cardId: cardId('b') },
      viewCol: 0,
    });
    expect(tabNamesOf(appended, 'b')).toEqual(['b1', 'b2', 'a1']);
    const atFront = moveTab(threeCardsWithTabs(), {
      tabId: tabId('a1'),
      to: { kind: 'card', cardId: cardId('b'), index: -3 },
      viewCol: 0,
    });
    expect(tabNamesOf(atFront, 'b')).toEqual(['a1', 'b1', 'b2']);
    const atEnd = moveTab(threeCardsWithTabs(), {
      tabId: tabId('a1'),
      to: { kind: 'card', cardId: cardId('b'), index: 99 },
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

  test('原卡只剩这一个页签时原卡消失；放大的是原卡就清掉放大；剩下那张卡不被撑满', () => {
    const before = canvas(
      [
        card({ name: 'a', rect: { col: 0, row: 0, w: 8, h: 6 } }),
        card({ name: 'b', rect: { col: 10, row: 0, w: 8, h: 6 } }),
      ],
      { scrollCol: 0, maximized: 'a' },
    );
    const next = moveTab(before, {
      tabId: tabId('a'),
      to: { kind: 'card', cardId: cardId('b') },
      viewCol: 2,
    });
    expect(cardNamesOf(next)).toEqual(['b']);
    expect(tabNamesOf(next, 'b')).toEqual(['b', 'a']);
    expect(next.maximizedCardId).toBeNull();
    expect(rectOf(next, 'b')).toEqual({ col: 10, row: 0, w: 8, h: 6 });
    expect(next.scrollCol).toBe(2);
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

  test('挪到第 index 个，它成为当前页签，卡的位置不变', () => {
    const next = moveTab(canvas([lone]), {
      tabId: tabId('a1'),
      to: { kind: 'card', cardId: cardId('a'), index: 2 },
      viewCol: 0,
    });
    expect(tabNamesOf(next, 'a')).toEqual(['a2', 'a3', 'a1']);
    expect(activeTabOf(next, 'a')).toBe(tabId('a1'));
    expect(rectOf(next, 'a')).toEqual({ col: 0, row: 0, w: 8, h: 6 });
  });

  test('往前挪：挪到第 0 个', () => {
    const next = moveTab(canvas([lone]), {
      tabId: tabId('a3'),
      to: { kind: 'card', cardId: cardId('a'), index: 0 },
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
  test('在给的位置建一张普通的新卡，里面只有这个页签；原卡留下其余页签', () => {
    const other = card({ name: 'b', rect: { col: 20, row: 0, w: 8, h: 6 } });
    const before = canvas([
      card({ name: 'a', rect: { col: 0, row: 0, w: 8, h: 6 }, tabs: ['a1', 'a2'], active: 'a2' }),
      other,
    ]);
    const next = moveTab(before, {
      tabId: tabId('a2'),
      to: { kind: 'new-card', rect: { col: 0, row: 8, w: 6, h: 5 } },
      viewCol: 0,
    });
    expect(next.cards).toHaveLength(3);
    const { card: newCard } = requireTab(next, tabId('a2'));
    expect(newCard.id.startsWith('card_')).toBe(true);
    expect([cardId('a'), cardId('b')]).not.toContain(newCard.id);
    expect(newCard).toMatchObject({
      status: 'normal',
      rect: { col: 0, row: 8, w: 6, h: 5 },
      tabs: [{ id: tabId('a2'), ...NOTE }],
      activeTabId: tabId('a2'),
    });
    expect(tabNamesOf(next, 'a')).toEqual(['a1']);
    expect(activeTabOf(next, 'a')).toBe(tabId('a1'));
    expect(next.cards[1]).toBe(other);
  });

  test('新卡压住别人时，把别人向右挤开，连锁让下去', () => {
    const before = canvas([
      card({ name: 'a', rect: { col: 0, row: 0, w: 8, h: 6 }, tabs: ['a1', 'a2'] }),
      card({ name: 'b', rect: { col: 10, row: 0, w: 8, h: 6 } }),
    ]);
    const next = moveTab(before, {
      tabId: tabId('a2'),
      to: { kind: 'new-card', rect: { col: 4, row: 0, w: 6, h: 6 } },
      viewCol: 0,
    });
    expect(colsOf(next)).toMatchObject({ a: 10, b: 18 });
    expect(requireTab(next, tabId('a2')).card.id).not.toBe(cardId('a'));
  });

  test('原卡只有这一个页签时原卡消失、新卡出现；新卡可以放在原卡的位置上', () => {
    const before = canvas([card({ name: 'a', rect: { col: 0, row: 0, w: 8, h: 6 } })], {
      maximized: 'a',
    });
    const next = moveTab(before, {
      tabId: tabId('a'),
      to: { kind: 'new-card', rect: { col: 2, row: 2, w: 6, h: 6 } },
      viewCol: 0,
    });
    expect(next.cards).toHaveLength(1);
    const { card: newCard } = requireTab(next, tabId('a'));
    expect(newCard.id).not.toBe(cardId('a'));
    expect(rectOf(next, newCard.id.replace('card_', ''))).toEqual({
      col: 2,
      row: 2,
      w: 6,
      h: 6,
    });
    expect(next.maximizedCardId).toBeNull();
  });

  test('插到缝里：新卡插到目标卡左边，目标卡往右让；原卡留下', () => {
    const before = canvas([
      card({ name: 'a', rect: { col: 0, row: 0, w: 8, h: 6 }, tabs: ['a1', 'a2'] }),
      card({ name: 'b', rect: { col: 8, row: 0, w: 8, h: 6 } }),
    ]);
    const next = moveTab(before, {
      tabId: tabId('a2'),
      to: { kind: 'beside', targetCardId: cardId('b'), side: 'left', size: { w: 6, h: 6 } },
      viewCol: 0,
    });
    const { card: newCard } = requireTab(next, tabId('a2'));
    expect(rectOf(next, newCard.id.replace('card_', ''))).toEqual({ col: 8, row: 0, w: 6, h: 6 });
    expect(colsOf(next)).toMatchObject({ a: 0, b: 14 });
  });

  test('插到缝里：插到目标卡下面，下面空着就直接放进去', () => {
    const before = canvas([
      card({ name: 'a', rect: { col: 0, row: 0, w: 8, h: 6 }, tabs: ['a1', 'a2'] }),
      card({ name: 'b', rect: { col: 8, row: 0, w: 8, h: 6 } }),
    ]);
    const next = moveTab(before, {
      tabId: tabId('a2'),
      to: { kind: 'beside', targetCardId: cardId('b'), side: 'bottom', size: { w: 6, h: 6 } },
      viewCol: 0,
    });
    const { card: newCard } = requireTab(next, tabId('a2'));
    expect(rectOf(next, newCard.id.replace('card_', ''))).toEqual({ col: 8, row: 6, w: 6, h: 6 });
    expect(colsOf(next)).toMatchObject({ a: 0, b: 8 });
  });

  test('插到缝里：拖走的是原卡最后一个页签，原卡那一排紧挨着的先往左补上', () => {
    const before = canvas([
      card({ name: 'a', rect: { col: 0, row: 0, w: 8, h: 6 } }),
      card({ name: 'b', rect: { col: 8, row: 0, w: 8, h: 6 } }),
      card({ name: 'c', rect: { col: 16, row: 0, w: 8, h: 6 } }),
    ]);
    const next = moveTab(before, {
      tabId: tabId('a'),
      to: { kind: 'beside', targetCardId: cardId('c'), side: 'right', size: { w: 8, h: 6 } },
      viewCol: 0,
    });
    const { card: newCard } = requireTab(next, tabId('a'));
    expect(next.cards).toHaveLength(3);
    expect(rectOf(next, newCard.id.replace('card_', ''))).toEqual({ col: 16, row: 0, w: 8, h: 6 });
    expect(colsOf(next)).toMatchObject({ b: 0, c: 8 });
  });

  test('插到缝里：目标不是普通卡就报错', () => {
    const before = canvas([
      card({ name: 'a', rect: { col: 0, row: 0, w: 8, h: 6 }, tabs: ['a1', 'a2'] }),
      card({ name: 'pinned', status: 'pinned', rect: { col: 10, row: 0, w: 8, h: 6 } }),
    ]);
    expect(() =>
      moveTab(before, {
        tabId: tabId('a2'),
        to: { kind: 'beside', targetCardId: cardId('pinned'), side: 'right', size: { w: 6, h: 6 } },
        viewCol: 0,
      }),
    ).toThrow(/插不到/);
  });

  test('从固定的卡拖出来的新卡是普通卡，可以放在固定卡的坐标上', () => {
    const before = canvas([
      card({
        name: 'p',
        status: 'pinned',
        rect: { col: 0, row: 0, w: 8, h: 6 },
        tabs: ['p1', 'p2'],
      }),
    ]);
    const next = moveTab(before, {
      tabId: tabId('p2'),
      to: { kind: 'new-card', rect: { col: 0, row: 0, w: 8, h: 6 } },
      viewCol: 0,
    });
    expect(requireTab(next, tabId('p2')).card).toMatchObject({
      status: 'normal',
      rect: { col: 0, row: 0, w: 8, h: 6 },
    });
    expect(tabNamesOf(next, 'p')).toEqual(['p1']);
  });

  test('从悬浮的卡拖出来的新卡是普通卡', () => {
    const before = canvas([card({ name: 'f', box: MEASURED_BOX, tabs: ['f1', 'f2'] })]);
    const next = moveTab(before, {
      tabId: tabId('f2'),
      to: { kind: 'new-card', rect: { col: 4, row: 0, w: 8, h: 6 } },
      viewCol: 0,
    });
    expect(requireTab(next, tabId('f2')).card).toMatchObject({
      status: 'normal',
      rect: { col: 4, row: 0, w: 8, h: 6 },
    });
    expect(boxOf(next, 'f')).toEqual(MEASURED_BOX);
  });

  test('新卡越出画布、小于最小尺寸时报错', () => {
    const before = canvas([
      card({ name: 'a', rect: { col: 0, row: 0, w: 8, h: 6 }, tabs: ['a1', 'a2'] }),
    ]);
    expect(() =>
      moveTab(before, {
        tabId: tabId('a2'),
        to: { kind: 'new-card', rect: { col: 0, row: 8, w: 3, h: 6 } },
        viewCol: 0,
      }),
    ).toThrow('这里放不下');
    expect(() =>
      moveTab(before, {
        tabId: tabId('a2'),
        to: { kind: 'new-card', rect: { col: 0, row: 12, w: 6, h: 6 } },
        viewCol: 0,
      }),
    ).toThrow('这里放不下');
  });
});
