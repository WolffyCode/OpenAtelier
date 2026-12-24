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
import type { IconName } from '@openatelier/ui-brand/client/icons'

/** Each canvas list command's icon (S12 图 06), in the search panel's commands and in the canvas menu alike. */
export const CANVAS_LIST_COMMAND_ICONS = {
  openSwitcher: 'canvas-default',
  createDefault: 'general/add',
  askRemove: 'general/delete',
  openCreating: 'general/add',
  openRenaming: 'general/edit',
} as const satisfies Record<keyof typeof CANVAS_LIST_COMMANDS, IconName>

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
  readonly openRenaming: () => string
}

/** What the commands use of the canvas list: the canvas shown, and the things the commands do. */
export type CanvasListCommandTarget = Pick<
  CanvasesService, 'current' | 'openSwitcher' | 'createDefault' | 'askRemove' | 'openCreating' | 'openRenaming'
>

/**
 * The canvas list commands.
 * @param canvases - the canvas list of this window.
 * @param copy - labels.
 * @returns the commands to register with the shortcut service.
 */
export function canvasListCommands(canvases: CanvasListCommandTarget, copy: CanvasListCommandCopy): ShortcutCommand[] {
  const command = (
    id: ShortcutCommandId, order: number, icon: IconName, label: () => string, aliases: string[], defaults: CommandDefaults,
    act: () => void,
  ): ShortcutCommand => ({
    id, icon, label, aliases, defaults, place: { group: 'canvas', order },
    // Global keys (§6 principle): they work while typing in a card too, unless the tab takes the same key itself.
    regions: ['page', 'editable', 'terminal'],
    modals: [],
    resolve: () => ({ status: 'handled', run: act }),
  })
  return [
    command(
      CANVAS_LIST_COMMANDS.openSwitcher, 50, CANVAS_LIST_COMMAND_ICONS.openSwitcher, copy.openSwitcher,
      ['switch canvas'], shiftPrimaryKey('KeyJ'),
      () => { canvases.openSwitcher() },
    ),
    command(
      CANVAS_LIST_COMMANDS.createDefault, 60, CANVAS_LIST_COMMAND_ICONS.createDefault, copy.createDefault,
      ['new canvas', 'create canvas'], shiftPrimaryKey('KeyE'),
      () => {
        canvases.createDefault().catch((error: unknown) => { console.error('canvas: making a canvas failed', error) })
      },
    ),
    command(
      CANVAS_LIST_COMMANDS.askRemove, 70, CANVAS_LIST_COMMAND_ICONS.askRemove, copy.askRemove,
      ['delete canvas', 'remove canvas'], ASK_REMOVE_KEYS,
      () => { canvases.askRemove(canvases.current.getSnapshot()) },
    ),
    // Named and colored first, from the search panel's commands (S13 四.2); ⇧⌘E is the key that asks nothing.
    command(
      CANVAS_LIST_COMMANDS.openCreating, 61, CANVAS_LIST_COMMAND_ICONS.openCreating, copy.openCreating,
      ['new canvas', 'name canvas'], {},
      () => { canvases.openCreating() },
    ),
    command(
      CANVAS_LIST_COMMANDS.openRenaming, 62, CANVAS_LIST_COMMAND_ICONS.openRenaming, copy.openRenaming,
      ['rename canvas', 'recolor canvas'], {},
      () => { canvases.openRenaming(canvases.current.getSnapshot()) },
    ),
  ]
}
