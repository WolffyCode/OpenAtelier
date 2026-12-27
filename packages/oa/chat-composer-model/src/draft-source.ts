/** The composer of a conversation nobody was sent anything in yet. */
import type { Context } from '@deepseek-ai/cordis'
import type { SessionBinding } from '@deepseek-ai/dsh-api-session-controller/client'
import type { ComposerBlock } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@openatelier/chat-agent-sessions/client/service'
import { agentChoiceOf, agentCli, pickedChoice } from './agent-catalog.ts'
import { type Recall, usable } from './catalog.ts'
import { canStartOn, draftHold } from './hold.ts'
import type { Source } from './session.ts'
import { surroundingsOf } from './surroundings.ts'
import { draftSwitches, keepSwitches, withSwitch } from './switches.ts'
import type { Choice } from './types.ts'

const LOOKING_FOR_CLI: ComposerBlock = { reason: 'CLI 加载中', acceptsText: true }

/**
 * Drive a blank conversation until its first message: it may still go to any agent, and to nobody before one is chosen.
 * @param ctx - embedded chat plugin scope.
 * @param binding - retained Session.
 * @param recall - settings per connection.
 * @returns the source of its composer.
 */
export function draftSource(ctx: Context, binding: SessionBinding, recall: Recall): Source {
  const { sessionId } = binding
  const surroundings = surroundingsOf(ctx, binding)
  const { agents, known, choices, offers } = ctx.agentSessions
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

  function restoreSwitches() {
    const choice = choices.getSnapshot().get(sessionId)
    const options = offers.getSnapshot().get(sessionId)?.options
    if (!choice?.supplierId || !options || choice.profile) return
    const saved = recall.switches(ctx.hosts.local, choice.agentId, choice.supplierId, options)
    const missing = saved.filter(item => !choice.config?.some(existing => existing.configId === item.configId))
    if (missing.length) ctx.agentSessions.choose(sessionId, { ...choice, config: [...choice.config ?? [], ...missing] })
  }

  function findDefault() {
    if (surroundings.read().phase !== 'draft') return
    const chosen = choices.getSnapshot().get(sessionId)
    // `known` alone: it is told of a change before `agents` is.
    const isGone = known.getSnapshot().length > 0
      && !known.getSnapshot().some(({ id, unlisted, removed }) => id === chosen?.agentId && unlisted !== true && removed !== true)
    if (chosen !== undefined && (!isGone || chosen.profile)) return
    if (chosen !== undefined) ctx.agentSessions.choose(sessionId, undefined)
    const choice = firstChoice()
    if (choice !== undefined) ctx.agentSessions.choose(sessionId, agentChoiceOf(choice))
  }

  /** Wait for the preferred CLI before falling back to directory order on another account. */
  function firstChoice(): Choice | undefined {
    const listed = agents.getSnapshot()
    const last = recall.lastCli(ctx.hosts.local)
    const preferred = listed.find(agent => agent.id === last)
    const ordered = preferred ? [preferred, ...listed.filter(agent => agent !== preferred)] : listed
    for (const agent of ordered) {
      if (agent.unlisted) continue
      if (agent.availability === 'loading') return undefined
      if (agent.availability !== 'ready' || !agent.capabilities.includes('create')) continue
      const suppliers = agent.suppliers.filter(canStartOn)
      const cli = agentCli({ ...agent, suppliers }, ctx.agentSessions)
      const choice = usable(cli) ? recall.restore(agent.hostId, cli) : null
      if (choice !== null) return choice
    }
    return undefined
  }

  return {
    read() {
      const clis = agents.getSnapshot().map(agent => agentCli(agent, ctx.agentSessions))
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
      return isWaiting ? draftHold(known.getSnapshot()) : undefined
    },
    subscribe(listener) {
      const changed = () => {
        ctx.agentSessions.look(sessionId)
        listener()
      }
      // The conversation was opened.
      ctx.agentSessions.lookAgain(sessionId)
      const disposers = [
        surroundings.subscribe(changed), choices.subscribe(changed), offers.subscribe(() => { restoreSwitches(); listener() }),
        ...[known, agents].map(store => store.subscribe(() => {
          chooseDefault()
          listener()
        })),
      ]
      chooseDefault()
      restoreSwitches()
      return () => { for (const stop of disposers) stop() }
    },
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
