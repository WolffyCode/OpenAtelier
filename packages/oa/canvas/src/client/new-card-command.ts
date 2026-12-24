/**
 * ⇧⌘D opens a blank card where the pointer is, its header's centre under it, over any card there and on top of them; with
 * the pointer off the canvas, in the middle of the view; a maximized card is restored first (S10 第四节, 卡片实现规格 7).
 * @module
 */
import type { ShortcutCommand, ShortcutCommandId } from '@deepseek-ai/dsh-client-shortcuts/client'
import { shiftPrimaryKey } from '@openatelier/shell/client/command-keys'
import type { IconName } from '@openatelier/ui-brand/client/icons'
import type { StageController } from './stage.ts'

/** The command id; the empty canvas's menu shows its live binding next to 新增卡片. */
export const NEW_CARD_COMMAND = 'canvas.newCard' as ShortcutCommandId
/** The command's icon (S8): a plus, in the search panel's commands and the canvas menu alike. */
export const NEW_CARD_ICON: IconName = 'general/add'

/**
 * The new-card command.
 * @param stage - the canvas view controller.
 * @param label - the command's copy.
 * @returns the command to register with the shortcut service.
 */
export function newCardCommand(stage: StageController, label: () => string): ShortcutCommand {
  return {
    id: NEW_CARD_COMMAND,
    label,
    icon: NEW_CARD_ICON,
    aliases: ['new card', 'add card'],
    place: { group: 'canvas', order: 30 },
    defaults: shiftPrimaryKey('KeyD'),
    // A global key (画布交互规格 6.1): it works while typing in a card too.
    regions: ['page', 'editable', 'terminal'],
    modals: [],
    resolve: () => ({ status: 'handled', run: () => { stage.newCardFromKeys() } }),
  }
}
