/** One registry per embedded chat plugin. All backend imports are type-only. */
import { HarnessError, errorMessage } from '@deepseek-ai/dsh-error'
import type { Context } from '@deepseek-ai/cordis'
import type { SessionBinding } from '@deepseek-ai/dsh-api-session-controller/client'
import type { PermissionCatalog, PermissionSelection } from '@deepseek-ai/dsh-permission-presets/client'
import type {} from '@deepseek-ai/dsh-client-ui-session-status/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-model-selection/client'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-client-ui-permission-presets/client'
import type {} from '@openatelier/hosts/client/contract'
import { DEFAULT_COMPOSER_CONFIG, Recall } from './catalog.ts'
import { activeChoice, clisOf, type Routes } from './dsh-catalog.ts'
import { ComposerSession, type Source } from './session.ts'
import type { Meter } from './projections.ts'
import type { ComposerConfig, ComposerModel, Phase } from './types.ts'
import { Surface } from './surface.ts'

/** A Session may have multiple editors, each with its own picker. */
export interface ComposerRegistry {
  open(binding: SessionBinding, instance: string): ComposerModel
  dispose(): void
}

function presetErrorOf(message: string | null) {
  return message ? { kind: 'mode' as const, message } : null
}

function dshSource(ctx: Context, binding: SessionBinding, config: ComposerConfig): Source {
  const { sessionId, session } = binding
  const input = ctx.conversation.input.for(binding.ctx)
  const blocks = ctx.conversation.blocks
  const block = blocks.storeFor(sessionId)
  const selecting = { reason: '正在切换模型…' }
  let disposed = false
  function releaseSelection() {
    // Another feature may have replaced our reason while the Host was saving.
    if (block.getSnapshot() === selecting) blocks.set(sessionId, undefined)
  }
  const statuses = ctx.uiSession.sessionStatus
  const workspaces = ctx.workspaces.list
  const directory = ctx.modelDirectories.directoryFor(sessionId)
  const permissions = session.projections.faceOf('permissions')
  const pressure = session.projections.faceOf('contextPressure')
  const breakdown = session.projections.faceOf('contextBreakdown')
  const usage = session.projections.faceOf('tokenUsage')
  const stats = session.projections.faceOf('sessionStats')
  const runtime = config.clis.find(cli => cli.enabled && cli.backend.kind === 'dsh')
  const hosts = ctx.hosts
  const links = ctx.hostStatus
  let presets: PermissionCatalog | undefined
  let presetError: string | null = null
  let refreshed: Routes | undefined
  let generation = 0
  let latestPresets = 0

  return {
    read() {
      const state = directory.store.getSnapshot()
      const status = statuses.getSnapshot().get(sessionId)
      const snapshot = session.getSnapshot()
      const draft = input.state.getSnapshot()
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
      const clis = clisOf(config, refreshed ?? state, localized)
      const current = activeChoice(clis.find(cli => cli.id === runtime?.id), state.current, selection?.currentValue)
      let phase: Phase = snapshot.blank ? 'draft' : 'idle'
      if (status?.running ?? snapshot.running) phase = 'running'
      if (status?.pendingInteraction) phase = 'awaiting'
      const computers = hosts.list.getSnapshot().map(host => ({
        id: host.id, name: host.name, isLocal: host.id === hosts.local,
        online: links.of(host.id)?.status.getSnapshot().state === 'connected',
      }))
      const busy = draft.phase !== 'plain' && draft.phase !== 'claimed'
      return {
        current, clis, phase, error: state.error ? { kind: 'model', message: state.error } : presetErrorOf(presetError),
        loading: state.status === 'idle' || state.status === 'loading', saving: state.status === 'selecting',
        busy, draft: draft.draft, attachments: draft.attachmentIds.length > 0,
        blocked: !!block.getSnapshot() || snapshot.removed || snapshot.openState === 'error',
        places: { sessionId, hostId: hosts.local, hosts: computers, workspaces: workspaces.getSnapshot().items },
        meter: {
          pressure: pressure.getSnapshot() as Meter['pressure'],
          breakdown: breakdown.getSnapshot() as Meter['breakdown'],
          usage: usage.getSnapshot() as Meter['usage'],
          stats: stats.getSnapshot() as Meter['stats'],
        },
      }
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
      let linkStops: (() => void)[] = []
      const followLinks = () => {
        for (const stop of linkStops) stop()
        linkStops = hosts.list.getSnapshot().flatMap((host) => {
          const link = links.of(host.id)
          return link ? [link.status.subscribe(listener)] : []
        })
      }
      followLinks()
      const disposers = [
        ...[session, input.state, block, statuses, workspaces, permissions, pressure, breakdown, usage, stats]
          .map(store => store.subscribe(listener)),
        hosts.list.subscribe(() => { followLinks(); listener() }),
        directory.store.subscribe(() => {
          generation++
          refreshed = undefined
          listener()
        }),
        ctx.remote.$on('permission-presets/catalog-changed', () => { void reloadModes() }),
        ctx.permissionOptions.subscribe(listener),
        ctx.on('connection/reset', () => { void reloadModes() }),
      ]
      void reloadModes()
      return () => {
        generation++
        disposed = true
        releaseSelection()
        latestPresets++
        for (const stop of [...linkStops, ...disposers]) stop()
      }
    },
    async refresh() {
      const request = ++generation
      const response = await ctx.remote.models.catalog()
      if (request !== generation) return
      if (!response.ok) throw response.error
      refreshed = response.value
    },
    async configure(choice) {
      if (!choice.modelId || choice.cliId !== runtime?.id) throw new HarnessError('模型不可用', 'OA_COMPOSER_MODEL_UNAVAILABLE')
      if (!block.getSnapshot()) blocks.set(sessionId, selecting)
      try {
        const current = directory.store.getSnapshot().current
        const mode = permissions.getSnapshot() as PermissionSelection | undefined
        if (current?.provider !== choice.supplierId || current.model !== choice.modelId || current.reasoningEffort !== choice.strengthId) {
          const result = await directory.select({
            provider: choice.supplierId, model: choice.modelId,
            ...choice.strengthId ? { reasoningEffort: choice.strengthId } : {},
          })
          if (!result.ok) throw result.error
        }
        if (!disposed && choice.modeId && mode?.currentValue !== choice.modeId) {
          const result = await session.command('/permission ' + choice.modeId)
          if (!result.ok) throw result.error
          if (!result.value.matched) throw new HarnessError('当前会话不支持切换权限', 'OA_COMPOSER_MODE_UNAVAILABLE')
        }
      } finally {
        releaseSelection()
      }
    },
    setDraft(text, instance) {
      input.setDraft(text)
      input.focus(instance)
    },
  }
}

