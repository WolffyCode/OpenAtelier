/** Conversations of the agent directory in the conversation interface every Session uses. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-remote-access/client'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { provideAgentMark } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-session-status/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-tool/client'
import type { PromptContentPart } from '@deepseek-ai/dsh-api-session-controller/types'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import remote from '@openatelier/agent-directory/remote'
import type { AccountLimit, AgentEntry, AgentId } from '@openatelier/agent-contracts/public'
import type { FilePickerService, PickOptions } from '@openatelier/file-picker/client/contract'
import type {} from '@openatelier/hosts/client/contract'
import { SETTINGS_EXTRA_SLOT, SETTINGS_PAGES } from '@openatelier/settings/client/contract'
import { AgentDock, type AgentDockInjected } from './dock/AgentDock.tsx'
import { EndingActions, GoOnWriting, type EndingAction, type EndingActionsInjected } from './endings/EndingActions.tsx'
import { BusyEnter, type ComposerPreferences } from './queue/busy-enter.ts'
import { BUSY_ENTER_ANCHOR } from './queue/BusyEnterRow.tsx'
import { ConversationSettings, REASONING_ANCHOR, type ConversationSettingsInjected } from './ConversationSettings.tsx'
import { QueueStrip, type QueueStripInjected } from './queue/QueueStrip.tsx'
import { SETTINGS_NAMESPACE, type ConversationPreferences } from '../settings.ts'
import { planCommand } from './directory/actions.ts'
import { AgentDrafts } from './directory/drafts.ts'
import { follow } from './directory/follow.ts'
import { followLeaving } from './directory/leaving.ts'
import { profilePanel } from './profiles.ts'
import { explained, problemOf } from './errors.ts'
import { modeDictionaries, MODES_NS } from './modes/locales.ts'
import { modeWords } from './modes/words.ts'
import { switchDictionaries, SWITCHES_NS } from './switches/locales.ts'
import { switchWords } from './switches/words.ts'
import { dictionaries, NS, type AgentSessionsKey } from './locales.ts'
import { NoticeRow, OpenParent } from './notice/NoticeRow.tsx'
import { turnClockDefinition } from './transcript/turn-clock.ts'
import { noticeDefinition } from './notice/notice.ts'
import { AgentRequests, type Asker } from './requests.ts'
import { Continuations, takerOf } from './directory/origins.ts'
import { TurnHeader, type TurnHeaderInjected } from './turns/TurnHeader.tsx'
import { ForkAction, type ForkInjected } from './history/ForkAction.tsx'
import { PromptNavigation, type OutlineInjected } from './history/PromptNavigation.tsx'
import { MessageActions, type MessageActionsInjected } from './history/MessageActions.tsx'
import { TurnUsage, type TurnUsageInjected } from './history/TurnUsage.tsx'
import { RewindDialog, type RewindDialogInjected } from './history/RewindDialog.tsx'
import { agentMark } from './mark.tsx'
import type { NoticeInjected } from './notice/NoticeRow.tsx'
import type { AgentSessionsService, ShowSession } from './service.ts'
import { PillDock, type PillDockInjected } from './dock/PillDock.tsx'
import { pillDictionaries, PILLS_NS } from './dock/locales.ts'
import type { PillKey } from './dock/pills.ts'
import { PillSources } from './dock/pill-source.ts'
import { CUT_SHORT } from './dock/pills.ts'
import { SUBAGENT_CALLS, TaskCall, type TaskCallInjected } from './tasks/TaskCall.tsx'
import { selectForge, SentForge } from './transcript/ForgePills.tsx'
import { selectTaskBrief, TaskBrief, type TaskBriefInjected } from './tasks/TaskBrief.tsx'
import { mainConversationOf, TaskTrigger, type TaskTriggerInjected } from './tasks/TaskTrigger.tsx'
import { selectTask, TaskBar, type TaskBarInjected } from './tasks/TaskBar.tsx'
import { PlanCall } from './plan/PlanCall.tsx'
import { PLAN_CALL } from './transcript/tool-call.ts'
import { AgentSessions } from './source.ts'

export type { AgentChoice, AgentSessionsService, ShowStarted } from './service.ts'

/** Services of the conversation interface and the Host the directory belongs to. */
export const inject = [
  'remote', 'sessions', 'sessionSources', 'conversation', 'uiConversation', 'slots', 'approvalRequests', 'questionRequests',
  'sidebarRight', 'locale', 'configForms', 'hosts', 'remoteAccess', 'uiSession', 'uiWorkspace', 'uiSession.sessionStatus',
]

