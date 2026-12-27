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
    model: agent.model ?? agent.runtimeInfo?.model ?? null,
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

/** One draft's display state. Returned defaults are never written back into the user's providerOptions. */
export class DraftControls {
  readonly state = createSnapshotStore<Display>({ controls: [], pending: false })
  private readonly cache = new Map<Query, { answer: Answer; expires: number }>()
  private current?: Query
  private previous?: Answer
  private timer?: ReturnType<typeof setTimeout>

  constructor(private readonly providers: Pick<HostBackend['providers'], 'controls'>) {}

  /** @param query - Complete draft selection, with cwd resolved by the draft owner. */
  update(query: Query): void {
    const { pending, error } = this.state.getSnapshot()
    if ((pending || error) && deepEqualJson(this.current, query)) return
    clearTimeout(this.timer)
    const next = structuredClone(query)
    this.current = next
    if (this.previous?.provider !== next.provider) delete this.previous
    const now = Date.now()
    for (const [key, entry] of this.cache) {
      if (entry.expires <= now) this.cache.delete(key)
      else if (deepEqualJson(key, next)) {
        this.previous = entry.answer
        this.display(next, false)
        return
      }
    }
    this.display(next, true)
    this.timer = setTimeout(() => { void this.load(next) }, settleMs)
  }

  private async load(query: Query) {
    try {
      const answer = await this.providers.controls(query)
      if (query !== this.current) return
      if (answer.error) {
        this.display(query, false, answer.error)
        return
      }
      this.cache.set(query, { answer, expires: Date.now() + reuseMs })
      this.previous = answer
      this.display(query, false)
    } catch (error) {
      if (query === this.current) this.display(query, false, errorMessage(error))
    }
  }

  private display(query: Query, pending: boolean, error?: string) {
    const controls = values(this.previous?.controls, { ...this.previous?.options, ...query.providerOptions })
    this.state.set({ controls, pending, ...(error && { error }) })
  }

  /** Cancel the pending lookup and detach any in-flight answer from the draft. */
  dispose(): void {
    clearTimeout(this.timer)
    delete this.current
    delete this.previous
    this.cache.clear()
  }
}
