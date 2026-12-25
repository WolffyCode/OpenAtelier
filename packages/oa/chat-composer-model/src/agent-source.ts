/** The composer of a conversation an agent of the directory runs. */
import type { Context } from '@deepseek-ai/cordis'
import type { SessionBinding } from '@deepseek-ai/dsh-api-session-controller/client'
import type {} from '@openatelier/chat-agent-sessions/client/service'
import { agentChoiceOf, runningChoice, runningCli } from './agent-catalog.ts'
import { startedHold } from './hold.ts'
import type { Source } from './session.ts'
import { surroundingsOf } from './surroundings.ts'
import { runningSwitches } from './switches.ts'

/**
 * Show what a started conversation runs with.
 * @param ctx - embedded chat plugin scope.
 * @param binding - retained Session of the directory.
 * @returns the source of its composer.
 */
export function agentSource(ctx: Context, binding: SessionBinding): Source {
  const surroundings = surroundingsOf(ctx, binding)
  const { sessionId } = binding
  // One the user removed still has its name and picture.
  const { known, sessions, states, answered, signIns } = ctx.agentSessions
  return {
    read() {
      const entry = sessions.getSnapshot().get(sessionId)
      const state = states.getSnapshot().get(sessionId) ?? {}
      const { config = [], usage, directories } = state
      const agent = known.getSnapshot().find(candidate => candidate.id === entry?.agentId)
      const clis = agent === undefined || entry === undefined ? [] : [runningCli(agent, entry, config, ctx.agentSessions)]
      const pressure = usage?.size === undefined ? undefined : { projectedTokens: usage.used, contextWindow: usage.size }
      return {
        ...surroundings.read(entry?.cwd, directories), clis, current: entry === undefined ? null : runningChoice(entry, config, clis[0]),
        switches: entry === undefined ? [] : runningSwitches(entry, state, agent, ctx.agentSessions),
        error: null, loading: false, saving: false, canSwitch: false,
        meter: {
          pressure, breakdown: undefined, usage: undefined, stats: undefined, ...usage?.cost === undefined ? {} : { cost: usage.cost },
        },
      }
    },
    findHold() {
      const entry = sessions.getSnapshot().get(sessionId)
      if (entry === undefined || !surroundings.isAtRest()) return undefined
      const { config = [] } = states.getSnapshot().get(sessionId) ?? {}
      const offered = entry.actions.includes('configure') ? config.find(({ category }) => category === 'supplier') : undefined
      const reachable = offered?.type === 'select' ? offered.options.map(({ value }) => value) : []
      const found = known.getSnapshot().find(({ id }) => id === entry.agentId)
      const agent = found && ctx.agentSessions.seenFrom(sessionId, found)
      const turn = answered.getSnapshot().get(sessionId)
      const isAnswered = turn !== undefined && turn.supplierId === entry.supplierId
      return startedHold({ agent, supplierId: entry.supplierId, reachable, isAnswered })
    },
    subscribe(listener) {
      const stores = [known, sessions, states, answered, signIns]
      const stops = [surroundings.subscribe(listener), ...stores.map(store => store.subscribe(listener))]
      return () => { for (const stop of stops) stop() }
    },
    refresh: () => ctx.agentSessions.refresh(),
    recheck: () => { ctx.agentSessions.recheck() },
    configure: choice => ctx.agentSessions.configure(sessionId, agentChoiceOf(choice)),
    setSwitch: async (id, value) => {
      // Only the switches that are settled at the start take several values.
      if (typeof value === 'object') return
      await ctx.agentSessions.change(sessionId, { configId: id, value })
    },
    allowances: () => ctx.agentSessions.limits(sessionId),
    setDraft: surroundings.setDraft.bind(surroundings),
  }
}
