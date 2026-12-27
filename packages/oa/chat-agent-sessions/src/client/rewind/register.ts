/** Going back to before a message, from the message itself. */
import { MessageActions, type MessageActionsInjected } from '../history/MessageActions.tsx'
import { RewindDialog, type RewindDialogInjected } from '../history/RewindDialog.tsx'
import { NS } from '../locales.ts'
import type { WindowParts } from '../window-parts.ts'

/**
 * Register the action below a message and the dialog it opens.
 * @param parts - what they show and do.
 */
export function registerRewind({ scope, sessions }: WindowParts): void {
  scope.slots.inject('conversation.chat.user-actions', () => scope.slots.register({
    name: 'conversation.chat.user-actions', id: 'agent-history', order: 10, locale: NS,
    inject: (): MessageActionsInjected => ({
      hooks: { entries: sessions.entries }, rewind: (session, to) => { sessions.history.choose(session, to) },
    }),
  }, MessageActions))
  scope.slots.inject('shell.overlay', () => scope.slots.register({
    name: 'shell.overlay', id: 'agent-rewind', locale: NS,
    inject: (): RewindDialogInjected => ({
      hooks: { rewinding: sessions.history.rewinding, prompts: sessions.history.prompts, entries: sessions.entries },
      rewind: (session, to, how) => sessions.history.rewind(session, to, how), leave: () => { sessions.history.leave() },
    }),
  }, RewindDialog))
}
