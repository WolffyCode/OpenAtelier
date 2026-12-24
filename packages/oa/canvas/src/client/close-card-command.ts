/**
 * ⇧⌘W closes the focused card (卡片实现规格 5.2, 13): it goes the way the header's close button goes, asking first when
 * something is unfinished (8.1). A maximized card is the whole window and is not closed while it is (7).
 * @module
 */
import type { ShortcutCommand, ShortcutCommandId } from '@deepseek-ai/dsh-client-shortcuts/client'
import { browserReservedShiftPrimaryKey } from '@openatelier/shell/client/command-keys'
import type { IconName } from '@openatelier/ui-brand/client/icons'
import type { CardId } from '../types.ts'
import type { CanvasModel } from './canvas-model.ts'

/** The command id; the close button's tip and the card menu show its live binding. */
export const CLOSE_CARD_COMMAND = 'canvas.closeCard' as ShortcutCommandId
/** The command's icon (S8), in the search panel's commands and on a card's menu. */
export const CLOSE_CARD_ICON: IconName = 'general/close'

/** What the command reads and does: which card is in sight, and closing it. The stage controller is one. */
export interface CloseCardStage {
  readonly model: Pick<CanvasModel, 'maximized' | 'focused'>
  closeCard(cardId: CardId): void
}

/** What the command says: its name, and why nothing happens. */
export interface CloseCardCopy {
  readonly label: () => string
  /** Without a focused card there is none to close. */
  readonly noFocus: () => string
  /** A maximized card is not closed until it is restored (卡片实现规格 7, owner 2026-12-19). */
  readonly whileMaximized: () => string
}

/**
 * The close-card command.
 * @param stage - the canvas view controller.
 * @param copy - the command's name and its reasons.
 * @returns the command to register with the shortcut service.
 */
export function closeCardCommand(stage: CloseCardStage, copy: CloseCardCopy): ShortcutCommand {
  return {
    id: CLOSE_CARD_COMMAND,
    label: copy.label,
    icon: CLOSE_CARD_ICON,
    aliases: ['close card'],
    place: { group: 'card', order: 30 },
    // The browser keeps ⇧⌘W for closing the window, so the web adds ⌥; Linux on the web has no default.
    defaults: browserReservedShiftPrimaryKey('KeyW'),
    regions: ['page', 'editable', 'terminal'],
    modals: [],
    resolve: () => {
      if (stage.model.maximized.getSnapshot() !== undefined) return { status: 'blocked', reason: copy.whileMaximized() }
      const cardId = stage.model.focused.getSnapshot()?.cardId
      if (cardId === undefined) return { status: 'blocked', reason: copy.noFocus() }
      return { status: 'handled', run: () => { stage.closeCard(cardId) } }
    },
  }
}
