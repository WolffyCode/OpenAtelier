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

/** 联动面板开着时管哪些页签：整张卡的，或者那一个。 */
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

// 平时不画：按住 ⌥ 画全部；联动面板开着画面板里那些页签的（停在哪一项，别的变淡）；停在「联动」按钮上画进出这张卡的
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

// 发起的页签在哪张卡上、它的组件会打开哪些场景
function sourceOf(state: CanvasState, tabId: TabId, opensOf: OpensLookup) {
  const card = state.cards.find((each) => each.tabs.some((tab) => tab.id === tabId));
  const tab = card?.tabs.find((each) => each.id === tabId);
  if (card === undefined || tab?.kind !== 'content') {
    return undefined;
  }
  const opens = opensOf(tab.component);
  return opens === undefined ? undefined : { card, tab, opens };
}

// 「选择已有」点选时鼠标停在哪张卡上：从发起的卡画一条虚线过去，停在发起的卡自己上不画
function pickPreviewOf(
  state: CanvasState,
  ui: LinkUiState,
  opensOf: OpensLookup,
): LinkView | undefined {
  const { picking, pickHoverCardId } = ui;
  if (picking === null || pickHoverCardId === null) {
    return undefined;
  }
  const source = sourceOf(state, picking.tabId, opensOf);
  if (source === undefined || source.card.id === pickHoverCardId) {
    return undefined;
  }
  return {
    fromTabId: picking.tabId,
    fromCardId: source.card.id,
    toCardId: pickHoverCardId,
    kinds: [picking.kind],
    colorSlot: colorSlotOf(source.tab, source.opens, picking.kind),
    isDim: false,
    isFlash: false,
  };
}

/** 这一刻要画哪些线：平时该画的，点选时的预览，加上刚按规则打开过的那条（到达提示还没撤掉时）。 */
export function linkViewsOf(state: CanvasState, ui: LinkUiState, opensOf: OpensLookup): LinkView[] {
  const shown = shownLinks(linksOfCanvas(state, opensOf), ui, state);
  const preview = pickPreviewOf(state, ui, opensOf);
  const views = preview === undefined ? shown : [...shown, preview];
  const { arrival } = ui;
  const source = arrival === null ? undefined : sourceOf(state, arrival.sourceTabId, opensOf);
  // 打开到发起的卡自己（作为新页签）没有线
  if (arrival === null || source === undefined || source.card.id === arrival.cardId) {
    return views;
  }
  const colorSlot = colorSlotOf(source.tab, source.opens, arrival.kind);
  return withArrivalFlash(views, arrival, { fromCardId: source.card.id, colorSlot });
}
