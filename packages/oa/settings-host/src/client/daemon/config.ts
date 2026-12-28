/** The backend owns the settings. Pending switches never overwrite a configuration received from another window. */
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import { proseWithoutKeys, type HostBackend, type MutableDaemonConfig, type MutableDaemonConfigPatch } from '@openatelier/backend-contract'
import { ValueSource } from '@openatelier/canvas/client/observable'

/** Waiting has no switch values. A disconnect retains the last ready snapshot. */
export type Loaded = { readonly state: 'waiting' } | { readonly state: 'ready'; readonly config: MutableDaemonConfig }
type Switch = 'resumeOnStartup' | 'tools' | 'orchestration' | 'schedules' | 'changeRequests' | 'idleRuntimeCleanup' | 'autoArchiveAfterMerge'
type Text = 'resumePrompt' | 'appendSystemPrompt' | 'instructions'
type Model = Pick<MutableDaemonConfig['metadataGeneration']['providers'][number], 'provider' | 'model' | 'thinkingOptionId'>
type Pending = Readonly<Partial<Record<Switch, boolean>>>
type Backend = Pick<HostBackend, 'config' | 'events' | 'kernel'>
type Events = ReturnType<Backend['events']['watch']>
const reopenDelay = 2_000

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Status payloads are open records. Only a complete configuration can replace the last confirmed view. */
function isConfig(value: unknown): value is MutableDaemonConfig {
  if (!object(value) || !object(value.providers) || !object(value.metadataGeneration)) return false
  const { metadataGeneration, tools, mcp, browserTools } = value
  if (!Array.isArray(metadataGeneration.providers) || !metadataGeneration.providers.every((entry: unknown) =>
    object(entry) && typeof entry.provider === 'string')) return false
  if (tools !== undefined) {
    if (!object(tools) || typeof tools.enabled !== 'boolean') return false
    if (tools.groups !== undefined && !object(tools.groups)) return false
  }
  return object(mcp) && typeof mcp.injectIntoAgents === 'boolean' && object(browserTools) && typeof browserTools.enabled === 'boolean' &&
    typeof value.autoArchiveAfterMerge === 'boolean' && typeof value.enableTerminalAgentHooks === 'boolean' &&
    typeof value.appendSystemPrompt === 'string'
}

/** @param error A rejected settings or skills call.
 * @returns The backend's own words without credentials.
 */
export function reasonOf(error: unknown): string {
  if (object(error)) {
    if (typeof error.userMessage === 'string') return proseWithoutKeys(error.userMessage)
    if (typeof error.message === 'string') return proseWithoutKeys(error.message)
  }
  return proseWithoutKeys(String(error))
}

/** @param config Latest configuration received from the daemon.
 * @param pending Switches awaiting a reply; omitted for confirmed values only.
 * @returns Settings that can be edited here, with the daemon's defaults for omitted fields.
 */
export function valuesOf(config: MutableDaemonConfig, pending: Pending = {}) {
  const groups = config.tools?.groups
  return {
    resumeOnStartup: config.resumeOnStartup === true,
    resumePrompt: config.resumePrompt ?? 'Resume working.',
    tools: config.tools?.enabled ?? true,
    orchestration: groups?.orchestration ?? true,
    schedules: groups?.schedules ?? true,
    changeRequests: groups?.changeRequests ?? true,
    appendSystemPrompt: config.appendSystemPrompt,
    provider: config.metadataGeneration.providers[0],
    instructions: config.metadataGeneration.instructions ?? '',
    idleRuntimeCleanup: config.idleRuntimeCleanup !== false,
    autoArchiveAfterMerge: config.autoArchiveAfterMerge,
    ...pending,
  }
}

/** @param name Text setting being edited.
 * @param text Draft, with user whitespace intact.
 * @returns Whether the draft may be sent.
 */
export function canSaveText(name: Text, text: string): boolean {
  return name !== 'resumePrompt' || text.trim().length > 0
}

function switchPatch(name: Switch, enabled: boolean): MutableDaemonConfigPatch {
  switch (name) {
    case 'tools': return { tools: { enabled } }
    case 'orchestration':
    case 'schedules':
    case 'changeRequests': return { tools: { groups: { [name]: enabled } } }
    case 'resumeOnStartup':
    case 'idleRuntimeCleanup':
    case 'autoArchiveAfterMerge': return { [name]: enabled }
  }
}

/** One page on one host. Follow while the host link and the page are open. */
export class DaemonConfig {
  private readonly loaded = new ValueSource<Loaded>({ state: 'waiting' })
  private readonly online = new ValueSource(false)
  private readonly switches = new ValueSource<Pending>({})
  private readonly failure = new ValueSource<string | undefined>(undefined)
  private sequence = 0
  private accepted = 0
  private kernelOnline = false
  private confirmed = false
  /** Last full configuration or the initial waiting state. */
  readonly view: HostObservable<Loaded> = this.loaded
  /** False while disconnected or awaiting a fresh configuration. */
  readonly connected: HostObservable<boolean> = this.online
  /** Optimistic switch positions, independently cleared by their respective requests. */
  readonly pending: HostObservable<Pending> = this.switches
  /** Safe display text for a failed read or subscription. */
  readonly error: HostObservable<string | undefined> = this.failure

