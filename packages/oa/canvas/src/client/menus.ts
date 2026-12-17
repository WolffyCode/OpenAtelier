/**
 * The canvas's own menu items (0310 §6.2): on the empty canvas only 新增卡片 (卡片实现规格 9.4); on a card header
 * maximizing, 新增页签 and closing; on a tab its own actions (卡片实现规格 9.2 页签特有 通用、关闭; K4 lays the tab menu out
 * in its two parts); in a card's 「⌄ n」 its tabs (卡片实现规格 4.3); in a narrow card's 「⋯」 the header buttons folded
 * into it (5.1). The zoom chip's menu is in `zoom-menu.ts`.
 * @module
 */
import type { ContextMenus } from '@deepseek-ai/dsh-client-ui-context-menu/client'
import type { Translate } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ConfirmService } from '@openatelier/shell/client/contract'
import {
  CANVAS_CARD_MENU_TARGET, CANVAS_CARD_MORE_MENU_TARGET, CANVAS_CARD_TABS_MENU_TARGET, CANVAS_MENU_TARGET, CANVAS_TAB_MENU_TARGET,
  type CanvasTabMenuTarget,
} from '../contract.ts'
import type { CardId, ComponentId } from '../types.ts'
import type { CanvasLocaleKey } from './locales.ts'
import { MAXIMIZE_COMMAND } from './maximize-command.ts'
import type { StageController } from './stage.ts'
import { KIND_MENU_ICON } from './ui/KindGlyph.tsx'

/** The card menu opens with Maximize (spec 4-12), below the chat card's workspace line (order 0). */
const MAXIMIZE_ORDER = 5
/** 卡片实现规格 9.2 卡片公共: 卡片联动… after pinning, before 新增页签. */
const LINK_CARD_ORDER = 7
const NEW_CARD_ORDER = 10
const CLOSE_ORDER = 90
const TAB_ORDER = 10
/** 联动设置… comes before the tab's common actions (卡片实现规格 9.2 页签特有). */
const LINK_TAB_ORDER = 9
/** How a question asked from a menu grows: from the point the menu opened at. */
const POINT_SIZE = 1

/**
 * An item that hands the keyboard to something new (the name field, a copy, a split card) runs once the menu has
 * given the keyboard back to where it opened from: that hand-back is a microtask after the item is picked, and the
 * canvas follows the keyboard, so run sooner the focus would go back to the old tab.
 * @param action - the item's action.
 * @returns the item's run.
 */
function afterMenuGivesBackKeyboard(action: () => void): () => Promise<void> {
  return () => new Promise((resolve) => {
    setTimeout(() => {
      action()
      resolve()
    }, 0)
  })
}

/**
 * 关闭其他页签: when another tab has something unfinished, ask once, listing them (卡片实现规格 8.3).
 * @param stage - the canvas view.
 * @param confirm - the shell's question.
 * @param tabId - the tab kept.
 * @param t - the canvas's copy.
 */
async function closeOtherTabs(
  stage: StageController, confirm: ConfirmService, tabId: ComponentId, t: Translate<CanvasLocaleKey>,
): Promise<void> {
  const unfinished = stage.unfinishedBesides(tabId)
  if (unfinished.length > 0) {
    const point = stage.tabMenuPoint
    const isSure = await confirm.ask({
      title: t('confirm.closeOthers'),
      warning: true,
      itemsTitle: t('confirm.unfinished'),
      items: unfinished.map(tab => ({
        label: stage.tabNameOf(tab.componentId), state: tab.work.detail, tone: tab.work.kind === 'unsaved' ? 'attention' : 'muted',
      })),
      confirmLabel: t('confirm.closeOthersConfirm'),
      danger: true,
      anchor: { x: point.x, y: point.y, width: POINT_SIZE, height: POINT_SIZE },
      align: 'start',
    })
    if (!isSure) return
  }
  stage.closeOtherTabs(tabId)
}

