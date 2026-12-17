/**
 * The canvas's own menu items (0310 §6.2): on the empty canvas only 新增卡片 (卡片实现规格 9.4); on a tab its two parts,
 * 「页签特有」 (the kind's own items, then the tab's own actions) over 「卡片公共」 (9.2); on a card header's blank
 * 「卡片公共」 alone (D6), which has no extension point (3.3 D7); in a card's 「⌄ n」 its tabs (4.3) and folding the strip
 * (21); in a narrow card's 「⋯」 the header buttons folded into it (5.1). The zoom chip's menu is in `zoom-menu.ts`.
 * @module
 */
import type { ContextMenus, MenuAction } from '@deepseek-ai/dsh-client-ui-context-menu/client'
import type { Translate } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ConfirmService } from '@openatelier/shell/client/contract'
import { namedMenuIcon } from '@openatelier/ui-brand/client/icons'
import {
  CANVAS_CARD_MENU_TARGET, CANVAS_CARD_MORE_MENU_TARGET, CANVAS_CARD_TABS_MENU_TARGET, CANVAS_MENU_TARGET, CANVAS_TAB_MENU_TARGET,
  KIND_MENU_ICON, type CanvasTabMenuItem, type CanvasTabMenuTarget, type TabStatus,
} from '../contract.ts'
import type { CardId, ComponentId } from '../types.ts'
import { CAMERA_COMMANDS } from './camera-commands.ts'
import { CLOSE_CARD_COMMAND } from './close-card-command.ts'
import type { CanvasLocaleKey } from './locales.ts'
import { MAXIMIZE_COMMAND } from './maximize-command.ts'
import { NEW_CARD_COMMAND } from './new-card-command.ts'
import type { StageController } from './stage.ts'
import { statusWordOf } from './ui/CardStatus.tsx'
import { KIND_HEADING_ICON } from './ui/KindGlyph.tsx'

const NEW_CARD_ORDER = 10
const TAB_ORDER = 10
/** 「卡片公共」 goes under 「页签特有」 on a tab (卡片实现规格 9.2 D5). */
const CARD_COMMON_ORDER = 50
/** A tab's menu is at least this wide (卡片实现规格 9.1). */
const TAB_MENU_MIN_WIDTH = 264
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
 * A row greyed with its reason on the right (卡片实现规格 9.1, 9.3), or an ordinary one.
 * @param reason - why it cannot run now; undefined when it can.
 * @returns the row's fields.
 */
function greyedFor(reason: string | undefined) {
  return reason === undefined ? {} : { disabled: true, disabledReason: reason }
}

/**
 * The kind's own items, first in 「页签特有」 (卡片实现规格 3.3): its icon, its keys, greyed with its reason.
 * @param items - what the kind gives.
 * @returns the rows.
 */
function kindRows(items: readonly CanvasTabMenuItem[]): MenuAction[] {
  return items.map((item) => {
    const enabled = item.enabled?.() ?? true
    return {
      id: `kind:${item.id}`,
      label: item.label,
      ...item.icon === undefined ? {} : { icon: namedMenuIcon(item.icon) },
      ...item.commandId === undefined ? {} : { commandId: item.commandId },
      ...item.separatorBefore === true ? { separatorBefore: true } : {},
      ...greyedFor(enabled === true ? undefined : enabled),
      run: item.run,
    }
  })
}

/**
 * 「页签特有」 (卡片实现规格 9.2): under its heading the kind's own items and 联动设置…, then 通用, then 关闭, each block
 * after a line. A grid tab and a tab whose kind is gone have no first block.
 * @param target - the tab right-clicked.
 * @param stage - the canvas view.
 * @param confirm - the shell's question.
 * @param t - the canvas's copy.
 * @returns the rows.
 */
