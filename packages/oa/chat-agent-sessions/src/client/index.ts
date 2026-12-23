/** Conversations of the agent directory in the conversation interface every Session uses. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-remote-access/client'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { provideAgentMark } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ComposerChainProps } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-session-status/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-tool/client'
import type { PromptContentPart } from '@deepseek-ai/dsh-api-session-controller/types'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import remote from '@openatelier/agent-directory/remote'
import type { AccountLimit, AgentEntry, AgentId, SessionEntry } from '@openatelier/agent-contracts/public'
import type {} from '@openatelier/hosts/client/contract'
import type {} from '@openatelier/settings/client'
import { AgentDock, type AgentDockInjected } from './dock/AgentDock.tsx'
import { EndingActions, GoOnWriting, type EndingAction, type EndingActionsInjected } from './endings/EndingActions.tsx'
import { ownCommands } from './directory/actions.ts'
import { AgentDrafts } from './directory/drafts.ts'
import { follow } from './directory/follow.ts'
import { explained, problemOf, supplierProblemOf } from './errors.ts'
import { ExtensionsSection, type ExtensionsInjected } from './extensions/ExtensionsSection.tsx'
import { extensionDictionaries, EXTENSIONS_NS } from './extensions/locales.ts'
import { modeDictionaries, MODES_NS } from './modes/locales.ts'
import { modeWords } from './modes/words.ts'
import { switchDictionaries, SWITCHES_NS } from './switches/locales.ts'
import { switchWords } from './switches/words.ts'
import { Extensions } from './extensions/store.ts'
import { dictionaries, NS, type AgentSessionsKey } from './locales.ts'
import { NoticeRow, OpenParent } from './notice/NoticeRow.tsx'
import { noticeDefinition } from './notice/notice.ts'
import { AgentRequests, type Asker } from './requests.ts'
import { scopesOf } from './directory/history.ts'
import { canGoOnFrom, Continuations } from './directory/origins.ts'
import { UNTRUSTED } from './directory/trust.ts'
import { MessageActions, type MessageActionsInjected } from './history/MessageActions.tsx'
import { RewindDialog, type RewindDialogInjected } from './history/RewindDialog.tsx'
import { agentMark } from './mark.tsx'
import type { NoticeInjected } from './notice/NoticeRow.tsx'
import type { AgentSessionsService, ShowSession } from './service.ts'
import { TaskCall, type TaskCallInjected } from './tasks/TaskCall.tsx'
import { PlanCall } from './plan/PlanCall.tsx'
import { PLAN_CALL, TASK_CALL } from './transcript/tool-call.ts'
import { TaskBar, TaskDock, type TaskActions, type TaskBarInjected, type TaskDockInjected } from './tasks/TaskDock.tsx'
import { isTaskSession } from './tasks/tasks.ts'
import { AgentSessions } from './source.ts'

export type { AgentChoice, AgentSessionsService, ShowStarted } from './service.ts'

/** Services of the conversation interface and the Host the directory belongs to. */
export const inject = [
  'remote', 'sessions', 'sessionSources', 'conversation', 'uiConversation', 'slots', 'approvalRequests', 'questionRequests',
  'sidebarRight', 'locale', 'hosts', 'remoteAccess', 'uiSession', 'uiWorkspace', 'uiSession.sessionStatus',
]

/** Above an approval, below the card's own takeover of a tab that is read-only as a whole. */
const TASK_BAR_PRIORITY = 5

/** Id of the settings page. */
const EXTENSIONS_SECTION = 'agent-extensions'

/**
 * Mount the directory's Remote services and offer its Sessions to the conversation interface.
 * @param ctx - browser plugin scope.
 * @returns release of the Remote services.
 */
