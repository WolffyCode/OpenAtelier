/**
 * ⇧⌘↩ maximizes the focused card and restores the maximized one (卡片实现规格 5.2, 7, 13; owner 2026-12-18).
 * @module
 */
import type { ShortcutCommand, ShortcutCommandId } from '@deepseek-ai/dsh-client-shortcuts/client'
import type { IconName } from '@openatelier/ui-brand/client/icons'
import type { CardId } from '../types.ts'
import type { CanvasModel } from './canvas-model.ts'

/** The command id; the card menu shows its live binding next to "Maximize". */
export const MAXIMIZE_COMMAND = 'canvas.maximize' as ShortcutCommandId
/** The command's icon (S8), in the search panel's commands and on a card's menu. */
export const MAXIMIZE_ICON: IconName = 'max-arrows'

const SHIFT_PRIMARY_ENTER = { code: 'Enter', modifiers: ['primary', 'shift'] } as const

/** What the command reads and does: which card is in sight, and maximizing or restoring it. The stage controller is one. */
export interface MaximizeStage {
  readonly model: Pick<CanvasModel, 'maximized' | 'focused'>
  toggleMaximize(cardId: CardId): void
}

/**
 * The maximize command.
 * @param stage - the canvas view controller.
 * @param label - the command's copy.
 * @param noFocus - why nothing happens without a focused card.
 * @returns the command to register with the shortcut service.
 */
export function maximizeCommand(stage: MaximizeStage, label: () => string, noFocus: () => string): ShortcutCommand {
  return {
    id: MAXIMIZE_COMMAND,
    label,
    icon: MAXIMIZE_ICON,
    aliases: ['maximize card', 'restore card', 'fullscreen card'],
    place: { group: 'card', order: 20 },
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
