/**
 * Connections besides the user's own account: an endpoint that speaks Anthropic's API, such as a relay, with a reference
 * to a stored key, or another command that starts Claude Code on an account of its own, such as a launcher for several
 * accounts.
 */
import { accessSync, constants, statSync } from 'node:fs'
import { homedir, userInfo } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import z from '@deepseek-ai/schemastery'
import {
  type ConnectionConfig, connectionFields, Connections, type ConnectionWay, isOnThisMachine, type KeyStore, misconfigured, variablesOf,
} from '@openatelier/agent-directory-paseo'
import { fieldsOf } from '@openatelier/agent-directory/parsing'
import { checkCommand } from './command-check.ts'
import { listCommands } from './command-list.ts'
import {
  addressVariable, aliasVariables, directoryVariable, familyModels, type KeyVariable, keyVariables, type ModelAliases, modePermission,
  modelVariable, takesWindow, windowVariable,
} from './settings-file.ts'

/** Another command that starts Claude Code. */
export interface SupplierLaunch {
  /** Path of the command, absolute or from `~/`. */
  command: string
  /** Arguments that go before Claude Code's own. They are shown when the user signs in, so none may hold a key. */
  arguments?: string[]
  /** Path of the configuration directory the command has Claude Code use, absolute or from `~/`. */
  configDirectory: string
}

/** One connection besides the user's own account: either `baseUrl` and `credential`, or `launch`. */
export interface SupplierConfig extends ConnectionConfig {
  /** Address of the endpoint. */
  baseUrl?: string
  /** Name of the key in the credential store. The key itself is never written here. An endpoint on this machine needs none. */
  credential?: string
  /** The variable the key goes in. `ANTHROPIC_AUTH_TOKEN` when absent. */
  keyVariable?: KeyVariable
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
})
const Aliases = z.object({ opus: z.string(), sonnet: z.string(), fable: z.string(), haiku: z.string(), subagent: z.string() })
const Supplier: z<SupplierConfig> = z.object({
  ...connectionFields, baseUrl: z.string(), credential: z.string(), keyVariable: z.union(keyVariables),
  // Its fields are only required where it is written.
  launch: z.union([Launch, z.const(undefined)]),
  aliases: Aliases, fallbackModel: z.string(), disallowedTools: z.array(z.string()),
})

/** What an endpoint on this machine that takes no key is sent. */
const keylessToken = 'none'

/** @param text Settings as they are written.
 * @returns Whether they are a JSON object.
 */
function isSettings(text: string): boolean {
  try {
    const value: unknown = JSON.parse(text)
    return typeof value === 'object' && value !== null && !Array.isArray(value)
  } catch {
    // No JSON at all.
    return false
  }
}

/** The mode of a conversation is chosen in the conversation, so what settings say of it is left out.
 * @param text Settings of a connection as they are written.
 * @returns What Claude Code is started with, undefined when nothing is left.
 */
export function startingSettings(text: string | undefined): string | undefined {
  if (text === undefined || !isSettings(text)) return undefined
  const { permissions, ...rest } = fieldsOf(JSON.parse(text))
  const { [modePermission]: _mode, ...rules } = fieldsOf(permissions)
  const settings = { ...rest, ...(Object.keys(rules).length === 0 ? {} : { permissions: rules }) }
  return Object.keys(settings).length === 0 ? undefined : JSON.stringify(settings)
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

/** @param config A connection.
 * @param modelId The model Claude Code starts with, the default one when absent.
 * @returns The variable for how much it holds, as far as the user wrote that and Claude Code goes by it.
 */
function windowEnvironment({ models }: SupplierConfig, modelId = models[0]?.id): Record<string, string> {
  const contextWindow = models.find(({ id }) => id === modelId)?.contextWindow
  return contextWindow === undefined || modelId === undefined || !takesWindow(modelId) ? {} : { [windowVariable]: String(contextWindow) }
}

/** @param config A connection with a command.
 * @param launch That command.
 * @param keys Where secret variables are stored.
 * @returns How it is started.
 */
function byCommand(config: SupplierConfig, launch: SupplierLaunch, keys: KeyStore): ConnectionWay {
  const { id, aliases, environment: variables = [] } = config
  const { arguments: fixed = [] } = launch
  const command = expanded(launch.command)
  const configDirectory = expanded(launch.configDirectory)
  if (!isAbsolute(command) || !isExecutable(command)) {
    throw misconfigured(`Connection ${id} needs the absolute path of a command that can be run: ${command}`)
  }
  const isDirectoryThere = () => statSync(configDirectory, { throwIfNoEntry: false })?.isDirectory() === true
  if (!isAbsolute(configDirectory) || !isDirectoryThere()) {
    throw misconfigured(`Connection ${id} needs the absolute path of an existing configuration directory: ${configDirectory}`)
  }
  const places = { [directoryVariable]: configDirectory }
  const line = [command, ...fixed] as const
  // The daemon has no USER, by which a command finds its own entries in the keychain; a launcher may refuse to start without them.
  const environment = async (modelId?: string) => {
    const own = await variablesOf(variables, keys)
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
  const { id, baseUrl, credential, keyVariable = keyVariables[0], environment: variables = [] } = config
  const { fallbackModel = config.models[0]?.id } = config
  const isKeyless = credential === undefined
  if (baseUrl === undefined || !URL.canParse(baseUrl) || (isKeyless && !isOnThisMachine(baseUrl))) {
    throw misconfigured(`Connection ${id} needs a valid address and the name of a key, or a command`)
  }
  const reference = isKeyless ? undefined : credentialRef(credential)
  return {
    environment: async (modelId) => {
      // Without a token Claude Code asks for a sign-in, whatever the endpoint wants.
      const token = reference === undefined ? keylessToken : (await keys.resolve(reference))?.value
      const own = await variablesOf(variables, keys)
      if (!token?.trim() || own === undefined) return undefined
      return {
        ...own, [addressVariable]: baseUrl, [keyVariable]: token,
        ...(fallbackModel === undefined ? {} : { [modelVariable]: fallbackModel }),
        ...aliasEnvironment(familyModels(config)),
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
    const { id, baseUrl, credential, launch, environment = [], settings } = config
    if (environment.some(({ name }) => name === directoryVariable)) {
      throw misconfigured(`Connection ${id} names its configuration directory as a variable`)
    }
    if (settings !== undefined && !isSettings(settings)) {
      throw misconfigured(`Connection ${id} has settings that are no JSON object`)
    }
    if (launch === undefined) {
      return byKey(config, keys)
    }
    if (baseUrl !== undefined || credential !== undefined) {
      throw misconfigured(`Connection ${id} has both a command and an address or key; it takes one or the other`)
    }
    return byCommand(config, launch, keys)
  })
}
