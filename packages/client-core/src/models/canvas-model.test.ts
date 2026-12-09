import type { CardId, TabId } from '@openatelier/sdk';
import { Context as RootContext } from 'cordis';
import { describe, expect, test, vi } from 'vitest';
import { cardIdSchema, tabIdSchema } from '../ids.ts';
import { isClearSpot } from '../layout/placement.ts';
import { cardPixelSize, type CanvasView, type WorldRect } from '../layout/world.ts';
import { canvasModel } from './canvas-model.ts';
import { requireCard, type CanvasState, type CardState } from './canvas-state.ts';
import { createModelInstance, type ModelInstanceOf } from './model-instance.ts';

type CanvasInstance = ModelInstanceOf<typeof canvasModel>;

const NOTE = { kind: 'content', component: 'openatelier.test/note', params: {} } as const;
const HOME = { x: 0, y: 0, zoom: 1 };
const EMPTY_PARAMS = { camera: HOME, cards: [], groupCards: {} };
const VIEW: CanvasView = { viewport: { x: 0, y: 0, w: 1600, h: 800 }, cell: { w: 50, h: 50 } };
const MISSING_CARD = cardIdSchema.parse('card_missing');
const CARD_A = cardIdSchema.parse('card_a');
const CARD_B = cardIdSchema.parse('card_b');

/** 打开参数里的一张卡（id 是普通字符串，由模型按 schema 校验）。 */
function cardParams(name: string, rect: WorldRect, z = 1) {
  return {
    id: `card_${name}`,
    rect,
    z,
    tabs: [{ id: `tab_${name}`, ...NOTE }],
    activeTabId: `tab_${name}`,
  };
}

function startCanvas(
  params: Readonly<Record<string, unknown>> = EMPTY_PARAMS,
): Promise<CanvasInstance> {
  return createModelInstance({
    parent: new RootContext(),
    id: 'canvas_test',
    definition: canvasModel,
    params,
  });
}

function twoCards(): Promise<CanvasInstance> {
  return startCanvas({
    ...EMPTY_PARAMS,
    cards: [
      cardParams('a', { x: 0, y: 0, w: 400, h: 300 }, 1),
      cardParams('b', { x: 500, y: 0, w: 400, h: 300 }, 2),
    ],
  });
}

describe('画布模型的打开参数（需求 0186）', () => {
  test('按参数建初始状态：镜头、卡片的世界坐标和叠放先后都读进来，没有放大的卡', async () => {
    const camera = { x: -300, y: 120.5, zoom: 0.4 };
    const cards = [
      cardParams('a', { x: 0, y: 0, w: 400, h: 300 }, 2),
      cardParams('b', { x: 200, y: 100, w: 400, h: 300 }, 1),
    ];
    const canvas = await startCanvas({ camera, cards, groupCards: {} });
    const state = canvas.getState();
    expect(state.camera).toEqual(camera);
    expect(state.cards.map((card) => [card.id, card.z])).toEqual([
      ['card_a', 2],
      ['card_b', 1],
    ]);
    expect(state.maximizedCardId).toBeNull();
    expect(state.recentlyClosed).toEqual([]);
  });

  test('还带着滚动位置、没有镜头的旧参数读不进来', async () => {
    const old = { scrollCol: 0, cards: [], groupCards: {} };
    await expect(startCanvas(old)).rejects.toThrow('建不起来');
  });
});

