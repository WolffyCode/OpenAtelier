/** The directory's agents and Sessions as they reach the conversation interface, and the commands that make new ones. */
import type {} from '@deepseek-ai/dsh-api-remote-access/client'
import type {} from '@deepseek-ai/dsh-client-ui-session-status/client'
import type { WindowParts } from '../window-parts.ts'
import { planCommand } from './actions.ts'
import { follow } from './follow.ts'
import { followLeaving } from './leaving.ts'
import { takerOf } from './origins.ts'

/**
 * Follow the agents.
 * @param parts - receives them.
 */
export function registerAgents({ scope, hostId, agents, known }: WindowParts): void {
  scope.effect(() => follow(scope, {
    name: 'agent catalog', open: signal => scope.remote.oaAgentCatalog.follow({ hostId }, signal),
    keyOf: entry => entry.id, removedKey: id => id,
    changed: (entries) => {
      const inOrder = entries.toSorted((left, right) => left.order - right.order)
      known.set(inOrder)
      agents.set(inOrder.filter(({ removed }) => removed !== true))
    },
  }), 'agent-sessions: catalog')
  scope.effect(() => followLeaving(agents, () => scope.remote.oaAgentCatalog.refresh({ hostId })), 'agent-sessions: agents on their way')
}

/**
 * Offer the Sessions to the conversation interface, and follow them.
 * @param parts - receives them.
 */
export function registerSessions({ scope, hostId, sessions }: WindowParts): void {
  scope.inject(['changesSources'], (reviewed) => {
    reviewed.effect(() => reviewed.changesSources.register(sessions.changes), 'agent-sessions: changed files')
  })
  scope.effect(() => scope.sessionSources.register(sessions), 'agent-sessions: Session source')
  scope.effect(() => scope.uiSession.sessionStatus.addReading(sessions.reading), 'agent-sessions: unread replies')
  scope.remoteAccess.grant('session', sessions.grants)
  scope.effect(() => () => { sessions.moves.dispose() }, 'agent-sessions: planned moves')
  scope.effect(() => follow(scope, {
    name: 'agent Session index', open: signal => scope.remote.oaSessionIndex.follow({ hostId }, signal),
    keyOf: entry => entry.ref.id, removedKey: ref => ref.id,
    changed: (entries) => { sessions.list.update(entries) },
  }), 'agent-sessions: index')
}

/**
 * Register the commands the interface carries out itself.
 * @param parts - what they need.
 */
export function registerCommands({ scope, sessions, drafts, continuations, agents, translate }: WindowParts): void {
  scope.effect(() => planCommand(sessions, drafts, translate), 'agent-sessions: commands')
  scope.on('locale/change', () => { sessions.commands.relabel() })
  scope.effect(() => sessions.commands.register('fork', async (session) => {
    const entry = sessions.entries.getSnapshot().get(session)
    if (takerOf(agents.getSnapshot(), entry) === undefined) {
      throw /* plain-error: Shown to the user as it is. */ new Error(translate('goOn.notNow'))
    }
    await continuations.goOnFrom(session)
  }), 'agent-sessions: fork command')
}
