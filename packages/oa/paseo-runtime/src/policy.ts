/** Local-only policy for the pinned server release. */
import { once } from 'node:events'
import { createServer } from 'node:net'
import { join } from 'node:path'

const maxSocketBytes = 103
const localhost = '127.0.0.1'
const forbiddenPorts = new Set([6767, 7897])
const disabled = [
  'codex', 'copilot', 'opencode', 'pi', 'omp', 'cursor', 'mock',
  'antigravity', 'fx', 'goose', 'hermes', 'hoplite', 'muse',
]

/** A thinking level a model offers, in Paseo's provider model shape. */
export interface ClaudeThinkingOption {
  /** Identifier the model takes for this thinking level. */
  readonly id: string
  /** Name shown for the level. */
  readonly label: string
  /** One line about the level, shown beside its name. */
  readonly description?: string
  /** Whether a new conversation starts with this level. */
  readonly isDefault?: boolean
}

/** A model the Claude Code provider offers, in Paseo's provider model shape. */
export interface ClaudeModel {
  /** Identifier the command is started with, such as an endpoint's own model name. */
  readonly id: string
  /** Name shown for the model. */
  readonly label: string
  /** One line about the model, shown beside its name. */
  readonly description?: string
  /** Whether a new conversation starts with this model. */
  readonly isDefault?: boolean
  /** Thinking levels the model offers. */
  readonly thinkingOptions?: readonly ClaudeThinkingOption[]
}

/**
 * What the private daemon may be told about Claude Code (Paseo's `agents.providers.claude`): the environment of the
 * command, such as an Anthropic-compatible endpoint and its token, the models it offers and the tools it may not use.
 * Nothing else Paseo accepts for a provider is allowed here, because a replacement command, provider options or
 * Paseo's own tools would change what runs in the private daemon.
 */
export interface ClaudeSettings {
  /** Environment of the command, such as `ANTHROPIC_BASE_URL` and its token; every value is a string. */
  readonly env?: Readonly<Record<string, string>>
  /** Models the provider offers in place of the ones the command reports. */
  readonly models?: readonly ClaudeModel[]
  /** Tools the command may not use. */
  readonly disallowedTools?: readonly string[]
}

type Field = 'text' | 'string' | 'boolean' | 'strings' | 'env' | 'models' | 'options'
const settingFields: Readonly<Record<string, Field>> = { env: 'env', models: 'models', disallowedTools: 'strings' }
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
    throw /* plain-error: Deployment settings fail loud at load. */ new TypeError('Claude settings must be plain data')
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
export function checkedClaudeSettings(settings: unknown): ClaudeSettings {
  const copy = plainCopy(settings)
  if (!isRecord(copy)) {
    throw /* plain-error: Deployment settings fail loud at load. */ new TypeError('Claude settings must be an object')
  }
  for (const [key, value] of Object.entries(copy)) {
    const field = settingFields[key]
    if (field === undefined || !fits(value, field)) {
      throw /* plain-error: Deployment settings fail loud at load. */ new TypeError(
        `Claude settings field ${field === undefined ? 'is not allowed' : 'is malformed'}: ${key}`,
      )
    }
  }
  return deepFreeze(copy)
}

/** @param listen Private socket or loopback endpoint.
 * @param claude Settings for the Claude Code provider.
 * @returns Complete persisted configuration before the daemon boots.
 */
export function privateConfig(listen: string, claude: ClaudeSettings = {}) {
  const off = { enabled: false }
  const overrides = Object.fromEntries(disabled.map(id => [id, off]))
  return {
    daemon: {
      listen, relay: off, cors: { allowedOrigins: [] }, tools: off, usage: off,
      enableTerminalAgentHooks: false,
    },
    features: { webUi: off, dictation: off, voiceMode: off },
    pluginsEnabled: false,
    agents: {
      providers: { ...overrides, claude: { ...claude, enabled: true } },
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
