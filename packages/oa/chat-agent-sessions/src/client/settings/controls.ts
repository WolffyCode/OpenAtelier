/** Model, permission and option choices for live conversations and drafts. */
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { errorMessage } from '@deepseek-ai/dsh-error'
import { deepEqualJson } from '@deepseek-ai/dsh-util-values'
import type {
  AgentMode, AgentOptionControl, AgentSnapshotPayload, BackendCalls, HostBackend, ProviderSnapshotEntry,
} from '@openatelier/backend-contract'

type ControlsCall = BackendCalls['providers.controls']
type Query = Pick<Parameters<ControlsCall>[0], 'provider' | 'cwd' | 'model' | 'modeId' | 'thinkingOptionId' | 'providerOptions'>
type Answer = Awaited<ReturnType<ControlsCall>>

function values(controls: readonly AgentOptionControl[] = [], options: Record<string, unknown> = {}) {
  return controls.map((control) => {
    const value = options[control.key]
    if (control.type === 'toggle') return { ...control, value: value === true }
    return { ...control, value: typeof value === 'string' ? value : null }
  })
}

/**
 * @param agent - Authoritative snapshot, optionally including pending selections.
 * @param providerModes - Offered modes before the agent has reported its own.
 * @returns The current selection, with null for an unnamed CLI model or unset select control.
 */
export function runningSettings(agent: AgentSnapshotPayload, providerModes: readonly AgentMode[] = []) {
  return {
    provider: agent.provider,
    model: agent.model,
    displayModel: agent.model ?? agent.runtimeInfo?.model ?? null,
    thinkingOptionId: agent.effectiveThinkingOptionId ?? agent.thinkingOptionId ?? null,
    modeId: agent.currentModeId,
    modes: agent.availableModes.length ? agent.availableModes : providerModes,
    controls: values(agent.controls, agent.options),
  }
}

/**
 * @param modes - Provider order, including plan for Claude.
 * @param defaultId - Provider default, if any.
 * @param remembered - Last choice for this provider, if any.
 * @returns The first valid choice in preference order.
 */
export function preferredMode(modes: readonly AgentMode[], defaultId?: string | null, remembered?: string) {
  return modes.find(mode => mode.id === remembered)?.id ?? modes.find(mode => mode.id === defaultId)?.id ?? modes[0]?.id
}

/**
 * @param provider - Catalog entry being browsed.
 * @returns Selectable models, or one CLI default without a model id when the ready catalog is empty.
 */
export function modelChoices(provider: Pick<ProviderSnapshotEntry, 'models' | 'status'>) {
  const models = provider.models?.filter(model => model.isSelectable !== false) ?? []
  if (!models.length && provider.status === 'ready') return [{ kind: 'cli-default' as const, thinkingOptions: [] }]
  return models.map(model => ({ ...model, kind: 'model' as const }))
}

const settleMs = 200
const reuseMs = 5 * 60 * 1000

interface Display {
  readonly controls: ReturnType<typeof values>
  readonly pending: boolean
  readonly error?: string
}

/** Share expensive provider lookups between drafts on the same host, including concurrent requests. */
export class ControlAnswers {
  private readonly cache = new Map<Query, { answer: Answer; expires: number }>()
  private readonly pending = new Map<Query, Promise<Answer>>()

  constructor(private readonly providers: Pick<HostBackend['providers'], 'controls'>) {}

  cached(query: Query): Answer | undefined {
    const now = Date.now()
    for (const [key, entry] of this.cache) {
      if (entry.expires <= now) this.cache.delete(key)
      else if (deepEqualJson(key, query)) return entry.answer
    }
    return undefined
  }

  async request(query: Query): Promise<Answer> {
    const cached = this.cached(query)
    if (cached) return cached
    for (const [key, read] of this.pending) {
      if (deepEqualJson(key, query)) return read
    }
    const request = this.providers.controls(query)
    this.pending.set(query, request)
    try {
      const answer = await request
      if (!answer.error) this.cache.set(query, { answer, expires: Date.now() + reuseMs })
      return answer
    } finally {
      this.pending.delete(query)
    }
  }
}

/** One draft's display state. Returned defaults are never written back into the user's providerOptions. */
export class DraftControls {
  readonly state = createSnapshotStore<Display>({ controls: [], pending: false })
  private current?: Query
  private previous?: { query: Query; answer: Answer }
  private timer?: ReturnType<typeof setTimeout>

  constructor(private readonly answers: ControlAnswers) {}

  /** @param query - Complete draft selection, with cwd resolved by the draft owner. */
  update(query: Query): void {
    const { pending, error } = this.state.getSnapshot()
    const unchanged = deepEqualJson(this.current, query)
    if (unchanged && (pending || error)) return
    clearTimeout(this.timer)
    const next = structuredClone(query)
    const cached = this.answers.cached(next)
    if (unchanged && cached && cached === this.previous?.answer) return
    this.current = next
    if (this.previous?.query.provider !== next.provider) delete this.previous
    if (cached) {
      this.previous = { query: next, answer: cached }
      this.display(next, false)
      return
    }
    this.display(next, true)
    this.timer = setTimeout(() => { void this.load(next) }, settleMs)
  }

  /** Retry a failed read on menu open or reconnection, never while another request is pending. */
  retry(): void {
    if (!this.current || !this.state.getSnapshot().error) return
    this.display(this.current, true)
    void this.load(this.current)
  }

  private async load(query: Query) {
    try {
      const answer = await this.answers.request(query)
      if (query !== this.current) return
      if (answer.error) {
        this.display(query, false, answer.error)
        return
      }
      this.previous = { query, answer }
      this.display(query, false)
    } catch (error) {
      if (query === this.current) this.display(query, false, errorMessage(error))
    }
  }

  private display(query: Query, pending: boolean, error?: string) {
    const { previous } = this
    let options = previous?.answer.options
    if (previous && previous.query !== query) {
      // The previous answer contains its user's overrides, not just the provider defaults.
      const overrides = previous.query.providerOptions ?? {}
      const defaults = Object.entries(options ?? {}).filter(([key]) => !Object.hasOwn(overrides, key))
      options = { ...Object.fromEntries(defaults), ...query.providerOptions }
    }
    const controls = values(previous?.answer.controls, options)
    this.state.set({ controls, pending, ...(error && { error }) })
  }

  /** Cancel the pending lookup and detach any in-flight answer from the draft. */
  dispose(): void {
    clearTimeout(this.timer)
    delete this.current
    delete this.previous
  }
}
