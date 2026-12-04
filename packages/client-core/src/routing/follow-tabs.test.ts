import type { CardId } from '@openatelier/sdk';
import { describe, expect, test } from 'vitest';
import { closeCard, closeTab, mergeCards, moveTab } from '../models/canvas-commands.ts';
import type { CanvasState, ContentTabState } from '../models/canvas-state.ts';
import { followMovedTabs } from './follow-tabs.ts';
import { openFromTab } from './open-delivery.ts';
import { setJumpRules } from './set-jump-rules.ts';
import { canvasOf, cardId, cardIdOfTab, tabId, tabNamed, TEXT, VIEWER, WEB } from './testing.ts';

// 链接卡 links 的文本、网页都固定在伴随卡 companion；便签卡 note 在旁边
const BOUND_TO_COMPANION = canvasOf([
  { name: 'links', col: 0, tabs: [{ name: 'links', bound: { companion: 'companion' } }] },
  { name: 'companion', col: 8, tabs: [{ name: 'a' }, { name: 'b' }] },
  { name: 'note', col: 16 },
]);
const VIEW_COL = { viewCol: 0 };

function merge(state: CanvasState, source: string, target: string): CanvasState {
  return followMovedTabs(
    state,
    mergeCards(state, { sourceCardId: cardId(source), targetCardId: cardId(target), ...VIEW_COL }),
  );
}

function moveTabTo(state: CanvasState, tab: string, card: string): CanvasState {
  const to = { kind: 'card', cardId: cardId(card) } as const;
  return followMovedTabs(state, moveTab(state, { tabId: tabId(tab), to, ...VIEW_COL }));
}

function tearOut(state: CanvasState, tab: string): CanvasState {
  const to = { kind: 'new-card', rect: { col: 40, row: 0, w: 8, h: 8 } } as const;
  return followMovedTabs(state, moveTab(state, { tabId: tabId(tab), to, ...VIEW_COL }));
}

describe('目标卡消失', () => {
  test('整张并进别的卡：指向它的固定目标改指向接收的卡', () => {
    const next = merge(BOUND_TO_COMPANION, 'companion', 'note');
    expect(tabNamed(next, 'links').bound).toEqual({ companion: cardId('note') });
  });

  test('页签一个个拖走、最后一个拖走时卡消失：改指向接收最后那个页签的卡', () => {
    const halfway = moveTabTo(BOUND_TO_COMPANION, 'a', 'note');
    expect(tabNamed(halfway, 'links').bound).toEqual({ companion: cardId('companion') });
    const next = moveTabTo(halfway, 'b', 'note');
    expect(tabNamed(next, 'links').bound).toEqual({ companion: cardId('note') });
  });

  test('最后一个页签拖出来变成新卡：改指向那张新卡；「选择已有」指它的也一样', () => {
    const state = canvasOf([
      {
        name: 'links',
        col: 0,
        tabs: [
          {
            name: 'links',
            jump: { [WEB]: { target: 'existing', card: 'solo' } },
            bound: { companion: 'solo' },
          },
        ],
      },
      { name: 'solo', col: 8 },
    ]);
    const next = tearOut(state, 'solo');
    const newCardId = cardIdOfTab(next, 'solo');
    expect(newCardId).not.toBe(cardId('solo'));
    expect(tabNamed(next, 'links').bound).toEqual({ companion: newCardId });
    expect(tabNamed(next, 'links').jump).toEqual({
      [WEB]: { target: 'existing', cardId: newCardId },
    });
  });

  test('用户关掉的卡不管：规则原样留着，下次打开时再处理', () => {
    const closed = closeCard(BOUND_TO_COMPANION, { cardId: cardId('companion'), ...VIEW_COL });
    expect(followMovedTabs(BOUND_TO_COMPANION, closed)).toBe(closed);
    const afterTabs = closeTab(closeTab(BOUND_TO_COMPANION, { tabId: tabId('a'), ...VIEW_COL }), {
      tabId: tabId('b'),
      ...VIEW_COL,
    });
    expect(tabNamed(followMovedTabs(BOUND_TO_COMPANION, afterTabs), 'links').bound).toEqual({
      companion: cardId('companion'),
    });
  });
});

describe('页签挪了地方', () => {
  const pointsAtOwnCard = canvasOf([
    {
      name: 'links',
      col: 0,
      tabs: [
        {
          name: 'links',
          jump: { [TEXT]: { target: 'existing', card: 'links' } },
          bound: { companion: 'note' },
        },
        { name: 'other', jump: { [TEXT]: { target: 'existing', card: 'links' } } },
      ],
    },
    { name: 'note', col: 8 },
    { name: 'spare', col: 16 },
  ]);

  test('规则和固定目标跟着走；「选择已有」指自己那张卡的改指新卡，别的页签不动', () => {
    const next = moveTabTo(pointsAtOwnCard, 'links', 'spare');
    expect(tabNamed(next, 'links').jump).toEqual({
      [TEXT]: { target: 'existing', cardId: cardId('spare') },
    });
    expect(tabNamed(next, 'links').bound).toEqual({ companion: cardId('note') });
    expect(tabNamed(next, 'other').jump).toEqual({
      [TEXT]: { target: 'existing', cardId: cardId('links') },
    });
  });

  test('拖出来变成新卡：「选择已有」指自己那张卡的改指新卡', () => {
    const next = tearOut(pointsAtOwnCard, 'links');
    expect(tabNamed(next, 'links').jump).toEqual({
      [TEXT]: { target: 'existing', cardId: cardIdOfTab(next, 'links') },
    });
  });

  test('拖进它固定的那张卡：解绑；目标卡并进它所在的卡：也解绑', () => {
    expect(tabNamed(moveTabTo(pointsAtOwnCard, 'links', 'note'), 'links').bound).toEqual({});
    expect(tabNamed(merge(BOUND_TO_COMPANION, 'companion', 'links'), 'links').bound).toEqual({});
  });
});