describe('画布模型的命令（需求 0186）', () => {
  test('createCard 返回新卡和新页签的 id，大小按 view 的格子换成像素，订阅者收到一次通知', async () => {
    const canvas = await startCanvas();
    const listener = vi.fn<() => void>();
    canvas.subscribe(listener);
    const output = await canvas.dispatch('createCard', {
      tab: NOTE,
      size: { w: 8, h: 8 },
      view: VIEW,
    });
    const created = requireCard(canvas.getState(), output.cardId);
    expect(created.rect).toMatchObject(cardPixelSize({ w: 8, h: 8 }, VIEW.cell));
    expect(created.tabs.map((tab) => tab.id)).toEqual([output.tabId]);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  test('createCard 的大小小于最小尺寸、组件 id 为空时被拒，状态不变', async () => {
    const canvas = await startCanvas();
    const before = canvas.getState();
    await expect(
      canvas.dispatch('createCard', { tab: NOTE, size: { w: 2, h: 8 }, view: VIEW }),
    ).rejects.toThrow('expected number to be >=4');
    await expect(
      canvas.dispatch('createCard', {
        tab: { ...NOTE, component: '' },
        size: { w: 8, h: 8 },
        view: VIEW,
      }),
    ).rejects.toThrow('expected string to have >=1 characters');
    expect(canvas.getState()).toBe(before);
  });

  test('moveCard 摆到世界里任何地方；宽高要大于 0、坐标要是有限的数；卡要在画布上', async () => {
    const canvas = await twoCards();
    const rect = { x: -800.5, y: 4000, w: 120, h: 90 };
    await canvas.dispatch('moveCard', { cardId: CARD_A, rect });
    expect(requireCard(canvas.getState(), CARD_A).rect).toEqual(rect);
    await expect(
      canvas.dispatch('moveCard', { cardId: CARD_A, rect: { x: 0, y: 0, w: 0, h: 90 } }),
    ).rejects.toThrow('expected number to be >0');
    await expect(
      canvas.dispatch('moveCard', { cardId: CARD_A, rect: { x: Number.NaN, y: 0, w: 100, h: 90 } }),
    ).rejects.toThrow('received NaN');
    await expect(canvas.dispatch('moveCard', { cardId: MISSING_CARD, rect })).rejects.toThrow(
      '画布上没有卡片 card_missing',
    );
  });

  test('raiseCard 置顶、setCamera 挪镜头；缩放超出 10%～200% 被拒、镜头不变', async () => {
    const canvas = await twoCards();
    await canvas.dispatch('raiseCard', { cardId: CARD_A });
    expect(requireCard(canvas.getState(), CARD_A).z).toBe(3);
    await canvas.dispatch('setCamera', { camera: { x: 10, y: 20, zoom: 1.5 } });
    expect(canvas.getState().camera).toEqual({ x: 10, y: 20, zoom: 1.5 });
    await expect(canvas.dispatch('setCamera', { camera: { x: 0, y: 0, zoom: 3 } })).rejects.toThrow(
      'expected number to be <=2',
    );
    expect(canvas.getState().camera).toEqual({ x: 10, y: 20, zoom: 1.5 });
  });

  test('moveTab 拖出来变成新卡放在 rect；mergeCards 后被拖的卡消失', async () => {
    const canvas = await twoCards();
    const rect = { x: 100, y: 600, w: 300, h: 200 };
    await canvas.dispatch('moveTab', {
      tabId: tabIdSchema.parse('tab_a'),
      to: { kind: 'new-card', rect },
    });
    const moved = canvas.getState().cards.find((card) => card.tabs[0]?.id === 'tab_a');
    expect(moved?.rect).toEqual(rect);
    await canvas.dispatch('mergeCards', {
      sourceCardId: CARD_B,
      targetCardId: moved?.id ?? MISSING_CARD,
    });
    expect(canvas.getState().cards).toHaveLength(1);
  });
});

// ---------- 性质测试：固定种子的伪随机命令序列，每一步之后检查不变量 ----------

const SEEDS = [1, 42, 2026];
const STEPS_PER_SEED = 400;
const MAX_CARDS = 12;
const UINT32_RANGE = 4_294_967_296;
// 每种命令被挑中的分界（累计概率）
const CREATE_BELOW = 0.25;
const MOVE_BELOW = 0.5;
const RAISE_BELOW = 0.65;
const MOVE_TAB_BELOW = 0.8;
const ADD_TAB_BELOW = 0.9;
const WORLD_SPAN = { x: 3000, y: 2000, w: 600, h: 400 };
const WORLD_ORIGIN = { x: -1000, y: -500, w: 80, h: 60 };
const ALL_COMMANDS = ['addTab', 'closeCard', 'createCard', 'moveCard', 'moveTab', 'raiseCard'];

interface Random {
  next(): number;
  pick<Item>(items: readonly Item[]): Item | undefined;
}

// mulberry32：种子固定，挂了能原样重放
function createRandom(seed: number): Random {
  let current = seed;
  const next = (): number => {
    current = (current + 0x6d2b79f5) | 0;
    let mixed = Math.imul(current ^ (current >>> 15), 1 | current);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / UINT32_RANGE;
  };
  return { next, pick: (items) => items[Math.floor(next() * items.length)] };
}

function tabIdsOf(state: CanvasState): TabId[] {
  return state.cards.flatMap((card) => card.tabs.map((tab) => tab.id));
}

function expectInvariants(state: CanvasState, label: string): void {
  const tabIds = tabIdsOf(state);
  expect(new Set(tabIds).size, `${label}：页签 id 重复`).toBe(tabIds.length);
  const cardIds = state.cards.map((card) => card.id);
  expect(new Set(cardIds).size, `${label}：卡片 id 重复`).toBe(cardIds.length);
  for (const card of state.cards) {
    expect(card.tabs.length, `${label}：${card.id} 没有页签`).toBeGreaterThan(0);
    const activeTabIds = card.tabs.map((tab) => tab.id);
    expect(activeTabIds, `${label}：${card.id} 的当前页签不在里面`).toContain(card.activeTabId);
    const hasArea = card.rect.w > 0 && card.rect.h > 0;
    expect(hasArea, `${label}：${card.id} 宽高不大于 0`).toBe(true);
  }
  const maximized = state.maximizedCardId;
  const isMaximizedPresent = maximized === null || cardIds.includes(maximized);
  expect(isMaximizedPresent, `${label}：放大的卡不在画布上`).toBe(true);
}

/** 除了 `except` 以外的卡都还是原来那个对象：只动自己这张。 */
function expectOthersUntouched(before: CanvasState, after: CanvasState, except: CardId): void {
  for (const card of before.cards) {
    if (card.id !== except) {
      expect(after.cards.find((each) => each.id === card.id)).toBe(card);
    }
  }
}

function randomRect(random: Random): WorldRect {
  return {
    x: WORLD_ORIGIN.x + random.next() * WORLD_SPAN.x,
    y: WORLD_ORIGIN.y + random.next() * WORLD_SPAN.y,
    w: WORLD_ORIGIN.w + random.next() * WORLD_SPAN.w,
    h: WORLD_ORIGIN.h + random.next() * WORLD_SPAN.h,
  };
}

async function createAndCheck(canvas: CanvasInstance, before: CanvasState): Promise<void> {
  const { cardId } = await canvas.dispatch('createCard', {
    tab: NOTE,
    size: { w: 6, h: 5 },
    view: VIEW,
  });
  const created = requireCard(canvas.getState(), cardId);
  // 自动找的位置不盖住别的卡
  const others = before.cards.map((each) => each.rect);
  expect(isClearSpot(created.rect, others)).toBe(true);
}

async function moveAndCheck(canvas: CanvasInstance, card: CardState, random: Random) {
  const before = canvas.getState();
  const rect = randomRect(random);
  await canvas.dispatch('moveCard', { cardId: card.id, rect });
  expect(requireCard(canvas.getState(), card.id).rect).toEqual(rect);
  expectOthersUntouched(before, canvas.getState(), card.id);
}

async function raiseAndCheck(canvas: CanvasInstance, card: CardState): Promise<void> {
  const before = canvas.getState();
  await canvas.dispatch('raiseCard', { cardId: card.id });
  const after = canvas.getState();
  const raised = requireCard(after, card.id);
  expect(after.cards.every((each) => each === raised || each.z < raised.z)).toBe(true);
  expectOthersUntouched(before, after, card.id);
}

async function moveTabAndCheck(canvas: CanvasInstance, card: CardState, random: Random) {
  const before = canvas.getState();
  const tab = random.pick(card.tabs);
  const target = random.pick(before.cards);
  if (tab === undefined || target === undefined) {
    return;
  }
  await canvas.dispatch('moveTab', { tabId: tab.id, to: { kind: 'card', cardId: target.id } });
  expect(tabIdsOf(canvas.getState()).toSorted()).toEqual(tabIdsOf(before).toSorted());
}

async function runStep(canvas: CanvasInstance, random: Random): Promise<string> {
  const before = canvas.getState();
  const card = random.pick(before.cards);
  const roll = random.next();
  const shouldCreate = roll < CREATE_BELOW && before.cards.length < MAX_CARDS;
  if (card === undefined || shouldCreate) {
    await createAndCheck(canvas, before);
    return 'createCard';
  }
  if (roll < MOVE_BELOW) {
    await moveAndCheck(canvas, card, random);
    return 'moveCard';
  }
  if (roll < RAISE_BELOW) {
    await raiseAndCheck(canvas, card);
    return 'raiseCard';
  }
  if (roll < MOVE_TAB_BELOW) {
    await moveTabAndCheck(canvas, card, random);
    return 'moveTab';
  }
  if (roll < ADD_TAB_BELOW) {
    await canvas.dispatch('addTab', { cardId: card.id, tab: NOTE });
    return 'addTab';
  }
  await canvas.dispatch('closeCard', { cardId: card.id });
  expect(canvas.getState().cards.map((each) => each.id)).not.toContain(card.id);
  return 'closeCard';
}

describe('画布模型的性质（需求 0186）', () => {
  test.each(SEEDS)(
    '种子 %i：随机连续调几百条命令，每一步之后页签、卡片的规则都成立；挪卡、置顶只动那一张；自动新建的卡不叠',
    async (seed) => {
      const canvas = await startCanvas();
      const random = createRandom(seed);
      const seen = new Set<string>();
      for (let step = 0; step < STEPS_PER_SEED; step += 1) {
        const name = await runStep(canvas, random);
        seen.add(name);
        expectInvariants(canvas.getState(), `种子 ${String(seed)} 第 ${String(step)} 步 ${name}`);
      }
      expect([...seen].toSorted()).toEqual(ALL_COMMANDS);
    },
  );
});

describe('reopenClosed 命令（需求 0198）', () => {
  test('关掉的卡开回原处，输出开回来的卡和页签；没得开时输出 null', async () => {
    const canvas = await twoCards();
    const before = requireCard(canvas.getState(), CARD_A);
    await canvas.dispatch('closeCard', { cardId: CARD_A });
    const reopened = await canvas.dispatch('reopenClosed', undefined);
    const after = requireCard(canvas.getState(), CARD_A);
    expect(after.rect).toEqual(before.rect);
    expect(reopened).toEqual({ cardId: CARD_A, tabId: after.activeTabId });
    expect(await canvas.dispatch('reopenClosed', undefined)).toBeNull();
  });
});
