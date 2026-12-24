/**
 * Connections besides the user's own account: an endpoint that speaks Anthropic's API, such as a relay, with a reference
 * to a stored key, or another command that starts Claude Code on an account of its own, such as a launcher for several
 * accounts.
 */
import { accessSync, constants, statSync } from 'node:fs'
import { homedir, userInfo } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { type CredentialRef, credentialRef } from '@deepseek-ai/dsh-credentials'
import z from '@deepseek-ai/schemastery'
import {
  type ConnectionConfig, connectionFields, Connections, type ConnectionWay, isOnThisMachine, misconfigured,
} from '@openatelier/agent-directory-paseo'
import { checkCommand } from './command-check.ts'
import { listCommands } from './command-list.ts'

/** The models Claude Code takes where it, or the model, names one by its family. */
export interface ModelAliases {
  /** In place of the newest Opus. */
  opus?: string
  /** In place of the newest Sonnet. */
  sonnet?: string
  /** In place of the newest Fable. */
  fable?: string
  /** In place of the newest Haiku. */
  haiku?: string
  /** For every subagent, whatever its definition or the model asks for. The Session's own model when absent. */
  subagent?: string
}

/** Another command that starts Claude Code. */
export interface SupplierLaunch {
  /** Path of the command, absolute or from `~/`. */
  command: string
  /** Arguments that go before Claude Code's own. They are shown when the user signs in, so none may hold a key. */
  arguments?: string[]
  /** Path of the configuration directory the command has Claude Code use, absolute or from `~/`. */
  configDirectory: string
  /** Variables it starts with. */
  environment?: LaunchVariable[]
}

/** A variable a command starts with: either `value` or `credential`. */
export interface LaunchVariable {
  /** Its name. */
  name: string
  /** Its value, for one that is no secret. */
  value?: string
  /** Name of the value in the credential store, for one that is secret. */
  credential?: string
}

/** One connection besides the user's own account: either `baseUrl` and `credential`, or `launch`. */
export interface SupplierConfig extends ConnectionConfig {
  /** Address of the endpoint. */
  baseUrl?: string
  /** Name of the key in the credential store. The key itself is never written here. An endpoint on this machine needs none. */
  credential?: string
  /** The command, for a connection with a sign-in of its own. */
  launch?: SupplierLaunch | undefined
  /** Models for the names of Anthropic's families, which another endpoint may not know. */
  aliases?: ModelAliases
  /**
   * With an address: the model for every family neither `aliases` names nor one of the models is of. The first model when absent.
   */
  fallbackModel?: string
  /** Tools Claude Code may not use on it, such as one the endpoint does not serve. */
  disallowedTools?: string[]
}

const Launch = z.object({
  command: z.string().required(), arguments: z.array(z.string()), configDirectory: z.string().required(),
  environment: z.array(z.object({ name: z.string().required(), value: z.string(), credential: z.string() })),
})
const Aliases = z.object({ opus: z.string(), sonnet: z.string(), fable: z.string(), haiku: z.string(), subagent: z.string() })
const Supplier: z<SupplierConfig> = z.object({
  ...connectionFields, baseUrl: z.string(), credential: z.string(),
  // Its fields are only required where it is written.
  launch: z.union([Launch, z.const(undefined)]),
  aliases: Aliases, fallbackModel: z.string(), disallowedTools: z.array(z.string()),
})

/** Reads a stored key. The Host's credential service satisfies it. */
export interface KeyStore {
  resolve(ref: CredentialRef): Promise<{ readonly value: string } | undefined>
}

/** The variable that tells Claude Code how much a model it does not know holds. It has numbers of its own for `claude-` models. */
const windowVariable = 'CLAUDE_CODE_MAX_CONTEXT_TOKENS'
const configVariable = 'CLAUDE_CONFIG_DIR'
/** What an endpoint on this machine that takes no key is sent. */
const keylessToken = 'none'

const aliasVariables: Readonly<Record<keyof ModelAliases, string>> = {
  opus: 'ANTHROPIC_DEFAULT_OPUS_MODEL', sonnet: 'ANTHROPIC_DEFAULT_SONNET_MODEL', fable: 'ANTHROPIC_DEFAULT_FABLE_MODEL',
  haiku: 'ANTHROPIC_DEFAULT_HAIKU_MODEL', subagent: 'CLAUDE_CODE_SUBAGENT_MODEL',
}

/** @param path A path as the user writes it.
 * @returns It with `~/` as this computer's home directory.
 */
export function expanded(path: string): string {
  return path.startsWith('~/') ? join(homedir(), path.slice(2)) : path
}

/** @param command Absolute path of a command.
 * @returns Whether it is there and can be run.
 */
function isExecutable(command: string): boolean {
  try {
    accessSync(command, constants.X_OK)
    return statSync(command).isFile()
  } catch {
    // Missing, or not the user's to run: either way it cannot be started.
    return false
  }
}

/** @param aliases Models by family.
 * @returns The variables Claude Code reads them from.
 */
function aliasEnvironment(aliases: ModelAliases = {}): Record<string, string> {
  const names = Object.keys(aliasVariables) as (keyof ModelAliases)[]
  return Object.fromEntries(names.flatMap((name) => {
    const model = aliases[name]
    return model === undefined ? [] : [[aliasVariables[name], model]]
  }))
}

/** The families Claude Code names on its own, for a subagent or a small task. */
const families = ['opus', 'sonnet', 'fable', 'haiku'] as const

