/** Start planning in a draft or an open conversation, with an optional first message. */
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { ConfigOption } from '@openatelier/agent-contracts/public'
import type { Translate } from '../errors.ts'
import type { AgentSessions } from '../source.ts'
import type { AgentDrafts } from './drafts.ts'

/**
 * Register the plan command for drafts and active conversations.
 * @param sessions - the conversations.
 * @param drafts - the blank conversations an agent will start.
 * @param translate - copy of this package.
 * @returns the disposer.
 */
export function planCommand(sessions: AgentSessions, drafts: AgentDrafts, translate: Translate): () => void {
  const configOf = (session: SessionId) => sessions.states.current.getSnapshot().get(session)?.config ?? []
  const planningIn = (options: readonly ConfigOption[]): string => {
    const option = options.find(candidate => candidate.category === 'planning')
    if (option === undefined) throw /* plain-error: Shown to the user as it is. */ new Error(translate('error.unsupported'))
    return option.id
  }
  const startPlanning = async (session: SessionId): Promise<void> => {
    if (drafts.choices.getSnapshot().get(session) === undefined) {
      await sessions.states.change(session, { configId: planningIn(configOf(session)), value: true })
      return
    }
    const offer = await drafts.offers.of(session)
    // It may have been given another agent or started meanwhile.
    const choice = drafts.choices.getSnapshot().get(session)
    if (offer?.options === undefined || choice === undefined) throw /* plain-error: Shown to the user as it is. */ new Error(translate('error.offline'))
    const configId = planningIn(offer.options)
    const others = (choice.config ?? []).filter(chosen => chosen.configId !== configId)
    drafts.choose(session, { ...choice, config: [...others, { configId, value: true }] })
  }
  return sessions.commands.register('plan', async (session, message) => {
    await startPlanning(session)
    if (message === '') return
    const sent = await sessions.say(session, message)
    if (!sent.ok) throw sent.error
  })
}
