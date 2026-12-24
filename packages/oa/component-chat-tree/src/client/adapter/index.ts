/** Canvas lifetime, component state and built-in conversation actions. */
import type { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type { WorkspaceId } from '@deepseek-ai/dsh-api-workspace-controller/client'
import type { CanvasComponentInfo, CardId, ComponentId, OpenOptions, SceneRequest } from '@openatelier/canvas/client/contract'
import { createTreeModel, type Effect, type OpenTarget, type Ports, type ProjectId, type Receipt, type TreeModel } from '@openatelier/chat-tree-model'
import { isUnassignedWorkspace } from '@openatelier/chat-composer-model/unassigned-workspace'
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

/**
 * The canvas request that opens a conversation.
 * @param target - the conversation.
 * @returns the request.
 */
export function conversationRequest({ id, parent }: OpenTarget): SceneRequest {
  return { scene: CHAT_SCENES.conversation, target: { target: { type: 'session', session: id, ...(parent ? { parent } : {}) } } }
}

/** The options that put a conversation in one card, whatever the tab's rule and wherever else it is open. */
function inCard(card: CardId): Pick<OpenOptions, 'card' | 'alwaysNew'> {
  return { card, alwaysNew: true }
}

function placeOf(mode: Extract<Effect, { type: 'open' }>['mode']): Pick<OpenOptions, 'card' | 'alwaysNew'> {
  if (mode === 'reuse') return {}
  return mode === 'new' ? { alwaysNew: true } : inCard(brandString<CardId>(mode.card))
}

async function openFrom(
  ctx: Context, from: ComponentId, target: OpenTarget, place: Pick<OpenOptions, 'card' | 'alwaysNew'>,
): Promise<Receipt> {
  const result = await ctx.canvas.open(conversationRequest(target), { from, userInitiated: true, ...place })
  if (result.status === 'rejected') return { ok: false, code: 'actionFailed', reason: result.reason }
  return { ok: true }
}

/** Start a conversation where the tab's rule says, in the one there that nothing is written in yet when there is one. */
async function startDraft(ctx: Context, from: ComponentId, effect: Extract<Effect, { type: 'draft' }>): Promise<Receipt> {
  if (effect.forkOf) return { ok: false, code: 'unavailable' }
  const { items } = ctx.workspaces.list.getSnapshot()
  const project = effect.project === null ? undefined : brandString<WorkspaceId>(effect.project)
  const create = () => ctx.sessions.create(project === undefined ? {} : { workspaceId: project })
  const destination = effect.inNewCard
    ? undefined
    : ctx.canvas.linkDestination({ from, scene: CHAT_SCENES.conversation, open: {} })
  if (destination?.kind === 'into') {
    const { cardId } = destination
    const workspaceId = project ?? items.find(isUnassignedWorkspace)?.workspaceId
    const unwritten = await ctx.chatComponent.reuseUnwritten({ cardId, workspaceId, create })
    if (unwritten !== undefined) return openFrom(ctx, from, { id: unwritten }, inCard(cardId))
  }
  return openFrom(ctx, from, { id: toOaSessionId(await create()) }, placeOf(effect.inNewCard ? 'new' : 'reuse'))
}

function navigate(ctx: Context, id: ComponentId, effect: Extract<Effect, { type: 'draft' | 'open' }>): Promise<Receipt> {
  const tab = ctx.canvas.components.getSnapshot().find(item => item.id === id)
  if (!tab) return Promise.resolve({ ok: false, code: 'stale' })
  if (effect.type === 'draft') return startDraft(ctx, id, effect)
  return openFrom(ctx, id, effect, placeOf(effect.mode))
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
