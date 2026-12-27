/** Pending settings belong to one conversation on one host and never replace its authoritative snapshot. */
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import { deepEqualJson } from '@deepseek-ai/dsh-util-values'
import type {
  AgentConfigApply, AgentMode, AgentProviderNotice, AgentSnapshotPayload, HostBackend, JsonValue,
} from '@openatelier/backend-contract'
import { runningSettings } from './controls.ts'

type Config = Pick<AgentConfigApply, 'modelId' | 'thinkingOptionId' | 'modeId' | 'options'>

/** A single selection or a profile applied in one request. */
export type SettingChange =
  | { kind: 'model'; modelId: string | null; thinkingOptionId?: string }
  | { kind: 'thinking'; thinkingOptionId: string | null }
  | { kind: 'mode'; modeId: string }
  | { kind: 'option'; key: string; value: JsonValue }
  | { kind: 'apply'; config: Config }

/**
 * @param cli - CLI owning the selected provider.
 * @returns What entering plan mode changes, independently of any subsequent message.
 */
export function planChange(cli: 'claude' | 'codex'): SettingChange {
  if (cli === 'claude') return { kind: 'mode', modeId: 'plan' }
  return { kind: 'option', key: 'plan_mode', value: true }
}

interface Conversations {
  readonly agents: HostObservable<ReadonlyMap<string, AgentSnapshotPayload>>
  readonly phase: HostObservable<'loading' | 'ready' | 'stale'>
}

/** Only an applied write may trigger a follow-up message or a model divider. */
export type SettingOutcome = 'applied' | 'superseded'
type Running = ReturnType<typeof runningSettings> & { canEdit: boolean }

interface Write {
  change: SettingChange
  config: Config
  resolve(outcome: SettingOutcome): void
  reject(error: unknown): void
  timer?: ReturnType<typeof setTimeout>
}

interface Line {
  provider: string
  turn: string | undefined
  queue: Write[]
  overlays: Map<string, Write>
  active?: Write
  latest?: Write
}

// Bound the time a successful write can hide the actual snapshot when a provider normalizes its value.
const syncTimeoutMs = 1000

function configOf(change: SettingChange): Config {
  switch (change.kind) {
    case 'apply': return change.config
    case 'mode': return { modeId: change.modeId }
    case 'option': return { options: { [change.key]: change.value } }
    case 'thinking': return { thinkingOptionId: change.thinkingOptionId }
    case 'model': {
      const { modelId, thinkingOptionId } = change
      return { modelId, ...(thinkingOptionId !== undefined && { thinkingOptionId }) }
    }
  }
}

function synced(agent: AgentSnapshotPayload, config: Config): boolean {
  if (config.modelId !== undefined && config.modelId !== agent.model) return false
  if (config.modeId !== undefined && config.modeId !== agent.currentModeId) return false
  const effort = agent.effectiveThinkingOptionId ?? agent.thinkingOptionId ?? null
  if (config.thinkingOptionId !== undefined && config.thinkingOptionId !== effort) return false
  return Object.entries(config.options ?? {}).every(([key, value]) => deepEqualJson(agent.options?.[key] ?? null, value))
}

/** Per-host writer. Conversations can change independently; writes to one conversation are serialized. */
export class LiveSettings {
  readonly notices = createSnapshotStore<ReadonlyMap<string, AgentProviderNotice>>(new Map())
  private readonly views = new Map<string, Running>()
  private readonly lines = new Map<string, Line>()
  private readonly revision = createSnapshotStore(0)
  readonly subscribe = this.revision.subscribe.bind(this.revision)
  private readonly stops: (() => void)[]
  private disposed = false

  constructor(private readonly conversations: Conversations, private readonly settings: HostBackend['settings']) {
    const update = () => { this.sync() }
    this.stops = [conversations.agents.subscribe(update), conversations.phase.subscribe(update)]
  }

  /** @returns The current menu, including edits not yet reflected in the conversation snapshot. */
  read(agentId: string, providerModes?: readonly AgentMode[]) {
    const agent = this.conversations.agents.getSnapshot().get(agentId)
    if (!agent) return undefined
    const view = { ...agent, options: { ...agent.options } }
    const overlays = this.lines.get(agentId)?.overlays
    const model = overlays?.get('model')?.config.modelId
    if (model !== undefined) {
      view.model = model
      delete view.runtimeInfo
    }
    const mode = overlays?.get('mode')?.config.modeId
    if (mode !== undefined) view.currentModeId = mode
    const thinking = overlays?.get('thinking')
    if (thinking) {
      view.thinkingOptionId = thinking.config.thinkingOptionId ?? null
      view.effectiveThinkingOptionId = view.thinkingOptionId
    }
    for (const [slot, write] of overlays ?? []) {
      if (!slot.startsWith('option:')) continue
      const key = slot.slice('option:'.length)
      view.options[key] = write.config.options?.[key]
    }
    const canEdit = !this.disposed && this.conversations.phase.getSnapshot() === 'ready'
    const next = { ...runningSettings(view, providerModes), canEdit }
    const previous = this.views.get(agentId)
    if (previous && deepEqualJson(previous, next)) return previous
    this.views.set(agentId, next)
    return next
  }

