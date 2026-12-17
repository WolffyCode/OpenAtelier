/**
 * The bars' right-click menus (S11 1.4 第 2、3 条): on a button, move it to another bar, take it off, choose what goes
 * on the bars, go back to the default layout, or hide all the bars; on a bar's empty space, the last three. While
 * the bars are hidden, the last item shows them again, from the bar that peeks. The canvas button has its own menu,
 * from the canvas.
 * @module
 */
import type { ContextMenus, MenuAction } from '@deepseek-ai/dsh-client-ui-context-menu/client'
import type { Translate } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { BarEdge } from '../contract.ts'
import { BAR_EDGES, type BarLayoutStore } from './bar-layout.ts'
import { TOGGLE_BARS_COMMAND, type BarVisibilityStore } from './bar-visibility.ts'
import type { ShellLocaleKey } from './locales.ts'

/** A bar button's menu target, by the button's registration id; private to the shell. */
export const BAR_BUTTON_MENU_TARGET = 'oa-bar-button'
/** A bar's empty space; private to the shell. */
export const BAR_MENU_TARGET = 'oa-bar'

declare module '@deepseek-ai/dsh-client-ui-context-menu/client' {
  interface ContextMenuTargetMap {
    'oa-bar-button': { readonly id: string }
    'oa-bar': { readonly edge: BarEdge }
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
      const moves: MenuAction[] = BAR_EDGES.map(edge => ({
        id: `move-${edge}`,
        label: t(`bar.edge.${edge}`),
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
