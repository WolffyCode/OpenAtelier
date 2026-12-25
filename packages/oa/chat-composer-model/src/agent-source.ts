/** The composer of a conversation an agent of the directory runs. */
import type { Context } from '@deepseek-ai/cordis'
import type { SessionBinding } from '@deepseek-ai/dsh-api-session-controller/client'
import type {} from '@openatelier/chat-agent-sessions/client/service'
import type { Destination } from '@openatelier/agent-contracts/public'
import { agentChoiceOf, agentCli, runningChoice, runningCli } from './agent-catalog.ts'
import { signInStep, startedHold } from './hold.ts'
import type { Facts, Source } from './session.ts'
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
  const { known, sessions, states, answered, signIns, moves } = ctx.agentSessions
  /** What the next message does to the conversation, in the composer's terms. */
  function moveNow(): Facts['move'] {
    const move = moves.getSnapshot().get(sessionId)
    if (move === undefined) return undefined
    const { to: { agentId, ...settings }, phase, waiting, isSignedOut, reason } = move
    const message = states.getSnapshot().get(sessionId)?.queue?.find(({ messageId }) => messageId === waiting)
    const text = message?.prompt.flatMap(block => block.type === 'text' ? [block.text] : []).join(' ')
    const agent = isSignedOut === true ? known.getSnapshot().find(({ id }) => id === agentId) : undefined
    return {
      to: { ...settings, cliId: agentId }, phase, ...waiting === undefined ? {} : { waiting: text ?? '' },
      ...reason === undefined ? {} : { reason }, ...agent === undefined ? {} : { signIn: signInStep(agent, settings.supplierId) },
    }
  }
  return {
    read() {
      const entry = sessions.getSnapshot().get(sessionId)
      const state = states.getSnapshot().get(sessionId) ?? {}
      const { config = [], usage, directories, tasks = [] } = state
      const agents = known.getSnapshot()
      const agent = agents.find(candidate => candidate.id === entry?.agentId)
      const own = agent === undefined || entry === undefined ? undefined : runningCli(agent, entry, config, ctx.agentSessions)
      const canSwitch = own !== undefined && entry?.actions.includes('move') === true
      // In the user's order, the one it is with among them.
      const clis = canSwitch
        ? agents.filter(({ id, removed }) => id === own.id || removed !== true).map(candidate => (
          candidate.id === own.id ? own : agentCli(ctx.agentSessions.seenFrom(sessionId, candidate), ctx.agentSessions)
        ))
        : own === undefined ? [] : [own]
      const move = moveNow()
      const pressure = usage?.size === undefined ? undefined : { projectedTokens: usage.used, contextWindow: usage.size }
      return {
        ...surroundings.read(entry?.cwd, directories), clis, current: entry === undefined ? null : runningChoice(entry, config, own),
        switches: entry === undefined ? [] : runningSwitches(entry, state, agent, ctx.agentSessions),
        error: null, loading: false, saving: false, canSwitch, ...move === undefined ? {} : { move },
        tasks: tasks.filter(({ status }) => status === 'running').length,
        meter: {
          pressure, breakdown: undefined, usage: undefined, stats: undefined, ...usage?.cost === undefined ? {} : { cost: usage.cost },
        },
      }
    },
    findHold() {
      const entry = sessions.getSnapshot().get(sessionId)
      if (entry === undefined || !surroundings.isAtRest()) return undefined
      // What is missing where it is does not matter to whoever goes on.
      const phase = moves.getSnapshot().get(sessionId)?.phase
      if (phase === 'chosen' || phase === 'leaving') return undefined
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
      const stores = [known, sessions, states, answered, signIns, moves]
      const stops = [surroundings.subscribe(listener), ...stores.map(store => store.subscribe(listener))]
      return () => { for (const stop of stops) stop() }
    },
    refresh: () => ctx.agentSessions.refresh(),
    recheck: () => { ctx.agentSessions.recheck() },
    configure: choice => ctx.agentSessions.configure(sessionId, agentChoiceOf(choice)),
    plan(choice) {
      const { agentId, supplierId, modelId, strengthId, modeId } = choice === undefined ? {} : agentChoiceOf(choice)
      if (agentId === undefined || supplierId === undefined || modelId === undefined || modeId === undefined) {
        ctx.agentSessions.planMove(sessionId, undefined)
        return
      }
      const to: Destination = { agentId, supplierId, modelId, modeId, ...strengthId === undefined ? {} : { strengthId } }
      ctx.agentSessions.planMove(sessionId, to)
    },
    changeWaiting: how => ctx.agentSessions.changeWaiting(sessionId, how),
    setSwitch: async (id, value) => {
      // Only the switches that are settled at the start take several values.
      if (typeof value === 'object') return
      await ctx.agentSessions.change(sessionId, { configId: id, value })
    },
    allowances: () => ctx.agentSessions.limits(sessionId),
    setDraft: surroundings.setDraft.bind(surroundings),
  }
}
