import { createGroupId } from '@openatelier/sdk';
import type { CardId, GridSize, OpenPlacement, TabId } from '@openatelier/sdk';
import {
  activateTab,
  addTab,
  createCard,
  uncoverCard,
  type CommandResult,
} from '../models/canvas-commands.ts';
import type { CanvasView } from '../layout/world.ts';
import {
  requireTab,
  requireContentTab,
  updateContentTab,
  type CanvasState,
  type JumpRule,
  type NewContentTab,
} from '../models/canvas-state.ts';
import { groupCardOf, ownRuleOf } from './jump-rules.ts';

/** {@link openFromTab} 的输入：谁打开的、哪种场景、开出来是什么样的页签。 */
export interface OpenFromTabInput {
  readonly sourceTabId: TabId;
  readonly kind: string;
  /** 发起页签的组件 `opens` 里这种场景的出厂默认；页签自己没改过时用它。 */
  readonly factory: JumpRule;
  /** 要新增页签时，新页签的组件和参数（接收组件按自己的 schema 规范化过的 target）。 */
  readonly tab: NewContentTab;
  /** 要新开卡时想要的大小：接收组件的卡片类型想要的大小。 */
  readonly size: GridSize;
  /** 这张画布上显示的就是要打开的这个东西的页签（按 identity 比出来的）。 */
  readonly showingTabIds: readonly TabId[];
  /** 不写就是 `'rule'`；`'new-card'` 不看规则，总是新开一张卡（需求 0026）。 */
  readonly placement?: OpenPlacement | undefined;
  /** 画布此刻看到的样子：新开的卡在眼前找空位，大小按它的格子换成像素。 */
  readonly view: CanvasView;
}

/** 投递的结果：进了哪张卡的哪个页签，是新开的还是切过去的。 */
export interface OpenDelivery {
  readonly status: 'opened' | 'focused';
  readonly cardId: CardId;
  readonly tabId: TabId;
  readonly isNewCard: boolean;
  /** 「选择已有」指定的卡不在了，这次把规则自动改成了「新增后固定」。 */
  readonly isFallback: boolean;
}

/** 一次投递的中间状态：画布、正在用的规则、规则是不是刚自动改过。 */
interface Resolving {
  readonly state: CanvasState;
  readonly rule: JumpRule;
  readonly isFallback: boolean;
}

function hasCard(state: CanvasState, cardId: CardId | undefined): cardId is CardId {
  return cardId !== undefined && state.cards.some((card) => card.id === cardId);
}

// 「选择已有」的卡不在了：这一条改成「新增后固定」单独一组，下次起就按它走（只在打开时改，关卡时不扫规则）
function resolveRule(state: CanvasState, input: OpenFromTabInput): Resolving {
  const rule = ownRuleOf(requireContentTab(state, input.sourceTabId), input.kind) ?? input.factory;
  if (rule.target !== 'existing' || hasCard(state, rule.cardId)) {
    return { state, rule, isFallback: false };
  }
  const fallback: JumpRule = { target: 'bound', group: createGroupId(), autoChanged: true };
  const next = updateContentTab(state, input.sourceTabId, (each) => ({
    ...each,
    jump: { ...each.jump, [input.kind]: fallback },
  }));
  return { state: next, rule: fallback, isFallback: true };
}

// 组固定住的卡；正好是发起页签自己所在的卡时不算（需求 0150）：组跨了页签以后它可能是别的成员的正常目标，
// 可从这个页签打开时开进自己这张卡请用「选择已有」，这里新开一张、整组改固定到新卡
function liveBoundCardOf(
  state: CanvasState,
  input: OpenFromTabInput,
  group: string,
): CardId | undefined {
  const cardId = groupCardOf(state, group);
  const ownCardId = requireTab(state, input.sourceTabId).card.id;
  return cardId === ownCardId ? undefined : cardId;
}

function focus(state: CanvasState, tabId: TabId, isFallback: boolean): CommandResult<OpenDelivery> {
  const next = activateTab(state, tabId);
  const { card } = requireTab(next, tabId);
  return {
    state: next,
    output: { status: 'focused', cardId: card.id, tabId, isNewCard: false, isFallback },
  };
}

