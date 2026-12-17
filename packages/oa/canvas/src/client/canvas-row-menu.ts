/**
 * The menu of one row of the canvas menu (S13 二, 图 03、04): from its 「⋯」 or a right click, beside the canvas menu.
 * Renaming and recoloring opens the naming card; deleting asks first and is greyed out on the default canvas.
 * @module
 */
import type { ContextMenus, MenuAction } from '@deepseek-ai/dsh-client-ui-context-menu/client'
import type { Translate } from '@deepseek-ai/dsh-client-ui-slots/client'
import { namedMenuIcon } from '@openatelier/ui-brand/client/icons'
import type { CanvasId } from '../types.ts'
import type { CanvasesModel } from './canvases-model.ts'
import type { CanvasLocaleKey } from './locales.ts'

/** A row of the canvas menu, by its canvas; private to the canvas. */
export const CANVAS_ROW_MENU_TARGET = 'oa-canvas-row'

declare module '@deepseek-ai/dsh-client-ui-context-menu/client' {
  interface ContextMenuTargetMap {
    'oa-canvas-row': { readonly canvasId: CanvasId }
  }
}

/** Where the canvas's own items sit in a row's menu. */
const ROW_MENU_ORDER = 10
/** The row menu is a little wider than a menu's narrowest, for the reason on the right (S13 图 03、04). */
const ROW_MENU_WIDTH_PX = 236

/**
 * Register the row menu.
 * @param menus - where menus are registered.
 * @param canvases - the canvas list, which the items ask.
 * @param t - the canvas's copy.
 * @returns the disposer.
 */
export function registerCanvasRowMenu(
  menus: Pick<ContextMenus, 'register'>, canvases: Pick<CanvasesModel, 'list' | 'askRemove' | 'closeMenu' | 'openRenaming'>,
  t: Translate<CanvasLocaleKey>,
): () => void {
  return menus.register({
    id: 'openatelier.canvas.canvas-row',
    target: CANVAS_ROW_MENU_TARGET,
    order: ROW_MENU_ORDER,
    minWidth: ROW_MENU_WIDTH_PX,
    observe: () => [canvases.list],
    resolve: ({ canvasId }): MenuAction[] => {
      const canvas = canvases.list.getSnapshot().find(summary => summary.id === canvasId)
      if (canvas === undefined) return []
      return [{
        id: 'rename',
        label: t('canvasMenu.rename'),
        icon: namedMenuIcon('general/edit'),
        run: () => { canvases.openRenaming(canvasId) },
      }, {
        id: 'delete',
        separatorBefore: true,
        label: t('canvas.askRemove'),
        icon: namedMenuIcon('general/delete'),
        // The default canvas cannot be deleted (S13 八); the reason stands where the others say they ask first.
        ...canvas.isDefault
          ? { disabled: true, disabledReason: t('canvasMenu.defaultStays') }
          : { note: t('canvasMenu.asksFirst') },
        run: () => {
          // One overlay at a time: the question replaces the canvas menu (S11 1.5).
          canvases.closeMenu()
          canvases.askRemove(canvasId)
        },
      }]
    },
  })
}
