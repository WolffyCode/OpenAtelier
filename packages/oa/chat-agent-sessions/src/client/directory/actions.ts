/** Commands after `/` that this package carries out itself: naming a conversation, planning first and the fast mode. */
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { AgentEntry, AgentId, ConfigChange } from '@openatelier/agent-contracts/public'
import type { Translate } from '../errors.ts'
import type { AgentSessions } from '../source.ts'
import type { AgentDrafts } from './drafts.ts'

/**
 * Carry out the commands that need nothing but the conversation.
 * @param sessions - the conversations.
 * @param drafts - the blank conversations an agent will start.
 * @param agentOf - what the Host reports of an agent.
 * @param translate - copy of this package.
 * @returns the disposer.
 */
export function ownCommands(
  sessions: AgentSessions, drafts: AgentDrafts, agentOf: (id: AgentId) => AgentEntry | undefined, translate: Translate,
): () => void {
  const started = (session: SessionId): void => {
    if (!sessions.owns(session)) throw /* plain-error: Shown to the user as it is. */ new Error(translate('command.notStarted'))
  }
  const configOf = (session: SessionId) => sessions.states.current.getSnapshot().get(session)?.config ?? []
  const change = (session: SessionId, wanted: ConfigChange): Promise<void> => sessions.states.change(session, wanted)
  const planningModeOf = (id: AgentId): string => {
    const mode = agentOf(id)?.modes.find(candidate => candidate.planning === true)
    if (mode === undefined) throw /* plain-error: Shown to the user as it is. */ new Error(translate('error.unsupported'))
    return mode.id
  }
  /** Some agents plan in a mode, others have a switch for it beside their modes. */
  const startPlanning = async (session: SessionId): Promise<void> => {
    const choice = drafts.choices.getSnapshot().get(session)
    if (choice !== undefined) {
      drafts.choose(session, { ...choice, modeId: planningModeOf(choice.agentId) })
      return
    }
    const planning = configOf(session).find(option => option.category === 'planning')
    if (planning !== undefined) return change(session, { configId: planning.id, value: true })
    const mode = configOf(session).find(option => option.category === 'mode')
    const agent = sessions.entries.getSnapshot().get(session)?.agentId
    if (mode === undefined || agent === undefined) throw /* plain-error: Shown to the user as it is. */ new Error(translate('error.unsupported'))
    return change(session, { configId: mode.id, value: planningModeOf(agent) })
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
