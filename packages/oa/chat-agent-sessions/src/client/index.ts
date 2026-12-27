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
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import remote from '@openatelier/agent-directory/remote'
import type { AgentEntry, AgentId } from '@openatelier/agent-contracts/public'
import type {} from '@openatelier/hosts/client/contract'
import { SETTINGS_NAMESPACE, type ConversationPreferences } from '../settings.ts'
import { registerAddDirectory } from './directory/add-directory.ts'
import { agentsService } from './directory/agents-service.ts'
import { AgentDrafts } from './directory/drafts.ts'
import { draftsService } from './directory/drafts-service.ts'
import { Continuations } from './directory/origins.ts'
import { registerAgents, registerCommands, registerSessions } from './directory/register.ts'
import { sessionsService } from './directory/sessions-service.ts'
import { pillDictionaries, PILLS_NS } from './dock/locales.ts'
import { registerEndings } from './endings/register.ts'
import { activityService } from './history/activity-service.ts'
import { registerHistory, registerRows } from './history/register.ts'
import { dictionaries, NS } from './locales.ts'
import { agentMark } from './mark.tsx'
import { modeDictionaries, MODES_NS } from './modes/locales.ts'
import { plansService } from './permission/plans-service.ts'
import { BusyEnter, type ComposerPreferences } from './queue/busy-enter.ts'
import { registerQueue, registerSettings } from './queue/register.ts'
import { AgentRequests, type Asker } from './requests.ts'
import { registerRewind } from './rewind/register.ts'
import { sendingService } from './send/sending-service.ts'
import type { AgentSessionsService, ShowSession } from './service.ts'
import { settingsService } from './settings/settings-service.ts'
import { AgentSessions } from './source.ts'
import { switchDictionaries, SWITCHES_NS } from './switches/locales.ts'
import { switchWords } from './switches/words.ts'
import { registerTasks } from './tasks/register.ts'
import type { WindowParts } from './window-parts.ts'

export type { AgentChoice, AgentSessionsService, ShowStarted } from './service.ts'

/** Services of the conversation interface and the Host the directory belongs to. */
export const inject = [
  'remote', 'sessions', 'sessionSources', 'conversation', 'uiConversation', 'slots', 'approvalRequests', 'questionRequests',
  'sidebarRight', 'locale', 'configForms', 'hosts', 'remoteAccess', 'uiSession', 'uiWorkspace', 'uiSession.sessionStatus',
  'oaBackend',
]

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
  let showSession: ShowSession | undefined
  const show: ShowSession = async (session) => { await showSession?.(session) }
  registerRows(ctx, show)
  ctx.inject(['remote.oaAgentCatalog', 'remote.oaSessionIndex', 'remote.oaConversation'], (scope) => {
    const hostId = scope.hosts.local
    const known = createSnapshotStore<readonly AgentEntry[]>([])
    const agents = createSnapshotStore<readonly AgentEntry[]>([])
    const translate = scope.locale.bind(NS)
    const translateMode = scope.locale.bind(MODES_NS)
    const translateSwitch = scope.locale.bind(SWITCHES_NS)
    const agentOf = (id: AgentId | undefined): AgentEntry | undefined => known.getSnapshot().find(agent => agent.id === id)
    const nameOf = (id: AgentId): string => agentOf(id)?.label ?? id
    const askerOf = (id: SessionId): Asker => {
      const entry = sessions.entries.getSnapshot().get(id)
      return { directory: entry?.cwd ?? '', agent: entry === undefined ? '' : nameOf(entry.agentId) }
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
    const parts: WindowParts = {
      scope, hostId, sessions, drafts, continuations, requests, busyEnter, preferences, agents, known, agentOf, markFacts,
      translate, translateMode, translateSwitch, show,
      showWith: (bring) => {
        showSession = bring
        return () => { if (showSession === bring) showSession = undefined }
      },
    }
    registerQueue(parts)
    registerSettings(parts)
    registerHistory(parts)
    registerTasks(parts)
    registerRewind(parts)
    registerEndings(parts)
    registerCommands(parts)
    registerAddDirectory(parts)
    registerSessions(parts)
    registerAgents(parts)
    scope.provide('agentSessions', {
      ...agentsService(parts), ...sessionsService(parts), ...plansService(parts), ...sendingService(parts), ...draftsService(parts),
      ...settingsService(parts), ...activityService(parts),
    } satisfies AgentSessionsService)
  })
  return unmount
}
