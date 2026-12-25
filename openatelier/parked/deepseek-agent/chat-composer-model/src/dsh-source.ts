/** The composer of a conversation that is DSH's, or nobody's yet. */
import { HarnessError, errorMessage } from '@deepseek-ai/dsh-error'
import type { Context } from '@deepseek-ai/cordis'
import type { SessionBinding } from '@deepseek-ai/dsh-api-session-controller/client'
import type { AgentEntry } from '@openatelier/agent-contracts/public'
import type { PermissionCatalog, PermissionSelection } from '@deepseek-ai/dsh-permission-presets/client'
import type { ComposerBlock } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-model-selection/client'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-client-ui-permission-presets/client'
import type {} from '@openatelier/chat-agent-sessions/client/service'
import { agentChoiceOf, agentCli, pickedChoice } from './agent-catalog.ts'
import { Recall, usable } from './catalog.ts'
import { activeChoice, embeddedCli, type LastListed, type Routes } from './dsh-catalog.ts'
import { DshSessionSettings } from './dsh-settings.ts'
import { canStartOn, draftHold, startedHold } from './hold.ts'
import type { Meter } from './projections.ts'
import type { Source } from './session.ts'
import type { Choice } from './types.ts'
import { surroundingsOf } from './surroundings.ts'
import { draftSwitches, keepSwitches, withSwitch } from './switches.ts'

function presetErrorOf(message: string | null) {
  return message ? { kind: 'mode' as const, message } : null
}

/** It is still being found out whether the connection a conversation would start on with this agent can be used. */
function isUnsettled({ availability, login, suppliers, defaults }: AgentEntry): boolean {
  if (availability === 'loading') return true
  const offered = suppliers.filter(canStartOn)
  const first = offered.find(({ id }) => id === defaults.supplierId) ?? offered[0]
  return login === 'checking' && first?.official === true
}

/** The one row there is while the Host has no agent directory. */
const DIRECTORY_ABSENT = { id: 'dsh', label: 'DSH', icon: 'bot' }

/**
 * Drive a conversation DSH runs itself, and a blank one until its first message: that one may still go to any agent.
 * @param ctx - embedded chat plugin scope.
 * @param binding - retained Session.
 * @param lastListed - models the connections of DSH listed, shared by every conversation.
 * @returns the source of its composer.
 */
