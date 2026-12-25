/** Local-only policy for the pinned server release. */
import { once } from 'node:events'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { type Places, supplierPlugin } from './supplier-names.ts'

const maxSocketBytes = 103
const localhost = '127.0.0.1'
const forbiddenPorts = new Set([6767, 7897])
/** Every provider this release brings. Only the ones the deployment names are enabled. */
const builtin = [
  'claude', 'codex', 'copilot', 'opencode', 'pi', 'omp', 'cursor', 'mock',
  'antigravity', 'fx', 'goose', 'hermes', 'hoplite', 'mistral-vibe', 'muse',
]

/**
 * What the daemon has as the command of a provider that is a launcher of another one. The daemon starts what it has with
 * `--version` whenever it lists its providers, and a launcher may act for an account whatever it is asked. So it gets one that
 * does nothing, and the launcher itself is only named by a connection, for the start of a Session.
 */
export const standInCommand = '/usr/bin/true'

/** A name of Paseo's for a provider, which is also a command found in the search path. */
const derivedName = /^[a-z][a-z0-9-]*$/

/** A thinking level a model offers, in Paseo's provider model shape. */
export interface ThinkingOption {
  /** Identifier the model takes for this thinking level. */
  readonly id: string
  /** Name shown for the level. */
  readonly label: string
  /** One line about the level, shown beside its name. */
  readonly description?: string
  /** Whether a new conversation starts with this level. */
  readonly isDefault?: boolean
}

/** A model a provider offers, in Paseo's provider model shape. */
export interface ProviderModel {
  /** Identifier the command is started with, such as an endpoint's own model name. */
  readonly id: string
  /** Name shown for the model. */
  readonly label: string
  /** One line about the model, shown beside its name. */
  readonly description?: string
  /** Whether a new conversation starts with this model. */
  readonly isDefault?: boolean
  /** Thinking levels the model offers. */
  readonly thinkingOptions?: readonly ThinkingOption[]
}

/**
 * What the private daemon may be told about one provider (Paseo's `agents.providers`): the environment of the command,
 * such as another endpoint and its token, the models it offers and the tools it may not use.
 * Nothing else Paseo accepts for a provider is allowed here, because provider options or Paseo's own tools would change
 * what runs in the private daemon, and a command set here would run for every connection. A connection's own command
 * comes through the runtime's plugin (`supplier-names.ts`).
 */
export interface ProviderSettings {
  /**
   * For a provider this release does not bring: the one it is a launcher of. It starts the command of its own name, runs as
   * that one does, and has Sessions of its own.
   */
  readonly extends?: string
  /** Environment of the command, such as an endpoint's address and its token; every value is a string. */
  readonly env?: Readonly<Record<string, string>>
  /** Models the provider offers in place of the ones the command reports, which is then not started to be asked for them. */
  readonly models?: readonly ProviderModel[]
  /** Models the provider offers besides those, such as ones this release does not know yet. A default among them is the only one. */
  readonly additionalModels?: readonly ProviderModel[]
  /** Tools the command may not use. */
  readonly disallowedTools?: readonly string[]
}

type Field = 'text' | 'string' | 'boolean' | 'strings' | 'env' | 'models' | 'options'
const settingFields: Readonly<Record<string, Field>> = { extends: 'text', env: 'env', models: 'models', additionalModels: 'models', disallowedTools: 'strings' }
const modelFields: Readonly<Record<string, Field>> = {
  id: 'text', label: 'text', description: 'string', isDefault: 'boolean', thinkingOptions: 'options',
}
const optionFields: Readonly<Record<string, Field>> = { id: 'string', label: 'string', description: 'string', isDefault: 'boolean' }

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** @param value Untrusted value.
 * @param field Its expected kind.
 * @returns Whether it has that kind.
 */
function fits(value: unknown, field: Field): boolean {
  switch (field) {
    case 'text':
      return typeof value === 'string' && value.length > 0
    case 'string':
      return typeof value === 'string'
    case 'boolean':
      return typeof value === 'boolean'
    case 'strings':
      return Array.isArray(value) && value.every(item => typeof item === 'string')
    case 'env':
      return isRecord(value) && Object.values(value).every(item => typeof item === 'string')
    case 'models':
      return Array.isArray(value) && value.every(item => hasFields(item, modelFields, ['id', 'label']))
    case 'options':
      return Array.isArray(value) && value.every(item => hasFields(item, optionFields, ['id', 'label']))
  }
}

/** @param value Untrusted object.
 * @param fields The fields it may have.
 * @param required The fields it must have.
 * @returns Whether it has only those fields, each of its kind.
 */
function hasFields(value: unknown, fields: Readonly<Record<string, Field>>, required: readonly string[] = []): boolean {
  if (!isRecord(value)) {
    return false
  }
  const isKnown = Object.entries(value).every(([key, item]) => fields[key] !== undefined && fits(item, fields[key]))
  return isKnown && required.every(key => key in value)
}

/** @param value Untrusted value.
 * @returns Plain data read from it once, which a getter, a proxy or a later change to the value cannot alter.
 * @throws TypeError, never quoting the value, when it cannot be read as plain data.
 */
function plainCopy(value: unknown): unknown {
  let text: string
  try {
    // Wrapped, so a value the serializer drops still gives text and reads back as missing.
    text = JSON.stringify({ value })
  } catch {
    // The serializer's message may name a key or quote part of the value.
    throw /* plain-error: Deployment settings fail loud at load. */ new TypeError('Provider settings must be plain data')
  }
  return (JSON.parse(text) as { value?: unknown }).value
}

function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null) {
    Object.values(value).forEach(deepFreeze)
    Object.freeze(value)
  }
  return value
}