  /** @param host - Backend of the selected host. */
  constructor(private readonly host: Backend) {}

  /** @returns Stops both subscriptions. A subsequent follow starts a fresh read. */
  follow(): () => void {
    let kernel: ReturnType<Backend['kernel']['watch']> | undefined
    let events: Events | undefined
    let timer: ReturnType<typeof setTimeout> | undefined
    let closed = false
    const disconnect = () => {
      this.kernelOnline = false
      this.confirmed = false
      this.accepted = ++this.sequence
      this.online.set(false)
    }
    const stop = () => {
      kernel?.dispose()
      kernel = undefined
      events?.dispose()
      events = undefined
      disconnect()
    }
    const restart = (error: unknown) => {
      stop()
      this.failure.set(reasonOf(error))
      timer = setTimeout(() => { void follow() }, reopenDelay)
    }
    const read = async (feed: Events) => {
      const sequence = ++this.sequence
      try {
        const config = await this.host.config.get()
        this.accept(config, sequence)
      } catch (error) {
        // A newer update already supersedes this read; otherwise no event may arrive to recover it.
        if (events === feed && this.sequence === sequence) restart(error)
      }
    }
    const watch = async (feed: Events) => {
      try {
        for await (const item of feed) {
          if (events !== feed) return
          if (item.kind === 'snapshot') {
            // Events carry no initial state or replay. Keep reading changes during the snapshot read.
            void read(feed)
          } else if (item.value.type === 'status' && item.value.payload.status === 'daemon_config_changed') {
            const { config } = item.value.payload
            if (isConfig(config)) this.accept(config, ++this.sequence)
            else void read(feed)
          }
        }
      } catch (error) {
        if (events === feed) restart(error)
      }
    }
    const follow = async () => {
      if (closed) return
      const current = this.host.kernel.watch()
      kernel = current
      try {
        for await (const { value } of current) {
          if (kernel !== current) return
          if (value.state !== 'online') {
            disconnect()
            if (value.state !== 'reconnecting') {
              events?.dispose()
              events = undefined
            }
            continue
          }
          // The event snapshot and the kernel's online update can arrive in either order.
          this.kernelOnline = true
          this.online.set(this.confirmed)
          if (!events) {
            events = this.host.events.watch(['status.daemon_config_changed'])
            void watch(events)
          }
        }
      } catch (error) {
        if (kernel === current) restart(error)
      }
    }
    void follow()
    return () => {
      if (closed) return
      closed = true
      clearTimeout(timer)
      stop()
    }
  }

  private accept(config: MutableDaemonConfig, sequence: number): void {
    if (sequence < this.accepted) return
    this.accepted = sequence
    this.confirmed = true
    this.loaded.set({ state: 'ready', config })
    this.failure.set(undefined)
    this.online.set(this.kernelOnline)
  }

  /** @param patch Only the field being edited.
   * @returns The original failure for that row, including a lost connection, or undefined after acceptance.
   */
  async save(patch: MutableDaemonConfigPatch): Promise<string | undefined> {
    const write = ++this.sequence
    try {
      const config = await this.host.config.patch(patch)
      this.accept(config, write)
      return undefined
    } catch (error) {
      return reasonOf(error)
    }
  }

  /**
   * @param name - The only switch to change.
   * @param enabled - Position shown until the server replies.
   * @returns A masked refusal, or undefined on success or when the switch is disabled.
   */
  async toggle(name: Switch, enabled: boolean): Promise<string | undefined> {
    const current = this.switches.getSnapshot()
    if (!this.online.getSnapshot() || current[name] !== undefined) return undefined
    this.switches.set({ ...current, [name]: enabled })
    try {
      return await this.save(switchPatch(name, enabled))
    } finally {
      const { [name]: _done, ...remaining } = this.switches.getSnapshot()
      this.switches.set(remaining)
    }
  }

  /**
   * @param name - Text field being saved.
   * @param value - Unmodified draft; the editor retains it on failure.
   * @returns A masked refusal, or undefined when no error was reported.
   */
  async text(name: Text, value: string): Promise<string | undefined> {
    if (!canSaveText(name, value)) return undefined
    if (name === 'instructions') return this.save({ metadataGeneration: { instructions: value } })
    return this.save({ [name]: value })
  }

  /**
   * @param choice - New first provider or undefined to clear the entire list for automatic selection.
   * @returns A masked refusal, or undefined when no error was reported.
   */
  async choose(choice: Model | undefined): Promise<string | undefined> {
    const current = this.view.getSnapshot()
    if (current.state !== 'ready') return undefined
    const providers = []
    if (choice) {
      const { provider, model, thinkingOptionId } = choice
      providers.push({ provider, ...(model ? { model } : {}), ...(thinkingOptionId ? { thinkingOptionId } : {}) })
      providers.push(...current.config.metadataGeneration.providers.slice(1))
    }
    return this.save({ metadataGeneration: { providers } })
  }
}
