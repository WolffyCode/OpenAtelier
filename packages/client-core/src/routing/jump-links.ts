import type { CardId, TabId } from '@openatelier/sdk';
import type { CanvasState } from '../models/canvas-state.ts';
import {
  colorSlotOf,
  jumpFeaturesOf,
  type JumpFeatureState,
  type OpensLookup,
} from './jump-rules.ts';

/**
 * 一条联动：某个页签按规则连到另一张卡。同一个页签连到同一张卡的几种场景算一条，
 * 颜色取其中第一种的（同组的本来就同色）。
 */
export interface JumpLink {
  readonly fromTabId: TabId;
  readonly fromCardId: CardId;
  readonly toCardId: CardId;
  /** 走这条线的场景，按 `opens` 声明的顺序。 */
  readonly kinds: readonly string[];
  /** 每种场景是固定住的还是指定的，跟 `kinds` 一一对应。 */
  readonly targets: readonly ('bound' | 'existing')[];
  readonly colorSlot: number;
}

/** 一张卡的联动：卡里页签连出去的，别的卡的页签连进来的。 */
export interface CardLinks {
  readonly outgoing: readonly JumpLink[];
  readonly incoming: readonly JumpLink[];
}

function colorSlotIn(state: CanvasState, feature: JumpFeatureState, opensOf: OpensLookup): number {
  const tab = state.cards
    .find((card) => card.id === feature.cardId)
    ?.tabs.find((each) => each.id === feature.tabId);
  const opens = tab?.kind === 'content' ? opensOf(tab.component) : undefined;
  return tab?.kind === 'content' && opens !== undefined ? colorSlotOf(tab, opens, feature.kind) : 0;
}

/**
 * 整张画布上的联动，按卡和页签的顺序。指向自己所在的卡、指向已经不在的卡（下次打开时再处理）的不算。
 */
export function linksOfCanvas(state: CanvasState, opensOf: OpensLookup): JumpLink[] {
  const links = new Map<string, JumpLink>();
  for (const feature of jumpFeaturesOf(state, opensOf)) {
    const { rule, targetCardId } = feature;
    if (rule.target === 'new' || targetCardId === null || targetCardId === feature.cardId) {
      continue;
    }
    // 同一个页签连到同一张卡的几种场景算一条
    const key = `${feature.tabId} ${targetCardId}`;
    const link = links.get(key) ?? {
      fromTabId: feature.tabId,
      fromCardId: feature.cardId,
      toCardId: targetCardId,
      kinds: [],
      targets: [],
      colorSlot: colorSlotIn(state, feature, opensOf),
    };
    links.set(key, {
      ...link,
      kinds: [...link.kinds, feature.kind],
      targets: [...link.targets, rule.target],
    });
  }
  return [...links.values()];
}

/** 一张卡连出去、连进来的联动。 */
export function linksOfCard(state: CanvasState, cardId: CardId, opensOf: OpensLookup): CardLinks {
  const links = linksOfCanvas(state, opensOf);
  return {
    outgoing: links.filter((link) => link.fromCardId === cardId),
    incoming: links.filter((link) => link.toCardId === cardId),
  };
}

/** 这张卡跟别的卡有没有联动：关它之前要不要先确认。 */
export function hasCardLinks(links: CardLinks): boolean {
  return links.outgoing.length > 0 || links.incoming.length > 0;
}