// ---------- 性质测试：随机挪页签、并卡、关卡、打开，规则从不指向被挪走而消失的卡，也不固定到自己所在的卡 ----------

const SEEDS = [7, 99, 1234];
const STEPS = 400;
const MODULUS = 2_147_483_647;
const MULTIPLIER = 48_271;

/** Park–Miller 最小标准生成器：同一个种子跑出同样的序列，失败能复现。 */
function seededPicker(seed: number): (limit: number) => number {
  let current = seed;
  return (limit) => {
    current = (current * MULTIPLIER) % MODULUS;
    return current % limit;
  };
}

function targetsOf(tab: ContentTabState): CardId[] {
  const pointed = Object.values(tab.jump ?? {}).flatMap((rule) =>
    rule.target === 'existing' ? [rule.cardId] : [],
  );
  return [...pointed, ...Object.values(tab.bound ?? {})];
}

function expectRulesFollowTabs(
  state: CanvasState,
  closedByUser: ReadonlySet<CardId>,
  label: string,
): void {
  const liveIds = new Set(state.cards.map((card) => card.id));
  for (const card of state.cards) {
    for (const tab of card.tabs.filter((each) => each.kind === 'content')) {
      expect(
        Object.values(tab.bound ?? {}),
        `${label}：${tab.id} 固定到了自己所在的卡`,
      ).not.toContain(card.id);
      const dangling = targetsOf(tab).filter((id) => !liveIds.has(id) && !closedByUser.has(id));
      expect(dangling, `${label}：${tab.id} 指向被挪走而消失的卡`).toEqual([]);
    }
  }
}

type Step = (state: CanvasState, pick: (limit: number) => number) => CanvasState;

function anyTab(state: CanvasState, pick: (limit: number) => number): string {
  const tabs = state.cards.flatMap((card) => card.tabs);
  return tabs[pick(tabs.length)]?.id.replace('tab_', '') ?? 'links';
}

function anyCard(state: CanvasState, pick: (limit: number) => number): string {
  return state.cards[pick(state.cards.length)]?.id.replace('card_', '') ?? 'links';
}

const STEP_KINDS: readonly Step[] = [
  (state, pick) => moveTabTo(state, anyTab(state, pick), anyCard(state, pick)),
  (state, pick) => merge(state, anyCard(state, pick), anyCard(state, pick)),
  (state, pick) => tearOut(state, anyTab(state, pick)),
  (state, pick) => {
    const rule = { target: 'existing', cardId: cardId(anyCard(state, pick)) } as const;
    return setJumpRules(state, { tabId: tabId(anyTab(state, pick)), jump: { [TEXT]: rule } });
  },
  (state, pick) => {
    const kind = pick(2) === 0 ? TEXT : WEB;
    const input = {
      sourceTabId: tabId(anyTab(state, pick)),
      kind,
      factory: { target: 'bound', group: 'companion' } as const,
      tab: { kind: 'content' as const, component: VIEWER, params: { title: `${pick(4)}` } },
      size: { w: 6, h: 6 },
      showingTabIds: [],
      ...VIEW_COL,
    };
    return openFromTab(state, input).state;
  },
];

const EXPECTED_REJECTION = /不能把卡并进它自己|放不下|画布上没有/;

/** 跑完一个种子，返回被拒的步骤里不在意料之中的那些（应该一个都没有）。 */
function runSeed(seed: number): string[] {
  const pick = seededPicker(seed);
  const closedByUser = new Set<CardId>();
  const surprises: string[] = [];
  let state = BOUND_TO_COMPANION;
  for (let step = 0; step < STEPS; step += 1) {
    const shouldClose = pick(10) === 0 && state.cards.length > 2;
    try {
      if (shouldClose) {
        const closing = cardId(anyCard(state, pick));
        state = closeCard(state, { cardId: closing, ...VIEW_COL });
        closedByUser.add(closing);
      } else {
        state = STEP_KINDS[pick(STEP_KINDS.length)]?.(state, pick) ?? state;
      }
    } catch (error) {
      // 随机挑的卡并进自己、新卡放不下、页签已经不在了：命令拒绝，状态不变，接着走
      if (!EXPECTED_REJECTION.test(String(error))) {
        surprises.push(`第 ${step} 步：${String(error)}`);
      }
    }
    expectRulesFollowTabs(state, closedByUser, `种子 ${seed} 第 ${step} 步`);
  }
  return surprises;
}

test.each(SEEDS)('种子 %i：每一步之后规则都跟着页签走', (seed) => {
  expect(runSeed(seed)).toEqual([]);
});