/**
 * 从一张卡里开出来的新卡放哪（需求 0190，设计第 3.1 节）：从来源卡右边起、顶边对齐，往右找第一块放得下的空位，
 * 所以接连打开的几张卡在来源卡右边排成一行。
 */
function newCardBesideSource(
  state: CanvasState,
  input: OpenFromTabInput,
): CommandResult<{
  cardId: CardId;
  tabId: TabId;
}> {
  const source = requireTab(state, input.sourceTabId).card;
  return createCard(state, {
    tab: input.tab,
    size: input.size,
    view: input.view,
    beside: { cardId: source.id, side: 'right' },
  });
}

// 新开一张卡放这个东西；「新增后固定」的顺手记下这一组固定住的是它
function openInNewCard(resolving: Resolving, input: OpenFromTabInput): CommandResult<OpenDelivery> {
  const created = newCardBesideSource(resolving.state, input);
  const { cardId, tabId } = created.output;
  const { rule } = resolving;
  const state =
    rule.target === 'bound'
      ? {
          ...created.state,
          groupCards: { ...created.state.groupCards, [rule.group]: cardId },
        }
      : created.state;
  return {
    state,
    output: { status: 'opened', cardId, tabId, isNewCard: true, isFallback: resolving.isFallback },
  };
}

// 「在新卡片中打开」（需求 0026）：这一次总是新开，不看跳转规则；规则和固定的目标卡都不动
function openInForcedNewCard(
  state: CanvasState,
  input: OpenFromTabInput,
): CommandResult<OpenDelivery> {
  const created = newCardBesideSource(state, input);
  return {
    state: created.state,
    output: { status: 'opened', ...created.output, isNewCard: true, isFallback: false },
  };
}

function openInCard(
  resolving: Resolving,
  input: OpenFromTabInput,
  cardId: CardId,
): CommandResult<OpenDelivery> {
  const { state, isFallback } = resolving;
  const target = state.cards.find((card) => card.id === cardId);
  const shown = target?.tabs.find((tab) => input.showingTabIds.includes(tab.id));
  if (shown !== undefined) {
    return focus(state, shown.id, isFallback);
  }
  const added = addTab(state, cardId, input.tab);
  return {
    state: added.state,
    output: { status: 'opened', cardId, tabId: added.output.tabId, isNewCard: false, isFallback },
  };
}

function shownAnywhere(state: CanvasState, showingTabIds: readonly TabId[]): TabId | undefined {
  const tabIds = new Set(state.cards.flatMap((card) => card.tabs.map((tab) => tab.id)));
  return showingTabIds.find((tabId) => tabIds.has(tabId));
}

function deliver(resolving: Resolving, input: OpenFromTabInput): CommandResult<OpenDelivery> {
  const { state, rule } = resolving;
  if (rule.target === 'existing') {
    return openInCard(resolving, input, rule.cardId);
  }
  if (rule.target === 'bound') {
    const cardId = liveBoundCardOf(state, input, rule.group);
    return cardId === undefined
      ? openInNewCard(resolving, input)
      : openInCard(resolving, input, cardId);
  }
  // 每次新增没有固定的目标卡，就在整张画布上找，开着就切过去
  const shown = shownAnywhere(state, input.showingTabIds);
  return shown === undefined
    ? openInNewCard(resolving, input)
    : focus(state, shown, resolving.isFallback);
}

/**
 * 按发起页签的跳转规则投递一次打开（需求 0003「解析和投递」第 2～4 步）：定目标卡；目标卡里已经开着就切过去，
 * 否则新增页签；要新开卡就按新建卡片的规则放；「新增后固定」记下固定住的卡；「选择已有」的卡不在了就改规则。
 * 有卡临时放大着、目标是别的卡时先还原放大。`placement` 是 `'new-card'` 时跳过规则，总是新开一张卡（需求 0026）。
 * @throws 画布上没有发起的页签时
 */
export function openFromTab(
  state: CanvasState,
  input: OpenFromTabInput,
): CommandResult<OpenDelivery> {
  requireContentTab(state, input.sourceTabId);
  const delivered =
    input.placement === 'new-card'
      ? openInForcedNewCard(state, input)
      : deliver(resolveRule(state, input), input);
  return { ...delivered, state: uncoverCard(delivered.state, delivered.output.cardId) };
}
