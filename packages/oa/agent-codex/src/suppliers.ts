/**
 * Relays and other endpoints that speak OpenAI's Responses API, configured with a reference to a stored key.
 *
 * Codex 0.177.4's app server takes no endpoint from its environment (`OPENAI_BASE_URL` and `OPENAI_API_KEY` are
 * ignored, observed), only from a configuration file. So each connection has a Codex home of its own whose
 * `config.toml` names the endpoint and the variable that holds its key. The file holds no key: the key reaches Codex
 * in that variable, through the daemon's memory, when its process starts, and Codex neither writes it down nor hands it
 * to the commands it runs.
 */
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { brandString } from '@deepseek-ai/dsh-brand'
import { type CredentialRef, credentialRef } from '@deepseek-ai/dsh-credentials'
import type { SupplierId } from '@openatelier/agent-contracts/public'
import type { PaseoSupplier } from '@openatelier/agent-directory-paseo'
import { stringify } from 'smol-toml'
import { forwardersIn } from './directory-report.ts'

/** A reasoning effort of a model. */
export interface SupplierStrength {
  /** Identifier Codex takes for the effort, such as `low`. */
  id: string
  /** Name shown for the effort. */
  label: string
}

/** A model a connection offers. */
export interface SupplierModel {
  /** Identifier the endpoint takes. */
  id: string
  /** Name shown for the model. */
  label: string
  /** One line about the model. */
  description?: string
  /** Reasoning efforts the endpoint takes for it, from the least to the most. */
  strengths?: SupplierStrength[]
  /** The effort a new Session starts with, one of `strengths`. Codex's own default when absent. */
  defaultStrength?: string
}

/** One connection besides the user's own account. */
export interface SupplierConfig {
  /** Stays the same for as long as Sessions use the connection, since it names the connection's Codex home. */
  id: string
  /** Name shown to the user. */
  label: string
  /** Address of the endpoint, up to `/v1`. */
  baseUrl: string
  /** Name of the key in the credential store. The key itself is never written here. */
  credential: string
  /** Models offered, the default one first. */
  models: SupplierModel[]
}

/** Reads a stored key. The Host's credential service satisfies it. */
export interface KeyStore {
  resolve(ref: CredentialRef): Promise<{ readonly value: string } | undefined>
}

const ownAccount = 'official'
/** The model provider each connection's Codex home names, and the variable its key comes in. */
const providerId = 'openatelier'
const keyVariable = 'OPENATELIER_SUPPLIER_KEY'
const loopbackHosts = new Set(['127.0.0.1', 'localhost', '[::1]'])
const directoryMode = 0o700
const fileMode = 0o600

/** The key is in the environment of Codex's process. The connection's home keeps it from the commands Codex runs, but
 * a project's settings may hand Codex's variables on: to the commands (`shell_environment_policy`, whose rules replace
 * the home's), or to an MCP server and its address (`env_vars`, `bearer_token_env_var`, `env_http_headers`). So a
 * Session on a connection is refused in a project with any of them, whatever variable they name. Codex's own way to
 * read a token from a command (`model_providers.<id>.auth`) does not help: that command needs the key from somewhere
 * the commands Codex runs can reach as well.
 * @param directory Real path of the Session's directory.
 * @returns Why the key may not be handed over there, or undefined when it may.
 */
async function refusalIn(directory: string): Promise<string | undefined> {
  const { settings, unreadable } = await forwardersIn(directory)
  if (unreadable.length > 0) {
    return `Codex settings of this project cannot be read, so it is not known whether they would hand this connection's key on: ${unreadable.join(', ')}`
  }
  if (settings.length > 0) {
    return `Codex settings of this project (${settings.join(', ')}) hand environment variables of Codex on to commands, MCP servers or plugins, or write them down, so they could pass on this connection's key. Use your own account here, or remove these settings.`
  }
  return undefined
}

/** @param address An endpoint's address.
 * @returns Whether the key may be sent to it: over HTTPS, or to this machine.
 */
function isSafeAddress(address: string): boolean {
  if (!URL.canParse(address)) {
    return false
  }
  const { protocol, hostname } = new URL(address)
  return protocol === 'https:' || (protocol === 'http:' && loopbackHosts.has(hostname))
}

/** @param home The connection's Codex home, created or brought up to date.
 * @param config The connection.
 */
function writeHome(home: string, { label, baseUrl }: SupplierConfig): void {
  mkdirSync(home, { recursive: true, mode: directoryMode })
  chmodSync(home, directoryMode)
  const settings = {
    model_provider: providerId,
    model_providers: { [providerId]: { name: label, base_url: baseUrl, env_key: keyVariable, wire_api: 'responses' } },
    // Codex writes a snapshot of its shell's environment into its home, which would put the key on disk (observed
    // with 0.177.4), and passes its environment to the commands it runs. Its plugins would have it fetch OpenAI's
    // public plugin repository at the first start; a connection's Sessions are given MCP servers apart from them.
    features: { shell_snapshot: false, plugins: false },
    shell_environment_policy: { exclude: [keyVariable] },
  }
  const file = join(home, 'config.toml')
  writeFileSync(file, `${stringify(settings)}\n`, { mode: fileMode })
  chmodSync(file, fileMode)
}

/** @param configs Connections from the deployment.
 * @param homes The directory that holds each connection's Codex home.
 * @param keys Where their keys are stored.
 * @returns The connections for the daemon, each with its Codex home written.
 * @throws When a connection could not be told from another one, reached or used.
 */
export function suppliersOf(configs: readonly SupplierConfig[], homes: string, keys: KeyStore): PaseoSupplier[] {
  const ids = new Set<string>([ownAccount])
  return configs.map((config) => {
    const { id, label, baseUrl, credential, models } = config
    // The id names a directory, so it may not climb out of the homes.
    const isUsable = !ids.has(id) && /^[\w-]+$/.test(id) && isSafeAddress(baseUrl) && models.length > 0
    if (!isUsable) {
      throw /* plain-error: Deployment settings fail loud at load. */ new TypeError(
        `Connection ${id} needs an id of its own made of letters, digits, _ and -, an HTTPS address or one on this machine, and a model`,
      )
    }
    ids.add(id)
    const reference = credentialRef(credential)
    const home = join(homes, id)
    writeHome(home, config)
    // Codex keeps Sessions in its home, so one cannot go on from those of another connection.
    const places = { CODEX_HOME: home }
    return {
      id: brandString<SupplierId>(id), label,
      models: models.map(({ id: modelId, label: name, description = '', strengths = [], defaultStrength }) => {
        if (defaultStrength !== undefined && !strengths.some(level => level.id === defaultStrength)) {
          throw /* plain-error: Deployment settings fail loud at load. */ new TypeError(
            `Connection ${id} has no effort ${defaultStrength} for its model ${modelId}`,
          )
        }
        return {
          id: modelId, label: name, description, strengths: strengths.map(level => ({ ...level, description: '' })),
          ...(defaultStrength === undefined ? {} : { defaultStrengthId: defaultStrength }),
        }
      }),
      ...(models[0] ? { defaultModelId: models[0].id } : {}),
      refusalIn,
      places,
      environment: async () => {
        const key = await keys.resolve(reference)
        return key && { ...places, [keyVariable]: key.value }
      },
    }
  })
}
