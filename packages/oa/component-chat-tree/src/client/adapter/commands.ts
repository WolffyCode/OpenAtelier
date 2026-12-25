/** Workspace operations and plugin contributions, bound to the current session target. */
import type { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { WorkspaceId } from '@deepseek-ai/dsh-api-workspace-controller/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type {} from '@deepseek-ai/dsh-client-ui-context-menu/client'
import { writeClipboard } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { Effect, Id, PluginAction, Ports, Receipt, TreeKey } from '@openatelier/chat-tree-model'
import { toDshSessionId } from '@openatelier/chat-content-embedded/session-ids'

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

/** Additional menu data for the built-in catalog.
 * @param ctx Client scope.
 * @returns Action metadata for the model.
 */
export function menuPorts(ctx: Context): Pick<Ports, 'pluginActions' | 'watchPlugins' | 'resolvePlugins' | 'runningWork'> {
  return {
    pluginActions: id => pluginEntries(ctx, id, false),
    watchPlugins: (id, listener) => pluginEntries(ctx, id, listener),
    resolvePlugins: id => pluginEntries(ctx, id, true),
    runningWork(session, count) {
      const t = ctx.locale.bind('workspace')
      const work = session.status.running ? [t('archive.confirm.turn')] : []
      if (count) work.push(t('status.subagentsRunning.other', { n: count }))
      return work
    },
  }
}

async function archive(ctx: Context, effect: Extract<Effect, { type: 'archive' }>): Promise<Receipt> {
  const changed: Id[] = []
  try {
    for (const id of effect.ids) {
      await ctx.agentSessions.setArchived(toDshSessionId(id), true)
      changed.push(id)
    }
    return { ok: true, changed }
  } catch {
    // Which ones are left says enough: each is still in the tree.
    return { ok: false, code: 'actionFailed', changed }
  }
}

async function detach(ctx: Context, effect: Extract<Effect, { type: 'detach' }>): Promise<Receipt> {
  const id = toDshSessionId(effect.id)
  const entry = ctx.agentSessions.sessions.getSnapshot().get(id)
  if (entry?.parent?.id !== effect.parent) return { ok: false, code: 'stale' }
  try {
    await ctx.agentSessions.detach(id)
    return { ok: true, changed: [effect.id] }
  } catch {
    // It is still under its parent.
    return { ok: false, code: 'actionFailed' }
  }
}

async function changeEach(ctx: Context, effect: Extract<Effect, { type: 'unpin' | 'mark' | 'restore' }>): Promise<Receipt> {
  const changed: Id[] = []
  const failed: Id[] = []
  for (const id of effect.ids) {
    const session = toDshSessionId(id)
    try {
      if (effect.type === 'restore') await ctx.agentSessions.setArchived(session, false)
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
