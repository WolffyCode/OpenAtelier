/**
 * The camera's keys (spec 1-06, 2-06, 「快捷键」): ⌘= ⌘− zoom one 10% step around the middle, ⌘0 back to 100%,
 * ⇧⌘1 frames every card, ⇧⌘2 brings the focused card into view. A browser keeps ⌘= ⌘− ⌘0 for its own page zoom, so the
 * web build takes them with ⌥ added, as DSH's web build does for its keys.
 * @module
 */
import type { ShortcutCommand, ShortcutCommandId } from '@deepseek-ai/dsh-client-shortcuts/client'
import type { StageController } from './stage.ts'

/** Ids of the camera commands; menus show their live bindings. */
export const CAMERA_COMMANDS = {
  zoomIn: 'canvas.zoomIn' as ShortcutCommandId,
  zoomOut: 'canvas.zoomOut' as ShortcutCommandId,
  actualSize: 'canvas.actualSize' as ShortcutCommandId,
  fitAll: 'canvas.fitAll' as ShortcutCommandId,
  revealFocused: 'canvas.revealFocused' as ShortcutCommandId,
} as const

/** The copy each command needs. */
export interface CameraCommandCopy {
  readonly zoomIn: () => string
  readonly zoomOut: () => string
  readonly actualSize: () => string
  readonly fitAll: () => string
  readonly revealFocused: () => string
  /** Why the camera stays put while a card is maximized. */
  readonly maximized: () => string
  /** Why ⇧⌘2 does nothing without a focused card. */
  readonly noFocus: () => string
}

type Defaults = ShortcutCommand['defaults']

/** A key with ⌘ (Ctrl elsewhere) on the desktop, and with ⌥ added on the web. */
function primaryKey(code: string): Defaults {
  const desktop = { code, modifiers: ['primary'] } as const
  const web = { code, modifiers: ['primary', 'alt'] } as const
  return { 'desktop:macos': desktop, 'desktop:windows': desktop, 'desktop:linux': desktop, 'web:macos': web, 'web:windows': web }
}

/** A key with ⇧⌘ (⇧Ctrl elsewhere), which a browser leaves alone. */
function shiftPrimaryKey(code: string): Defaults {
  const binding = { code, modifiers: ['primary', 'shift'] } as const
  return {
    'desktop:macos': binding, 'desktop:windows': binding, 'desktop:linux': binding, 'web:macos': binding, 'web:windows': binding,
  }
}

/**
 * The five camera commands.
 * @param stage - the canvas view controller.
 * @param copy - labels and refusal reasons.
 * @returns the commands to register with the shortcut service.
 */
export function cameraCommands(stage: StageController, copy: CameraCommandCopy): ShortcutCommand[] {
  const command = (
    id: ShortcutCommandId, label: () => string, aliases: string[], defaults: Defaults, act: () => void,
  ): ShortcutCommand => ({
    id, label, aliases, defaults,
    // Zooming is wanted while typing in a card or a terminal too, as DSH's font-size keys were.
    regions: ['page', 'editable', 'terminal'],
    modals: [],
    resolve: () => {
      // A maximized card covers the canvas; the camera under it stays put (spec 4-11).
      if (stage.isMaximized()) return { status: 'blocked', reason: copy.maximized() }
      return { status: 'handled', run: act }
    },
  })
  return [
    command(CAMERA_COMMANDS.zoomIn, copy.zoomIn, ['zoom in'], primaryKey('Equal'), () => { stage.zoomStep(1) }),
    command(CAMERA_COMMANDS.zoomOut, copy.zoomOut, ['zoom out'], primaryKey('Minus'), () => { stage.zoomStep(-1) }),
    command(CAMERA_COMMANDS.actualSize, copy.actualSize, ['actual size', 'reset zoom'], primaryKey('Digit0'), () => { stage.actualSize() }),
    command(CAMERA_COMMANDS.fitAll, copy.fitAll, ['fit all', 'show all cards'], shiftPrimaryKey('Digit1'), () => { stage.fitAll() }),
    {
      id: CAMERA_COMMANDS.revealFocused,
      label: copy.revealFocused,
      aliases: ['reveal card', 'center card'],
      defaults: shiftPrimaryKey('Digit2'),
      regions: ['page', 'editable', 'terminal'],
      modals: [],
      resolve: () => {
        const cardId = stage.model.focused.getSnapshot()?.cardId
        if (cardId === undefined) return { status: 'blocked', reason: copy.noFocus() }
        return { status: 'handled', run: () => { stage.revealCard(cardId) } }
      },
    },
  ]
}
