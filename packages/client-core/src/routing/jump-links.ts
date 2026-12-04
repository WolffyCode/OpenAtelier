import type { CardId, OpensDeclaration, TabId } from '@openatelier/sdk';
import type { CanvasState, CardState, ContentTabState } from '../models/canvas-state.ts';
import { colorSlotOf, ruleOf, targetCardOf } from './jump-rules.ts';

/** 按组件 id 取它的 `opens`；组件没登记时返回 `undefined`。 */
export type OpensLookup = (componentId: string) => OpensDeclaration | undefined;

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

interface LinkSource {
  readonly tab: ContentTabState;
  readonly card: CardState;
  readonly opens: OpensDeclaration;
}

function linksFrom(source: LinkSource, liveCardIds: ReadonlySet<CardId>): JumpLink[] {
  const { tab, card, opens } = source;
  const byTarget = new Map<CardId, JumpLink>();
  for (const kind of Object.keys(opens)) {
    const toCardId = targetCardOf(tab, opens, kind);
    const rule = ruleOf(tab, opens, kind);
    const isDrawable = toCardId !== undefined && toCardId !== card.id && liveCardIds.has(toCardId);
    if (!isDrawable || rule === undefined || rule.target === 'new') {
      continue;
    }
    const link = byTarget.get(toCardId) ?? {
      fromTabId: tab.id,
      fromCardId: card.id,
      toCardId,
      kinds: [],
      targets: [],
      colorSlot: colorSlotOf(tab, opens, kind),
    };
    byTarget.set(toCardId, {
      ...link,
      kinds: [...link.kinds, kind],
      targets: [...link.targets, rule.target],
    });
  }
  return [...byTarget.values()];
}

/**
 * 整张画布上的联动，按卡和页签的顺序。指向自己所在的卡、指向已经不在的卡（下次打开时再处理）的不算。
 */
export function linksOfCanvas(state: CanvasState, opensOf: OpensLookup): JumpLink[] {
  const liveCardIds = new Set(state.cards.map((card) => card.id));
  return state.cards.flatMap((card) =>
    card.tabs.flatMap((tab) => {
      // 空白页签不是组件，不会打开东西
      const opens = tab.kind === 'content' ? opensOf(tab.component) : undefined;
      return tab.kind !== 'content' || opens === undefined
        ? []
        : linksFrom({ tab, card, opens }, liveCardIds);
    }),
  );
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
