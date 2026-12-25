/** The composer of a conversation nobody was sent anything in yet. */
import type { Context } from '@deepseek-ai/cordis'
import type { SessionBinding } from '@deepseek-ai/dsh-api-session-controller/client'
import type { ComposerBlock } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { AgentEntry } from '@openatelier/agent-contracts/public'
import type {} from '@openatelier/chat-agent-sessions/client/service'
import { agentChoiceOf, agentCli, pickedChoice } from './agent-catalog.ts'
import { Recall, usable } from './catalog.ts'
import { canStartOn, draftHold } from './hold.ts'
import type { Source } from './session.ts'
import { surroundingsOf } from './surroundings.ts'
import { draftSwitches, keepSwitches, withSwitch } from './switches.ts'
import type { Choice } from './types.ts'

const LOOKING_FOR_CLI: ComposerBlock = { reason: 'CLI 加载中', acceptsText: true }

/** It is still being found out whether the connection a conversation would start on with this agent can be used. */
function isUnsettled({ availability, login, suppliers, defaults }: AgentEntry): boolean {
  if (availability === 'loading') return true
  const offered = suppliers.filter(canStartOn)
  const first = offered.find(({ id }) => id === defaults.supplierId) ?? offered[0]
  return login === 'checking' && first?.official === true
}

/**
 * Drive a blank conversation until its first message: it may still go to any agent, and to nobody before one is chosen.
 * @param ctx - embedded chat plugin scope.
 * @param binding - retained Session.
 * @returns the source of its composer.
 */
export function draftSource(ctx: Context, binding: SessionBinding): Source {
  const { sessionId } = binding
  const surroundings = surroundingsOf(ctx, binding)
  const { agents, known, choices, offers, signIns } = ctx.agentSessions
  /** The agents as they are in the directory of this conversation. */
  const seen = (entries: readonly AgentEntry[]) => entries.map(agent => ctx.agentSessions.seenFrom(sessionId, agent))
  const { blocks } = ctx.conversation
  const block = blocks.storeFor(sessionId)

  // Bind the sender as well as the toolbar. A choice already made belongs to the user, even if it later stops working.
  function chooseDefault() {
    findDefault()
    // Without an agent the Host would take the message itself.
    const isForNobody = surroundings.read().phase === 'draft' && !choices.getSnapshot().has(sessionId)
    if (isForNobody && !block.getSnapshot()) blocks.set(sessionId, LOOKING_FOR_CLI)
    if (!isForNobody && block.getSnapshot() === LOOKING_FOR_CLI) blocks.set(sessionId, undefined)
  }

  function findDefault() {
    if (surroundings.read().phase !== 'draft') return
    const chosen = choices.getSnapshot().get(sessionId)
    // `known` alone: it is told of a change before `agents` is.
    const isGone = known.getSnapshot().length > 0
      && !known.getSnapshot().some(({ id, unlisted, removed }) => id === chosen?.agentId && unlisted !== true && removed !== true)
    if (chosen !== undefined && !isGone) return
    if (chosen !== undefined) ctx.agentSessions.choose(sessionId, undefined)
    const choice = firstChoice()
    if (choice !== undefined) ctx.agentSessions.choose(sessionId, agentChoiceOf(choice))
  }

  /**
   * The first agent, in the user's order, with a connection nothing certain speaks against. One of which that is still being
   * found out is waited for: the conversation would start on another account unnoticed.
   */
  function firstChoice(): Choice | undefined {
    for (const agent of seen(agents.getSnapshot())) {
      if (agent.unlisted) continue
      if (isUnsettled(agent)) return undefined
      if (agent.availability !== 'ready' || !agent.capabilities.includes('create')) continue
      const suppliers = agent.suppliers.filter(canStartOn)
      const cli = agentCli({ ...agent, suppliers }, ctx.agentSessions)
      const choice = usable(cli) ? new Recall().restore(agent.hostId, cli) : null
      if (choice !== null) return choice
    }
    return undefined
  }

  return {
    read() {
      const clis = seen(agents.getSnapshot()).map(agent => agentCli(agent, ctx.agentSessions))
      // It stands until the agent's own conversation takes this one's place, while the first message is on its way too.
      const chosen = choices.getSnapshot().get(sessionId)
      return {
        ...surroundings.read(), clis, canSwitch: false, error: null, saving: false,
        current: chosen === undefined ? null : pickedChoice(chosen, clis.find(cli => cli.id === chosen.agentId)),
        switches: chosen === undefined ? [] : draftSwitches(
          chosen, agents.getSnapshot().find(({ id }) => id === chosen.agentId), offers.getSnapshot().get(sessionId), ctx.agentSessions,
        ),
        // With nobody to send to, the CLIs are being looked for; that none will do is said in the composer's place.
        loading: chosen === undefined,
        meter: { pressure: undefined, breakdown: undefined, usage: undefined, stats: undefined },
      }
    },
    findHold() {
      const isWaiting = surroundings.isAtRest() && surroundings.read().phase === 'draft'
      return isWaiting ? draftHold(seen(known.getSnapshot())) : undefined
    },
    subscribe(listener) {
      const changed = () => {
        ctx.agentSessions.look(sessionId)
        listener()
      }
      // The conversation was opened.
      ctx.agentSessions.lookAgain(sessionId)
      const disposers = [
        surroundings.subscribe(changed), choices.subscribe(changed), offers.subscribe(listener),
        ...[known, agents, signIns].map(store => store.subscribe(() => {
          chooseDefault()
          listener()
        })),
      ]
      chooseDefault()
      return () => { for (const stop of disposers) stop() }
    },
    recheck() { ctx.agentSessions.recheck() },
    async refresh() {
      await ctx.agentSessions.refresh()
      ctx.agentSessions.lookAgain(sessionId)
    },
    configure(choice) {
      ctx.agentSessions.choose(sessionId, keepSwitches(choices.getSnapshot().get(sessionId), agentChoiceOf(choice)))
      return Promise.resolve()
    },
    setSwitch(id, value) {
      const chosen = choices.getSnapshot().get(sessionId)
      if (chosen !== undefined) ctx.agentSessions.choose(sessionId, withSwitch(chosen, id, value))
      return Promise.resolve()
    },
    setDraft: surroundings.setDraft.bind(surroundings),
  }
}
