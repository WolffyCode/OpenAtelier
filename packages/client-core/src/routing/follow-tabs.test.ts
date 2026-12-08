import type { CardId } from '@openatelier/sdk';
import { describe, expect, test } from 'vitest';
import { closeCard, closeTab, mergeCards, moveTab } from '../models/canvas-commands.ts';
import type { CanvasState, ContentTabState } from '../models/canvas-state.ts';
import { followMovedTabs } from './follow-tabs.ts';
import { openFromTab } from './open-delivery.ts';
import { ownRuleOf } from './jump-rules.ts';
import { setJumpRules } from './set-jump-rules.ts';
import { canvasOf, cardId, cardIdOfTab, tabId, tabNamed, TEXT, VIEWER, WEB } from './testing.ts';

// 组 group_companion 固定在伴随卡 companion；链接卡 links、便签卡 note 在旁边
const GROUP = 'group_companion';
const BOUND_TO_COMPANION = canvasOf(
  [
    { name: 'links', col: 0 },
    { name: 'companion', col: 8, tabs: [{ name: 'a' }, { name: 'b' }] },
    { name: 'note', col: 16 },
  ],
  { [GROUP]: 'companion' },
);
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
  test('整张并进别的卡：组固定的卡改指向接收的卡', () => {
    const next = merge(BOUND_TO_COMPANION, 'companion', 'note');
    expect(next.groupCards).toEqual({ [GROUP]: cardId('note') });
  });

  test('页签一个个拖走、最后一个拖走时卡消失：改指向接收最后那个页签的卡', () => {
    const halfway = moveTabTo(BOUND_TO_COMPANION, 'a', 'note');
    expect(halfway.groupCards).toEqual({ [GROUP]: cardId('companion') });
    const next = moveTabTo(halfway, 'b', 'note');
    expect(next.groupCards).toEqual({ [GROUP]: cardId('note') });
  });

  test('最后一个页签拖出来变成新卡：改指向那张新卡；「选择已有」指它的也一样', () => {
    const state = canvasOf(
      [
        {
          name: 'links',
          col: 0,
          tabs: [{ name: 'links', jump: { [WEB]: { target: 'existing', card: 'solo' } } }],
        },
        { name: 'solo', col: 8 },
      ],
      { [GROUP]: 'solo' },
    );
    const next = tearOut(state, 'solo');
    const newCardId = cardIdOfTab(next, 'solo');
    expect(newCardId).not.toBe(cardId('solo'));
    expect(next.groupCards).toEqual({ [GROUP]: newCardId });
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
    expect(followMovedTabs(BOUND_TO_COMPANION, afterTabs).groupCards).toEqual({
      [GROUP]: cardId('companion'),
    });
  });
});

describe('页签挪了地方', () => {
  const pointsAtOwnCard = canvasOf(
    [
      {
        name: 'links',
        col: 0,
        tabs: [
          { name: 'links', jump: { [TEXT]: { target: 'existing', card: 'links' } } },
          { name: 'other', jump: { [TEXT]: { target: 'existing', card: 'links' } } },
        ],
      },
      { name: 'note', col: 8 },
      { name: 'spare', col: 16 },
    ],
    { [GROUP]: 'note' },
  );

  test('规则跟着走；「选择已有」指自己那张卡的改指新卡，别的页签不动；组固定的卡不动', () => {
    const next = moveTabTo(pointsAtOwnCard, 'links', 'spare');
    expect(tabNamed(next, 'links').jump).toEqual({
      [TEXT]: { target: 'existing', cardId: cardId('spare') },
    });
    expect(next.groupCards).toEqual({ [GROUP]: cardId('note') });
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

  test('拖进组固定的那张卡、组固定的卡并进它所在的卡：组照样留着（需求 0150，从它打开时再新开一张）', () => {
    expect(moveTabTo(pointsAtOwnCard, 'links', 'note').groupCards).toEqual({
      [GROUP]: cardId('note'),
    });
    expect(merge(BOUND_TO_COMPANION, 'companion', 'links').groupCards).toEqual({
      [GROUP]: cardId('links'),
    });
  });
});

// ---------- 性质测试：随机挪页签、并卡、关卡、打开，规则和组固定的卡从不指向被挪走而消失的卡，
// 「新增后固定」也从不开进发起页签自己所在的卡 ----------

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
  return Object.values(tab.jump ?? {}).flatMap((rule) =>
    rule.target === 'existing' ? [rule.cardId] : [],
  );
}

function expectRulesFollowTabs(
  state: CanvasState,
  closedByUser: ReadonlySet<CardId>,
  label: string,
): void {
  const liveIds = new Set(state.cards.map((card) => card.id));
  const isDangling = (id: CardId): boolean => !liveIds.has(id) && !closedByUser.has(id);
  for (const card of state.cards) {
    for (const tab of card.tabs.filter((each) => each.kind === 'content')) {
      expect(targetsOf(tab).filter(isDangling), `${label}：${tab.id} 指向被挪走而消失的卡`).toEqual(
        [],
      );
    }
  }
  expect(
    Object.values(state.groupCards).filter(isDangling),
    `${label}：组固定的卡被挪走而消失了`,
  ).toEqual([]);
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
    return setJumpRules(state, { rules: { [tabId(anyTab(state, pick))]: { [TEXT]: rule } } });
  },
  (state, pick) => {
    const kind = pick(2) === 0 ? TEXT : WEB;
    const source = anyTab(state, pick);
    const factory = { target: 'bound', group: GROUP } as const;
    const input = {
      sourceTabId: tabId(source),
      kind,
      factory,
      tab: { kind: 'content' as const, component: VIEWER, params: { title: `${pick(4)}` } },
      size: { w: 6, h: 6 },
      showingTabIds: [],
      ...VIEW_COL,
    };
    const opened = openFromTab(state, input);
    // 「新增后固定」从不开进发起页签自己所在的卡（需求 0150）
    if ((ownRuleOf(tabNamed(state, source), kind) ?? factory).target === 'bound') {
      expect(opened.output.cardId).not.toBe(cardIdOfTab(state, source));
    }
    return opened.state;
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
