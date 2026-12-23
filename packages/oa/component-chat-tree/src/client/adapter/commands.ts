/** Workspace operations and plugin contributions, bound to the current session target. */
import { z } from 'zod'
import type { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import { WorkspaceArchiveError, type WorkspaceId, type SessionActivity } from '@deepseek-ai/dsh-api-workspace-controller/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type {} from '@deepseek-ai/dsh-client-ui-context-menu/client'
import type { ShortcutCommandId } from '@deepseek-ai/dsh-client-shortcuts/client'
import { writeClipboard } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { Effect, Id, Invoke, PluginAction, Ports, Receipt, TreeKey, ProjectId } from '@openatelier/chat-tree-model'
import { toDshSessionId, toOaSessionId } from '@openatelier/chat-content-embedded/session-ids'

const unavailable = { ok: false, code: 'unavailable' } as const

function resolve(ctx: Context, id: Id) {
  const sessionId = toDshSessionId(id)
  const summary = ctx.sessions.list.getSnapshot().byId[sessionId]
  if (!summary || summary.blank) return undefined
  return ctx.contextMenus.resolve({ kind: 'session', value: { sessionId, displayTitle: summary.displayTitle } })
}

function pluginEntries(ctx: Context, id: Id, wait: (items: readonly PluginAction[]) => void): () => void
function pluginEntries(ctx: Context, id: Id, wait: false): readonly PluginAction[]
function pluginEntries(ctx: Context, id: Id, wait: true): Promise<readonly PluginAction[]>
function pluginEntries(
  ctx: Context, id: Id, wait: boolean | ((items: readonly PluginAction[]) => void),
): readonly PluginAction[] | Promise<readonly PluginAction[]> | (() => void) {
  const menu = resolve(ctx, id)
  if (!menu) {
    if (typeof wait === 'function') return () => {}
    return wait ? Promise.resolve([]) : []
  }
  const read = (): readonly PluginAction[] => {
    const actions: PluginAction[] = []
    for (const item of menu.source.getSnapshot()) {
      if (item.id.startsWith('session.') || item.children || item.hint) continue
      actions.push({
        id: item.id, label: item.label, disabled: item.disabled === true,
        command: { type: 'invoke', key: brandString<TreeKey>('session:' + id), action: 'plugin', pluginId: item.id },
      })
    }
    return actions
  }
  if (typeof wait === 'function') {
    const unsubscribe = menu.source.subscribe(() => { wait(read()) })
    wait(read())
    return () => {
      unsubscribe()
      menu.dispose()
    }
  }
  if (wait) return menu.ready.then(read).finally(() =>{  menu.dispose() })
  const entries = read()
  menu.dispose()
  return entries
}

function commandId(command: Invoke): ShortcutCommandId | undefined {
  const ids: Partial<Record<Invoke['action'], string>> = {
    search: 'search.findInTab', new: 'session.new', rename: 'session.rename', read: 'session.toggleRead', unread: 'session.toggleRead',
    archive: 'session.archive', stopArchive: 'session.archive', fork: 'session.fork',
  }
  const id = ids[command.action]
  return id === undefined ? undefined : brandString<ShortcutCommandId>(id)
}

function workLabels(ctx: Context, activities: readonly SessionActivity[]): string[] {
  const t = ctx.locale.bind('workspace')
  return activities.map((entry) => {
    const items = entry.items ?? []
    const names = items.map(item => item.label ?? item.id).join(t('archive.confirm.listSeparator'))
    const n = items.length
    const plural = n === 1 ? 'one' : 'other'
    const kind: string = entry.kind
    switch (kind) {
      case 'turn': return t('archive.confirm.turn')
      case 'subagent': return t(`archive.confirm.subagents.${plural}`, { n, names })
      case 'job': return t(`archive.confirm.jobs.${plural}`, { n, names })
      case 'schedule': return t(`archive.confirm.schedules.${plural}`, { n, names })
      default: return t(`archive.confirm.other.${plural}`, { kind, n })
    }
  })
}

/** Additional menu data for the built-in catalog.
 * @param ctx Client scope.
 * @returns Action metadata for the model.
 */
export function menuPorts(ctx: Context): Pick<Ports, 'pluginActions' | 'watchPlugins' | 'resolvePlugins' | 'shortcut' | 'runningWork'> {
  return {
    pluginActions: id => pluginEntries(ctx, id, false),
    watchPlugins: (id, listener) => pluginEntries(ctx, id, listener),
    resolvePlugins: id => pluginEntries(ctx, id, true),
    shortcut: commandId,
    runningWork(session, count) {
      const t = ctx.locale.bind('workspace')
      const work = session.status.running ? [t('archive.confirm.turn')] : []
      if (count) work.push(t('status.subagentsRunning.other', { n: count }))
      return work
    },
  }
}

async function archive(ctx: Context, effect: Extract<Effect, { type: 'archive' }>): Promise<Receipt> {
  const ids = effect.ids.map(toDshSessionId)
  const changed: Id[] = []
  try {
    if (effect.project) {
      const project = brandString<WorkspaceId>(effect.project)
      const receipt = await ctx.workspaces.archiveAllSessions(project, ids)
      return { ok: true, changed: receipt.map(toOaSessionId) }
    }
    for (const id of ids) {
      if (ctx.agentSessions.sessions.getSnapshot().has(id)) {
        await ctx.agentSessions.setArchived(id, true)
        changed.push(toOaSessionId(id))
        continue
      }
      const added = await ctx.workspaces.archiveSession(id, { stopActivity: effect.stop })
      if (added) changed.push(toOaSessionId(id))
    }
    return { ok: true, changed }
  } catch (error) {
    if (error instanceof WorkspaceArchiveError) {
      const { rpcError } = error
      if (rpcError.code === 'workspace/archive-changed') return { ok: false, code: 'stale', action: 'archiveProject' }
      if (rpcError.code === 'workspace/session-active') {
        return { ok: false, code: 'busy', changed, work: workLabels(ctx, rpcError.details.activity) }
      }
      if (rpcError.code === 'workspace/sessions-active') {
        return {
          ok: false, code: 'busy', action: 'archiveProject', project: brandString<ProjectId>(rpcError.details.workspaceId),
          failed: rpcError.details.sessions.map(item => toOaSessionId(item.sessionId)),
        }
      }
    }
    return { ok: false, code: 'actionFailed', changed }
  }
}

const detachFailure = z.object({
  rpcError: z.object({
    code: z.literal('workspace/detach-refused'),
    details: z.object({ reason: z.enum(['active', 'unavailable', 'archived', 'stale', 'failed']) }),
  }),
})

async function detach(ctx: Context, effect: Extract<Effect, { type: 'detach' }>): Promise<Receipt> {
  try {
    const id = toDshSessionId(effect.id)
    const entry = ctx.agentSessions.sessions.getSnapshot().get(id)
    if (entry) {
      if (entry.parent?.id !== effect.parent) return { ok: false, code: 'stale' }
      await ctx.agentSessions.detach(id)
      return { ok: true, changed: [effect.id] }
    }
    const changed = await ctx.workspaces.detachSubagent({
      sessionId: toDshSessionId(effect.id), parentId: toDshSessionId(effect.parent), stopActivity: effect.stop,
    })
    return { ok: true, changed: changed ? [effect.id] : [] }
  } catch (error) {
    const refusal = detachFailure.safeParse(error)
    if (!refusal.success) return { ok: false, code: 'actionFailed' }
    switch (refusal.data.rpcError.details.reason) {
      case 'active': return { ok: false, code: 'busy' }
      case 'unavailable': return unavailable
      case 'archived':
      case 'stale': return { ok: false, code: 'stale' }
      case 'failed': return { ok: false, code: 'writeFailed' }
    }
  }
}

async function changeEach(ctx: Context, effect: Extract<Effect, { type: 'unpin' | 'mark' | 'restore' }>): Promise<Receipt> {
  const changed: Id[] = []
  const failed: Id[] = []
  for (const id of effect.ids) {
    const session = toDshSessionId(id)
    try {
      if (effect.type === 'restore' && ctx.agentSessions.sessions.getSnapshot().has(session)) await ctx.agentSessions.setArchived(session, false)
      else if (effect.type === 'restore') await ctx.workspaces.unarchiveSession(session)
      else if (effect.type === 'unpin') await ctx.workspaces.unpinSession(session)
      else await ctx.uiSession.sessionStatus.mark(session, effect.unread)
      changed.push(id)
    } catch {
      failed.push(id)
    }
  }
  return failed.length ? { ok: false, code: 'actionFailed', changed, failed } : { ok: true, changed }
}

/** Execute a previously checked action, resolving plugin targets again before running them.
 * @param ctx Active client scope.
 * @param effect Authorized command payload.
 * @returns The host receipt used for feedback and undo.
 */
export async function perform(ctx: Context, effect: Effect): Promise<Receipt> {
  switch (effect.type) {
    case 'detach': return detach(ctx, effect)
    case 'copy':
      return await writeClipboard(effect.text) ? { ok: true } : { ok: false, code: 'actionFailed' }
    case 'orderPins':
      await ctx.workspaces.movePinnedSessionBefore(
        toDshSessionId(effect.id), effect.before === null ? null : toDshSessionId(effect.before), effect.visible.map(toDshSessionId),
      )
      return { ok: true }
    case 'pin':
      await ctx.workspaces.pinSession(toDshSessionId(effect.id))
      return { ok: true }
    case 'unpin':
    case 'mark':
    case 'restore':
      return changeEach(ctx, effect)
    case 'renameProject':
      await ctx.workspaces.rename(brandString<WorkspaceId>(effect.project), effect.title)
      return { ok: true }
    case 'rename':
    case 'stop': {
      return ctx.sessions.using(toDshSessionId(effect.id), { source: 'workspaceOperation' }, async (reference): Promise<Receipt> => {
        const session = reference.binding.session
        const result = effect.type === 'rename' ? await session.rename(effect.title) : await session.cancel()
        if (result.ok) return { ok: true }
        return { ok: false, code: 'actionFailed', reason: result.error.message }
      })
    }
    case 'archive':
      return archive(ctx, effect)
    case 'plugin': {
      if (effect.pluginId.startsWith('session.')) return unavailable
      const menu = resolve(ctx, effect.session)
      if (!menu) return unavailable
      try {
        await menu.ready
        const item = menu.source.getSnapshot().find(entry => entry.id === effect.pluginId)
        if (!item || item.disabled || item.children || item.hint) return unavailable
        menu.select(item.id)
        return { ok: true }
      } finally {
        menu.dispose()
      }
    }
    case 'reveal': {
      const workspaceId = brandString<WorkspaceId>(effect.project)
      const workspace = ctx.workspaces.list.getSnapshot().items.find(item => item.workspaceId === workspaceId)
      if (!workspace) return unavailable
      const value = { workspaceId, displayTitle: workspace.title, path: effect.path }
      const menu = ctx.contextMenus.resolve({ kind: 'workspace', value })
      try {
        await menu.ready
        const entry = menu.source.getSnapshot().find(item => item.id === 'open-in-app.workspace/reveal')
        if (!entry || entry.disabled) return unavailable
        menu.select(entry.id)
        return { ok: true }
      } finally {
        menu.dispose()
      }
    }
    default:
      return unavailable
  }
}
