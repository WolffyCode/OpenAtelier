/** What only the Host can tell of a provider that is started by a command: whether the command and its directory are there. */
import { access, constants, realpath, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { delimiter, join } from 'node:path'
import { wordsOf } from '../rules.ts'
import type { CliPlace, ProviderInput, ProviderIssue, ProviderSettings } from '../types.ts'

/**
 * @param path - a path as the user writes it.
 * @returns it with `~/` as this computer's home directory.
 */
export function expanded(path: string): string {
  return path.startsWith('~/') ? join(homedir(), path.slice(2)) : path
}

async function isCommand(path: string): Promise<boolean> {
  try {
    await access(path, constants.X_OK)
    return (await stat(path)).isFile()
  } catch {
    // Missing, or not the user's to run: either way it cannot be started.
    return false
  }
}

/**
 * @param command - a path as the user writes it, or the name of a command.
 * @returns whether it can be started.
 */
export async function isThereToRun(command: string): Promise<boolean> {
  return command.includes('/') ? isCommand(expanded(command)) : await foundCommand(command) !== undefined
}

/**
 * Look for a command the way the Host's own processes do.
 * @param name - the command.
 * @returns where it is; undefined when it is not in the search path.
 */
export async function foundCommand(name: string): Promise<string | undefined> {
  const { PATH = '' } = process.env
  for (const directory of PATH.split(delimiter)) {
    const path = join(directory, name)
    if (directory !== '' && await isCommand(path)) return path.startsWith(`${homedir()}/`) ? `~${path.slice(homedir().length)}` : path
  }
  return undefined
}

/**
 * Look for the command and the folder a CLI is said to have.
 * @param place - what the user filled in.
 * @returns what is not there.
 */
export async function placeFaults({ command, directory }: CliPlace): Promise<ProviderIssue[]> {
  const isThere = command === '' || await isThereToRun(command.trim())
  const hasDirectory = directory === '' || await directoryAt(directory) !== undefined
  return [
    ...isThere ? [] : [{ field: 'command', fault: 'not-found' } as const], ...hasDirectory ? [] : [{ field: 'directory', fault: 'not-found' } as const],
  ]
}

/** The directory itself, whatever links lead to it; undefined when there is none. */
async function directoryAt(path: string): Promise<string | undefined> {
  try {
    const real = await realpath(expanded(path.trim()))
    return (await stat(real)).isDirectory() ? real : undefined
  } catch {
    // Not there, or not to be read.
    return undefined
  }
}

/**
 * @param one - a folder as it is written.
 * @param other - another one.
 * @returns whether they are the same folder, whatever links lead there.
 */
export async function isSameDirectory(one: string, other: string): Promise<boolean> {
  return await directoryAt(one) === await directoryAt(other)
}

/** Whether a provider keeps its sign-in in a folder of its own. */
function hasFolder({ way }: Pick<ProviderSettings, 'way'>): boolean {
  return way === 'command' || way === 'organization'
}

/**
 * Look for the command and the directory of a provider.
 * @param input - the provider.
 * @param others - the CLI's other providers, whose directories it may not share: their sign-ins would mix.
 * @returns what has to be put right; empty for a provider without a directory.
 */
export async function launchIssues(input: ProviderInput, others: readonly ProviderSettings[]): Promise<ProviderIssue[]> {
  if (!hasFolder(input)) return []
  const issues: ProviderIssue[] = []
  // The command of an organization is its CLI's.
  const isThere = input.way === 'organization' || await isCommand(expanded(wordsOf(input.command)?.[0] ?? ''))
  if (!isThere) issues.push({ field: 'command', fault: 'not-found' })
  const directory = await directoryAt(input.directory)
  if (directory === undefined) return [...issues, { field: 'directory', fault: 'not-found' }]
  const taken = await Promise.all(others.filter(hasFolder).map(other => directoryAt(other.directory)))
  return taken.includes(directory) ? [...issues, { field: 'directory', fault: 'taken' }] : issues
}
