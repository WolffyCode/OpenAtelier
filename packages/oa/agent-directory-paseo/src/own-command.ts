/** Connections started by another command than the agent's own, which has a sign-in of its own in a directory of its own. */
import { accessSync, constants, statSync } from 'node:fs'
import { userInfo } from 'node:os'
import { delimiter, isAbsolute, join } from 'node:path'
import z from '@deepseek-ai/schemastery'
import { type ConnectionConfig, type ConnectionWay, expandedPath, type KeyStore, misconfigured, variablesOf } from './connections.ts'

/** Another command that starts the agent. */
export interface SupplierLaunch {
  /** Path of the command, absolute or from `~/`. */
  command: string
  /** Arguments that go before the agent's own. They are shown when the user signs in, so none may hold a key. */
  arguments?: string[]
  /** Path of the configuration directory the command has the agent use, absolute or from `~/`. */
  configDirectory: string
}

/** The schema of a {@link SupplierLaunch}. Its fields are only required where it is written. */
export const LaunchSchema = z.union([z.object({
  command: z.string().required(), arguments: z.array(z.string()), configDirectory: z.string().required(),
}), z.const(undefined)])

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

/**
 * Look for a command the way this process would find it, without starting it.
 * @param command - its absolute path, or its name.
 * @returns where it is; undefined when it is not there, or not the user's to run.
 */
export function findCommand(command: string): string | undefined {
  if (command.includes('/')) return isAbsolute(command) && isExecutable(command) ? command : undefined
  const directories = (process.env.PATH ?? '').split(delimiter).filter(isAbsolute)
  return directories.map(directory => join(directory, command)).find(isExecutable)
}

/** How such a connection is started, as far as it is the same for every agent. */
export interface OwnCommand extends Required<Pick<ConnectionWay, 'places' | 'command' | 'refusalIn'>> {
  /** The configuration directory. */
  readonly directory: string
  /** @returns What the process gets: the variables of the connection and its places; undefined while a secret one is missing. */
  environment(): Promise<Record<string, string> | undefined>
}

/**
 * Take a connection's command and directory as they are written.
 * @param config - the connection.
 * @param launch - its command.
 * @param keys - where secret variables are stored.
 * @param agent - `variable` tells the agent its configuration directory; `known` is the one name that may stand for a path,
 * as the daemon and a terminal find it themselves.
 * @returns how it is started.
 * @throws When the command or the directory is not there.
 */
export function ownCommand(
  config: ConnectionConfig, launch: SupplierLaunch, keys: KeyStore,
  agent: { readonly variable: string; readonly known?: string | undefined },
): OwnCommand {
  const { id, environment: variables = [] } = config
  const command = expandedPath(launch.command)
  const directory = expandedPath(launch.configDirectory)
  const isStartable = () => command === agent.known || isAbsolute(command) && isExecutable(command)
  const isDirectoryThere = () => statSync(directory, { throwIfNoEntry: false })?.isDirectory() === true
  if (!isStartable()) {
    throw misconfigured(`Connection ${id} needs the absolute path of a command that can be run`)
  }
  if (!isAbsolute(directory) || !isDirectoryThere()) {
    throw misconfigured(`Connection ${id} needs the absolute path of an existing configuration directory`)
  }
  const places = { [agent.variable]: directory }
  return {
    directory, places, command: [command, ...launch.arguments ?? []],
    environment: async () => {
      const own = await variablesOf(variables, keys)
      // The daemon has no USER, by which a command finds its own entries in the keychain; a launcher may refuse to start without.
      return own && { USER: userInfo().username, ...own, ...places }
    },
    refusalIn: () => {
      if (!isStartable()) return Promise.resolve({ reason: `The command of this model provider cannot be run: ${command}` })
      return Promise.resolve(isDirectoryThere() ? undefined : { reason: `The configuration directory of this model provider is gone: ${directory}` })
    },
  }
}
