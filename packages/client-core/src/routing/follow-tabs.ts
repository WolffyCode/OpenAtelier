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
  if (tab.kind !== 'content' || tab.jump === undefined) {
    return tab;
  }
  const followedJump = Object.fromEntries(
    Object.entries(tab.jump).map(([kind, rule]) => [kind, followRule(rule, place)]),
  );
  return isSameRecord(tab.jump, followedJump) ? tab : { ...tab, jump: followedJump };
}

// 组固定住的卡被挪空消失了：改指向接手的那张卡
function followGroupCards(
  groupCards: Readonly<Record<string, CardId>>,
  receivers: ReadonlyMap<CardId, CardId>,
): Readonly<Record<string, CardId>> {
  const followed = Object.fromEntries(
    Object.entries(groupCards).map(([group, cardId]) => [group, receivers.get(cardId) ?? cardId]),
  );
  return isSameRecord(groupCards, followed) ? groupCards : followed;
}

/**
 * 挪页签、并卡之后，让跳转规则和组固定住的卡跟着页签走（需求 0003「边界情况」，组挪到画布上以后见需求 0150）：
 *
 * - 卡因为页签都被挪走而消失：指向它的规则和组，改指向接收它页签的那张卡。
 * - 挪走的页签「选择已有」原来指向它自己那张卡的，改指向它的新卡。
 *
 * 组固定住的卡变成了某个成员自己所在的卡也照样留着：组跨了页签，它可能是别的成员的正常目标；从那个成员打开时
 * 再新开一张（见 `openFromTab`）。用户关掉的卡不在这里处理。没有要改的就原样返回 `after`。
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
  const groupCards = followGroupCards(after.groupCards, receivers);
  if (!hasChanged && groupCards === after.groupCards) {
    return after;
  }
  return { ...after, cards: hasChanged ? cards : after.cards, groupCards };
}
