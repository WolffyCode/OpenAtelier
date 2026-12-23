/** Project DSH metadata without opening a session or retaining its log. */
import type { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import type {} from '@deepseek-ai/dsh-api-remote-access/client'
import type {} from '@deepseek-ai/dsh-api-workspace-controller/client'
import type {} from '@deepseek-ai/dsh-client-ui-session-status/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type {} from '@openatelier/chat-agent-sessions/client/service'
import type { AgentEntry, SessionEntry } from '@openatelier/agent-contracts/public'
import type {} from '@openatelier/file-picker/client/contract'
import type {} from '@openatelier/hosts/client/contract'
import type {} from '@openatelier/canvas/client/contract'
import { isUnassignedWorkspace } from '@openatelier/chat-composer-model/unassigned-workspace'
import { toOaSessionId } from '@openatelier/chat-content-embedded/session-ids'
import type { Capability, Catalog, Edge, Id, ProjectId, TreeSession, Source, Status } from '@openatelier/chat-tree-model'
import { z } from 'zod'

const target = z.object({ target: z.object({ type: z.literal('session'), session: z.string().min(1) }) })

function interaction(kind?: string): Pick<Status, 'pending'> {
  if (kind === 'approval' || kind === 'plan-review' || kind === 'question') return { pending: kind }
  return {}
}

/** What the tree may do with a Session of a directory agent: what the agent offers for it now. */
function agentCapabilities({ actions, archived, parent }: SessionEntry): Capability[] {
  const can: Capability[] = ['open', 'reveal']
  if (parent && !archived) can.push('detach')
  if (!parent && actions.includes('rename')) can.push('rename')
  if (actions.includes('cancel')) can.push('stop')
  if (!archived && actions.includes('archive')) can.push('archive')
  if (archived && actions.includes('unarchive')) can.push('restore')
  return can
}

function cliOf(agent: AgentEntry | undefined): Pick<TreeSession, 'cli'> {
  return agent === undefined ? {} : { cli: { id: agent.icon ?? agent.id, name: agent.label } }
}

type Permission = ReturnType<Context['remoteAccess']['source']>

function project(ctx: Context, allows: (source: Permission) => boolean): Catalog {
  const list = ctx.sessions.list.getSnapshot()
  const workspaces = ctx.workspaces.list.getSnapshot()
  const table = ctx.uiSession.sessionStatus.getSnapshot()
  const detached = new Map(workspaces.detached?.map(record => [record.sessionId, record]))
  const archived = new Set(workspaces.archivedSessionIds)
  const membership = new Map<Id, ProjectId>()
  const projectAt = new Map<string, ProjectId>()
  const agentSessions = ctx.agentSessions.sessions.getSnapshot()
  const agents = ctx.agentSessions.agents.getSnapshot()
  const embeddedAgent = agents.find(agent => agent.embedded === true)
  // The workspace for no project is no project: its conversations are listed under 「对话」, in every tree.
  const projects = workspaces.items.filter(workspace => !isUnassignedWorkspace(workspace)).map((workspace) => {
    const id = brandString<ProjectId>(workspace.workspaceId)
    projectAt.set(workspace.path, id)
    for (const member of workspace.sessionIds) membership.set(toOaSessionId(member), id)
    const can: Capability[] = ['new', 'reveal']
    const allowed = (action: string) => allows(ctx.remoteAccess.source('workspace', workspace.workspaceId, action))
    if (allowed('workspace/rename')) can.push('rename')
    if (allowed('workspace/archiveAllSessions')) can.push('archive')
    return {
      id, path: workspace.path, title: workspace.title, createdAt: Date.parse(workspace.createdAt),
      availability: 'unknown' as const, can,
    }
  })
  const sessions: TreeSession[] = []
  const edges: Edge[] = []
  const listed = new Set(list.ids)
  const summaries = Object.values(list.byId)
  const children = new Map<string, string[]>()
  const hidden = new Set<string>()
  for (const summary of summaries) {
    if (summary.blank || summary.origin === 'side' || (!listed.has(summary.id) && summary.origin !== 'subagent')) {
      hidden.add(summary.id)
    }
    if (summary.origin === 'subagent' && summary.parentId && !detached.has(summary.id)) {
      const ids = children.get(summary.parentId) ?? []
      ids.push(summary.id)
      children.set(summary.parentId, ids)
    }
  }
  // A filtered parent still exists. Its descendants cannot be promoted as deleted-parent roots.
  for (const parent of hidden) {
    for (const id of children.get(parent) ?? []) hidden.add(id)
  }
  for (const summary of summaries) {
    if (hidden.has(summary.id)) continue
    const id = toOaSessionId(summary.id)
    const archivedAt = workspaces.archivedAtById?.[summary.id]
    const flags = table.get(summary.id)
    const projections = list.projectionsBySession[summary.id]?.values
    const lastPromptAt = projections?.sessionListMetadata?.lastPromptAt
    const lastPrompt = lastPromptAt == null ? {} : { lastPromptAt }
    const timing = projections?.subagentTiming
    const lastActiveAt = timing?.active?.through ?? timing?.lastTurnEndedAt
    const agentSession = agentSessions.get(summary.id)
    const release = detached.get(summary.id)
    if (release?.workspaceId && !membership.has(id)) membership.set(id, brandString<ProjectId>(release.workspaceId))
    if (!release && summary.origin === 'subagent') {
      if (!summary.parentId) continue
      const role = agentSession?.parent ? 'logical' : 'agent'
      edges.push({ role, parent: toOaSessionId(summary.parentId), child: id, order: summary.createdAt ?? Number.MAX_SAFE_INTEGER })
    }
    for (const child of projections?.subagentCatalog ?? []) {
      if (child.mode === 'external' || detached.has(child.id)) continue
      edges.push({ role: 'agent', parent: id, child: toOaSessionId(child.id), order: child.createdAt })
    }
    if (agentSession !== undefined) {
      const { cwd, archived: isArchived } = agentSession
      sessions.push({
        id, kind: 'ordinary', title: summary.title?.trim() || null, project: projectAt.get(cwd) ?? null,
        archived: isArchived, cwd, ...lastPrompt, lastActiveAt: agentSession.updatedAt,
        can: agentCapabilities(agentSession), ...cliOf(agents.find(agent => agent.id === agentSession.agentId)),
        status: {
          running: summary.running, unread: false, failed: agentSession.status === 'error',
          ...interaction(flags?.pendingInteraction?.kind ?? (agentSession.status === 'needs-input' ? 'approval' : undefined)),
        },
      })
      continue
    }
    const title = summary.origin === 'subagent' ? summary.displayTitle : summary.title
    const allowed = (action: string) => allows(ctx.remoteAccess.source('session', summary.id, action))
    const can: Capability[] = ['open']
    if (!release && summary.origin === 'subagent' && summary.parentId && summary.cwd && !archived.has(summary.id)
      && ctx.sessions.subagentAddress(summary.id)?.mode === 'continuable' && allowed('workspace/detachSubagent')) {
      can.push('detach')
    }
    if (allowed('session/rename')) can.push('rename')
    if (allowed('session/cancel')) can.push('stop')
    if (allowed('workspace/archiveSession')) can.push('archive')
    if (allowed('workspace/unarchiveSession')) can.push('restore')
    if (allowed('workspace/pinSession')) can.push('pin')
    if (allowed('workspace/unpinSession')) can.push('unpin')
    if (allowed('sessionStatus/mark') && ctx.uiSession.sessionStatus.readingReady.getSnapshot()) can.push('read', 'unread')
    // The forest assigns a child its parent's project after this projection.
    if (summary.cwd) can.push('reveal')
    sessions.push({
      id, kind: 'ordinary', title: title?.trim() || null, project: membership.get(id) ?? null,
      archived: archived.has(summary.id), can,
      ...(release ? { detached: { parent: toOaSessionId(release.parentId), at: release.detachedAt } } : {}),
      ...(archivedAt === undefined ? {} : { archivedAt }),
      ...(summary.createdAt === undefined ? {} : { createdAt: summary.createdAt }),
      ...cliOf(embeddedAgent),
      status: {
        running: flags?.running ?? summary.running, unread: flags?.completionUnread ?? false,
        failed: flags?.completionFailed ?? false, ...interaction(flags?.pendingInteraction?.kind),
      },
      ...(summary.cwd ? { cwd: summary.cwd } : {}),
      ...lastPrompt,
      ...(lastActiveAt === undefined ? {} : { lastActiveAt }),
    })
  }
  const open = new Set<Id>()
  const focus = ctx.canvas.focused.getSnapshot()
  let active: Id | undefined
  for (const component of ctx.canvas.components.getSnapshot()) {
    if (component.kind !== 'openatelier.chat' || component.status !== 'open') continue
    if (component.hostId && component.hostId !== ctx.hosts.local) continue
    const parsed = target.safeParse(component.state)
    if (!parsed.success) continue
    const id = brandString<Id>(parsed.data.target.session)
    open.add(id)
    if (component.id === focus?.componentId) active = id
  }
  const link = ctx.hostStatus.local.status.getSnapshot()
  let connection: Catalog['connection'] = { phase: 'ready' }
  if (link.state === 'reconnecting' || link.state === 'failed') {
    const next = link.state === 'reconnecting' ? link.nextAt : undefined
    connection = next === undefined ? { phase: 'offline' } : { phase: 'offline', retryAt: next }
  } else if (link.state === 'starting' || list.phase !== 'ready' || workspaces.phase !== 'ready') {
    connection = { phase: 'loading' }
  }
  return {
    sessions, edges, projects, open: [...open], connection, ...(active ? { active } : {}),
    canPick: ctx.get('filePicker') !== undefined,
    pinnedSessionIds: workspaces.pinnedSessionIds.map(toOaSessionId),
    archiveOrder: workspaces.archivedSessionIds.map(toOaSessionId),
    searchLimit: ctx.sessions.searchResultLimit,
  }
}

/** Share one projection across the tree tabs in a window.
 * @param ctx Client service scope.
 * @returns A catalog invalidated by authoritative changes.
 */
export function catalogSource(ctx: Context): Source<Catalog> {
  const listeners = new Set<() => void>()
  let current: Catalog | undefined
  const refresh = () => {
    current = undefined
    for (const listener of listeners) listener()
  }
  const permissions = new Map<Permission, () => void>()
  function read(): Catalog {
    if (current) return current
    const used = new Set<Permission>()
    const next = project(ctx, (source) => {
      used.add(source)
      return source.getSnapshot()
    })
    if (listeners.size) {
      for (const [source, stop] of permissions) {
        if (used.has(source)) continue
        stop()
        permissions.delete(source)
      }
      for (const source of used) {
        if (!permissions.has(source)) permissions.set(source, source.subscribe(refresh))
      }
    }
    current = next
    return next
  }
  const sources = [
    ctx.sessions.list, ctx.workspaces.list, ctx.uiSession.sessionStatus, ctx.uiSession.sessionStatus.readingReady,
    ctx.canvas.components,
    ctx.canvas.focused, ctx.hostStatus.local.status, ctx.agentSessions.sessions, ctx.agentSessions.agents,
  ]
  let stops: (() => void)[] = []
  return {
    getSnapshot: read,
    subscribe(listener) {
      if (listeners.size === 0) {
        stops = sources.map(source => source.subscribe(refresh))
        const picker = ctx.inject(['filePicker'], (scope) => {
          refresh()
          scope.effect(() => refresh, 'component-chat-tree: file picker')
        })
        stops.push(() => { void picker.dispose() })
      }
      listeners.add(listener)
      if (listeners.size === 1) {
        current = undefined
        read()
      }
      return () => {
        listeners.delete(listener)
        if (listeners.size) return
        for (const stop of stops) stop()
        for (const stop of permissions.values()) stop()
        permissions.clear()
        stops = []
        current = undefined
      }
    },
  }
}