/** Before DSH's own bar of a subagent nobody can write to (ui-subagent's -10). */
const TASK_BAR_PRIORITY = -11
/** Before DSH's own line of a call that starts a subagent. */
const TASK_CALL_PRIORITY = -1
/** Before DSH's own row of what began a turn. */
const TASK_TRIGGER_PRIORITY = -1
/** Before DSH's own line above a finished turn. */
const TURN_HEADER_PRIORITY = -1

/** Before DSH's own strip of waiting messages. */
const QUEUE_STRIP_PRIORITY = -1
/** The profile entry DSH's conversation plugin is mounted under. */
const COMPOSER_SETTINGS = 'ui-conversation'

/**
 * Mount the directory's Remote services and offer its Sessions to the conversation interface.
 * @param ctx - browser plugin scope.
 * @returns release of the Remote services.
 */
export async function apply(ctx: Context): Promise<() => Promise<void>> {
  const unmount = await ctx.remote.$mount(remote)
  ctx.effect(() => ctx.locale.register(NS, dictionaries), 'agent-sessions: dictionaries')
  ctx.effect(() => ctx.locale.register(MODES_NS, modeDictionaries), 'agent-sessions: mode dictionaries')
  ctx.effect(() => ctx.locale.register(SWITCHES_NS, switchDictionaries), 'agent-sessions: switch dictionaries')
  ctx.effect(() => ctx.locale.register(PILLS_NS, pillDictionaries), 'agent-sessions: pill dictionaries')
  ctx.uiConversation.events.register(noticeDefinition)
  ctx.uiConversation.events.register(turnClockDefinition)
  let showSession: ShowSession | undefined
  const show: ShowSession = async (session) => { await showSession?.(session) }
  ctx.slots.inject('conversation.chat.node', () => ctx.slots.register({
    name: 'conversation.chat.node', key: 'agent-notice', locale: NS, inject: (): NoticeInjected => ({ show }),
  }, NoticeRow))
  ctx.slots.inject('conversation.chat.inherited-history.actions', () => ctx.slots.register({
    name: 'conversation.chat.inherited-history.actions', id: 'agent-original', order: 0, locale: NS, inject: (): NoticeInjected => ({ show }),
  }, OpenParent))
  ctx.slots.inject('tool.call.toolview', () => ctx.slots.register({ name: 'tool.call.toolview', key: PLAN_CALL, locale: NS }, PlanCall))
  ctx.inject(['remote.oaAgentCatalog', 'remote.oaSessionIndex', 'remote.oaConversation'], (scope) => {
    const hostId = scope.hosts.local
    const known = createSnapshotStore<readonly AgentEntry[]>([])
    const agents = createSnapshotStore<readonly AgentEntry[]>([])
    const translate = scope.locale.bind(NS)
    const translateMode = scope.locale.bind(MODES_NS)
    const translateSwitch = scope.locale.bind(SWITCHES_NS)
    const agentOf = (id: AgentId | undefined): AgentEntry | undefined => known.getSnapshot().find(agent => agent.id === id)
    const nameOf = (id: AgentId): string => agentOf(id)?.label ?? id
    const said = (key: AgentSessionsKey): Error => /* plain-error: Shown to the user as it is. */ new Error(translate(key))
    const askerOf = (id: SessionId): Asker => {
      const entry = sessions.entries.getSnapshot().get(id)
      return { directory: entry?.cwd ?? '', agent: entry === undefined ? '' : nameOf(entry.agentId) }
    }
    const canPick = createSnapshotStore(false)
    let filePicker: FilePickerService | undefined
    scope.inject(['filePicker'], (withPicker) => {
      withPicker.effect(() => {
        filePicker = withPicker.filePicker
        canPick.set(true)
        return () => {
          filePicker = undefined
          canPick.set(false)
        }
      }, 'agent-sessions: file picker')
    })
    const pickFolder = async (options: Pick<PickOptions, 'title' | 'confirmLabel' | 'rememberKey'>): Promise<string | null> => {
      const picked = await filePicker?.pick({ ...options, mode: 'directory' })
      return picked?.paths[0] ?? null
    }
    const requests = new AgentRequests(scope, translate, askerOf)
    const preferences = scope.configForms.get<ConversationPreferences>(SETTINGS_NAMESPACE)
    const busyEnter = new BusyEnter(scope.configForms.get<ComposerPreferences>(COMPOSER_SETTINGS), preferences)
    const initiallyOpen = () => preferences.getSnapshot().value?.autoExpandReasoning === true
    scope.provide('chatReasoning', { get initiallyOpen() { return initiallyOpen() } })
    scope.on('conversation/require-send-modifier', () => busyEnter.modEnter.getSnapshot() ? true : undefined)
    scope.effect(() => busyEnter.follow(), 'agent-sessions: busy Enter')
    const sessions: AgentSessions = new AgentSessions(scope, hostId, requests.update, translate, agentOf, busyEnter)
    const drafts = new AgentDrafts(
      scope, hostId, sessions, translate, agentOf, option => switchWords(option, translateSwitch)?.label ?? option.name,
    )
    const continuations = new Continuations({ ctx: scope, hostId, sessions, drafts, translate, agents })
    scope.effect(() => () => { drafts.dispose() }, 'agent-sessions: drafts')
    const markFacts = { entries: sessions.entries, choices: drafts.choices, agents: known, moves: sessions.moves.current }
    scope.effect(() => provideAgentMark(agentMark(markFacts, true)), 'agent-sessions: agent marks')
    scope.inject(['changesSources'], (reviewed) => {
      reviewed.effect(() => reviewed.changesSources.register(sessions.changes), 'agent-sessions: changed files')
    })
    scope.effect(() => planCommand(sessions, drafts, translate), 'agent-sessions: commands')
    scope.slots.inject('conversation.input.dock', () => scope.slots.register({
      name: 'conversation.input.dock', id: 'agent-dock', order: 5, locale: NS,
      inject: (sessionId: SessionId): AgentDockInjected => ({
        hooks: {
          deliveries: sessions.deliveries.current, states: sessions.states.current, agents, entries: sessions.entries,
          choices: drafts.choices, origins: drafts.origins.current,
        },
        sessionId,
        leaveOrigin: () => { drafts.origins.set(sessionId, undefined) },
        seeOrigin: () => { sessions.deliveries.seeOrigin(sessionId) },
        sendWaiting: () => sessions.sendWaiting(sessionId),
        stopTurn: async () => {
          const stopped = await sessions.session.cancel({ sessionId })
          if (!stopped.ok) throw stopped.error
        },
        resend: () => sessions.deliveries.resend(sessionId),
        refreshComposer: () => { sessions.deliveries.refreshComposer(sessionId) },
        putBack: () => { sessions.deliveries.putBack(sessionId) },
      }),
    }, AgentDock))
    scope.slots.inject('conversation.input.dock', () => scope.slots.register({
      name: 'conversation.input.dock', id: 'queue', order: 20, priority: QUEUE_STRIP_PRIORITY, locale: NS,
      inject: (sessionId: SessionId): QueueStripInjected => {
        const session = scope.sessions.scope(sessionId)
        const conversation = session?.get('conversation')
        if (session === undefined || conversation === undefined) throw /* plain-error: Only a strip on screen asks. */ new Error(`Session ${sessionId} is not open`)
        return {
          hooks: { states: sessions.states.current },
          aboutOf: message => sessions.aboutOf(sessionId, message),
          remove: itemId => conversation.updateQueue(itemId, { kind: 'remove' }),
          sendNow: itemId => sessions.owns(sessionId) ? sessions.sendNow(sessionId, itemId) : conversation.updateQueue(itemId, { kind: 'steer' }),
          takeBack: itemId => sessions.takeBack(sessionId, itemId),
          notify: (level, text) => { conversation.input.for(session).notify(level, text) },
          loadImage: attachment => scope.uiConversation.imageUrl(sessionId, attachment),
        }
      },
    }, QueueStrip))
    scope.slots.inject(SETTINGS_EXTRA_SLOT, () => scope.slots.register({
      name: SETTINGS_EXTRA_SLOT, key: SETTINGS_PAGES.chat, locale: NS,
      inject: (): ConversationSettingsInjected => ({
        hooks: { busyEnter: busyEnter.current, modEnter: busyEnter.modEnter, expandReasoning: {
          getSnapshot: initiallyOpen, subscribe: listener => preferences.subscribe(listener),
        } },
        setReasoning: (open) => {
          preferences.set('autoExpandReasoning', open).catch((error: unknown) => { console.warn('[agent-sessions] reasoning preference', error) })
        },
        requireModifier: (required) => {
          busyEnter.requireModifier(required).catch((error: unknown) => { console.warn('[agent-sessions] send shortcut was not saved', error) })
        },
        pick: (behavior) => {
          busyEnter.pick(behavior).catch((error: unknown) => { console.warn('[agent-sessions] what Enter does was not saved', error) })
        },
      }),
    }, ConversationSettings))
    const pills = new PillSources(scope, sessions, show, {
      view: (session, task) => show(sessions.openTask(session, task)),
      stop: (session, id) => sessions.tasks.stop(session, id), putAway: (session, ids) => sessions.tasks.putAway(session, ids),
    }, known, mode => modeWords(mode, translateMode).label)
    const openPills = createSnapshotStore<ReadonlyMap<SessionId, PillKey>>(new Map())
    const openPill = (session: SessionId, key: PillKey | undefined): void => {
      const next = new Map(openPills.getSnapshot())
      if (key === undefined) next.delete(session)
      else next.set(session, key)
      openPills.set(next)
    }
    const PillMark = agentMark(markFacts, false)
    scope.slots.inject('conversation.input.dock', () => scope.slots.register({
      name: 'conversation.input.dock', id: 'agent-pills', order: 15, locale: PILLS_NS,
      inject: (sessionId: SessionId): PillDockInjected => ({
        hooks: {
          pills: pills.of(sessionId), open: openPills, status: scope.uiSession.sessionStatus,
        }, sessionId, Mark: PillMark, setOpen: openPill,
        fileWords: scope.locale.bind('deliverables'),
        openResource: (url) => { scope.sidebarRight.openResource(url, { origin: sessionId }) },
        editGoal: (draft) => {
          const binding = scope.sessions.binding(sessionId)
          if (binding === undefined) return
          const input = scope.conversation.input.for(binding.ctx)
          input.setDraft(draft)
          input.focus()
        },
      }),
    }, PillDock))
    scope.slots.inject('tool.call.toolview', function* () {
      for (const key of SUBAGENT_CALLS) {
        yield scope.slots.register({
          name: 'tool.call.toolview', key, priority: TASK_CALL_PRIORITY, locale: 'conversation',
          inject: (sessionId: SessionId): TaskCallInjected => ({
            hooks: { pills: pills.of(sessionId) },
            showChild: async (id) => {
              const child = [...sessions.entries.getSnapshot()].find(([, entry]) => entry.ref.id === id)
              if (child) await show(child[0])
            },
            failed: (title, reason) => {
              const words = scope.locale.bind(PILLS_NS)
              return reason === '' ? `${title} ${words('task.failed')}` : words('task.failedFor', { title, reason })
            },
            cutShort: status => scope.locale.bind(PILLS_NS)(CUT_SHORT[status]),
          }),
        }, TaskCall)
      }
    })
    scope.slots.inject('conversation.chat.user.before', () => scope.slots.register({
      name: 'conversation.chat.user.before', locale: PILLS_NS, select: selectForge,
    }, SentForge))
    scope.slots.inject('conversation.chat.user.before', () => scope.slots.register({
      name: 'conversation.chat.user.before', locale: PILLS_NS, select: selectTaskBrief,
      inject: (): TaskBriefInjected => ({ hooks: { entries: sessions.entries }, show }),
    }, TaskBrief))
    scope.slots.inject('conversation.chat.node', () => scope.slots.register({
      name: 'conversation.chat.node', key: 'turn-trigger', priority: TASK_TRIGGER_PRIORITY, locale: 'chat',
      inject: (sessionId: SessionId): TaskTriggerInjected => {
        const { list } = scope.sessions
        return {
          hooks: {
            parent: {
              getSnapshot: () => mainConversationOf(list.getSnapshot().byId[sessionId]),
              subscribe: listener => list.subscribe(listener),
            },
          },
          brief: () => scope.locale.bind(PILLS_NS)('task.brief'),
        }
      },
    }, TaskTrigger))
    scope.effect(() => () => { sessions.moves.dispose() }, 'agent-sessions: planned moves')
    scope.slots.inject('conversation.chat.node', () => scope.slots.register({
      name: 'conversation.chat.node', key: 'turn-process', priority: TURN_HEADER_PRIORITY, locale: 'chat',
      inject: (): TurnHeaderInjected => ({
        hooks: { authors: sessions.authors, entries: sessions.entries, known, moves: sessions.moves.current },
      }),
    }, TurnHeader))
    scope.slots.inject('conversation.composer', () => scope.slots.register({
      name: 'conversation.composer', priority: TASK_BAR_PRIORITY, locale: PILLS_NS,
      select: selectTask,
      inject: (): TaskBarInjected => ({ pillsOf: session => pills.of(session), back: owner => pills.show(owner, show) }),
    }, TaskBar))
    scope.on('locale/change', () => { sessions.commands.relabel() })
    scope.slots.inject('conversation.chat.navigation', () => scope.slots.register({
      name: 'conversation.chat.navigation', locale: NS, select: () => true,
      inject: (): OutlineInjected => ({ hooks: { indexes: sessions.history.indexes, prompts: sessions.history.prompts } }),
    }, PromptNavigation))
    scope.slots.inject('conversation.chat.user-actions', () => scope.slots.register({
      name: 'conversation.chat.user-actions', id: 'agent-history', order: 10, locale: NS,
      inject: (): MessageActionsInjected => ({
        hooks: { entries: sessions.entries }, rewind: (session, to) => { sessions.history.choose(session, to) },
      }),
    }, MessageActions))
    const forkActions = (): ForkInjected => ({
      hooks: { entries: sessions.entries, states: sessions.states.current, replies: sessions.history.replies },
      fork: (session, workspace, boundary) => continuations.fork(session, workspace, boundary),
    })
    scope.slots.inject('conversation.chat.assistant-actions', () => scope.slots.register({
      name: 'conversation.chat.assistant-actions', id: 'agent-fork', order: 0, locale: NS, inject: forkActions,
    }, ForkAction))
    scope.slots.inject('conversation.input.dock', () => scope.slots.register({
      name: 'conversation.input.dock', id: 'agent-live-fork', order: 0, locale: NS, inject: forkActions,
    }, ForkAction))
    scope.slots.inject('conversation.chat.turn-usage', () => scope.slots.register({
      name: 'conversation.chat.turn-usage', locale: 'chat', inject: (): TurnUsageInjected => ({ hooks: { usages: sessions.usages } }),
    }, TurnUsage))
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
        formerOf: entry => sessions.formerOf(entry)?.name,
      }),
    }, EndingActions))
    scope.slots.inject('shell.overlay', () => scope.slots.register({
      name: 'shell.overlay', id: 'agent-rewind', locale: NS,
      inject: (): RewindDialogInjected => ({
        hooks: { rewinding: sessions.history.rewinding, prompts: sessions.history.prompts, entries: sessions.entries },
        rewind: (session, to, how) => sessions.history.rewind(session, to, how), leave: () => { sessions.history.leave() },
      }),
    }, RewindDialog))
    scope.effect(() => sessions.commands.register('fork', async (session) => {
      const entry = sessions.entries.getSnapshot().get(session)
      if (takerOf(agents.getSnapshot(), entry) === undefined) throw said('goOn.notNow')
      await continuations.goOnFrom(session)
    }), 'agent-sessions: fork command')
    const pickAdded = (): Promise<string | null> => pickFolder({
      title: translate('directory.pickTitle'), confirmLabel: translate('directory.pickConfirm'), rememberKey: 'conversation-directory',
    })
    scope.effect(() => sessions.commands.register('add-directory', async (session, input) => {
      const entry = sessions.entries.getSnapshot().get(session)
      if (entry?.actions.includes('add-directory') !== true) throw said('directory.notNow')
      const named = input.trim().replace(/^~(?=\/|$)/u, scope.remote.$host.home ?? '~')
      const picked = named === '' && canPick.getSnapshot() ? await pickAdded() : named
      if (picked === null) return
      if (picked === '') throw said('directory.needsPath')
      const result = await scope.remote.oaConversation.addDirectory(sessions.refOf(session), picked)
      if (!result.ok) throw explained(result.error, 'add-directory', translate)
      const binding = scope.sessions.binding(session)
      if (binding !== undefined) scope.conversation.input.for(binding.ctx).notify('info', translate('directory.added', { path: picked }))
    }), 'agent-sessions: add directory command')
    scope.effect(() => scope.sessionSources.register(sessions), 'agent-sessions: Session source')
    scope.effect(() => scope.uiSession.sessionStatus.addReading(sessions.reading), 'agent-sessions: unread replies')
    scope.remoteAccess.grant('session', sessions.grants)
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
    scope.effect(() => follow(scope, {
      name: 'agent Session index', open: signal => scope.remote.oaSessionIndex.follow({ hostId }, signal),
      keyOf: entry => entry.ref.id, removedKey: ref => ref.id,
      changed: (entries) => { sessions.update(entries) },
    }), 'agent-sessions: index')
    scope.inject(['settingsPanel'], (settings) => {
      settings.effect(() => settings.settingsPanel.describeRows(SETTINGS_PAGES.chat, () => [{
        anchor: 'sendShortcut', words: [translate('sendShortcut.title'), 'enter', 'ctrl', 'cmd'],
      }, {
        anchor: BUSY_ENTER_ANCHOR, words: [translate('busyEnter.title'), ...(['steer', 'queue', 'interrupt'] as const).map(value => translate(`busyEnter.${value}`)), 'enter'],
      }, { anchor: REASONING_ANCHOR, words: [translate('reasoning.title'), translate('reasoning.group')] }]), 'agent-sessions: settings search')
    })
    const limits = async (session: SessionId): Promise<readonly AccountLimit[] | undefined> => {
      const entry = sessions.entries.getSnapshot().get(session)
      const agent = agentOf(entry?.agentId)
      if (entry === undefined || agent?.capabilities.includes('limits') !== true) return undefined
      const { agentId, supplierId, cwd } = entry
      // A connection by key has no allowances of an account.
      if (supplierId !== undefined && !agent.suppliers.some(({ id, official }) => id === supplierId && official)) return undefined
      const query = { hostId, agentId, cwd, ...supplierId === undefined ? {} : { supplierId } }
      const result = await scope.remote.oaAgentCatalog.limits(query)
      if (!result.ok) throw explained(result.error, 'read', translate)
      return result.value
    }
    scope.provide('agentSessions', {
      profiles: profilePanel(known, async (request, cwd) => {
        const result = await scope.remote.oaAgentCatalog.profiles({ hostId, ...(cwd && { cwd }) }, request)
        if (!result.ok) throw explained(result.error, request.kind === 'list' ? 'read' : 'configure', translate)
        return result.value
      }, mode => modeWords(mode, translateMode), translate, () => {
        scope.get('settingsPanel')?.open(SETTINGS_PAGES.agentPresets)
      }, async (agentId, supplierId, modelId, cwd) => {
        const result = await scope.remote.oaAgentCatalog.options({ hostId, agentId, supplierId, modelId, cwd: cwd ?? scope.remote.$host.home ?? '/' })
        if (!result.ok) throw explained(result.error, 'read', translate)
        return result.value.filter(option => option.category !== 'planning')
      }, option => switchWords(option, translateSwitch)),
      agents, known,
      problemOf: agent => problemOf(agent, translate), modeWords: mode => modeWords(mode, translateMode),
      switchWords: option => switchWords(option, translateSwitch),
      sessions: sessions.entries, choices: drafts.choices,
      planReviews: requests.planReviews,
      offers: drafts.offers.current, look: (draft) => { drafts.offers.look(draft) },
      lookAgain: (draft) => { drafts.offers.lookAgain(draft) },
      keepDrafts: (kept) => { drafts.keep(kept) },
      states: sessions.states.current, configure: (session, choice) => sessions.configure(session, choice),
      busyEnter: busyEnter.current, modEnter: busyEnter.modEnter, enterKeys: isAwaiting => busyEnter.keys(isAwaiting),
      moves: sessions.moves.current, planMove: (session, to) => { sessions.moves.plan(session, to) },
      limits, settingsOf: session => sessions.settingsOf(session),
      startingSettingsOf: session => sessions.startingSettingsOf(session),
      change: (session, change) => sessions.states.change(session, change),
      choose: (draft, choice) => { drafts.choose(draft, choice) },
      copyDraft: (from, to) => drafts.copy(from, to),
      showStarted: show => drafts.showStarted(show),
      showSessions: (bring) => {
        showSession = bring
        return () => { if (showSession === bring) showSession = undefined }
      },
      knowOpen: (isOpen) => {
        sessions.isOpen = isOpen
        return () => { if (sessions.isOpen === isOpen) sessions.isOpen = undefined }
      },
      openBlanks: (open) => {
        continuations.openBlank = open
        return () => { if (continuations.openBlank === open) continuations.openBlank = undefined }
      },
      forge: sessions.forge,
      importable: () => continuations.importable(), takeOver: found => continuations.takeOver(found),
      onCommand: (action, run) => sessions.commands.register(action, run),
      async stopCommand(session, taskId) {
        const task = sessions.states.current.getSnapshot().get(session)?.tasks?.find(item => item.id === taskId)
        if (task?.kind !== 'command' || task.status !== 'running' || !task.actions.includes('stop-task')) return false
        await sessions.tasks.stop(session,task.id)
        return true
      },
      async replayTests(session, callId, execute, signal) {
        const result = await scope.remote.oaConversation.replayTests(sessions.refOf(session),callId,execute,signal)
        return result.ok ? result.value : null
      },
      async projectContent(session, path, part, signal) {
        const result = await scope.remote.oaConversation.projectContent(sessions.refOf(session), path, part, signal)
        return result.ok ? result.value : undefined
      },
      detach: session => sessions.detach(session),
      setArchived: (session, archived) => sessions.setArchived(session, archived),
      refresh: async () => {
        const result = await scope.remote.oaAgentCatalog.refresh({ hostId })
        if (result.ok) return
        // Why an agent stays away says more than that the request failed.
        const away = agents.getSnapshot().find(({ unreachable }) => unreachable !== undefined)
        if (away === undefined) throw explained(result.error, 'read', translate)
        throw /* plain-error: Shown to the user as it is. */ new Error(problemOf(away, translate), { cause: result.error })
      },
    } satisfies AgentSessionsService)
  })
  return unmount
}
