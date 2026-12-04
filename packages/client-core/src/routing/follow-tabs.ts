import type { CardId, TabId } from '@openatelier/sdk';
import type { CanvasState, JumpRule, TabState } from '../models/canvas-state.ts';

/** 一个页签挪完以后，改它的规则要知道的：它现在在哪张卡、原来在哪张、消失的卡由谁接手。 */
interface TabPlace {
  readonly ownCardId: CardId;
  readonly previousCardId: CardId | undefined;
  /** 因为页签都被挪走而消失的卡 → 接收它页签的卡。 */
  readonly receivers: ReadonlyMap<CardId, CardId>;
}

function cardOfEachTab(state: CanvasState): Map<TabId, CardId> {
  return new Map(state.cards.flatMap((card) => card.tabs.map((tab) => [tab.id, card.id] as const)));
}

// 卡没了但它的页签都还在，就是被挪走了（并进别的卡、拖出来）；页签也都没了的，是用户关掉的，不接手
function receiversOf(
  before: CanvasState,
  cardAfter: ReadonlyMap<TabId, CardId>,
): Map<CardId, CardId> {
  const presentIds = new Set(cardAfter.values());
  const receivers = new Map<CardId, CardId>();
  for (const card of before.cards) {
    const receiver = card.tabs.map((tab) => cardAfter.get(tab.id)).find((id) => id !== undefined);
    if (!presentIds.has(card.id) && receiver !== undefined) {
      receivers.set(card.id, receiver);
    }
  }
  return receivers;
}

function followRule(rule: JumpRule, place: TabPlace): JumpRule {
  if (rule.target !== 'existing') {
    return rule;
  }
  const isOwnOldCard =
    place.previousCardId !== place.ownCardId && rule.cardId === place.previousCardId;
  // 「选择已有」原来指自己那张卡的，意思是「开在自己这张卡」，跟着页签换到新卡
  const cardId = isOwnOldCard ? place.ownCardId : (place.receivers.get(rule.cardId) ?? rule.cardId);
  return cardId === rule.cardId ? rule : { target: 'existing', cardId };
}

function followBound(
  bound: Readonly<Record<string, CardId>>,
  place: TabPlace,
): Record<string, CardId> {
  // 固定住的卡变成了自己所在的卡就解绑：开进自己这张卡请用「选择已有」，这里不替用户改
  return Object.fromEntries(
    Object.entries(bound).flatMap(([group, cardId]) => {
      const followed = place.receivers.get(cardId) ?? cardId;
      return followed === place.ownCardId ? [] : [[group, followed]];
    }),
  );
}

function isSameRecord<Value>(
  first: Readonly<Record<string, Value>>,
  second: Readonly<Record<string, Value>>,
): boolean {
  const keys = Object.keys(first);
  return (
    keys.length === Object.keys(second).length && keys.every((key) => first[key] === second[key])
  );
}

function followTab(tab: TabState, place: TabPlace): TabState {
  if (tab.kind !== 'content') {
    return tab;
  }
  const jump = tab.jump ?? {};
  const bound = tab.bound ?? {};
  const followedJump = Object.fromEntries(
    Object.entries(jump).map(([kind, rule]) => [kind, followRule(rule, place)]),
  );
  const followedBound = followBound(bound, place);
  if (isSameRecord(jump, followedJump) && isSameRecord(bound, followedBound)) {
    return tab;
  }
  return { ...tab, jump: followedJump, bound: followedBound };
}

/**
 * 挪页签、并卡之后，让跳转规则和固定目标跟着页签走（需求 0003「边界情况」）：
 *
 * - 卡因为页签都被挪走而消失：指向它的规则和固定目标，改指向接收它页签的那张卡。
 * - 挪走的页签「选择已有」原来指向它自己那张卡的，改指向它的新卡。
 * - 「新增后固定」的目标变成了页签自己所在的卡：解绑，下次打开再新开一张。
 *
 * 用户关掉的卡不在这里处理，下次打开时再说。没有要改的就原样返回 `after`。
 */
export function followMovedTabs(before: CanvasState, after: CanvasState): CanvasState {
  const cardBefore = cardOfEachTab(before);
  const cardAfter = cardOfEachTab(after);
  const receivers = receiversOf(before, cardAfter);
  let hasChanged = false;
  const cards = after.cards.map((card) => {
    const tabs = card.tabs.map((tab) => {
      const place = { ownCardId: card.id, previousCardId: cardBefore.get(tab.id), receivers };
      const followed = followTab(tab, place);
      hasChanged ||= followed !== tab;
      return followed;
    });
    return tabs.every((tab, index) => tab === card.tabs[index]) ? card : { ...card, tabs };
  });
  return hasChanged ? { ...after, cards } : after;
}
