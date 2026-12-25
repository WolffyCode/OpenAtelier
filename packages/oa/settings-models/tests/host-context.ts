/** A Host with the rows the CLIs' settings live in and a store of keys, all in memory. */
import { createVolatile } from '@deepseek-ai/cosmokit'
import type { Context } from '@deepseek-ai/cordis'
import type { HostId } from '@openatelier/agent-contracts/public'
import { CliRegistry } from '../src/host/registry.ts'
import type { ModelsSettings, ProviderInput } from '../src/types.ts'

/** The packages whose rows are read and written. */
export const ROWS = {
  claude: '@openatelier/agent-claude', codex: '@openatelier/agent-codex', reclaude: '@openatelier/agent-claude/reclaude', directory: '@openatelier/agent-directory',
} as const

/** The only Host there is. */
export const hostId = 'host-1' as HostId

/** What stands outside the settings. */
interface Elsewhere {
  readonly conversations: readonly { readonly id: string; readonly agentId: string; readonly status: string }[]
}

/**
 * @param written - what is configured at first, by the name of the row.
 * @param there - conversations.
 * @returns the registry over it, and what it wrote.
 */
export function openHost(
  written: Partial<Record<keyof typeof ROWS, Record<string, unknown>>> = {}, there: Partial<Elsewhere> = {},
) {
  const { conversations = [] } = there
  const stopped: string[] = []
  const configs = new Map(Object.entries(ROWS).map(([name, plugin]) => (
    [plugin as string, structuredClone(written[name as keyof typeof ROWS] ?? {})]
  )))
  const keys = new Map<string, string>()
  const listeners = new Map<string, Set<() => void>>()
  const emit = (event: string): void => { listeners.get(event)?.forEach((listener) => { listener() }) }
  const entries = [...configs.keys()].map(name => ({
    options: { name, get config() { return configs.get(name) } },
    get fiber() {
      const whole = configs.get(name) ?? {}
      return { effectiveConfig: Object.fromEntries(Object.entries(whole).map(([key, value]) => [key, createVolatile(value)])) }
    },
  }))
  const ctx: Context = {
    configEditor: {
      entries: () => entries,
      editRow: (entry: (typeof entries)[number], change: (config: Record<string, unknown>) => Record<string, unknown>) => {
        configs.set(entry.options.name, structuredClone(change(structuredClone(configs.get(entry.options.name) ?? {}))))
        emit('settings/document-updated')
        return Promise.resolve()
      },
    },
    credentials: {
      describe: (ref: string) => {
        const value = keys.get(ref)
        return Promise.resolve({ configured: value !== undefined, writable: true, ...value === undefined ? {} : { masked: `${value.slice(0, 3)}…` } })
      },
      resolve: (ref: string) => {
        const value = keys.get(ref)
        return Promise.resolve(value === undefined ? undefined : { value })
      },
      set: (ref: string, value: string) => { keys.set(ref, value); return Promise.resolve() },
      unset: (ref: string) => { keys.delete(ref); return Promise.resolve() },
    },
    oaHostSource: { local: () => ({ id: hostId }) },
    oaAgentDirectory: {
      index: { list: ({ agentId }: { agentId: string }) => Promise.resolve(conversations.filter(entry => entry.agentId === agentId)
        .map(({ id, status }) => ({ ref: { hostId, id }, status }))) },
      conversation: { cancel: ({ id }: { id: string }) => { stopped.push(id); return Promise.resolve() } },
    },
    logger: { warn: () => {} },
    effect: (run: () => () => void) => run(),
    on: (event: string, listener: () => void) => {
      const known = listeners.get(event) ?? new Set()
      listeners.set(event, known.add(listener))
      return () => known.delete(listener)
    },
  } as never
  const registry = new CliRegistry(ctx)
  return {
    registry, keys, emit, stopped,
    config: (name: keyof typeof ROWS) => configs.get(ROWS[name]) ?? {},
    /** @returns what a window is told now. */
    async read(): Promise<ModelsSettings> {
      const ending = new AbortController()
      try {
        for await (const settings of registry.follow(ending.signal)) return settings
        throw new Error('Nothing was told')
      } finally {
        ending.abort()
      }
    },
  }
}

/**
 * @param patch - the fields a test cares about.
 * @returns a provider with an address, a key and a model.
 */
export function input(patch: Partial<ProviderInput> = {}): ProviderInput {
  return {
    name: 'GLM', note: '', way: 'address', address: 'https://relay.example.invalid/api', key: { kind: 'set', value: 'secret-key-value' },
    command: '', directory: '', variables: [], models: [{ id: 'glm', name: 'GLM', strengths: ['low', 'high'], defaultStrength: 'high', contextWindow: 1_000_000 }],
    ...patch,
  }
}
