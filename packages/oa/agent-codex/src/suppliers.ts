/**
 * Relays and other endpoints that speak OpenAI's Responses API, configured with a reference to a stored key, and other
 * commands that start Codex on an account of its own, in a Codex home the user names. Nothing is written into that one.
 *
 * Codex 0.177.4's app server takes no endpoint from its environment (`OPENAI_BASE_URL` and `OPENAI_API_KEY` are
 * ignored, observed), only from a configuration file. So each connection has a Codex home of its own whose
 * `config.toml` names the endpoint and the variable that holds its key. The file holds no key: the key reaches Codex
 * in that variable, through the daemon's memory, when its process starts, and Codex neither writes it down nor hands it
 * to the commands it runs.
 */
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import z from '@deepseek-ai/schemastery'
import {
  type ConnectionConfig, connectionFields, Connections, type ConnectionWay, isOnThisMachine, type KeyStore, LaunchSchema, misconfigured,
  ownCommand, type PaseoSupplier, type SupplierLaunch, variablesOf,
} from '@openatelier/agent-directory-paseo'
import { fieldsOf, listOf } from '@openatelier/agent-directory/parsing'
import { stringify } from 'smol-toml'
import { checkCommand } from './command-check.ts'
import { keyRiskIn } from './project-settings.ts'
import { homeVariable, keyVariable, providerId, wireApi } from './settings-file.ts'
import { settingsIn } from './settings.ts'

/** One connection besides the user's own account: either `baseUrl` and `credential`, whose id names its Codex home, or `launch`. */
export interface SupplierConfig extends ConnectionConfig {
  /** Address of the endpoint, up to `/v1`. */
  baseUrl?: string
  /** Name of the key in the credential store. The key itself is never written here. An endpoint on this machine needs none. */
  credential?: string
  /** The command, for a connection with a sign-in of its own. */
  launch?: SupplierLaunch | undefined
}

/** A connection by address and key. */
type Endpoint = SupplierConfig & { readonly baseUrl: string }

const Supplier: z<SupplierConfig> = z.object({ ...connectionFields, baseUrl: z.string(), credential: z.string(), launch: LaunchSchema })

const directoryMode = 0o700
const fileMode = 0o600

/** The key is in the environment of Codex's process. The connection's home keeps it from the commands Codex runs, but
 * a project's settings may hand Codex's variables on: to the commands (`shell_environment_policy`, whose rules replace
 * the home's), or to an MCP server and its address (`env_vars`, `bearer_token_env_var`, `env_http_headers`). So a
 * Session on a connection is refused in a project with any of them, whatever variable they name. Codex's own way to
 * read a token from a command (`model_providers.<id>.auth`) does not help: that command needs the key from somewhere
 * the commands Codex runs can reach as well.
 * @param directory Real path of the Session's directory.
 * @returns The settings that keep the key from being handed over there, or undefined when none does.
 */
async function refusalIn(directory: string): ReturnType<NonNullable<PaseoSupplier['refusalIn']>> {
  const keyRisk = await keyRiskIn(directory)
  return keyRisk && { keyRisk }
}

/** @param address An endpoint's address.
 * @returns Whether the key may be sent to it: over HTTPS, or to this machine.
 */
function isSafeAddress(address: string): boolean {
  if (!URL.canParse(address)) {
    return false
  }
  const { protocol } = new URL(address)
  return protocol === 'https:' || (protocol === 'http:' && isOnThisMachine(address))
}

/** @param home The connection's Codex home, created or brought up to date.
 * @param config The connection.
 */
function writeHome(home: string, { label, baseUrl, credential, models, settings: written }: Endpoint): void {
  const own = settingsIn(written)
  mkdirSync(home, { recursive: true, mode: directoryMode })
  chmodSync(home, directoryMode)
  const providers = fieldsOf(own.model_providers)
  const environmentPolicy = fieldsOf(own.shell_environment_policy)
  const settings = {
    ...own, model: models[0]?.id, model_provider: providerId,
    model_providers: { ...providers, [providerId]: {
      ...fieldsOf(providers[providerId]),
      name: label, base_url: baseUrl, ...(credential === undefined ? {} : { env_key: keyVariable }), wire_api: wireApi,
    } },
    // Codex writes a snapshot of its shell's environment into its home, which would put the key on disk (observed
    // with 0.177.4), and passes its environment to the commands it runs. Its plugins would have it fetch OpenAI's
    // public plugin repository at the first start; a connection's Sessions are given MCP servers apart from them.
    features: { ...fieldsOf(own.features), shell_snapshot: false, plugins: false },
    shell_environment_policy: { ...environmentPolicy, exclude: [...listOf(environmentPolicy.exclude), keyVariable] },
  }
  const file = join(home, 'config.toml')
  writeFileSync(file, `${stringify(settings)}\n`, { mode: fileMode })
  chmodSync(file, fileMode)
}

/** @param config A connection by address and key.
 * @param homes The directory that holds each such connection's Codex home.
 * @param keys Where its key is stored.
 * @returns How it is started, its Codex home being written.
 */
function byKey(config: Endpoint, homes: () => string, keys: KeyStore): ConnectionWay {
  const { id, baseUrl, credential, environment: variables = [] } = config
  // The id names a directory, so it may not climb out of the homes.
  const isReachable = isSafeAddress(baseUrl) && (credential !== undefined || isOnThisMachine(baseUrl))
  if (!/^[\w-]+$/.test(id) || !isReachable) {
    throw misconfigured(`Connection ${id} needs an id made of letters, digits, _ and -, and an HTTPS address or one on this machine`)
  }
  const reference = credential === undefined ? undefined : credentialRef(credential)
  const home = join(homes(), id)
  writeHome(home, config)
  // Codex keeps Sessions in its home, so one cannot go on from those of another connection.
  const places = { [homeVariable]: home }
  return {
    refusalIn, places,
    environment: async () => {
      const own = await variablesOf(variables, keys)
      const key = reference === undefined ? undefined : await keys.resolve(reference)
      if (own === undefined || reference !== undefined && key === undefined) return undefined
      return { ...own, ...places, ...key && { [keyVariable]: key.value } }
    },
  }
}

/** @param source The connections as they are written now.
 * @param homesOf Tells the directory that holds the Codex home of each connection by address, throwing when none is known.
 * @param keys Where their keys are stored.
 * @returns The connections for the daemon.
 */
export function connectionsOf(source: () => readonly unknown[], homesOf: () => string, keys: KeyStore): Connections<SupplierConfig> {
  return new Connections(source, written => Supplier(written as SupplierConfig), (config) => {
    const { id, baseUrl, credential, launch, settings } = config
    if (launch === undefined) {
      if (baseUrl === undefined) throw misconfigured(`Connection ${id} needs an address, or a command`)
      return byKey({ ...config, baseUrl }, homesOf, keys)
    }
    if (baseUrl !== undefined || credential !== undefined) {
      throw misconfigured(`Connection ${id} has both a command and an address or key; it takes one or the other`)
    }
    // Told here, as they go with each start: Codex would refuse one it cannot read.
    settingsIn(settings)
    const own = ownCommand(config, launch, keys, { variable: homeVariable })
    const { places, command } = own
    return {
      places, command, environment: () => own.environment(), refusalIn: directory => own.refusalIn(directory),
      check: async shared => checkCommand(command, { ...shared, ...await own.environment() ?? places }),
    }
  })
}
