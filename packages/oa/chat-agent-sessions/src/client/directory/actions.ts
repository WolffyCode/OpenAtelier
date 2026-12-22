/** Commands after `/` that this package carries out itself: naming a conversation, planning first and the fast mode. */
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { ConfigChange, ConfigOption } from '@openatelier/agent-contracts/public'
import type { Translate } from '../errors.ts'
import type { AgentSessions } from '../source.ts'
import type { AgentDrafts } from './drafts.ts'

/**
 * Carry out the commands that need nothing but the conversation.
 * @param sessions - the conversations.
 * @param drafts - the blank conversations an agent will start.
 * @param translate - copy of this package.
 * @returns the disposer.
 */
export function ownCommands(sessions: AgentSessions, drafts: AgentDrafts, translate: Translate): () => void {
  const started = (session: SessionId): void => {
    if (!sessions.owns(session)) throw /* plain-error: Shown to the user as it is. */ new Error(translate('command.notStarted'))
  }
  const configOf = (session: SessionId) => sessions.states.current.getSnapshot().get(session)?.config ?? []
  const change = (session: SessionId, wanted: ConfigChange): Promise<void> => sessions.states.change(session, wanted)
  const planningIn = (options: readonly ConfigOption[]): string => {
    const option = options.find(candidate => candidate.category === 'planning')
    if (option === undefined) throw /* plain-error: Shown to the user as it is. */ new Error(translate('error.unsupported'))
    return option.id
  }
  const startPlanning = async (session: SessionId): Promise<void> => {
    if (drafts.choices.getSnapshot().get(session) === undefined) {
      await change(session, { configId: planningIn(configOf(session)), value: true })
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
  const stops = [
    sessions.commands.register('plan', async (session, message) => {
      await startPlanning(session)
      if (message === '') return
      const sent = await sessions.say(session, message)
      if (!sent.ok) throw sent.error
    }),
    sessions.commands.register('rename', async (session, title) => {
      started(session)
      if (title === '') throw /* plain-error: Shown to the user as it is. */ new Error(translate('command.renameNeedsName'))
      const result = await sessions.session.rename({ sessionId: session, title })
      if (!result.ok) throw result.error
    }),
    sessions.commands.register('speed', async (session) => {
      started(session)
      const option = configOf(session).find(candidate => candidate.category === 'speed')
      if (option?.type !== 'boolean') throw /* plain-error: Shown to the user as it is. */ new Error(translate('error.unsupported'))
      await change(session, { configId: option.id, value: !option.currentValue })
    }),
  ]
  return () => { for (const stop of stops) stop() }
}