/**
 * Share one selection owner per live Session binding, with no module-wide cache.
 * @param ctx - embedded chat plugin scope.
 * @param config - configured runtimes.
 * @returns registry owned by this plugin instance.
 */
export function createComposerRegistry(ctx: Context, config: ComposerConfig = DEFAULT_COMPOSER_CONFIG): ComposerRegistry {
  const sessions = new Map<SessionBinding, ComposerSession>()
  const recall = new Recall()
  let disposed = false
  const ids = new Set(config.clis.map(cli => cli.id))
  if (ids.size !== config.clis.length || config.clis.filter(cli => cli.enabled && cli.backend.kind === 'dsh').length > 1) {
    throw new HarnessError('CLI 标识必须唯一且只能启用一个内置后端', 'OA_COMPOSER_INVALID_CONFIG')
  }
  return {
    open(binding, instance) {
      if (disposed) throw new HarnessError('会话目录已关闭', 'OA_COMPOSER_DISPOSED')
      let session = sessions.get(binding)
      if (!session) {
        session = new ComposerSession(dshSource(ctx, binding, config), recall)
        sessions.set(binding, session)
        binding.ctx.effect(() => () => {
          sessions.get(binding)?.dispose()
          sessions.delete(binding)
        }, 'composer: release session')
      }
      return new Surface(session, instance)
    },
    dispose() {
      disposed = true
      for (const session of sessions.values()) session.dispose()
      sessions.clear()
    },
  }
}
