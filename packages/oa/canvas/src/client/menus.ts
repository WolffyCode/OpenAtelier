/**
 * The canvas's own menu items (0310 §6.2, spec 2-14): on the empty canvas "New card", "Fit all cards" and "Zoom to
 * 100%"; on a card header maximizing, tab creation and closing; and the zoom chip's menu. Component plugins add their own items to the
 * same targets (the chat component adds "New conversation" to `canvas`).
 * @module
 */
import { CAMERA_COMMANDS } from './camera-commands.ts'
import type { ContextMenus } from '@deepseek-ai/dsh-client-ui-context-menu/client'
import type { Translate } from '@deepseek-ai/dsh-client-ui-slots/client'
import { CANVAS_CARD_MENU_TARGET, CANVAS_MENU_TARGET } from '../contract.ts'
import type { CanvasId } from '../types.ts'
import type { CanvasLocaleKey } from './locales.ts'
import { MAXIMIZE_COMMAND } from './maximize-command.ts'
import type { StageController } from './stage.ts'

/** The zoom chip's menu target; private to the canvas. */
export const CANVAS_ZOOM_MENU_TARGET = 'canvas-zoom'

declare module '@deepseek-ai/dsh-client-ui-context-menu/client' {
  interface ContextMenuTargetMap {
    'canvas-zoom': { readonly canvasId: CanvasId }
  }
}

/** The card menu opens with Maximize (spec 4-12), below the chat card's workspace line (order 0). */
const MAXIMIZE_ORDER = 5
const NEW_CARD_ORDER = 10
const VIEW_ORDER = 80
const CLOSE_ORDER = 90

/**
 * Register the canvas's menu items.
 * @param menus - the context menu service.
 * @param stage - the canvas view controller.
 * @param t - the canvas's copy.
 * @returns the disposer.
 */
export function registerCanvasMenus(menus: ContextMenus, stage: StageController, t: Translate<CanvasLocaleKey>): () => void {
  const fitAll = { id: 'fit-all', label: t('menu.fitAll'), commandId: CAMERA_COMMANDS.fitAll, run: () => { stage.fitAll() } }
  const actualSize = {
    id: 'actual-size', label: t('menu.actualSize'), commandId: CAMERA_COMMANDS.actualSize, run: () => { stage.actualSize() },
  }
  const releases = [
    menus.register({
      id: 'openatelier.canvas.new-card',
      target: CANVAS_MENU_TARGET,
      order: NEW_CARD_ORDER,
      resolve: target => [{ id: 'new-card', label: t('menu.newCard'), run: () => { stage.newCardAt(target.at) } }],
    }),
    menus.register({
      id: 'openatelier.canvas.view',
      target: CANVAS_MENU_TARGET,
      order: VIEW_ORDER,
      resolve: () => [{ ...fitAll, separatorBefore: true }, actualSize],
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
      id: 'openatelier.canvas.add-tab',
      target: CANVAS_CARD_MENU_TARGET,
      order: NEW_CARD_ORDER,
      resolve: (target) => {
        const kind = stage.creatableKind(target.cardId)
        if (kind === undefined) return []
        return [{ id: 'add-tab', label: t('card.add'), run: () => { stage.addTab(target.cardId, kind) } }]
      },
    }),
    menus.register({
      id: 'openatelier.canvas.close-card',
      target: CANVAS_CARD_MENU_TARGET,
      order: CLOSE_ORDER,
      resolve: target => [{ id: 'close-card', label: t('menu.closeCard'), separatorBefore: true, run: () => { stage.closeCard(target.cardId) } }],
    }),
    menus.register({
      id: 'openatelier.canvas.zoom',
      target: CANVAS_ZOOM_MENU_TARGET,
      order: VIEW_ORDER,
      // Spec order of the zoom menu (整窗画布.html openZoomMenu): fit all, zoom in, zoom out, 100%.
      resolve: () => [
        fitAll,
        { id: 'zoom-in', label: t('menu.zoomIn'), commandId: CAMERA_COMMANDS.zoomIn, run: () => { stage.zoomStep(1) } },
        { id: 'zoom-out', label: t('menu.zoomOut'), commandId: CAMERA_COMMANDS.zoomOut, run: () => { stage.zoomStep(-1) } },
        actualSize,
      ],
    }),
  ]
  return () => {
    for (const release of releases) release()
  }
}
