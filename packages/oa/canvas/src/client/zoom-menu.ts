/**
 * The zoom chip's menu (spec 2-01): fit all, zoom in, zoom out, 100%, each with its live key. Framing all cards and
 * 100% are on the empty canvas's menu too, so their items are made here once.
 * @module
 */
import type { MenuAction, ContextMenus } from '@deepseek-ai/dsh-client-ui-context-menu/client'
import type { Translate } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { CanvasId } from '../types.ts'
import { CAMERA_COMMANDS } from './camera-commands.ts'
import type { CameraController } from './camera-controller.ts'
import type { CanvasLocaleKey } from './locales.ts'

/** The zoom chip's menu target; private to the canvas. */
export const CANVAS_ZOOM_MENU_TARGET = 'canvas-zoom'

declare module '@deepseek-ai/dsh-client-ui-context-menu/client' {
  interface ContextMenuTargetMap {
    'canvas-zoom': { readonly canvasId: CanvasId }
  }
}

/** Where the zoom items sit in their menu. */
export const ZOOM_MENU_ORDER = 80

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
 * Register the zoom chip's menu.
 * @param menus - the context menu service.
 * @param camera - the window's camera.
 * @param t - the canvas's copy.
 * @returns the disposer.
 */
export function registerZoomMenu(menus: ContextMenus, camera: CameraController, t: Translate<CanvasLocaleKey>): () => void {
  return menus.register({
    id: 'openatelier.canvas.zoom',
    target: CANVAS_ZOOM_MENU_TARGET,
    order: ZOOM_MENU_ORDER,
    // Spec order of the zoom menu (整窗画布.html openZoomMenu): fit all, zoom in, zoom out, 100%.
    resolve: () => [
      fitAllItem(camera, t),
      { id: 'zoom-in', label: t('menu.zoomIn'), commandId: CAMERA_COMMANDS.zoomIn, run: () => { camera.zoomStep(1) } },
      { id: 'zoom-out', label: t('menu.zoomOut'), commandId: CAMERA_COMMANDS.zoomOut, run: () => { camera.zoomStep(-1) } },
      actualSizeItem(camera, t),
    ],
  })
}