async function tabPart(
  target: CanvasTabMenuTarget, stage: StageController, confirm: ConfirmService, t: Translate<CanvasLocaleKey>,
): Promise<MenuAction[]> {
  const { cardId, tabId } = target
  const isOnlyTab = stage.tabsOf(cardId).length < 2
  const onlyTabReason = isOnlyTab ? t('menu.onlyTab') : undefined
  const kind = stage.kindOfTab(tabId)
  // A tab that opens nothing has no link settings, unless a link opened it: its panel leads back to where it came from
  // (S9 四 跳回来源). The card's panel shows every other one as 「不联动」.
  const opens = stage.model.links.featuresOf(tabId).getSnapshot().length > 0
  const components = stage.model.components.getSnapshot()
  const openedFrom = components.find(component => component.id === tabId)?.openedFrom
  const isOpenedByLink = components.some(component => component.id === openedFrom)
  const linkSettings: MenuAction[] = opens || isOpenedByLink
    ? [{ id: 'link-tab', label: t('link.menuTab'), run: () => { stage.model.links.showPanel({ cardId, componentId: tabId }) } }]
    : []
  const own = [...kindRows(await stage.kindTabMenuOf(tabId)), ...linkSettings]
  const common: MenuAction[] = [
    {
      // A one-tab card's tab is the card to the user, so it is just 「重命名…」 (卡片实现规格 4.2, 9.2).
      id: 'rename-tab', label: isOnlyTab ? t('menu.rename') : t('menu.renameTab'), icon: namedMenuIcon('general/edit'), separatorBefore: true,
      run: afterMenuGivesBackKeyboard(() => { stage.startRename(tabId) }),
    },
    {
      id: 'duplicate-tab', label: t('menu.duplicateTab'), icon: namedMenuIcon('general/copy'),
      ...greyedFor(stage.canDuplicate(tabId) ? undefined : t('menu.cannotDuplicate')),
      run: afterMenuGivesBackKeyboard(() => { stage.duplicateTab(tabId) }),
    },
    {
      id: 'split-tab', label: t('menu.splitTab'), icon: namedMenuIcon('general/splitVertically'),
      ...greyedFor(onlyTabReason ?? (stage.isPinned(cardId) ? t('menu.whilePinned') : undefined)),
      run: afterMenuGivesBackKeyboard(() => { stage.splitTab(tabId) }),
    },
    { id: 'close-tab', label: t('tab.close'), icon: namedMenuIcon('general/close'), separatorBefore: true, run: () => { stage.closeTab(tabId) } },
    {
      id: 'close-other-tabs', label: t('menu.closeOtherTabs'), ...greyedFor(onlyTabReason),
      run: () => closeOtherTabs(stage, confirm, tabId, t),
    },
  ]
  const [first, ...rest] = [...own, ...common]
  if (first === undefined || kind === undefined) return []
  const name = stage.tabNameOf(tabId)
  const heading = {
    label: t('menu.tabSection'),
    icon: { key: KIND_HEADING_ICON, value: kind.kind },
    detail: t('menu.tabSectionDetail', { kind: kind.name, name }),
  }
  return [{ ...first, headingBefore: heading }, ...rest]
}

/**
 * Why a card cannot be revealed now (卡片实现规格 9.3): maximized, it is in sight already; pinned, it does not move.
 * @param stage - the canvas view.
 * @param cardId - the card.
 * @param t - the canvas's copy.
 * @returns the reason; undefined when it can be.
 */
function revealReasonOf(stage: StageController, cardId: CardId, t: Translate<CanvasLocaleKey>): string | undefined {
  if (stage.isMaximized()) return t('menu.whileMaximized')
  if (stage.isPinned(cardId)) return t('menu.whilePinned')
  return undefined
}

/**
 * 「卡片公共」 (卡片实现规格 9.2): what goes with the whole card, the same on every tab and on the header's blank. A card
 * of several tabs has one more block, folding the strip and naming the card (S7).
 * @param stage - the canvas view.
 * @param cardId - the card.
 * @param t - the canvas's copy.
 * @returns the rows, the first carrying the heading after a line.
 */
function cardCommon(stage: StageController, cardId: CardId, t: Translate<CanvasLocaleKey>): MenuAction[] {
  const isMaximized = stage.isMaximized()
  const isPinned = stage.isPinned(cardId)
  const linked = stage.model.links.linkedCardCount(cardId).getSnapshot()
  const heading = { label: t('menu.cardSection'), icon: namedMenuIcon('oi/general/layers'), detail: t('menu.cardSectionDetail') }
  const pin: MenuAction = {
    id: 'pin', label: isPinned ? t('card.unpin') : t('menu.pinCard'), icon: namedMenuIcon(isPinned ? 'pin-filled' : 'general/pin'),
    separatorBefore: true, headingBefore: heading, ...greyedFor(isMaximized ? t('menu.whileMaximized') : undefined),
    run: () => { stage.togglePin(cardId) },
  }
  const rows: MenuAction[] = [
    pin,
    {
      id: 'link-card', label: t('link.menuCard'), icon: namedMenuIcon('link-chain'),
      ...linked > 0 ? { note: t('menu.linked', { count: linked }) } : {},
      run: () => { stage.model.links.showPanel({ cardId }) },
    },
    { id: 'add-tab', label: t('card.add'), icon: namedMenuIcon('general/add'), run: afterMenuGivesBackKeyboard(() => { stage.addTab(cardId) }) },
    {
      id: 'maximize', label: isMaximized ? t('card.restore') : t('card.maximize'),
      icon: namedMenuIcon(isMaximized ? 'restore-arrows' : 'max-arrows'), commandId: MAXIMIZE_COMMAND,
      run: () => { stage.toggleMaximize(cardId) },
    },
    {
      id: 'reveal', label: t('menu.reveal'), icon: namedMenuIcon('general/locate'), commandId: CAMERA_COMMANDS.revealFocused,
      ...greyedFor(revealReasonOf(stage, cardId, t)), run: () => { stage.revealCard(cardId) },
    },
  ]
  if (stage.tabsOf(cardId).length > 1) {
    const strip = stage.isTabStripCollapsed(cardId) ? t('menu.expandStrip') : t('menu.collapseStrip')
    rows.push(
      { id: 'collapse-strip', label: strip, separatorBefore: true, run: () => { stage.toggleTabStrip(cardId) } },
      {
        id: 'rename-card', label: t('menu.renameCard'), icon: namedMenuIcon('general/edit'),
        run: afterMenuGivesBackKeyboard(() => { stage.startCardRename(cardId) }),
      },
    )
  }
  rows.push({
    id: 'close-card', label: t('card.close'), icon: namedMenuIcon('general/close'), commandId: CLOSE_CARD_COMMAND, separatorBefore: true,
    run: () => { stage.closeCard(cardId) },
  })
  return rows
}

