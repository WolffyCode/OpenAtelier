/**
 * ⇧⌘T opens the card of this canvas closed last again (卡片实现规格 8.1 第 6 条, 画布交互规格 6.2): as the undo of a
 * close does, however long ago it closed.
 * @module
 */
import type { ShortcutCommand, ShortcutCommandId } from '@deepseek-ai/dsh-client-shortcuts/client'
import { browserReservedShiftPrimaryKey } from '@openatelier/shell/client/command-keys'
import type { IconName } from '@openatelier/ui-brand/client/icons'

/** The command id; the undo bar's tip shows its live binding. */
export const REOPEN_CARD_COMMAND = 'canvas.reopenCard' as ShortcutCommandId
/** The command's icon (S8): the history clock, as reopening what was closed last. */
export const REOPEN_CARD_ICON: IconName = 'general/history'

/** What the command uses of the stage: whether a card closed, and opening it again. The stage controller is one. */
export interface ReopenCardStage {
  /** The card of the canvas shown closed last, if any. */
  readonly model: { lastClosedCard(): string | undefined }
  reopenLastClosed(): boolean
}

/**
 * The reopen-card command.
 * @param stage - the canvas view controller.
 * @param label - the command's copy.
 * @param noneClosed - why nothing happens while no card of this canvas is closed.
 * @returns the command to register with the shortcut service.
 */
export function reopenCardCommand(stage: ReopenCardStage, label: () => string, noneClosed: () => string): ShortcutCommand {
  return {
    id: REOPEN_CARD_COMMAND,
    label,
    icon: REOPEN_CARD_ICON,
    aliases: ['reopen card', 'undo close card'],
    place: { group: 'canvas', order: 40 },
    // The browser keeps ⇧⌘T for reopening a tab, so the web adds ⌥; Linux on the web has no default.
    defaults: browserReservedShiftPrimaryKey('KeyT'),
    regions: ['page', 'editable', 'terminal'],
    modals: [],
    resolve: () => {
      if (stage.model.lastClosedCard() === undefined) return { status: 'blocked', reason: noneClosed() }
      return { status: 'handled', run: () => { stage.reopenLastClosed() } }
    },
  }
}
