import type { CardId, GridSize, OpenPlacement, TabId } from '@openatelier/sdk';
import { createGroupId } from '../ids.ts';
import {
  activateTab,
  addTab,
  createCard,
  type CommandResult,
  type ViewColumn,
} from '../models/canvas-commands.ts';
import {
  requireTab,
  requireContentTab,
  updateContentTab,
  type CanvasState,
  type JumpRule,
  type NewContentTab,
} from '../models/canvas-state.ts';
import { boundCardIdOf, ownRuleOf } from './jump-rules.ts';

/** {@link openFromTab} 的输入：谁打开的、哪种场景、开出来是什么样的页签。 */
export interface OpenFromTabInput extends ViewColumn {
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

function liveBoundCardOf(
  state: CanvasState,
  input: OpenFromTabInput,
  group: string,
): CardId | undefined {
  const cardId = boundCardIdOf(requireContentTab(state, input.sourceTabId), group);
  return hasCard(state, cardId) ? cardId : undefined;
}

function focus(state: CanvasState, tabId: TabId, isFallback: boolean): CommandResult<OpenDelivery> {
  const next = activateTab(state, tabId);
  const { card } = requireTab(next, tabId);
  return {
    state: next,
    output: { status: 'focused', cardId: card.id, tabId, isNewCard: false, isFallback },
  };
}

// 新开一张卡放这个东西；「新增后固定」的顺手记下固定住的是它
function openInNewCard(resolving: Resolving, input: OpenFromTabInput): CommandResult<OpenDelivery> {
  const created = createCard(resolving.state, {
    tab: input.tab,
    size: input.size,
    viewCol: input.viewCol,
  });
  const { cardId, tabId } = created.output;
  const { rule } = resolving;
  const state =
    rule.target === 'bound'
      ? updateContentTab(created.state, input.sourceTabId, (tab) => ({
          ...tab,
          bound: { ...tab.bound, [rule.group]: cardId },
        }))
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
  const created = createCard(state, { tab: input.tab, size: input.size, viewCol: input.viewCol });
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
  const { maximizedCardId } = delivered.state;
  const isTargetHidden = maximizedCardId !== null && maximizedCardId !== delivered.output.cardId;
  return isTargetHidden
    ? { ...delivered, state: { ...delivered.state, maximizedCardId: null } }
    : delivered;
}
