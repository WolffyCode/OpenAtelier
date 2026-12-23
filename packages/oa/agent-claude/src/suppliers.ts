/**
 * Connections besides the user's own account: an endpoint that speaks Anthropic's API, such as a relay, with a reference
 * to a stored key, or another command that starts Claude Code on an account of its own, such as a launcher for several
 * accounts.
 */
import { accessSync, constants, statSync } from 'node:fs'
import { userInfo } from 'node:os'
import { isAbsolute } from 'node:path'
import { brandString } from '@deepseek-ai/dsh-brand'
import { type CredentialRef, credentialRef } from '@deepseek-ai/dsh-credentials'
import type { SupplierId } from '@openatelier/agent-contracts/public'
import type { PaseoSupplier } from '@openatelier/agent-directory-paseo'
import { checkCommand } from './command-check.ts'
import { listCommands } from './command-list.ts'

/** A thinking level of a model. */
export interface SupplierStrength {
  /** Identifier Claude Code takes for the level, such as `low`. */
  id: string
  /** Name shown for the level. */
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
  /** Thinking levels the endpoint takes for it, from the least to the most. */
  strengths?: SupplierStrength[]
  /** The level a new Session starts with, one of `strengths`. Claude Code's own default when absent. */
  defaultStrength?: string
}

/** The models Claude Code takes where it, or the model, names one by its family. */
export interface ModelAliases {
  /** In place of the newest Opus. */
  opus?: string
  /** In place of the newest Sonnet. */
  sonnet?: string
  /** In place of the newest Haiku. */
  haiku?: string
  /** For every subagent, whatever its definition or the model asks for. The Session's own model when absent. */
  subagent?: string
}

/** Another command that starts Claude Code. */
export interface SupplierLaunch {
  /** Absolute path of the command. */
  command: string
  /** Arguments that go before Claude Code's own. They are shown when the user signs in, so none may hold a key. */
  arguments?: string[]
  /** Absolute path of the configuration directory the command has Claude Code use. */
  configDirectory: string
}

/** One connection besides the user's own account: either `baseUrl` and `credential`, or `launch`. */
export interface SupplierConfig {
  /** Stays the same for as long as Sessions use the connection. */
  id: string
  /** Name shown to the user. */
  label: string
  /** Address of the endpoint. */
  baseUrl?: string
  /** Name of the key in the credential store. The key itself is never written here. */
  credential?: string
  /** The command, for a connection with a sign-in of its own. */
  launch?: SupplierLaunch | undefined
  /** Models offered, the default one first. */
  models: SupplierModel[]
  /** Models for the names of Anthropic's families, which another endpoint may not know. */
  aliases?: ModelAliases
  /** Tools Claude Code may not use on it, such as one the endpoint does not serve. */
  disallowedTools?: string[]
}

/** Reads a stored key. The Host's credential service satisfies it. */
export interface KeyStore {
  resolve(ref: CredentialRef): Promise<{ readonly value: string } | undefined>
}

/** The id of the user's own account among the connections. */
export const ownAccount = 'official'

const aliasVariables: Readonly<Record<keyof ModelAliases, string>> = {
  opus: 'ANTHROPIC_DEFAULT_OPUS_MODEL', sonnet: 'ANTHROPIC_DEFAULT_SONNET_MODEL', haiku: 'ANTHROPIC_DEFAULT_HAIKU_MODEL',
  subagent: 'CLAUDE_CODE_SUBAGENT_MODEL',
}

/** @param message What is wrong with the deployment's settings.
 * @returns The failure that stops the load.
 */
