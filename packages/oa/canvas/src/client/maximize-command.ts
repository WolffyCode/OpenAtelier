/**
 * ⇧⌘↩ maximizes the focused card and restores the maximized one (spec 4-11, 「快捷键」).
 * @module
 */
import type { ShortcutCommand, ShortcutCommandId } from '@deepseek-ai/dsh-client-shortcuts/client'
import type { StageController } from './stage.ts'

/** The command id; the card menu shows its live binding next to "Maximize". */
export const MAXIMIZE_COMMAND = 'canvas.maximize' as ShortcutCommandId

const SHIFT_PRIMARY_ENTER = { code: 'Enter', modifiers: ['primary', 'shift'] } as const

/**
 * The maximize command.
 * @param stage - the canvas view controller.
 * @param label - the command's copy.
 * @param noFocus - why nothing happens without a focused card.
 * @returns the command to register with the shortcut service.
 */
export function maximizeCommand(stage: StageController, label: () => string, noFocus: () => string): ShortcutCommand {
  return {
    id: MAXIMIZE_COMMAND,
    label,
    aliases: ['maximize card', 'restore card', 'fullscreen card'],
    // DSH reserves Enter without ⌥ on Linux for typing, so there the command has no default and can be bound by hand.
    defaults: {
      'desktop:macos': SHIFT_PRIMARY_ENTER,
      'desktop:windows': SHIFT_PRIMARY_ENTER,
      'web:macos': SHIFT_PRIMARY_ENTER,
      'web:windows': SHIFT_PRIMARY_ENTER,
    },
    regions: ['page', 'editable', 'terminal'],
    modals: [],
    resolve: () => {
      // The maximized card is the focused one; without either there is no card in sight to act on.
      const cardId = stage.model.maximized.getSnapshot() ?? stage.model.focused.getSnapshot()?.cardId
      if (cardId === undefined) return { status: 'blocked', reason: noFocus() }
      return { status: 'handled', run: () => { stage.toggleMaximize(cardId) } }
    },
  }
}