/** @param settings Settings from the deployment, checked before anything is written.
 * @returns A frozen copy of the settings, which is what was checked and what the daemon is told.
 * @throws TypeError naming the offending field, never a value: the environment holds credentials.
 */
export function checkedSettings(settings: unknown): ProviderSettings {
  const copy = plainCopy(settings)
  if (!isRecord(copy)) {
    throw /* plain-error: Deployment settings fail loud at load. */ new TypeError('Provider settings must be an object')
  }
  for (const [key, value] of Object.entries(copy)) {
    const field = settingFields[key]
    if (field === undefined || !fits(value, field)) {
      throw /* plain-error: Deployment settings fail loud at load. */ new TypeError(
        `Provider settings field ${field === undefined ? 'is not allowed' : 'is malformed'}: ${key}`,
      )
    }
  }
  return deepFreeze(copy)
}

/** @param providers Settings from the deployment by the daemon's provider id.
 * @returns A frozen copy, each checked as `checkedSettings` does.
 * @throws TypeError for a provider this release neither brings nor derives from one it brings, and for a derived one without
 * models: its command would be started to be asked for them, on an account nobody chose.
 */
export function checkedProviders(providers: Readonly<Record<string, unknown>>): Readonly<Record<string, ProviderSettings>> {
  const checked: Record<string, ProviderSettings> = {}
  for (const [id, settings] of Object.entries(providers)) {
    const known = checkedSettings(settings)
    const isBuiltin = builtin.includes(id)
    const isDerived = known.extends !== undefined && builtin.includes(known.extends) && derivedName.test(id)
    if (isBuiltin === isDerived || isBuiltin && known.extends !== undefined) {
      throw /* plain-error: Deployment settings fail loud at load. */ new TypeError(`Unknown provider: ${id}`)
    }
    if (isDerived && !known.models?.length) {
      throw /* plain-error: Deployment settings fail loud at load. */ new TypeError(`Provider needs models: ${id}`)
    }
    checked[id] = known
  }
  return Object.freeze(checked)
}

/** Without a list of its own the daemon starts a provider's command to ask for its models. No Session is offered from this one. */
const unlistedModels: readonly ProviderModel[] = [{ id: 'unlisted', label: 'unlisted' }]

/** @param base The daemon's id of the provider.
 * @param settings Its settings.
 * @param id The daemon's id of the same agent with its Sessions in another place.
 * @param places That place.
 * @returns What the daemon is told of it. They share a command, so that its version is looked up once.
 */
export function storeSettings(base: string, settings: ProviderSettings, id: string, places: Places) {
  const { extends: builtinBase, env, models = unlistedModels, disallowedTools } = settings
  const own = { label: id, models, enabled: true }
  if (builtinBase === undefined) {
    // The daemon adds the environment and the refused tools of a provider it brings to those of one derived from it.
    return { ...own, extends: base, env: { ...places } }
  }
  const refused = disallowedTools === undefined ? {} : { disallowedTools }
  return { ...own, extends: builtinBase, command: [standInCommand], ...refused, env: { ...env, ...places } }
}

/** What the daemon is told of a provider that keeps Sessions in another place. */
export type StoreSettings = ReturnType<typeof storeSettings>

/** @param listen Private socket or loopback endpoint.
 * @param plugin Directory of the runtime's own plugin.
 * @param providers The providers enabled, with their settings.
 * @param stores The same agents with their Sessions in other places.
 * @returns Complete persisted configuration before the daemon boots.
 */
export function privateConfig(
  listen: string, plugin: string, providers: Readonly<Record<string, ProviderSettings>> = {},
  stores: Readonly<Record<string, StoreSettings>> = {},
) {
  const off = { enabled: false }
  const enabled = Object.entries(providers).map(([id, settings]) => {
    const derived = settings.extends === undefined ? {} : { label: id, command: [id] }
    return [id, { ...settings, ...derived, enabled: true }] as const
  })
  return {
    daemon: {
      listen, relay: off, cors: { allowedOrigins: [] }, tools: off,
      // Paseo would take the account's token from the keychain to ask its vendor, and ask again by itself when refused.
      usage: off,
      enableTerminalAgentHooks: false,
    },
    features: { webUi: off, dictation: off, voiceMode: off },
    // Only the runtime's own. Required, so the daemon never runs without it and an agent never falls back to the
    // user's account because the plugin is missing.
    pluginsEnabled: true,
    plugins: { [supplierPlugin]: { source: 'directory', path: plugin, enabled: true, required: true } },
    agents: {
      providers: { ...Object.fromEntries([...builtin.map(id => [id, off] as const), ...enabled]), ...stores },
      resumeOnStartup: false,
      skills: { selection: { mode: 'custom', skills: [] } },
    },
  }
}

/** @param home Canonical channel directory.
 * @returns Private socket path or a temporary loopback port if the path cannot fit.
 */
export async function endpoint(home: string): Promise<string> {
  const path = join(home, 'daemon.sock')
  if (Buffer.byteLength(path) <= maxSocketBytes) {
    return path
  }
  const server = createServer()
  server.listen(0, localhost)
  await once(server, 'listening')
  const address = server.address() as import('node:net').AddressInfo
  await server[Symbol.asyncDispose]()
  return `${localhost}:${address.port}`
}

/** @param home Canonical private home.
 * @param target Previously recorded endpoint.
 * @returns Whether the launcher could have selected this local target.
 */
export function isLocal(home: string, target: string): boolean {
  if (target === join(home, 'daemon.sock')) {
    return true
  }
  const match = /^127\.0\.0\.1:([1-9]\d{0,4})$/.exec(target)
  const port = Number(match?.[1])
  const maxPort = 65535
  return port <= maxPort && !forbiddenPorts.has(port)
}
