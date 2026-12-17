/**
 * ⇧⌘W closes the focused card (卡片实现规格 5.2, 13). It holds the key and goes the way the header's close button goes;
 * asking first when something is unfinished comes with K8.
 * @module
 */
import type { ShortcutCommand, ShortcutCommandId } from '@deepseek-ai/dsh-client-shortcuts/client'
import type { StageController } from './stage.ts'

/** The command id; the close button's tip and the card menu show its live binding. */
export const CLOSE_CARD_COMMAND = 'canvas.closeCard' as ShortcutCommandId

const SHIFT_PRIMARY_W = { code: 'KeyW', modifiers: ['primary', 'shift'] } as const

/**
 * The close-card command.
 * @param stage - the canvas view controller.
 * @param label - the command's copy.
 * @param noFocus - why nothing happens without a focused card.
 * @returns the command to register with the shortcut service.
 */
export function closeCardCommand(stage: StageController, label: () => string, noFocus: () => string): ShortcutCommand {
  return {
    id: CLOSE_CARD_COMMAND,
    label,
    aliases: ['close card'],
    // A browser on Linux lets a page have only a few keys, and ⇧Ctrl+W is not one; there it can be bound by hand.
    defaults: {
      'desktop:macos': SHIFT_PRIMARY_W,
      'desktop:windows': SHIFT_PRIMARY_W,
      'desktop:linux': SHIFT_PRIMARY_W,
      'web:macos': SHIFT_PRIMARY_W,
      'web:windows': SHIFT_PRIMARY_W,
    },
    regions: ['page', 'editable', 'terminal'],
    modals: [],
    resolve: () => {
      // The maximized card is the focused one; without either there is no card to close.
      const cardId = stage.model.maximized.getSnapshot() ?? stage.model.focused.getSnapshot()?.cardId
      if (cardId === undefined) return { status: 'blocked', reason: noFocus() }
      return { status: 'handled', run: () => { stage.closeCard(cardId) } }
    },
  }
}
