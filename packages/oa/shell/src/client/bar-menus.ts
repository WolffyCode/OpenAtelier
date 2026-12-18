/**
 * The bars' right-click menus (S11 1.4 第 2、3 条): on a button, move it to another bar, take it off, open
 * 「边栏图标设置…」, go back to the default layout, or hide the bars; on a bar's empty space, the last three. The
 * canvas button has its own menu, from the canvas, whose blank space takes 「显示边栏 / 隐藏边栏」 and
 * 「边栏图标设置…」 from here too (第 9 条).
 * @module
 */
import type { ContextMenus, MenuAction } from '@deepseek-ai/dsh-client-ui-context-menu/client'
import type { HostObservable, Translate } from '@deepseek-ai/dsh-client-ui-slots/client'
import { namedMenuIcon } from '@openatelier/ui-brand/client/icons'
import type { BarControlsService, BarEdge } from '../contract.ts'
import { buttonName, UNDESCRIBED_ICON, type BarButtonDescriptions } from './bar-buttons.ts'
import type { RegisteredBarButtons } from './bar-layout.ts'
import { BAR_EDGES, spotOf, type BarLayoutStore } from './bar-layout.ts'
import { offlineReasonOf, type HostReach } from './bar-offline.ts'
import { TOGGLE_BARS_COMMAND, type BarVisibilityStore } from './bar-visibility.ts'
import type { ShellLocaleKey } from './locales.ts'

/** A bar button's menu target, by the button's registration id; private to the shell. */
export const BAR_BUTTON_MENU_TARGET = 'oa-bar-button'
/** A bar's empty space; private to the shell. */
export const BAR_MENU_TARGET = 'oa-bar'
/** A bar's 「⋯」, with the buttons folded into it; private to the shell. */
export const BAR_OVERFLOW_MENU_TARGET = 'oa-bar-overflow'
/** Attribute on a bar's 「⋯」, which a folded button's panel places itself against. */
export const OVERFLOW_ATTRIBUTE = 'data-oa-bar-overflow'

declare module '@deepseek-ai/dsh-client-ui-context-menu/client' {
  interface ContextMenuTargetMap {
    'oa-bar-button': { readonly id: string }
    'oa-bar': { readonly edge: BarEdge }
    'oa-bar-overflow': { readonly edge: BarEdge; readonly ids: readonly string[] }
  }
}

/** Where the bar items sit in their menus. */
const BAR_MENU_ORDER = 10

/** What the menus do outside the layout. */
export interface BarMenuActions {
  /** Open 「边栏图标设置…」. */
  readonly chooseButtons: () => void
}

/** After the name of an item that opens a dialog, in every language. */
const OPENS_DIALOG_MARK = '…'

/** 「隐藏边栏」, or 「显示边栏」 while they are hidden, with its key: the one item that flips them, wherever it shows. */
function toggleBarsItem(visibility: BarVisibilityStore, t: Translate<ShellLocaleKey>): MenuAction {
  return {
    id: 'toggle-bars',
    label: t(visibility.getSnapshot().isHidden ? 'bar.show' : 'bar.hide'),
    commandId: TOGGLE_BARS_COMMAND,
    run: () => { visibility.toggleHidden() },
  }
}

/** 「边栏图标设置…」, wherever it shows. */
function chooserItem(actions: BarMenuActions, t: Translate<ShellLocaleKey>): MenuAction {
  return { id: 'choose', label: `${t('chooser.title')}${OPENS_DIALOG_MARK}`, run: actions.chooseButtons }
}

/**
 * The bars' items for the menus outside the bars, `ctx.barControls`.
 * @param visibility - whether the bars are hidden, which the first item flips.
 * @param actions - what the items do outside the layout.
 * @param t - the shell's copy.
 * @returns the service.
 */
export function barControls(
  visibility: BarVisibilityStore, actions: BarMenuActions, t: Translate<ShellLocaleKey>,
): BarControlsService {
  return {
    menuItems: () => [toggleBarsItem(visibility, t), chooserItem(actions, t)],
    chooserName: () => t('chooser.title'),
  }
}

/**
 * Register both menus.
 * @param menus - where menus are registered.
 * @param layout - the bar layout, which the items change.
 * @param visibility - whether the bars are hidden, which the last item flips.
 * @param actions - what the items do outside the layout.
 * @param t - the shell's copy.
 * @returns the disposer.
 */