/**
 * A card's tabs in its 「⌄ n」 (卡片实现规格 4.3): under 「这张卡的 N 个页签」, each tab's kind glyph and name, the one shown
 * checked; picking one shows it and scrolls it into sight. Last, after a line, folding or opening the strip (21).
 * @param stage - the canvas view.
 * @param cardId - the card.
 * @param t - the canvas's copy.
 * @returns the items.
 */
function statusNoteOf(status: TabStatus | undefined, t: Translate<CanvasLocaleKey>): Pick<MenuAction, 'note' | 'noteStyle'> {
  const word = statusWordOf(status, t)
  return word === undefined ? {} : { note: word, noteStyle: 'tag' }
}

function cardTabs(stage: StageController, cardId: CardId, t: Translate<CanvasLocaleKey>): MenuAction[] {
  const tabs = stage.tabListOf(cardId)
  const heading = { label: t('tabs.list', { count: tabs.length }) }
  const statuses = stage.model.statuses.tabs.getSnapshot()
  const rows: MenuAction[] = tabs.map((tab, index) => ({
    id: tab.tabId,
    label: tab.name,
    icon: { key: KIND_MENU_ICON, value: tab.kind },
    checked: tab.isShown,
    // A multi-tab card's header has no chip: each tab's state is written here (S7 四).
    ...statusNoteOf(statuses.get(tab.tabId), t),
    ...index === 0 ? { headingBefore: heading } : {},
    run: afterMenuGivesBackKeyboard(() => { stage.pickTab(cardId, tab.tabId) }),
  }))
  const strip = stage.isTabStripCollapsed(cardId) ? t('menu.expandStrip') : t('menu.collapseStrip')
  return [...rows, { id: 'collapse-strip', label: strip, separatorBefore: true, run: () => { stage.toggleTabStrip(cardId) } }]
}

/**
 * The header buttons a narrow card folds into 「⋯」 (卡片实现规格 5.1): pin or unpin, card links and a new tab. A
 * pinned card keeps its lit pin out beside 「⋯」, so only card links and the new tab are in it then.
 * @param stage - the canvas view.
 * @param cardId - the card.
 * @param t - the canvas's copy.
 * @returns the items.
 */
function foldedHeadButtons(stage: StageController, cardId: CardId, t: Translate<CanvasLocaleKey>): MenuAction[] {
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
      resolve: target => [{
        id: 'new-card', label: t('menu.newCard'), icon: namedMenuIcon('general/add'), commandId: NEW_CARD_COMMAND,
        run: () => { stage.newCardAt(target.at) },
      }],
    }),
    menus.register({
      id: 'openatelier.canvas.tab',
      target: CANVAS_TAB_MENU_TARGET,
      order: TAB_ORDER,
      minWidth: TAB_MENU_MIN_WIDTH,
      resolve: target => tabPart(target, stage, confirm, t),
    }),
    menus.register({
      id: 'openatelier.canvas.tab-card',
      target: CANVAS_TAB_MENU_TARGET,
      order: CARD_COMMON_ORDER,
      resolve: ({ cardId }) => cardCommon(stage, cardId, t),
    }),
    menus.register({
      id: 'openatelier.canvas.card',
      target: CANVAS_CARD_MENU_TARGET,
      order: CARD_COMMON_ORDER,
      resolve: ({ cardId }) => cardCommon(stage, cardId, t),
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
  ]
  return () => {
    for (const release of releases) release()
  }
}
