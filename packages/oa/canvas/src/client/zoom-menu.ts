/**
 * The zoom chip's menu (S11 1.6, S14 三): the zoom bar, then fit all, aim at the focused card and 100%, each with its
 * live key, then taking stacked cards apart (S10 三), then the canvas modes.
 * @module
 */
import type { MenuAction, ContextMenus } from '@deepseek-ai/dsh-client-ui-context-menu/client'
import type { ShortcutCommand } from '@deepseek-ai/dsh-client-shortcuts/client'
import type { Translate } from '@deepseek-ai/dsh-client-ui-slots/client'
import { namedMenuIcon } from '@openatelier/ui-brand/client/icons'
import { CANVAS_MODE_COMMAND } from '../canvases-contract.ts'
import type { CanvasMode } from '../extent.ts'
import type { CanvasId } from '../types.ts'
import { CAMERA_COMMAND_ICONS, CAMERA_COMMANDS } from './camera-commands.ts'
import { CANVAS_MODES, MODE_ICONS, MODE_NAMES, MODE_REACHES, type CanvasModes } from './canvas-modes.ts'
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

/** What the zoom menu reads of the canvas modes, and switches. */
export type ZoomMenuModes = Pick<CanvasModes, 'mode' | 'setMode'>

/**
 * Register the zoom menu (S11 1.6, S14 图 07): under the zoom bar its content row draws, framing all cards, aiming at
 * the focused card and back to 100%, each with its icon and live key, then taking stacked cards apart (S10 三), then
 * the canvas modes with the current one checked. Only the unlimited canvas zooms: on the others framing all and 100% are
 * greyed with why, and on one screen aiming is too, every card being in sight.
 * @param menus - the context menu service.
 * @param stage - the window's stage: its camera and the focused card.
 * @param modes - the canvas shown's mode, and switching it.
 * @param t - the canvas's copy.
 * @returns the disposer.
 */
export function registerZoomMenu(
  menus: ContextMenus, stage: StageController, modes: ZoomMenuModes, t: Translate<CanvasLocaleKey>,
): () => void {
  return menus.register({
    id: 'openatelier.canvas.zoom',
    target: CANVAS_ZOOM_MENU_TARGET,
    order: ZOOM_MENU_ORDER,
    minWidth: ZOOM_MENU_WIDTH_PX,
    observe: () => [stage.model.focused, stage.model.stackedCount, stage.model.maximized, modes.mode],
    resolve: () => {
      const mode = modes.mode.getSnapshot()
      const noZoom = mode === 'free' ? {} : { disabled: true, disabledReason: t('mode.onlyFreeZooms') }
      return [
        {
          id: 'fit-all',
          label: t('menu.fitAll'),
          commandId: CAMERA_COMMANDS.fitAll,
          icon: namedMenuIcon(CAMERA_COMMAND_ICONS.fitAll),
          afterContent: true,
          run: () => { stage.camera.fitAll() },
          ...noZoom,
        },
        revealFocusedItem(stage, mode, t),
        {
          id: 'actual-size',
          label: t('menu.actualSize'),
          commandId: CAMERA_COMMANDS.actualSize,
          icon: namedMenuIcon(CAMERA_COMMAND_ICONS.actualSize),
          afterContent: true,
          run: () => { stage.camera.actualSize() },
          ...noZoom,
        },
        { ...unstackItem(stage, t('stack.unstack')), afterContent: true, separatorBefore: true },
        ...CANVAS_MODES.map(each => modeItem(each, mode, modes, t)),
      ]
    },
  })
}

function revealFocusedItem(stage: StageController, mode: CanvasMode, t: Translate<CanvasLocaleKey>): MenuAction {
  const focused = stage.model.focused.getSnapshot()
  const item = {
    id: 'reveal-focused',
    label: t('menu.revealFocused'),
    commandId: CAMERA_COMMANDS.revealFocused,
    icon: namedMenuIcon(CAMERA_COMMAND_ICONS.revealFocused),
    afterContent: true,
  } as const
  if (mode === 'fixed') return { ...item, disabled: true, disabledReason: t('mode.allInSight') }
  if (focused === undefined) return { ...item, disabled: true, disabledReason: t('command.noFocus') }
  return { ...item, run: () => { stage.revealCard(focused.cardId) } }
}

/** A mode in the menu's 「画布模式」 group: the current one checked, the bounded ones saying how far they reach. */
function modeItem(mode: CanvasMode, current: CanvasMode, modes: ZoomMenuModes, t: Translate<CanvasLocaleKey>): MenuAction {
  const isFirst = mode === CANVAS_MODES[0]
  const isCurrent = mode === current
  const reach = mode === 'free' || isCurrent ? {} : { note: t(MODE_REACHES[mode]) }
  return {
    id: `mode-${mode}`,
    label: t(MODE_NAMES[mode]),
    icon: namedMenuIcon(MODE_ICONS[mode]),
    checked: isCurrent,
    afterContent: true,
    ...reach,
    ...isFirst ? { separatorBefore: true, headingBefore: { label: t('mode.heading') } } : {},
    failureLabel: t('mode.failed'),
    // The menu says it failed; the console keeps why.
    run: () => modes.setMode(mode).catch((error: unknown) => {
      console.error('canvas: switching the canvas mode failed', error)
      throw error
    }),
  }
}

/** Where the zoom chip is drawn: on a bar, or folded into its 「⋯」 when the bar is short. */
const ZOOM_CHIP_SELECTOR = '[data-oa-zoom-chip]'

/**
 * 「换画布模式…」 (S14 三): no key of its own. Bound to a key it opens the zoom menu from the chip, its modes being
 * there; the search panel asks which mode instead.
 * @param copy - its name, and why it does nothing while the chip is off the bars.
 * @param openZoomMenu - open the zoom menu from the chip.
 * @returns the command.
 */
export function chooseModeCommand(
  copy: { readonly label: () => string; readonly noChip: () => string }, openZoomMenu: (chip: HTMLElement) => void,
): ShortcutCommand {
  return {
    id: CANVAS_MODE_COMMAND,
    label: copy.label,
    // S12 图 06 draws 「换画布模式…」 with the grow-right mode's icon, whichever mode the canvas is in.
    icon: MODE_ICONS.right,
    aliases: ['canvas mode', 'switch canvas mode'],
    defaults: {},
    regions: ['page', 'editable', 'terminal'],
    modals: [],
    resolve: () => {
      const chip = document.querySelector<HTMLElement>(ZOOM_CHIP_SELECTOR)
      if (chip === null) return { status: 'blocked', reason: copy.noChip() }
      return { status: 'handled', run: () => { openZoomMenu(chip) } }
    },
  }
}
