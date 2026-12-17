/**
 * The canvas list's keys (spec 画布交互 §6.1, S13): ⇧⌘J opens the canvas menu to switch, and walks it on each press;
 * ⇧⌘E makes a new canvas named "Canvas n" in the next unused color and shows it, without asking anything; ⇧⌘⌫ asks
 * before deleting the canvas shown; 「新建画布…」, without a key, opens the naming card. The keys only change the canvas
 * list's state; the menu and the question draw it.
 * @module
 */
import type { ShortcutCommand, ShortcutCommandId } from '@deepseek-ai/dsh-client-shortcuts/client'
import { CANVAS_LIST_COMMANDS, type CanvasesService } from '../canvases-contract.ts'
import { shiftPrimaryKey, type CommandDefaults } from '@openatelier/shell/client/command-keys'

/**
 * ⇧⌘⌫. DSH keeps ⌫ with fewer than three modifiers from the web and from Linux, so the web takes ⌥⇧⌘⌫ and Linux has
 * no default key; the command is still in the command list there.
 */
const ASK_REMOVE_KEYS: CommandDefaults = {
  'desktop:macos': { code: 'Backspace', modifiers: ['primary', 'shift'] },
  'desktop:windows': { code: 'Backspace', modifiers: ['primary', 'shift'] },
  'web:macos': { code: 'Backspace', modifiers: ['primary', 'shift', 'alt'] },
  'web:windows': { code: 'Backspace', modifiers: ['primary', 'shift', 'alt'] },
}

/** The copy the commands need. */
export interface CanvasListCommandCopy {
  readonly openSwitcher: () => string
  readonly createDefault: () => string
  readonly askRemove: () => string
  readonly openCreating: () => string
}

/** What the commands use of the canvas list: the canvas shown, and the things the commands do. */
export type CanvasListCommandTarget = Pick<CanvasesService, 'current' | 'openSwitcher' | 'createDefault' | 'askRemove' | 'openCreating'>

/**
 * The canvas list commands.
 * @param canvases - the canvas list of this window.
 * @param copy - labels.
 * @returns the commands to register with the shortcut service.
 */
export function canvasListCommands(canvases: CanvasListCommandTarget, copy: CanvasListCommandCopy): ShortcutCommand[] {
  const command = (
    id: ShortcutCommandId, label: () => string, aliases: string[], defaults: CommandDefaults, act: () => void,
  ): ShortcutCommand => ({
    id, label, aliases, defaults,
    // Global keys (§6 principle): they work while typing in a card too, unless the tab takes the same key itself.
    regions: ['page', 'editable', 'terminal'],
    modals: [],
    resolve: () => ({ status: 'handled', run: act }),
  })
  return [
    command(CANVAS_LIST_COMMANDS.openSwitcher, copy.openSwitcher, ['switch canvas'], shiftPrimaryKey('KeyJ'), () => {
      canvases.openSwitcher()
    }),
    command(CANVAS_LIST_COMMANDS.createDefault, copy.createDefault, ['new canvas', 'create canvas'], shiftPrimaryKey('KeyE'), () => {
      canvases.createDefault().catch((error: unknown) => { console.error('canvas: making a canvas failed', error) })
    }),
    command(CANVAS_LIST_COMMANDS.askRemove, copy.askRemove, ['delete canvas', 'remove canvas'], ASK_REMOVE_KEYS, () => {
      canvases.askRemove(canvases.current.getSnapshot())
    }),
    // Named and colored first, from the search panel's commands (S13 四.2); ⇧⌘E is the key that asks nothing.
    command(CANVAS_LIST_COMMANDS.openCreating, copy.openCreating, ['new canvas', 'name canvas'], {}, () => {
      canvases.openCreating()
    }),
  ]
}