export function dshSource(ctx: Context, binding: SessionBinding, lastListed: LastListed): Source {
  const { sessionId, session } = binding
  const surroundings = surroundingsOf(ctx, binding)
  const { agents, known, choices, offers, signIns } = ctx.agentSessions
  /** The agents as they are in the directory of this conversation. */
  const seen = (entries: readonly AgentEntry[]) => entries.map(agent => ctx.agentSessions.seenFrom(sessionId, agent))
  const blocks = ctx.conversation.blocks
  const block = blocks.storeFor(sessionId)
  const selecting = { reason: '正在切换模型…' }
  const lookingForCli: ComposerBlock = { reason: 'CLI 加载中', acceptsText: true }
  let disposed = false
  function releaseSelection() {
    // Another feature may have replaced our reason while the Host was saving.
    if (block.getSnapshot() === selecting) blocks.set(sessionId, undefined)
  }
  const settings = new DshSessionSettings(ctx, binding)
  const { directory } = settings
  const permissions = session.projections.faceOf('permissions')
  const pressure = session.projections.faceOf('contextPressure')
  const breakdown = session.projections.faceOf('contextBreakdown')
  const usage = session.projections.faceOf('tokenUsage')
  const stats = session.projections.faceOf('sessionStats')
  const embedded = () => {
    const entry = known.getSnapshot().find(agent => agent.embedded === true)
    return entry ?? (known.getSnapshot().length === 0 ? DIRECTORY_ABSENT : undefined)
  }
  let presets: PermissionCatalog | undefined
  let presetError: string | null = null
  let refreshed: Routes | undefined
  let generation = 0
  let latestPresets = 0

  // Bind the sender as well as the toolbar. A choice already made belongs to the user, even if it later stops working.
  function chooseDefault() {
    findDefault()
    // DSH would take a first message no agent was chosen for, though the user removed its agent or turned it off.
    const isForNobody = isOwnGone() && surroundings.read().phase === 'draft' && !choices.getSnapshot().has(sessionId)
    if (isForNobody && !block.getSnapshot()) blocks.set(sessionId, lookingForCli)
    if (!isForNobody && block.getSnapshot() === lookingForCli) blocks.set(sessionId, undefined)
  }

  function isOwnGone(): boolean {
    const entry = embedded()
    return entry === undefined || 'hostId' in entry && (entry.unlisted === true || entry.removed === true)
  }

  function findDefault() {
    if (surroundings.read().phase !== 'draft') return
    const chosen = choices.getSnapshot().get(sessionId)
    // `known` alone: it is told of a change before `agents` is.
    const isGone = known.getSnapshot().length > 0
      && !known.getSnapshot().some(({ id, unlisted, removed }) => id === chosen?.agentId && unlisted !== true && removed !== true)
    if (chosen !== undefined && !isGone) return
    if (chosen !== undefined) ctx.agentSessions.choose(sessionId, undefined)
    const state = directory.store.getSnapshot()
    if (state.status === 'idle' || state.status === 'loading' || state.status === 'selecting') return
    const own = embedded()
    if (own !== undefined && !isOwnGone() && usable(embeddedCli(own, refreshed ?? state, lastListed))) return
    const choice = firstChoice()
    if (choice !== undefined) ctx.agentSessions.choose(sessionId, agentChoiceOf(choice))
  }

  /**
   * The first agent, in the user's order, with a connection nothing certain speaks against. One of which that is still being
   * found out is waited for: the conversation would start on another account unnoticed.
   */
  function firstChoice(): Choice | undefined {
    for (const agent of seen(agents.getSnapshot())) {
      if (agent.embedded || agent.unlisted) continue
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
      const state = directory.store.getSnapshot()
      const selection = permissions.getSnapshot() as PermissionSelection | undefined
      let localized: PermissionCatalog | undefined
      if (selection && presets) {
        const modes = ctx.permissionOptions.read(presets, selection.currentValue)
        const options = presets.options.map((option) => {
          const mode = modes.find(entry => entry.id === option.value)
          if (!mode) return option
          const description = mode.confirmation?.description ?? mode.detail
          return { ...option, name: mode.label, ...description ? { description } : {} }
        })
        localized = { ...presets, options }
      }
      const shared = surroundings.read()
      const entry = embedded()
      const own = entry === undefined ? undefined : embeddedCli(entry, refreshed ?? state, lastListed, localized)
      const listed = seen(agents.getSnapshot())
        .map(agent => (agent.embedded === true && own !== undefined ? own : agentCli(agent, ctx.agentSessions)))
      // A removed one is still what its earlier conversations run with.
      const isOwnMissing = own !== undefined && (listed.length === 0 || shared.phase !== 'draft' && !listed.includes(own))
      const clis = isOwnMissing ? [own, ...listed] : listed
      const offeredOwn = shared.phase === 'draft' && isOwnGone() ? undefined : own
      // It stands until the agent's own conversation takes this one's place, while the first message is on its way too.
      const chosen = choices.getSnapshot().get(sessionId)
      const current = chosen === undefined
        ? activeChoice(offeredOwn, state.current, selection?.currentValue)
        : pickedChoice(chosen, clis.find(cli => cli.id === chosen.agentId))
      const planning = settings.read().isPlanning
      const switches = chosen === undefined ? [] : draftSwitches(
        chosen, agents.getSnapshot().find(({ id }) => id === chosen.agentId), offers.getSnapshot().get(sessionId), ctx.agentSessions,
      )
      if (chosen === undefined && planning !== undefined) {
        switches.push({ id: 'plan', kind: 'own', category: 'planning', type: 'boolean', name: 'plan', description: '', currentValue: planning })
      }
      return {
        ...shared, current, clis, canSwitch: false,
        switches,
        error: state.error ? { kind: 'model', message: state.error } : presetErrorOf(presetError),
        // With nobody to send to, the CLIs are being looked for; that none will do is said in the composer's place.
        loading: chosen === undefined && (state.status === 'idle' || state.status === 'loading' || shared.phase === 'draft' && isOwnGone()),
        saving: state.status === 'selecting',
        meter: {
          pressure: pressure.getSnapshot() as Meter['pressure'],
          breakdown: breakdown.getSnapshot() as Meter['breakdown'],
          usage: usage.getSnapshot() as Meter['usage'],
          stats: stats.getSnapshot() as Meter['stats'],
        },
      }
    },
    findHold() {
      if (!surroundings.isAtRest()) return undefined
      if (surroundings.read().phase === 'draft') return draftHold(seen(known.getSnapshot()))
      const agent = known.getSnapshot().find(entry => entry.embedded === true)
      const { current } = directory.store.getSnapshot()
      const reachable = agent?.suppliers.map(({ id }) => id) ?? []
      return startedHold({ agent, supplierId: current?.provider, reachable, isAnswered: false })
    },
    subscribe(listener) {
      const reloadModes = async () => {
        const request = ++latestPresets
        try {
          const result = await ctx.remote.permissionPresets.catalog()
          if (request !== latestPresets) return
          if (!result.ok) throw result.error
          presets = result.value
          presetError = null
        } catch (error) {
          if (request !== latestPresets) return
          presets = undefined
          presetError = errorMessage(error)
        }
        listener()
      }
      const changed = () => {
        ctx.agentSessions.look(sessionId)
        listener()
      }
      // The conversation was opened.
      ctx.agentSessions.lookAgain(sessionId)
      const disposers = [
        surroundings.subscribe(changed), choices.subscribe(changed),
        ...[known, agents, signIns].map(store => store.subscribe(() => {
          chooseDefault()
          listener()
        })),
        ...[offers, permissions, settings.plan, pressure, breakdown, usage, stats].map(store => store.subscribe(listener)),
        directory.store.subscribe(() => {
          generation++
          refreshed = undefined
          chooseDefault()
          listener()
        }),
        ctx.remote.$on('permission-presets/catalog-changed', () => { void reloadModes() }),
        ctx.permissionOptions.subscribe(listener),
        ctx.on('connection/reset', () => { void reloadModes() }),
      ]
      chooseDefault()
      void reloadModes()
      return () => {
        generation++
        disposed = true
        releaseSelection()
        latestPresets++
        for (const stop of disposers) stop()
      }
    },
    recheck() { ctx.agentSessions.recheck() },
    async refresh() {
      const request = ++generation
      const looking = agents.getSnapshot().length === 0 ? undefined : ctx.agentSessions.refresh()
      const response = await ctx.remote.models.catalog()
      if (request !== generation) return
      if (!response.ok) throw response.error
      refreshed = response.value
      await looking
      ctx.agentSessions.lookAgain(sessionId)
    },
    async configure(choice) {
      if (choice.cliId !== embedded()?.id) {
        ctx.agentSessions.choose(sessionId, keepSwitches(choices.getSnapshot().get(sessionId), agentChoiceOf(choice)))
        return
      }
      if (!choice.modelId) throw new HarnessError('模型不可用', 'OA_COMPOSER_MODEL_UNAVAILABLE')
      if (!block.getSnapshot()) blocks.set(sessionId, selecting)
      try {
        await settings.setModel({
          provider: choice.supplierId, model: choice.modelId,
          ...choice.strengthId ? { reasoningEffort: choice.strengthId } : {},
        })
        if (!disposed && choice.modeId) await settings.setMode(choice.modeId)
        if (!disposed) ctx.agentSessions.choose(sessionId, undefined)
      } finally {
        releaseSelection()
      }
    },
    setSwitch(id, value) {
      const chosen = choices.getSnapshot().get(sessionId)
      if (chosen === undefined && id === 'plan' && typeof value === 'boolean') {
        return settings.setPlanning(value).then((changed) => {
          if (!changed) throw new HarnessError('计划模式未切换，请重试', 'OA_COMPOSER_PLAN_UNAVAILABLE')
        })
      }
      if (chosen !== undefined) ctx.agentSessions.choose(sessionId, withSwitch(chosen, id, value))
      return Promise.resolve()
    },
    setDraft: surroundings.setDraft.bind(surroundings),
  }
}