export async function apply(ctx: Context): Promise<() => Promise<void>> {
  const unmount = await ctx.remote.$mount(remote)
  ctx.effect(() => ctx.locale.register(NS, dictionaries), 'agent-sessions: dictionaries')
  ctx.effect(() => ctx.locale.register(EXTENSIONS_NS, extensionDictionaries), 'agent-sessions: extension dictionaries')
  ctx.effect(() => ctx.locale.register(MODES_NS, modeDictionaries), 'agent-sessions: mode dictionaries')
  ctx.effect(() => ctx.locale.register(SWITCHES_NS, switchDictionaries), 'agent-sessions: switch dictionaries')
  ctx.uiConversation.events.register(noticeDefinition)
  let showSession: ShowSession | undefined
  const show: ShowSession = async (session) => { await showSession?.(session) }
  ctx.slots.inject('conversation.chat.node', () => ctx.slots.register({
    name: 'conversation.chat.node', key: 'agent-notice', locale: NS, inject: (): NoticeInjected => ({ show }),
  }, NoticeRow))
  ctx.slots.inject('conversation.chat.inherited-history.actions', () => ctx.slots.register({
    name: 'conversation.chat.inherited-history.actions', id: 'agent-original', order: 0, locale: NS, inject: (): NoticeInjected => ({ show }),
  }, OpenParent))
  ctx.slots.inject('tool.call.toolview', () => ctx.slots.register({ name: 'tool.call.toolview', key: PLAN_CALL, locale: NS }, PlanCall))
  ctx.inject(['remote.oaAgentCatalog', 'remote.oaSessionIndex', 'remote.oaConversation', 'remote.oaAgentExtensions'], (scope) => {
    const hostId = scope.hosts.local
    const agents = createSnapshotStore<readonly AgentEntry[]>([])
    let listed: readonly SessionEntry[] = []
    const translate = scope.locale.bind(NS)
    const translateMode = scope.locale.bind(MODES_NS)
    const translateSwitch = scope.locale.bind(SWITCHES_NS)
    const agentOf = (id: AgentId | undefined): AgentEntry | undefined => agents.getSnapshot().find(agent => agent.id === id)
    const nameOf = (id: AgentId): string => agentOf(id)?.label ?? id
    const said = (key: AgentSessionsKey): Error => /* plain-error: Shown to the user as it is. */ new Error(translate(key))
    const askerOf = (id: SessionId): Asker => {
      const entry = sessions.entries.getSnapshot().get(id)
      const modes = (agentOf(entry?.agentId)?.modes ?? []).map(mode => ({
        ...modeWords(mode, translateMode), id: mode.id, unattended: mode.unattended,
      }))
      const inUse = sessions.states.current.getSnapshot().get(id)?.config?.find(option => option.category === 'mode')
      const modeId = inUse?.type === 'select' ? inUse.currentValue : entry?.modeId
      return {
        directory: entry?.cwd ?? '', agent: entry === undefined ? '' : nameOf(entry.agentId), modes, ...modeId === undefined ? {} : { modeId },
      }
    }
    // The Host opens its own dialog, which a page elsewhere may not ask for.
    const canPick = createSnapshotStore(false)
    const requests = new AgentRequests(scope, translate, askerOf)
    const sessions: AgentSessions = new AgentSessions(scope, hostId, requests.update, translate, agentOf)
    const drafts = new AgentDrafts(
      scope, hostId, sessions, translate, agentOf, option => switchWords(option, translateSwitch)?.label ?? option.name,
    )
    const continuations = new Continuations({ ctx: scope, hostId, sessions, drafts, translate, nameOf })
    // DSH lists and opens the Sessions of the agent it runs itself, and only the catalog says which that is.
    const update = (): void => {
      const embedded = new Set(agents.getSnapshot().filter(agent => agent.embedded === true).map(agent => agent.id))
      if (agents.getSnapshot().length > 0) sessions.update(listed.filter(entry => !embedded.has(entry.agentId)))
    }
    scope.effect(() => () => { drafts.dispose() }, 'agent-sessions: drafts')
    scope.effect(() => provideAgentMark(agentMark({ entries: sessions.entries, choices: drafts.choices, agents })), 'agent-sessions: agent marks')
    scope.effect(() => ownCommands(sessions, drafts, translate), 'agent-sessions: commands')
    scope.slots.inject('conversation.input.dock', () => scope.slots.register({
      name: 'conversation.input.dock', id: 'agent-dock', order: 5, locale: NS,
      inject: (sessionId: SessionId): AgentDockInjected => ({
        hooks: {
          deliveries: sessions.deliveries.current, states: sessions.states.current, agents, entries: sessions.entries,
          answered: sessions.answered, choices: drafts.choices, origins: drafts.origins.current,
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
    const taskActions: TaskActions = {
      view: (session, task) => show(sessions.openTask(session, task)),
      stop: (session, id) => sessions.tasks.stop(session, id), putAway: (session, id) => sessions.tasks.putAway(session, id),
    }
    scope.slots.inject('conversation.input.dock', () => scope.slots.register({
      name: 'conversation.input.dock', id: 'agent-tasks', order: 4, locale: NS,
      inject: (sessionId: SessionId): TaskDockInjected => ({
        hooks: { states: sessions.states.current, unfolded: sessions.tasks.unfolded }, sessionId, actions: taskActions,
        fold: (session, isUnfolded) => { sessions.tasks.fold(session, isUnfolded) },
      }),
    }, TaskDock))
    scope.slots.inject('tool.call.toolview', () => scope.slots.register({
      name: 'tool.call.toolview', key: TASK_CALL, locale: NS,
      inject: (): TaskCallInjected => ({ hooks: { states: sessions.states.current }, view: taskActions.view }),
    }, TaskCall))
    scope.slots.inject('conversation.composer', () => scope.slots.register({
      name: 'conversation.composer', priority: TASK_BAR_PRIORITY, locale: NS,
      select: ({ sessionId }: ComposerChainProps) => sessionId !== undefined && isTaskSession(sessionId) ? {} : null,
      inject: (): TaskBarInjected => ({
        hooks: { opened: sessions.tasks.opened, states: sessions.states.current }, stop: taskActions.stop,
      }),
    }, TaskBar))
    scope.effect(() => sessions.commands.register('tasks', (session) => {
      const tasks = sessions.states.current.getSnapshot().get(session)?.tasks ?? []
      if (tasks.length === 0) throw said('tasks.none')
      sessions.tasks.fold(session, true)
    }), 'agent-sessions: tasks command')
    scope.slots.inject('conversation.chat.user-actions', () => scope.slots.register({
      name: 'conversation.chat.user-actions', id: 'agent-history', order: 10, locale: NS,
      inject: (): MessageActionsInjected => ({
        hooks: { entries: sessions.entries, agents }, rewind: (session, to) => { sessions.history.choose(session, to) },
        goOn: (session, until) => continuations.goOnFrom(session, until),
      }),
    }, MessageActions))
    const helpAfter = async (session: SessionId, action: EndingAction): Promise<void> => {
      if (action === 'another') {
        await continuations.goOnFrom(session)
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
      inject: (): EndingActionsInjected => ({ hooks: { entries: sessions.entries, agents }, act: helpAfter }),
    }, EndingActions))
    scope.slots.inject('shell.overlay', () => scope.slots.register({
      name: 'shell.overlay', id: 'agent-rewind', locale: NS,
      inject: (): RewindDialogInjected => ({
        hooks: { rewinding: sessions.history.rewinding, prompts: sessions.history.prompts, entries: sessions.entries },
        rewind: (session, to, how) => sessions.history.rewind(session, to, how), leave: () => { sessions.history.leave() },
      }),
    }, RewindDialog))
    scope.effect(() => sessions.commands.register('rewind', (session) => {
      if (scopesOf(sessions.entries.getSnapshot().get(session)).length === 0) throw said('rewind.notNow')
      sessions.history.choose(session, undefined)
    }), 'agent-sessions: rewind command')
    scope.effect(() => sessions.commands.register('fork', async (session) => {
      const entry = sessions.entries.getSnapshot().get(session)
      if (!agents.getSnapshot().some(agent => canGoOnFrom(agent, entry))) throw said('goOn.notNow')
      await continuations.goOnFrom(session)
    }), 'agent-sessions: fork command')
    scope.effect(() => sessions.commands.register('add-directory', async (session, input) => {
      const entry = sessions.entries.getSnapshot().get(session)
      if (entry?.actions.includes('add-directory') !== true) throw said('directory.notNow')
      const named = input.trim().replace(/^~(?=\/|$)/u, scope.remote.$host.home ?? '~')
      const picked = named === '' && canPick.getSnapshot() ? await scope.uiWorkspace.pickDirectory() : named
      if (picked === null) return
      if (picked === '') throw said('directory.needsPath')
      const adding = () => scope.remote.oaConversation.addDirectory(sessions.refOf(session), picked)
      const result = await sessions.trust.retry(session, adding, picked)
      const failure: string | undefined = result.ok ? undefined : result.error.code
      if (failure === UNTRUSTED) throw said('directory.refused')
      if (!result.ok) throw explained(result.error, translate)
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
        agents.set(entries.toSorted((left, right) => left.order - right.order))
        update()
      },
    }), 'agent-sessions: catalog')
    scope.effect(() => follow(scope, {
      name: 'agent Session index', open: signal => scope.remote.oaSessionIndex.follow({ hostId }, signal),
      keyOf: entry => entry.ref.id, removedKey: ref => ref.id,
      changed: (entries) => {
        listed = entries
        update()
      },
    }), 'agent-sessions: index')
    const extensions = new Extensions(scope, hostId, translate)
    scope.effect(() => extensions.follow(), 'agent-sessions: extensions')
    scope.remoteAccess.whenAccess('directoryPicker/pick', () => {
      canPick.set(true)
      return () => { canPick.set(false) }
    })
    scope.slots.inject('settings.section', () => scope.slots.register({
      name: 'settings.section', id: EXTENSIONS_SECTION, order: 22, label: () => scope.locale.bind(EXTENSIONS_NS)('nav'), locale: EXTENSIONS_NS,
      inject: (): ExtensionsInjected => ({
        hooks: { extensions: extensions.state, agents, canPick }, actions: extensions,
        pickDirectory: () => scope.uiWorkspace.pickDirectory(),
      }),
    }, ExtensionsSection))
    scope.inject(['settingsPanel'], (settings) => {
      const open = (): void => { settings.settingsPanel.open(EXTENSIONS_SECTION) }
      for (const action of ['plugins', 'memory'] as const) {
        settings.effect(() => sessions.commands.register(action, open), `agent-sessions: ${action} command`)
      }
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
      if (!result.ok) throw explained(result.error, translate)
      return result.value
    }
    scope.provide('agentSessions', {
      agents, problemOf: agent => problemOf(agent, translate), modeWords: mode => modeWords(mode, translateMode),
      switchWords: option => switchWords(option, translateSwitch),
      supplierProblemOf: supplier => supplierProblemOf(supplier, translate), sessions: sessions.entries, choices: drafts.choices,
      planReviews: requests.planReviews,
      offers: drafts.offers.current, look: (draft) => { drafts.offers.look(draft) },
      lookAgain: (draft) => { drafts.offers.lookAgain(draft) },
      keepDrafts: (kept) => { drafts.keep(kept) },
      states: sessions.states.current, configure: (session, choice) => sessions.configure(session, choice),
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
      openBlanks: (open) => {
        continuations.openBlank = open
        return () => { if (continuations.openBlank === open) continuations.openBlank = undefined }
      },
      importable: () => continuations.importable(), takeOver: (found, ask) => continuations.takeOver(found, ask),
      onCommand: (action, run) => sessions.commands.register(action, run),
      setArchived: (session, archived) => sessions.setArchived(session, archived),
      refresh: async () => {
        const result = await scope.remote.oaAgentCatalog.refresh({ hostId })
        if (!result.ok) throw result.error
      },
      recheck: () => {
        const troubled = agents.getSnapshot().filter(({ suppliers }) => suppliers.some(({ problem }) => problem !== undefined))
        for (const { id: agentId } of troubled) {
          void scope.remote.oaAgentCatalog.recheck({ hostId, agentId }).then((result) => {
            if (!result.ok) console.warn('[agent-sessions] the connections were not looked at again', result.error)
          })
        }
      },
    } satisfies AgentSessionsService)
  })
  return unmount
}
