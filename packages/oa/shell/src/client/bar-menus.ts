/**
 * The bars' right-click menus (S11 1.4 第 2、3 条): on a button, move it to another bar, take it off, choose what goes
 * on the bars, go back to the default layout, or hide all the bars; on a bar's empty space, the last three. While
 * the bars are hidden, the last item shows them again, from the bar that peeks. The canvas button has its own menu,
 * from the canvas.
 * @module
 */
import type { ContextMenus, MenuAction } from '@deepseek-ai/dsh-client-ui-context-menu/client'
import type { HostObservable, Translate } from '@deepseek-ai/dsh-client-ui-slots/client'
import { namedMenuIcon } from '@openatelier/ui-brand/client/icons'
import type { BarEdge } from '../contract.ts'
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
  /** Open 「栏里放什么…」. */
  readonly chooseButtons: () => void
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
    { id: 'choose', label: t('bar.choose'), separatorBefore: true, run: actions.chooseButtons },
    { id: 'reset', label: t('bar.reset'), run: () => { layout.reset() } },
    {
      id: 'hide-all',
      label: t(visibility.getSnapshot().isHidden ? 'bar.showAll' : 'bar.hideAll'),
      commandId: TOGGLE_BARS_COMMAND,
      run: () => { visibility.toggleHidden() },
    },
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