/**
 * A tab's own actions (卡片实现规格 9.2 通用 · 关闭, 9.3 灰着的条件).
 * @param target - the tab right-clicked.
 * @param stage - the canvas view.
 * @param confirm - the shell's question.
 * @param t - the canvas's copy.
 * @returns the items.
 */
function tabActions(target: CanvasTabMenuTarget, stage: StageController, confirm: ConfirmService, t: Translate<CanvasLocaleKey>) {
  const { cardId, tabId } = target
  const isOnlyTab = stage.tabsOf(cardId).length < 2
  return [
    {
      id: 'rename-tab', label: isOnlyTab ? t('menu.rename') : t('menu.renameTab'),
      run: afterMenuGivesBackKeyboard(() => { stage.startRename(tabId) }),
    },
    {
      id: 'duplicate-tab', label: t('menu.duplicateTab'), disabled: !stage.canDuplicate(tabId),
      run: afterMenuGivesBackKeyboard(() => { stage.duplicateTab(tabId) }),
    },
    {
      id: 'split-tab', label: t('menu.splitTab'), disabled: isOnlyTab || stage.isPinned(cardId),
      run: afterMenuGivesBackKeyboard(() => { stage.splitTab(tabId) }),
    },
    { id: 'close-tab', label: t('tab.close'), separatorBefore: true, run: () => { stage.closeTab(tabId) } },
    {
      id: 'close-other-tabs', label: t('menu.closeOtherTabs'), disabled: isOnlyTab,
      run: () => closeOtherTabs(stage, confirm, tabId, t),
    },
  ]
}

/**
 * A card's tabs in its 「⌄ n」 (卡片实现规格 4.3): under 「这张卡的 N 个页签」, each tab's kind glyph and name, the one shown
 * checked; picking one shows it and scrolls it into sight.
 * @param stage - the canvas view.
 * @param cardId - the card.
 * @param t - the canvas's copy.
 * @returns the items.
 */
function cardTabs(stage: StageController, cardId: CardId, t: Translate<CanvasLocaleKey>) {
  const tabs = stage.tabListOf(cardId)
  const heading = t('tabs.list', { count: tabs.length })
  return tabs.map((tab, index) => ({
    id: tab.tabId,
    label: tab.name,
    icon: { key: KIND_MENU_ICON, value: tab.kind },
    checked: tab.isShown,
    ...index === 0 ? { headingBefore: { label: heading } } : {},
    run: afterMenuGivesBackKeyboard(() => { stage.pickTab(cardId, tab.tabId) }),
  }))
}

/**
 * The header buttons a narrow card folds into 「⋯」 (卡片实现规格 5.1): pin or unpin, card links and a new tab. A
 * pinned card keeps its lit pin out beside 「⋯」, so only card links and the new tab are in it then.
 * @param stage - the canvas view.
 * @param cardId - the card.
 * @param t - the canvas's copy.
 * @returns the items.
 */
function foldedHeadButtons(stage: StageController, cardId: CardId, t: Translate<CanvasLocaleKey>) {
  const links = { id: 'link-card', label: t('link.menuCard'), run: () => { stage.model.links.showPanel({ cardId }) } }
  const addTab = { id: 'add-tab', label: t('card.add'), run: afterMenuGivesBackKeyboard(() => { stage.addTab(cardId) }) }
  if (stage.isPinned(cardId)) return [links, addTab]
  return [{ id: 'pin', label: t('card.pin'), run: () => { stage.togglePin(cardId) } }, links, addTab]
}

/**
 * Register the canvas's menu items.
 * @param menus - the context menu service.
 * @param stage - the canvas view controller.
 * @param confirm - the shell's question, for closing tabs with something unfinished.
 * @param t - the canvas's copy.
 * @returns the disposer.
 */
