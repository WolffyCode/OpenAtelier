/**
 * The camera's keys (spec 1-06, 2-06, 「快捷键」): ⌘= ⌘− zoom one 10% step around the middle, ⌘0 back to 100%,
 * ⇧⌘1 frames every card, ⇧⌘2 brings the focused card into view. A browser keeps ⌘= ⌘− ⌘0 for its own page zoom, so the
 * web build takes them with ⌥ added, as DSH's web build does for its keys.
 * @module
 */
import type { ShortcutCommand, ShortcutCommandId } from '@deepseek-ai/dsh-client-shortcuts/client'
import { shiftPrimaryKey, type CommandDefaults } from '@openatelier/shell/client/command-keys'
import type { IconName } from '@openatelier/ui-brand/client/icons'
import type { StageController } from './stage.ts'

/** Ids of the camera commands; menus show their live bindings. */
export const CAMERA_COMMANDS = {
  zoomIn: 'canvas.zoomIn' as ShortcutCommandId,
  zoomOut: 'canvas.zoomOut' as ShortcutCommandId,
  actualSize: 'canvas.actualSize' as ShortcutCommandId,
  fitAll: 'canvas.fitAll' as ShortcutCommandId,
  revealFocused: 'canvas.revealFocused' as ShortcutCommandId,
} as const

type CameraCommandName = keyof typeof CAMERA_COMMANDS

/** Each camera command's icon (S8), in the search panel's commands and in the zoom menu alike. */
export const CAMERA_COMMAND_ICONS = {
  zoomIn: 'oi/general/zoomIn',
  zoomOut: 'oi/general/zoomOut',
  actualSize: 'general/refresh',
  fitAll: 'image/fitContent',
  revealFocused: 'general/locate',
} as const satisfies Partial<Record<CameraCommandName, IconName>>

/**
 * The icon a camera command registers with, if it has one.
 * @param id - the command.
 * @returns the icon to spread into the command.
 */
function iconOf(id: ShortcutCommandId): { readonly icon?: IconName } {
  const name = (Object.keys(CAMERA_COMMANDS) as CameraCommandName[]).find(key => CAMERA_COMMANDS[key] === id)
  const icons: Partial<Record<CameraCommandName, IconName>> = CAMERA_COMMAND_ICONS
  const icon = name === undefined ? undefined : icons[name]
  return icon === undefined ? {} : { icon }
}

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


/**
 * The five camera commands.
 * @param stage - the canvas view controller.
 * @param copy - labels and refusal reasons.
 * @returns the commands to register with the shortcut service.
 */
export function cameraCommands(stage: StageController, copy: CameraCommandCopy): ShortcutCommand[] {
  const command = (
    id: ShortcutCommandId, label: () => string, aliases: string[], defaults: CommandDefaults, act: () => void,
  ): ShortcutCommand => ({
    id, label, aliases, defaults, ...iconOf(id),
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
    command(CAMERA_COMMANDS.actualSize, copy.actualSize, ['actual size', 'reset zoom'], shiftPrimaryKey('Digit0'), () => { stage.camera.actualSize() }),
    command(CAMERA_COMMANDS.fitAll, copy.fitAll, ['fit all', 'show all cards'], shiftPrimaryKey('Digit1'), () => { stage.camera.fitAll() }),
    {
      id: CAMERA_COMMANDS.revealFocused,
      label: copy.revealFocused,
      icon: CAMERA_COMMAND_ICONS.revealFocused,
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