export function registerBarMenus(
  menus: Pick<ContextMenus, 'register'>, layout: BarLayoutStore, visibility: BarVisibilityStore, actions: BarMenuActions,
  t: Translate<ShellLocaleKey>,
): () => void {
  const layoutItems = (): MenuAction[] => [
    { ...chooserItem(actions, t), separatorBefore: true },
    { id: 'reset', label: t('bar.reset'), run: () => { layout.reset() } },
    toggleBarsItem(visibility, t),
  ]
  const releaseButton = menus.register({
    id: 'openatelier.shell.bar-button',
    target: BAR_BUTTON_MENU_TARGET,
    order: BAR_MENU_ORDER,
    observe: () => [layout, visibility],
    resolve: ({ id }) => {
      const current = spotOf(layout.getSnapshot(), id)?.edge
      // One choice among the four: the bar the button is on now is checked (S11 1.4 第 2 条).
      const moves: MenuAction[] = BAR_EDGES.map(edge => ({
        id: `move-${edge}`,
        label: t(`bar.edge.${edge}`),
        checked: edge === current,
        run: () => { layout.moveToEdge(id, edge) },
      }))
      return [
        { id: 'move', label: t('bar.moveTo'), children: moves },
        { id: 'remove', label: t('bar.remove'), run: () => { layout.place(id, undefined) } },
        ...layoutItems(),
      ]
    },
  })
  const releaseBar = menus.register({
    id: 'openatelier.shell.bar',
    target: BAR_MENU_TARGET,
    order: BAR_MENU_ORDER,
    observe: () => [visibility],
    resolve: () => layoutItems().map((item, index) => index === 0 ? { ...item, separatorBefore: false } : item),
  })
  return () => {
    releaseBar()
    releaseButton()
  }
}

/** What the 「⋯」 menu reads of the buttons. */
export interface FoldedButtonSource {
  readonly descriptions: HostObservable<BarButtonDescriptions>
  readonly registered: HostObservable<RegisteredBarButtons>
  /** How the window reaches the backend: a button that needs it is greyed in the menu as on the bar (S16 一). */
  readonly hostReach: HostObservable<HostReach>
}

/**
 * Register the 「⋯」 menu (S11 1.9): under the heading 「放不下的按钮」, one row per folded button, in folding order,
 * with its icon and its key, pressing it as a click on the button would, from the 「⋯」; the last line says a bigger
 * window brings them back: wider for a top or bottom bar, taller for a side bar.
 * @param menus - where menus are registered.
 * @param buttons - the buttons' descriptions and names.
 * @param t - the shell's copy.
 * @returns the disposer.
 */
export function registerOverflowMenu(
  menus: Pick<ContextMenus, 'register'>, buttons: FoldedButtonSource, t: Translate<ShellLocaleKey>,
): () => void {
  return menus.register({
    id: 'openatelier.shell.bar-overflow',
    target: BAR_OVERFLOW_MENU_TARGET,
    order: BAR_MENU_ORDER,
    observe: () => [buttons.descriptions, buttons.registered, buttons.hostReach],
    resolve: ({ edge, ids }) => {
      const rows = ids.map((id): MenuAction => foldedButtonRow(id, edge, buttons, t))
      const isSideBar = edge === 'left' || edge === 'right'
      const hint: MenuAction = {
        id: 'openatelier.shell.bar-overflow.hint',
        label: t(isSideBar ? 'bar.overflowTaller' : 'bar.overflowWider'),
        hint: true,
        separatorBefore: true,
      }
      const [first, ...rest] = rows
      if (first === undefined) return []
      return [{ ...first, headingBefore: { label: t('bar.overflow') } }, ...rest, hint]
    },
  })
}

function foldedButtonRow(id: string, edge: BarEdge, buttons: FoldedButtonSource, t: Translate<ShellLocaleKey>): MenuAction {
  const info = buttons.descriptions.getSnapshot().get(id)
  const name = buttonName(id, buttons.registered.getSnapshot(), t)
  if (info === undefined) {
    return { id, label: name, icon: namedMenuIcon(UNDESCRIBED_ICON), disabled: true }
  }
  const offlineReason = offlineReasonOf(id, buttons.hostReach.getSnapshot(), t)
  if (offlineReason !== undefined) {
    return { id, label: name, icon: namedMenuIcon(info.icon), disabled: true, disabledReason: offlineReason }
  }
  return {
    id,
    label: name,
    icon: namedMenuIcon(info.icon),
    ...info.command === undefined ? {} : { commandId: info.command },
    run: () => {
      const anchor = document.querySelector<HTMLElement>(`[data-oa-bar="${edge}"] [${OVERFLOW_ATTRIBUTE}]`)
      if (anchor !== null) info.press(anchor)
    },
  }
}
