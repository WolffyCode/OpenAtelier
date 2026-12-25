/** A Host with the rows the CLIs' settings live in and a store of keys, all in memory. */
import { createVolatile } from '@deepseek-ai/cosmokit'
import type { Context } from '@deepseek-ai/cordis'
import type { HostId } from '@openatelier/agent-contracts/public'
import { CliRegistry } from '../src/host/registry.ts'
import type { ModelsSettings, ProviderInput } from '../src/types.ts'

/** The packages whose rows are read and written. */
export const ROWS = {
  own: '@deepseek-ai/dsh-llm-deepseek-api-key', others: '@deepseek-ai/dsh-llm-pi-ai', offering: '@openatelier/agent-directory-builtin',
  claude: '@openatelier/agent-claude', codex: '@openatelier/agent-codex', reclaude: '@openatelier/agent-claude/reclaude', directory: '@openatelier/agent-directory',
} as const

/** The only Host there is. */
export const hostId = 'host-1' as HostId

/** What DeepSeek's own row has when nothing is written, as its schema would fill it in. */
const ownDefaults = {
  models: [{ id: 'deepseek-flash', name: 'DeepSeek Flash', contextWindow: 1_048_576, inputModalities: ['text', 'image'] }],
  apiKeyEnv: 'DEEPSEEK_API_KEY',
}

/** What stands outside the settings. */
interface Elsewhere {
  readonly conversations: readonly { readonly id: string; readonly agentId: string; readonly status: string }[]
  readonly tasks: readonly { readonly id: string; readonly status: string }[]
}

/**
 * @param written - what is configured at first, by the name of the row.
 * @param there - conversations and scheduled tasks.
 * @returns the registry over it, and what it wrote.
 */
export function openHost(
  written: Partial<Record<keyof typeof ROWS, Record<string, unknown>>> = {}, there: Partial<Elsewhere> = {},
) {
  const { conversations = [], tasks = [] } = there
  const stopped: string[] = []
  const configs = new Map(Object.entries(ROWS).map(([name, plugin]) => (
    [plugin as string, structuredClone(written[name as keyof typeof ROWS] ?? {})]
  )))
  const keys = new Map<string, string>([['DEEPSEEK_API_KEY', 'sk-deepseek-0001']])
  const listeners = new Map<string, Set<() => void>>()
  const emit = (event: string): void => { listeners.get(event)?.forEach((listener) => { listener() }) }
  const entries = [...configs.keys()].map(name => ({
    options: { name, get config() { return configs.get(name) } },
    get fiber() {
      const whole = name === ROWS.own ? { ...ownDefaults, ...configs.get(name) } : configs.get(name) ?? {}
      return { effectiveConfig: Object.fromEntries(Object.entries(whole).map(([key, value]) => [key, createVolatile(value)])) }
    },
  }))
  const efforts = { others: ['low', 'high'], own: ['off', 'low', 'high', 'max'] }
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
    llm: {
      listProviders: () => [{ id: 'deepseek-official' }, ...Object.keys(configs.get(ROWS.others)?.providers ?? {}).map(id => ({ id }))],
      listModels: (id: string) => {
        if (id === 'deepseek-official') return Promise.resolve([{ id: 'deepseek-flash', name: 'DeepSeek Flash' }])
        const routes = configs.get(ROWS.others)?.providers as Record<string, { models?: { id: string; name?: string }[] }>
        const { models = [] } = routes[id] ?? {}
        return Promise.resolve(models.map(model => ({ id: model.id, name: model.name ?? `Catalog ${model.id}` })))
      },
      resolveModelInfo: (id: string, model: string) => Promise.resolve({
        context: { contextWindow: model === 'unsized' ? 64_000 : 1_048_576 },
        reasoning: { efforts: efforts[id === 'deepseek-official' ? 'own' : 'others'].map(effort => ({ id: effort })) },
      }),
    },
    oaHostSource: { local: () => ({ id: hostId }) },
    oaAgentDirectory: {
      index: { list: ({ agentId }: { agentId: string }) => Promise.resolve(conversations.filter(entry => entry.agentId === agentId)
        .map(({ id, status }) => ({ ref: { hostId, id }, status }))) },
      conversation: { cancel: ({ id }: { id: string }) => { stopped.push(id); return Promise.resolve() } },
    },
    sessionController: { cancel: ({ sessionId }: { sessionId: string }) => { stopped.push(sessionId); return Promise.resolve() } },
    schedule: {
      catalog: () => Promise.resolve(tasks),
      edit: ({ id, patch }: { id: string; patch: { active: boolean } }) => { stopped.push(`${id} ${String(patch.active)}`); return Promise.resolve() },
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
