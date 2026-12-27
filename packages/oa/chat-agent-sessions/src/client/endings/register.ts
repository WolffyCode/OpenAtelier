/** What helps after a turn that did not finish. */
import type { PromptContentPart } from '@deepseek-ai/dsh-api-session-controller/types'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { NS } from '../locales.ts'
import type { WindowParts } from '../window-parts.ts'
import { type EndingAction, EndingActions, type EndingActionsInjected, GoOnWriting } from './EndingActions.tsx'

/**
 * Register the actions below such a turn.
 * @param parts - what they show and do.
 */
export function registerEndings({ scope, sessions, agents, continuations, translate }: WindowParts): void {
  const helpAfter = async (session: SessionId, action: EndingAction): Promise<void> => {
    if (action === 'another') {
      await continuations.goOnFrom(session)
      return
    }
    if (action === 'back') {
      await sessions.goBack(session)
      return
    }
    const words: PromptContentPart[] = [{ type: 'text', text: translate('ending.continue') }]
    const done = action === 'compact'
      ? await sessions.commands.execute(session, '/compact') : await scope.sessions.binding(session)?.session.prompt(words, 'queue')
    if (done?.ok === false) throw done.error
  }
  scope.slots.inject('conversation.chat.turn-max-tokens.actions', () => scope.slots.register({
    name: 'conversation.chat.turn-max-tokens.actions', id: 'agent-ending', order: 0, locale: NS, inject: () => ({ act: helpAfter }),
  }, GoOnWriting))
  scope.slots.inject('conversation.chat.turn-error.actions', () => scope.slots.register({
    name: 'conversation.chat.turn-error.actions', id: 'agent-ending', order: 0, locale: NS,
    inject: (sessionId: SessionId): EndingActionsInjected => ({
      hooks: {
        entries: sessions.entries, agents, block: scope.conversation.blocks.storeFor(sessionId), moves: sessions.moves.current,
      },
      act: helpAfter,
      formerOf: entry => sessions.names.formerOf(entry)?.name,
    }),
  }, EndingActions))
}