function misconfigured(message: string): TypeError {
  return /* plain-error: Deployment settings fail loud at load. */ new TypeError(message)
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

type Way = Pick<PaseoSupplier, 'environment' | 'command' | 'check' | 'commandsIn' | 'places' | 'refusalIn'>

/** @param id The connection.
 * @param launch Its command.
 * @param aliases Variables for its models.
 * @returns How it is started.
 */
function byCommand(id: string, launch: SupplierLaunch, aliases: Readonly<Record<string, string>>): Way {
  const { command, arguments: fixed = [], configDirectory } = launch
  if (!isAbsolute(command) || !isExecutable(command)) {
    throw misconfigured(`Connection ${id} needs the absolute path of a command that can be run: ${command}`)
  }
  const isDirectoryThere = () => statSync(configDirectory, { throwIfNoEntry: false })?.isDirectory() === true
  if (!isAbsolute(configDirectory) || !isDirectoryThere()) {
    throw misconfigured(`Connection ${id} needs the absolute path of an existing configuration directory: ${configDirectory}`)
  }
  const places = { CLAUDE_CONFIG_DIR: configDirectory }
  // The daemon has no USER, by which a command finds its own entries in the keychain; a launcher may refuse to start without them.
  const environment = { USER: userInfo().username, ...places, ...aliases }
  const line = [command, ...fixed] as const
  return {
    places, command: line, environment: () => Promise.resolve(environment),
    check: () => checkCommand(id, line, environment, configDirectory),
    commandsIn: (directory, signal) => listCommands(line, environment, directory, signal),
    refusalIn: () => {
      if (!isExecutable(command)) return Promise.resolve({ reason: `The command of this model provider cannot be run: ${command}` })
      return Promise.resolve(isDirectoryThere() ? undefined : { reason: `The configuration directory of this model provider is gone: ${configDirectory}` })
    },
  }
}

/** @param config A connection by address and key.
 * @param keys Where its key is stored.
 * @param aliases Variables for its models.
 * @returns How it is started.
 */
function byKey({ id, baseUrl, credential }: SupplierConfig, keys: KeyStore, aliases: Readonly<Record<string, string>>): Way {
  if (baseUrl === undefined || credential === undefined || !URL.canParse(baseUrl)) {
    throw misconfigured(`Connection ${id} needs a valid address and the name of a key, or a command`)
  }
  const reference = credentialRef(credential)
  return {
    environment: async () => {
      const key = await keys.resolve(reference)
      if (!key?.value.trim()) return undefined
      return { ANTHROPIC_BASE_URL: baseUrl, ANTHROPIC_AUTH_TOKEN: key.value, ...aliases }
    },
  }
}

/** @param configs Connections from the deployment.
 * @param keys Where their keys are stored.
 * @returns The connections for the daemon.
 * @throws When a connection could not be told from another one, started or used.
 */
export function suppliersOf(configs: readonly SupplierConfig[], keys: KeyStore): PaseoSupplier[] {
  const ids = new Set<string>([ownAccount])
  return configs.map((config) => {
    const { id, label, baseUrl, credential, launch, models, aliases } = config
    if (ids.has(id) || models.length === 0) {
      throw misconfigured(`Connection ${id} needs an id of its own and a model`)
    }
    ids.add(id)
    if (launch !== undefined && (baseUrl !== undefined || credential !== undefined)) {
      throw misconfigured(`Connection ${id} has both a command and an address or key; it takes one or the other`)
    }
    const variables = aliasEnvironment(aliases)
    return {
      id: brandString<SupplierId>(id), label,
      models: models.map(({ id: modelId, label: name, description = '', strengths = [], defaultStrength }) => {
        if (defaultStrength !== undefined && !strengths.some(level => level.id === defaultStrength)) {
          throw misconfigured(`Connection ${id} has no level ${defaultStrength} for its model ${modelId}`)
        }
        return {
          id: modelId, label: name, description, strengths: strengths.map(level => ({ ...level, description: '' })),
          ...(defaultStrength === undefined ? {} : { defaultStrengthId: defaultStrength }),
        }
      }),
      ...(models[0] ? { defaultModelId: models[0].id } : {}),
      ...(launch === undefined ? byKey(config, keys, variables) : byCommand(id, launch, variables)),
    }
  })
}