  /** @returns When applied or superseded. A refused write rejects with the backend's original error. */
  async change(agentId: string, change: SettingChange): Promise<SettingOutcome> {
    const agent = this.conversations.agents.getSnapshot().get(agentId)
    if (this.disposed || !agent || this.conversations.phase.getSnapshot() !== 'ready') {
      return 'superseded'
    }
    let line = this.lines.get(agentId)
    if (!line) {
      line = { provider: agent.provider, turn: agent.activeTurn?.turnId, queue: [], overlays: new Map() }
      this.lines.set(agentId, line)
    }
    this.dismiss(agentId)
    const pending = Promise.withResolvers<SettingOutcome>()
    const config = configOf(change)
    const write: Write = { change, config, resolve: pending.resolve, reject: pending.reject }
    const slots = Object.keys(config.options ?? {}).map(key => `option:${key}`)
    if (config.modeId !== undefined) slots.push('mode')
    if (config.modelId !== undefined) slots.push('model')
    if (config.thinkingOptionId !== undefined) slots.push('thinking')
    // Do not move a strength edit across a model change, or any edit across a profile application.
    for (let index = line.queue.length - 1; index >= 0 && change.kind !== 'apply'; index--) {
      const queued = line.queue[index]
      if (!queued || queued.change.kind === 'apply') break
      if (queued.change.kind === change.kind) {
        if (change.kind === 'option' && queued.change.kind === 'option' && queued.change.key !== change.key) continue
        line.queue.splice(index, 1)
        for (const [slot, owner] of line.overlays) {
          if (owner === queued) line.overlays.delete(slot)
        }
        queued.resolve('superseded')
        break
      }
      if (queued.change.kind === 'model' || change.kind === 'model' && queued.change.kind === 'thinking') break
    }
    line.latest = write
    for (const slot of slots) {
      const previous = line.overlays.get(slot)
      line.overlays.set(slot, write)
      if (previous?.timer !== undefined && ![...line.overlays.values()].includes(previous)) clearTimeout(previous.timer)
    }
    line.queue.push(write)
    this.publish()
    if (!line.active) void this.drain(agentId, line)
    return pending.promise
  }

  /** Close the current notice and suppress an earlier response still in flight. */
  dismiss(agentId: string): void {
    const line = this.lines.get(agentId)
    if (line) delete line.latest
    if (!this.notices.getSnapshot().has(agentId)) return
    const next = new Map(this.notices.getSnapshot())
    next.delete(agentId)
    this.notices.set(next)
  }

  private send(agentId: string, change: SettingChange, expectedProvider: string) {
    const guard = { expectedProvider }
    switch (change.kind) {
      case 'model':
        if (change.thinkingOptionId !== undefined) return this.settings.apply(agentId, configOf(change), guard)
        return this.settings.model(agentId, change.modelId, guard)
      case 'mode': return this.settings.mode(agentId, change.modeId, guard)
      case 'thinking': return this.settings.thinking(agentId, change.thinkingOptionId, guard)
      case 'option': return this.settings.options(agentId, { [change.key]: change.value }, guard)
      case 'apply': return this.settings.apply(agentId, change.config, guard)
    }
  }

  private async drain(agentId: string, line: Line) {
    while (line.queue.length) {
      const write = line.queue.shift()
      if (!write) break
      line.active = write
      try {
        const notice = await this.send(agentId, write.change, line.provider)
        if (this.lines.get(agentId) === line && line.latest === write && notice) {
          this.notices.set(new Map(this.notices.getSnapshot()).set(agentId, notice))
        }
        const agent = this.conversations.agents.getSnapshot().get(agentId)
        if (agent && !synced(agent, write.config) && [...line.overlays.values()].includes(write)) {
          write.timer = setTimeout(() => { this.release(line, write) }, syncTimeoutMs)
        } else this.release(line, write)
        write.resolve(this.lines.get(agentId) === line ? 'applied' : 'superseded')
      } catch (error) {
        if (this.lines.get(agentId) !== line) write.resolve('superseded')
        else if (error && typeof error === 'object' && (
          'outcome' in error && error.outcome === 'unknown' ||
          'code' in error && (error.code === 'DAEMON_CONNECTION_LOST' || error.code === 'oa/kernel-offline')
        )) {
          this.drop(agentId, line)
          this.publish()
        } else {
          this.release(line, write)
          write.reject(error)
        }
      }
    }
    delete line.active
  }

  private release(line: Line, write: Write) {
    for (const [slot, current] of line.overlays) {
      if (current !== write) continue
      clearTimeout(write.timer)
      line.overlays.delete(slot)
    }
    this.publish()
  }

  private sync() {
    for (const id of this.views.keys()) {
      if (!this.conversations.agents.getSnapshot().has(id)) this.views.delete(id)
    }
    for (const [id, line] of this.lines) {
      const agent = this.conversations.agents.getSnapshot().get(id)
      if (!agent || agent.provider !== line.provider || this.conversations.phase.getSnapshot() !== 'ready') {
        this.drop(id, line)
        continue
      }
      if (agent.activeTurn?.turnId !== line.turn) {
        line.turn = agent.activeTurn?.turnId
        if (line.turn) this.dismiss(id)
      }
      for (const write of line.overlays.values()) {
        if (write.timer !== undefined && synced(agent, write.config)) this.release(line, write)
      }
    }
    this.publish()
  }

  private publish() {
    this.revision.set(this.revision.getSnapshot() + 1)
  }

  private drop(id: string, line: Line) {
    this.lines.delete(id)
    line.active?.resolve('superseded')
    for (const write of line.queue.splice(0)) write.resolve('superseded')
    for (const write of line.overlays.values()) clearTimeout(write.timer)
    line.overlays.clear()
    this.dismiss(id)
  }

  dispose(): void {
    this.disposed = true
    this.views.clear()
    for (const stop of this.stops) stop()
    for (const [id, line] of this.lines) this.drop(id, line)
  }
}
