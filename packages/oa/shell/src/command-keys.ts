/**
 * How OpenAtelier builds its default keys (spec 画布交互 §6), the one place a key is made: ⌘ + a key stays for tabs
 * and components and gets ⌥ added on the web, where a browser keeps many ⌘ keys for itself; ⇧⌘ + a key is the
 * shell's, the canvas's and the search's, and a browser leaves it to the page. It lives in the shell, the plugin every
 * other OpenAtelier plugin already sits on.
 * @module @openatelier/shell/client/command-keys
 */
import type { ShortcutCommand } from '@deepseek-ai/dsh-client-shortcuts/client'

/** The default keys of one command, per runtime and platform. */
export type CommandDefaults = ShortcutCommand['defaults']

/**
 * A key with ⌘ (Ctrl elsewhere) on the desktop, and with ⌥ added on the web.
 * @param code - the physical key.
 * @returns the defaults.
 */
export function primaryKey(code: string): CommandDefaults {
  const desktop = { code, modifiers: ['primary'] } as const
  const web = { code, modifiers: ['primary', 'alt'] } as const
  return { 'desktop:macos': desktop, 'desktop:windows': desktop, 'desktop:linux': desktop, 'web:macos': web, 'web:windows': web }
}

/**
 * A key with ⇧⌘ (⇧Ctrl elsewhere), the same everywhere.
 * @param code - the physical key.
 * @returns the defaults.
 */
export function shiftPrimaryKey(code: string): CommandDefaults {
  const binding = { code, modifiers: ['primary', 'shift'] } as const
  return {
    'desktop:macos': binding, 'desktop:windows': binding, 'desktop:linux': binding, 'web:macos': binding, 'web:windows': binding,
  }
}

/**
 * A key with ⌥⌘ (⌥Ctrl on Windows), the same on the desktop and the web: for a tab's own commands beside its ⌘ keys.
 * Linux has none, as the registry keeps several of its Ctrl keys from every command.
 * @param code - the physical key.
 * @param isShifted - whether ⇧ is held too.
 * @returns the defaults.
 */
export function altPrimaryKey(code: string, isShifted = false): CommandDefaults {
  const plain = { code, modifiers: ['primary', 'alt'] } as const
  const shifted = { code, modifiers: ['primary', 'alt', 'shift'] } as const
  const binding = isShifted ? shifted : plain
  return { 'desktop:macos': binding, 'desktop:windows': binding, 'web:macos': binding, 'web:windows': binding }
}

/**
 * A key with ⇧⌘ (⇧Ctrl elsewhere) that the browser keeps for itself, so the web adds ⌥ to it: Chrome does not let a page
 * have ⇧⌘W (close the window) or ⇧⌘T (reopen a tab) (画布交互规格 6.2).
 * @param code - the physical key.
 * @returns the defaults.
 */
export function browserReservedShiftPrimaryKey(code: string): CommandDefaults {
  const desktop = { code, modifiers: ['primary', 'shift'] } as const
  const web = { code, modifiers: ['primary', 'shift', 'alt'] } as const
  return { 'desktop:macos': desktop, 'desktop:windows': desktop, 'desktop:linux': desktop, 'web:macos': web, 'web:windows': web }
}