/** An endpoint may not know Anthropic's names, so every family gets a model it has.
 * @param config A connection by address.
 * @returns The models by family.
 */
function familyModels({ aliases = {}, fallbackModel, models }: SupplierConfig): ModelAliases {
  const substitute = fallbackModel ?? models[0]?.id
  const found = families.flatMap((family) => {
    const model = aliases[family] ?? models.find(({ id }) => id.startsWith('claude-') && id.includes(family))?.id ?? substitute
    return model === undefined ? [] : [[family, model] as const]
  })
  return { ...aliases, ...Object.fromEntries(found) }
}

/** @param config A connection.
 * @param modelId The model Claude Code starts with, the default one when absent.
 * @returns The variable for how much it holds, as far as the user wrote that and Claude Code goes by it.
 */
function windowEnvironment({ models }: SupplierConfig, modelId = models[0]?.id): Record<string, string> {
  const contextWindow = models.find(({ id }) => id === modelId)?.contextWindow
  const isOwn = modelId?.startsWith('claude-') === true
  return contextWindow === undefined || isOwn ? {} : { [windowVariable]: String(contextWindow) }
}

/** @param variables Variables as the user configured them.
 * @param keys Where the secret ones are stored.
 * @returns Them with their values, or undefined while a secret one is missing.
 */
async function launchEnvironment(variables: readonly LaunchVariable[], keys: KeyStore): Promise<Record<string, string> | undefined> {
  const found: Record<string, string> = {}
  for (const { name, value, credential } of variables) {
    const given = credential === undefined ? value : (await keys.resolve(credentialRef(credential)))?.value
    if (given === undefined) return undefined
    found[name] = given
  }
  return found
}

/** @param config A connection with a command.
 * @param launch That command.
 * @param keys Where secret variables are stored.
 * @returns How it is started.
 */
function byCommand(config: SupplierConfig, launch: SupplierLaunch, keys: KeyStore): ConnectionWay {
  const { id, aliases } = config
  const { arguments: fixed = [], environment: variables = [] } = launch
  const command = expanded(launch.command)
  const configDirectory = expanded(launch.configDirectory)
  if (!isAbsolute(command) || !isExecutable(command)) {
    throw misconfigured(`Connection ${id} needs the absolute path of a command that can be run: ${command}`)
  }
  const isDirectoryThere = () => statSync(configDirectory, { throwIfNoEntry: false })?.isDirectory() === true
  if (!isAbsolute(configDirectory) || !isDirectoryThere()) {
    throw misconfigured(`Connection ${id} needs the absolute path of an existing configuration directory: ${configDirectory}`)
  }
  if (variables.some(({ name }) => name === configVariable)) {
    throw misconfigured(`Connection ${id} names its configuration directory as a variable as well`)
  }
  const places = { [configVariable]: configDirectory }
  const line = [command, ...fixed] as const
  // The daemon has no USER, by which a command finds its own entries in the keychain; a launcher may refuse to start without them.
  const environment = async (modelId?: string) => {
    const own = await launchEnvironment(variables, keys)
    return own && { USER: userInfo().username, ...own, ...places, ...aliasEnvironment(aliases), ...windowEnvironment(config, modelId) }
  }
  return {
    places, command: line, environment,
    check: async () => checkCommand(id, line, await environment() ?? places, configDirectory),
    commandsIn: async (directory, signal) => listCommands(line, await environment() ?? places, directory, signal),
    refusalIn: () => {
      if (!isExecutable(command)) return Promise.resolve({ reason: `The command of this model provider cannot be run: ${command}` })
      return Promise.resolve(isDirectoryThere() ? undefined : { reason: `The configuration directory of this model provider is gone: ${configDirectory}` })
    },
  }
}

/** @param config A connection by address and key.
 * @param keys Where its key is stored.
 * @returns How it is started.
 */
function byKey(config: SupplierConfig, keys: KeyStore): ConnectionWay {
  const { id, baseUrl, credential } = config
  const isKeyless = credential === undefined
  if (baseUrl === undefined || !URL.canParse(baseUrl) || (isKeyless && !isOnThisMachine(baseUrl))) {
    throw misconfigured(`Connection ${id} needs a valid address and the name of a key, or a command`)
  }
  const reference = isKeyless ? undefined : credentialRef(credential)
  return {
    environment: async (modelId) => {
      // Without a token Claude Code asks for a sign-in, whatever the endpoint wants.
      const token = reference === undefined ? keylessToken : (await keys.resolve(reference))?.value
      if (!token?.trim()) return undefined
      return {
        ANTHROPIC_BASE_URL: baseUrl, ANTHROPIC_AUTH_TOKEN: token, ...aliasEnvironment(familyModels(config)),
        ...windowEnvironment(config, modelId),
      }
    },
  }
}

/** @param source The connections as they are written now.
 * @param keys Where their keys are stored.
 * @returns The connections for the daemon.
 */
export function connectionsOf(source: () => readonly unknown[], keys: KeyStore): Connections<SupplierConfig> {
  return new Connections(source, written => Supplier(written as SupplierConfig), (config) => {
    const { id, baseUrl, credential, launch } = config
    if (launch === undefined) {
      return byKey(config, keys)
    }
    if (baseUrl !== undefined || credential !== undefined) {
      throw misconfigured(`Connection ${id} has both a command and an address or key; it takes one or the other`)
    }
    return byCommand(config, launch, keys)
  })
}
