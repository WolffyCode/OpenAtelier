/**
 * The canvas's own menu items (0310 §6.2, spec 2-14): on the empty canvas "New card", "Fit all cards" and "Zoom to
 * 100%"; on a card header maximizing, tab creation and closing. The zoom chip's menu is in `zoom-menu.ts`. Component plugins
 * add their own items to the same targets (the chat component adds "New conversation" to `canvas`).
 * @module
 */
import type { ContextMenus } from '@deepseek-ai/dsh-client-ui-context-menu/client'
import type { Translate } from '@deepseek-ai/dsh-client-ui-slots/client'
import { CANVAS_CARD_MENU_TARGET, CANVAS_MENU_TARGET } from '../contract.ts'
import type { CameraController } from './camera-controller.ts'
import type { CanvasLocaleKey } from './locales.ts'
import { MAXIMIZE_COMMAND } from './maximize-command.ts'
import type { StageController } from './stage.ts'
import { actualSizeItem, fitAllItem } from './zoom-menu.ts'

/** The card menu opens with Maximize (spec 4-12), below the chat card's workspace line (order 0). */
const MAXIMIZE_ORDER = 5
const NEW_CARD_ORDER = 10
const VIEW_ORDER = 80
const CLOSE_ORDER = 90

/**
 * Register the canvas's menu items.
 * @param menus - the context menu service.
 * @param stage - the canvas view controller.
 * @param camera - the window's camera.
 * @param t - the canvas's copy.
 * @returns the disposer.
 */
export function registerCanvasMenus(
  menus: ContextMenus, stage: StageController, camera: CameraController, t: Translate<CanvasLocaleKey>,
): () => void {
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
      resolve: () => [{ ...fitAllItem(camera, t), separatorBefore: true }, actualSizeItem(camera, t)],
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
  ]
  return () => {
    for (const release of releases) release()
  }
}
