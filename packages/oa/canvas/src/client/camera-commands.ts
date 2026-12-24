/**
 * The camera's keys (画布交互规格 6.1): ⇧⌘+ ⇧⌘− zoom one step around the middle, the keypad's + and − with ⇧⌘ too,
 * ⇧⌘0 back to 100%, ⇧⌘1 frames every card, ⇧⌘2 brings the focused card into view, ⇧⌘ and an arrow moves the canvas.
 * A browser leaves ⇧⌘ keys to the page, so the web build takes the same keys.
 * @module
 */
import type { ShortcutCommand, ShortcutCommandId } from '@deepseek-ai/dsh-client-shortcuts/client'
import { shiftPrimaryKey, type CommandDefaults } from '@openatelier/shell/client/command-keys'
import type { IconName } from '@openatelier/ui-brand/client/icons'
import type { KeyPanModel, PanDirection } from './key-pan.ts'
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
  panLeft: 'canvas.panLeft' as ShortcutCommandId,
  panRight: 'canvas.panRight' as ShortcutCommandId,
  panUp: 'canvas.panUp' as ShortcutCommandId,
  panDown: 'canvas.panDown' as ShortcutCommandId,
} as const

type CameraCommandName = keyof typeof CAMERA_COMMANDS

/** Each camera command's icon (S8), in the search panel's commands and in the zoom menu alike. */
export const CAMERA_COMMAND_ICONS = {
  zoomIn: 'oi/general/zoomIn',
  zoomOut: 'oi/general/zoomOut',
  zoomInKeypad: 'oi/general/zoomIn',
  zoomOutKeypad: 'oi/general/zoomOut',
  actualSize: 'general/refresh',
  fitAll: 'image/fitContent',
  revealFocused: 'general/locate',
  panLeft: 'arrow-left',
  panRight: 'arrow-right',
  panUp: 'arrow-up',
  panDown: 'arrow-down',
} as const satisfies Record<CameraCommandName, IconName>

/**
 * The icon a camera command registers with.
 * @param id - the command.
 * @returns the icon to spread into the command; none for an id that is not a camera command.
 */
function iconOf(id: ShortcutCommandId): { readonly icon?: IconName } {
  const name = (Object.keys(CAMERA_COMMANDS) as CameraCommandName[]).find(key => CAMERA_COMMANDS[key] === id)
  return name === undefined ? {} : { icon: CAMERA_COMMAND_ICONS[name] }
}

/** The arrow keys and the way each moves the canvas. */
const PAN_KEYS: readonly { readonly direction: PanDirection; readonly code: string }[] = [
  { direction: 'left', code: 'ArrowLeft' },
  { direction: 'right', code: 'ArrowRight' },
  { direction: 'up', code: 'ArrowUp' },
  { direction: 'down', code: 'ArrowDown' },
]

const PAN_COMMAND_OF: Readonly<Record<PanDirection, ShortcutCommandId>> = {
  left: CAMERA_COMMANDS.panLeft, right: CAMERA_COMMANDS.panRight, up: CAMERA_COMMANDS.panUp, down: CAMERA_COMMANDS.panDown,
}

/** The copy each command needs. */
export interface CameraCommandCopy {
  readonly zoomIn: () => string
  readonly zoomOut: () => string
  readonly zoomInKeypad: () => string
  readonly zoomOutKeypad: () => string
  readonly actualSize: () => string
  readonly fitAll: () => string
  readonly revealFocused: () => string
  /** 向左移动画布 and the others, by direction. */
  readonly pan: Readonly<Record<PanDirection, () => string>>
  /** Why the camera stays put while a card is maximized. */
  readonly maximized: () => string
  /** Why ⇧⌘2 does nothing without a focused card. */
  readonly noFocus: () => string
}


/**
 * ⇧⌘ and an arrow (⇧Ctrl elsewhere). Linux keeps Ctrl with the arrows for the desktop's own moves, so there the
 * command has no default and can be bound by hand.
 * @param code - the arrow's physical key.
 * @returns the defaults.
 */
function panKeys(code: string): CommandDefaults {
  const binding = { code, modifiers: ['primary', 'shift'] } as const
  return { 'desktop:macos': binding, 'desktop:windows': binding, 'web:macos': binding, 'web:windows': binding }
}

/**
 * The camera commands.
 * @param stage - the canvas view controller.
 * @param keyPan - the move of the canvas by the arrow keys.
 * @param copy - labels and refusal reasons.
 * @returns the commands to register with the shortcut service.
 */
export function cameraCommands(stage: StageController, keyPan: Pick<KeyPanModel, 'press'>, copy: CameraCommandCopy): ShortcutCommand[] {
  const command = (
    id: ShortcutCommandId, order: number, label: () => string, aliases: string[], defaults: CommandDefaults, act: () => void,
  ): ShortcutCommand => ({
    id, label, aliases, defaults, ...iconOf(id), place: { group: 'canvas', order },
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
    command(CAMERA_COMMANDS.zoomIn, 80, copy.zoomIn, ['zoom in'], shiftPrimaryKey('Equal'), () => { stage.camera.zoomStep(1) }),
    command(CAMERA_COMMANDS.zoomOut, 81, copy.zoomOut, ['zoom out'], shiftPrimaryKey('Minus'), () => { stage.camera.zoomStep(-1) }),
    command(CAMERA_COMMANDS.zoomInKeypad, 82, copy.zoomInKeypad, ['zoom in'], shiftPrimaryKey('NumpadAdd'), () => { stage.camera.zoomStep(1) }),
    command(CAMERA_COMMANDS.zoomOutKeypad, 83, copy.zoomOutKeypad, ['zoom out'], shiftPrimaryKey('NumpadSubtract'), () => { stage.camera.zoomStep(-1) }),
    command(CAMERA_COMMANDS.actualSize, 90, copy.actualSize, ['actual size', 'reset zoom'], shiftPrimaryKey('Digit0'), () => { stage.camera.actualSize() }),
    command(CAMERA_COMMANDS.fitAll, 100, copy.fitAll, ['fit all', 'show all cards'], shiftPrimaryKey('Digit1'), () => { stage.camera.fitAll() }),
    ...PAN_KEYS.map(({ direction, code }, index): ShortcutCommand => ({
      ...command(PAN_COMMAND_OF[direction], 110 + index, copy.pan[direction], ['move canvas', 'pan'], panKeys(code), () => { keyPan.press(direction) }),
      // While typing, ⇧⌘ and an arrow selects to the line's or the text's end; the tab keeps it (画布交互规格 5、6.1).
      regions: ['page'],
    })),
    {
      id: CAMERA_COMMANDS.revealFocused,
      label: copy.revealFocused,
      icon: CAMERA_COMMAND_ICONS.revealFocused,
      aliases: ['reveal card', 'center card'],
      place: { group: 'card', order: 10 },
      defaults: shiftPrimaryKey('Digit2'),
      regions: ['page', 'editable', 'terminal'],
      modals: [],
      resolve: () => {
        const cardId = stage.model.focused.getSnapshot()?.cardId
        if (cardId === undefined) return { status: 'blocked', reason: copy.noFocus() }
        return { status: 'handled', run: () => { stage.aimAtCard(cardId) } }
      },
    },
  ]
}
