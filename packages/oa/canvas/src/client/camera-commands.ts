/**
 * The camera's keys (画布交互规格 6.1): ⇧⌘+ ⇧⌘− zoom one step around the middle, the keypad's + and − with ⇧⌘ too,
 * ⇧⌘0 back to 100%, ⇧⌘1 frames every card, ⇧⌘2 brings the focused card into view. A browser leaves ⇧⌘ keys to the
 * page, so the web build takes the same keys.
 * @module
 */
import type { ShortcutCommand, ShortcutCommandId } from '@deepseek-ai/dsh-client-shortcuts/client'
import { shiftPrimaryKey, type CommandDefaults } from '@openatelier/shell/client/command-keys'
import type { StageController } from './stage.ts'

/** Ids of the camera commands; menus show their live bindings. */
export const CAMERA_COMMANDS = {
  zoomIn: 'canvas.zoomIn' as ShortcutCommandId,
  zoomOut: 'canvas.zoomOut' as ShortcutCommandId,
  /** The keypad's + with ⇧⌘: one binding per command, so the keypad has commands of its own (画布交互规格 6.1). */
  zoomInKeypad: 'canvas.zoomInKeypad' as ShortcutCommandId,
  zoomOutKeypad: 'canvas.zoomOutKeypad' as ShortcutCommandId,
  actualSize: 'canvas.actualSize' as ShortcutCommandId,
  fitAll: 'canvas.fitAll' as ShortcutCommandId,
  revealFocused: 'canvas.revealFocused' as ShortcutCommandId,
} as const

/** The copy each command needs. */
export interface CameraCommandCopy {
  readonly zoomIn: () => string
  readonly zoomOut: () => string
  readonly zoomInKeypad: () => string
  readonly zoomOutKeypad: () => string
  readonly actualSize: () => string
  readonly fitAll: () => string
  readonly revealFocused: () => string
  /** Why the camera stays put while a card is maximized. */
  readonly maximized: () => string
  /** Why ⇧⌘2 does nothing without a focused card. */
  readonly noFocus: () => string
}


/**
 * The camera commands.
 * @param stage - the canvas view controller.
 * @param copy - labels and refusal reasons.
 * @returns the commands to register with the shortcut service.
 */
export function cameraCommands(stage: StageController, copy: CameraCommandCopy): ShortcutCommand[] {
  const command = (
    id: ShortcutCommandId, label: () => string, aliases: string[], defaults: CommandDefaults, act: () => void,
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
    command(CAMERA_COMMANDS.zoomIn, copy.zoomIn, ['zoom in'], shiftPrimaryKey('Equal'), () => { stage.camera.zoomStep(1) }),
    command(CAMERA_COMMANDS.zoomOut, copy.zoomOut, ['zoom out'], shiftPrimaryKey('Minus'), () => { stage.camera.zoomStep(-1) }),
    command(CAMERA_COMMANDS.zoomInKeypad, copy.zoomInKeypad, ['zoom in'], shiftPrimaryKey('NumpadAdd'), () => { stage.camera.zoomStep(1) }),
    command(CAMERA_COMMANDS.zoomOutKeypad, copy.zoomOutKeypad, ['zoom out'], shiftPrimaryKey('NumpadSubtract'), () => { stage.camera.zoomStep(-1) }),
    command(CAMERA_COMMANDS.actualSize, copy.actualSize, ['actual size', 'reset zoom'], shiftPrimaryKey('Digit0'), () => { stage.camera.actualSize() }),
    command(CAMERA_COMMANDS.fitAll, copy.fitAll, ['fit all', 'show all cards'], shiftPrimaryKey('Digit1'), () => { stage.camera.fitAll() }),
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
