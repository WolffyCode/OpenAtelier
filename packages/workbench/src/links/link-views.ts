import {
  colorSlotOf,
  linksOfCanvas,
  type CanvasState,
  type JumpLink,
  type OpensLookup,
} from '@openatelier/client-core';
import type { CardId, TabId } from '@openatelier/sdk';
import type { Arrival, LinkPanel, LinkUiState } from './link-store.ts';

/** 要画的一条线：联动本身，加上它是不是变淡、是不是刚按规则打开过（加粗闪一下）。 */
export interface LinkView {
  readonly fromTabId: TabId;
  readonly fromCardId: CardId;
  readonly toCardId: CardId;
  readonly kinds: readonly string[];
  readonly colorSlot: number;
  readonly isDim: boolean;
  readonly isFlash: boolean;
}

/** 联动设置开着时管哪些页签：整张卡的，或者那一个。 */
export function panelTabIds(state: CanvasState, panel: LinkPanel): TabId[] {
  if (panel.kind === 'tab') {
    return state.cards.some((card) => card.tabs.some((tab) => tab.id === panel.tabId))
      ? [panel.tabId]
      : [];
  }
  return state.cards.find((card) => card.id === panel.cardId)?.tabs.map((tab) => tab.id) ?? [];
}

function asView(link: JumpLink, isDim: boolean): LinkView {
  return { ...link, isDim, isFlash: false };
}

// 平时不画：按住 ⌥ 画全部；联动设置开着画面板里那些页签的（停在哪一行，别的变淡）；停在「联动」按钮上画进出这张卡的
function shownLinks(links: readonly JumpLink[], ui: LinkUiState, state: CanvasState): LinkView[] {
  if (ui.isShowingAll) {
    return links.map((link) => asView(link, false));
  }
  if (ui.panel !== null) {
    const tabIds = new Set(panelTabIds(state, ui.panel));
    const row = ui.focusedRow;
    return links
      .filter((link) => tabIds.has(link.fromTabId))
      .map((link) => {
        const isFocused =
          row === null || (link.fromTabId === row.tabId && link.kinds.includes(row.kind));
        return asView(link, !isFocused);
      });
  }
  const hovered = ui.hoveredCardId;
  return hovered === null
    ? []
    : links
        .filter((link) => link.fromCardId === hovered || link.toCardId === hovered)
        .map((link) => asView(link, false));
}

// 刚按规则打开过的那条：已经在画就加粗闪一下，没在画（比如每次新增，本来没有联动）就单独画出来
function withArrivalFlash(
  views: readonly LinkView[],
  arrival: Arrival,
  flash: { readonly fromCardId: CardId; readonly colorSlot: number },
): LinkView[] {
  const isSame = (view: LinkView) =>
    view.fromTabId === arrival.sourceTabId && view.toCardId === arrival.cardId;
  if (views.some(isSame)) {
    return views.map((view) => (isSame(view) ? { ...view, isFlash: true, isDim: false } : view));
  }
  const flashing: LinkView = {
    fromTabId: arrival.sourceTabId,
    fromCardId: flash.fromCardId,
    toCardId: arrival.cardId,
    kinds: [arrival.kind],
    colorSlot: flash.colorSlot,
    isDim: false,
    isFlash: true,
  };
  return [...views, flashing];
}

function arrivalSourceOf(state: CanvasState, arrival: Arrival, opensOf: OpensLookup) {
  const card = state.cards.find((each) => each.tabs.some((tab) => tab.id === arrival.sourceTabId));
  const tab = card?.tabs.find((each) => each.id === arrival.sourceTabId);
  if (card === undefined || tab?.kind !== 'content' || card.id === arrival.cardId) {
    return undefined;
  }
  const opens = opensOf(tab.component);
  return opens === undefined ? undefined : { card, tab, opens };
}

/** 这一刻要画哪些线：平时该画的，加上刚按规则打开过的那条（到达提示还没撤掉时）。 */
export function linkViewsOf(state: CanvasState, ui: LinkUiState, opensOf: OpensLookup): LinkView[] {
  const views = shownLinks(linksOfCanvas(state, opensOf), ui, state);
  const { arrival } = ui;
  const source = arrival === null ? undefined : arrivalSourceOf(state, arrival, opensOf);
  if (arrival === null || source === undefined) {
    return views;
  }
  const colorSlot = colorSlotOf(source.tab, source.opens, arrival.kind);
  return withArrivalFlash(views, arrival, { fromCardId: source.card.id, colorSlot });
}
