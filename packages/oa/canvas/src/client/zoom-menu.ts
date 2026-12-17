/**
 * The zoom chip's menu (S11 1.6): the zoom bar, then fit all, aim at the focused card and 100%, each with its live
 * key, then taking stacked cards apart (S10 三). Framing all cards and 100% are on the empty canvas's menu too, so their
 * items are made here once.
 * @module
 */
import type { MenuAction, ContextMenus } from '@deepseek-ai/dsh-client-ui-context-menu/client'
import type { Translate } from '@deepseek-ai/dsh-client-ui-slots/client'
import { namedMenuIcon } from '@openatelier/ui-brand/client/icons'
import type { CanvasId } from '../types.ts'
import { CAMERA_COMMANDS } from './camera-commands.ts'
import type { CameraController } from './camera-controller.ts'
import type { CanvasLocaleKey } from './locales.ts'
import type { StageController } from './stage.ts'
import { unstackItem } from './card-stacking.ts'

/** The zoom chip's menu target; private to the canvas. */
export const CANVAS_ZOOM_MENU_TARGET = 'canvas-zoom'

declare module '@deepseek-ai/dsh-client-ui-context-menu/client' {
  interface ContextMenuTargetMap {
    'canvas-zoom': { readonly canvasId: CanvasId }
  }
}

/** Where the zoom items sit in their menu. */
export const ZOOM_MENU_ORDER = 80
/** The zoom menu is this wide (S14 图 07); the chip lines its right edge up with the menu's. */
export const ZOOM_MENU_WIDTH_PX = 248
/** The zoom chip's opener id: while its menu is up the chip shows open, and a press on it shuts the menu. */
export const ZOOM_CHIP_OPENER = 'openatelier.canvas.zoom-chip'

/**
 * The item that frames every card.
 * @param camera - the window's camera.
 * @param t - the canvas's copy.
 * @returns the item.
 */
export function fitAllItem(camera: CameraController, t: Translate<CanvasLocaleKey>): MenuAction {
  return { id: 'fit-all', label: t('menu.fitAll'), commandId: CAMERA_COMMANDS.fitAll, run: () => { camera.fitAll() } }
}

/**
 * The item that goes back to 100%.
 * @param camera - the window's camera.
 * @param t - the canvas's copy.
 * @returns the item.
 */
export function actualSizeItem(camera: CameraController, t: Translate<CanvasLocaleKey>): MenuAction {
  return { id: 'actual-size', label: t('menu.actualSize'), commandId: CAMERA_COMMANDS.actualSize, run: () => { camera.actualSize() } }
}

/**
 * Register the zoom menu (S11 1.6, S14 图 07): under the zoom bar its content row draws, framing all cards, aiming at
 * the focused card and back to 100%, each with its icon and live key, then taking stacked cards apart (S10 三).
 * @param menus - the context menu service.
 * @param stage - the window's stage: its camera and the focused card.
 * @param t - the canvas's copy.
 * @returns the disposer.
 */
export function registerZoomMenu(menus: ContextMenus, stage: StageController, t: Translate<CanvasLocaleKey>): () => void {
  return menus.register({
    id: 'openatelier.canvas.zoom',
    target: CANVAS_ZOOM_MENU_TARGET,
    order: ZOOM_MENU_ORDER,
    minWidth: ZOOM_MENU_WIDTH_PX,
    observe: () => [stage.model.focused, stage.model.stackedCount, stage.model.maximized],
    resolve: () => {
      const focused = stage.model.focused.getSnapshot()
      const revealFocused: MenuAction = {
        id: 'reveal-focused',
        label: t('menu.revealFocused'),
        commandId: CAMERA_COMMANDS.revealFocused,
        icon: namedMenuIcon('general/locate'),
        afterContent: true,
        ...focused === undefined
          ? { disabled: true, disabledReason: t('command.noFocus') }
          : { run: () => { stage.revealCard(focused.cardId) } },
      }
      return [
        { ...fitAllItem(stage.camera, t), icon: namedMenuIcon('image/fitContent'), afterContent: true },
        revealFocused,
        { ...actualSizeItem(stage.camera, t), icon: namedMenuIcon('general/refresh'), afterContent: true },
        { ...unstackItem(stage, t('stack.unstack')), afterContent: true, separatorBefore: true },
      ]
    },
  })
}
