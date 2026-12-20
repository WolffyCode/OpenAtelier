/** Canvas lifetime, component state and built-in conversation actions. */
import type { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type { WorkspaceId } from '@deepseek-ai/dsh-api-workspace-controller/client'
import type { CanvasComponentInfo, ComponentId } from '@openatelier/canvas/client/contract'
import { createTreeModel, type Effect, type Ports, type ProjectId, type Receipt, type TreeModel } from '@openatelier/chat-tree-model'
import { CHAT_SCENES } from '@openatelier/component-chat/contract'
import type {} from '@openatelier/component-chat/client/service'
import type {} from '@openatelier/search/client/contract'
import { toOaSessionId } from '@openatelier/chat-content-embedded/session-ids'
import { menuPorts, perform } from './commands.ts'
import { catalogSource } from './catalog.ts'
import { treeStateSchema } from './schema.ts'

export { treeStateSchema }

/** Failure code declared in packages/api/workspace-controller/src/types.ts for workspace.create. */
const INVALID_WORKSPACE_PATH = 'workspace/invalid-path'

type Info = CanvasComponentInfo
type DirectorySource = Pick<Ports, 'catalog' | 'run' | 'onFirstSend'>

/** Directory models belong to tabs. A view supplies a writer only while mounted. */
export interface TreeRegistry {
  treeFor(id: ComponentId): TreeModel
  bind(info: Info): () => void
  dispose(): void
}

function builtin(ctx: Context): DirectorySource {
  return {
    catalog: catalogSource(ctx),
    onFirstSend: () => () => {},
    async run(effect: Effect): Promise<Receipt> {
      switch (effect.type) {
        case 'retry':
          ctx.hostStatus.local.reconnect()
          return { ok: true }
        case 'resolveProject': {
          try {
            const workspace = await ctx.workspaces.create({ path: effect.path })
            return { ok: true, project: brandString<ProjectId>(workspace.workspaceId) }
          } catch (error) {
            if (!(error instanceof Error) || !('rpcError' in error)) throw error
            const failure = error.rpcError
            if (!failure || typeof failure !== 'object' || !('message' in failure) || typeof failure.message !== 'string') throw error
            if ('code' in failure && failure.code === INVALID_WORKSPACE_PATH) {
              return { ok: false, code: 'invalidPath' }
            }
            return { ok: false, code: 'actionFailed', reason: failure.message }
          }
        }
        default:
          return perform(ctx, effect)
      }
    },
  }
}

async function navigate(ctx: Context, id: ComponentId, effect: Extract<Effect, { type: 'draft' | 'open' }>): Promise<Receipt> {
  const tab = ctx.canvas.components.getSnapshot().find(item => item.id === id)
  if (!tab) return { ok: false, code: 'stale' }
  if (effect.type === 'draft' && effect.forkOf) return { ok: false, code: 'unavailable' }
  let session
  if (effect.type === 'open') {
    session = effect.id
  } else {
    const location = effect.project === null ? {} : { workspaceId: brandString<WorkspaceId>(effect.project) }
    session = toOaSessionId(await ctx.sessions.create(location))
  }
  const parent = effect.type === 'open' ? effect.parent : undefined
  const result = await ctx.canvas.open({
    scene: CHAT_SCENES.conversation, target: { target: { type: 'session', session, ...(parent ? { parent } : {}) } },
  }, {
    near: tab.cardId, userInitiated: true, inNewCard: effect.type === 'draft',
    alwaysNew: effect.type === 'open' && effect.mode === 'new',
  })
  if (result.status === 'rejected') return { ok: false, code: 'actionFailed', reason: result.reason }
  return { ok: true }
}

/** Attach the directory to the canvas component list and a shared source.
 * @param ctx Client scope that owns the registered tree kind.
 * @param source Optional provider replacing the built-in session catalog and commands.
 * @returns The registry disposed by the owning scope.
 */
export function createTreeRegistry(ctx: Context, source?: DirectorySource): TreeRegistry {
  const shared = source ?? builtin(ctx)
  const models = new Map<ComponentId, TreeModel>()
  const bindings = new Map<ComponentId, Set<Info>>()
  const finds = new Map<ComponentId, () => void>()
  const components = ctx.canvas.components
  const stop = components.subscribe(() => {
    const current = new Set(components.getSnapshot().map(item => item.id))
    for (const [id, model] of models) {
      if (current.has(id)) continue
      finds.get(id)?.()
      finds.delete(id)
      model.dispose()
      bindings.delete(id)
      models.delete(id)
    }
  })
  return {
    treeFor(id) {
      const existing = models.get(id)
      if (existing) return existing
      const record = () => components.getSnapshot().find(item => item.id === id)?.state
      const model = createTreeModel({
        ...shared,
        state: {
          getSnapshot: () => treeStateSchema.parse(record()),
          subscribe(listener) {
            let previous = record()
            return components.subscribe(() => {
              const next = record()
              if (next === undefined || next === previous) return
              previous = next
              listener()
            })
          },
        },
        async save(next) {
          const info = bindings.get(id)?.values().next().value
          if (!info) return { ok: false, code: 'writeFailed' }
          const result = await info.actions.setState(next)
          if (result.status === 'rejected') return { ok: false, code: 'writeFailed', reason: result.reason }
          return { ok: true }
        },
        run(effect) {
          if (!source && (effect.type === 'open' || effect.type === 'draft')) return navigate(ctx, id, effect)
          return shared.run(effect)
        },
        ...menuPorts(ctx),
      })
      models.set(id, model)
      return model
    },
    bind(info) {
      const id = info.component.id
      const writers = bindings.get(id) ?? new Set<Info>()
      if (!writers.size) {
        const model = this.treeFor(id)
        finds.set(id, ctx.search.registerFind(id, () => {
          void model.dispatch({ type: 'invoke', key: 'tab', action: 'search' })
        }))
      }
      writers.add(info)
      bindings.set(id, writers)
      return () => {
        writers.delete(info)
        if (!writers.size && bindings.get(id) === writers) {
          finds.get(id)?.()
          finds.delete(id)
          bindings.delete(id)
        }
      }
    },
    dispose() {
      stop()
      for (const model of models.values()) model.dispose()
      for (const release of finds.values()) release()
      finds.clear()
      models.clear()
      bindings.clear()
    },
  }
}
