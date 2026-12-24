/**
 * The combinations the system and every text field use, with the name of what each does. The page keeps them from every
 * command: on the desktop a command's combination goes before the editing key it takes the place of.
 * @module
 */
import type { ShortcutPlatform } from '@deepseek-ai/dsh-client-shortcuts/client'
import type { KeyPress } from './key-press.ts'

/** What a reserved combination does. */
export type ReservedUse = 'copy' | 'paste' | 'cut' | 'undo' | 'redo' | 'selectAll' | 'quit' | 'hide' | 'minimize'

const MAC_KEYS: Readonly<Record<string, ReservedUse>> = {
  'meta+KeyC': 'copy', 'meta+KeyV': 'paste', 'meta+KeyX': 'cut', 'meta+KeyZ': 'undo', 'shift+meta+KeyZ': 'redo',
  'meta+KeyA': 'selectAll', 'meta+KeyQ': 'quit', 'meta+KeyH': 'hide', 'meta+KeyM': 'minimize',
}
const OTHER_KEYS: Readonly<Record<string, ReservedUse>> = {
  'control+KeyC': 'copy', 'control+KeyV': 'paste', 'control+KeyX': 'cut', 'control+KeyZ': 'undo',
  'control+shift+KeyZ': 'redo', 'control+KeyY': 'redo', 'control+KeyA': 'selectAll', 'alt+F4': 'quit',
}

/**
 * What a combination does already.
 * @param press - the combination.
 * @param platform - the device.
 * @returns its use; undefined when it is free.
 */
export function reservedUse(press: Pick<KeyPress, 'code' | 'modifiers'>, platform: ShortcutPlatform): ReservedUse | undefined {
  const keys = platform === 'macos' ? MAC_KEYS : OTHER_KEYS
  return keys[[...press.modifiers, press.code].join('+')]
}