export function registerCanvasMenus(
  menus: ContextMenus, stage: StageController, confirm: ConfirmService, t: Translate<CanvasLocaleKey>,
): () => void {
  const releases = [
    menus.register({
      id: 'openatelier.canvas.new-card',
      target: CANVAS_MENU_TARGET,
      order: NEW_CARD_ORDER,
      resolve: target => [{ id: 'new-card', label: t('menu.newCard'), run: () => { stage.newCardAt(target.at) } }],
    }),
    menus.register({
      id: 'openatelier.canvas.maximize',
      target: CANVAS_CARD_MENU_TARGET,
      order: MAXIMIZE_ORDER,
      resolve: (target) => {
        const label = stage.isMaximized() ? t('card.restore') : t('card.maximize')
        const maximize = { id: 'maximize', label, commandId: MAXIMIZE_COMMAND, run: () => { stage.toggleMaximize(target.cardId) } }
        // A maximized card shows no pin action; it comes back pinned when restored.
        if (stage.isMaximized()) return [maximize]
        const pinLabel = stage.isPinned(target.cardId) ? t('card.unpin') : t('card.pin')
        return [maximize, { id: 'pin', label: pinLabel, run: () => { stage.togglePin(target.cardId) } }]
      },
    }),
    menus.register({
      id: 'openatelier.canvas.link-card',
      target: CANVAS_CARD_MENU_TARGET,
      order: LINK_CARD_ORDER,
      resolve: target => [{ id: 'link-card', label: t('link.menuCard'), run: () => { stage.model.links.showPanel({ cardId: target.cardId }) } }],
    }),
    menus.register({
      id: 'openatelier.canvas.link-tab',
      target: CANVAS_TAB_MENU_TARGET,
      order: LINK_TAB_ORDER,
      // A tab that opens nothing has no settings, unless a link opened it: its panel leads back to where it came from
      // (S9 四 跳回来源). The card's panel shows every other one as 「不联动」.
      resolve: (target) => {
        const opens = stage.model.links.featuresOf(target.tabId).getSnapshot().length > 0
        const components = stage.model.components.getSnapshot()
        const openedFrom = components.find(component => component.id === target.tabId)?.openedFrom
        const isOpenedByLink = components.some(component => component.id === openedFrom)
        if (!opens && !isOpenedByLink) return []
        const panel = { cardId: target.cardId, componentId: target.tabId }
        return [{ id: 'link-tab', label: t('link.menuTab'), run: () => { stage.model.links.showPanel(panel) } }]
      },
    }),
    menus.register({
      id: 'openatelier.canvas.add-tab',
      target: CANVAS_CARD_MENU_TARGET,
      order: NEW_CARD_ORDER,
      resolve: target => [{ id: 'add-tab', label: t('card.add'), run: () => { stage.addTab(target.cardId) } }],
    }),
    menus.register({
      id: 'openatelier.canvas.tab',
      target: CANVAS_TAB_MENU_TARGET,
      order: TAB_ORDER,
      resolve: target => tabActions(target, stage, confirm, t),
    }),
    menus.register({
      id: 'openatelier.canvas.card-tabs',
      target: CANVAS_CARD_TABS_MENU_TARGET,
      order: TAB_ORDER,
      resolve: ({ cardId }) => cardTabs(stage, cardId, t),
    }),
    menus.register({
      id: 'openatelier.canvas.card-more',
      target: CANVAS_CARD_MORE_MENU_TARGET,
      order: TAB_ORDER,
      resolve: ({ cardId }) => foldedHeadButtons(stage, cardId, t),
    }),
    menus.register({
      id: 'openatelier.canvas.close-card',
      target: CANVAS_CARD_MENU_TARGET,
      order: CLOSE_ORDER,
      resolve: target => [{ id: 'close-card', label: t('menu.closeCard'), separatorBefore: true, run: () => { stage.closeCard(target.cardId) } }],
    }),
  ]
  return () => {
    for (const release of releases) release()
  }
}
