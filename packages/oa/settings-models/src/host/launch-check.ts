/** What only the Host can tell of a provider that is started by a command: whether the command and its directory are there. */
import { access, constants, realpath, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { wordsOf } from '../rules.ts'
import type { ProviderInput, ProviderIssue, ProviderSettings } from '../types.ts'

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
 * Look for the command and the directory of a provider.
 * @param input - the provider.
 * @param others - the CLI's other providers, whose directories it may not share: their sign-ins would mix.
 * @returns what has to be put right; empty for a provider without a command.
 */
export async function launchIssues(input: ProviderInput, others: readonly ProviderSettings[]): Promise<ProviderIssue[]> {
  if (input.way !== 'command') return []
  const issues: ProviderIssue[] = []
  if (!await isCommand(expanded(wordsOf(input.command)?.[0] ?? ''))) issues.push({ field: 'command', fault: 'not-found' })
  const directory = await directoryAt(input.directory)
  if (directory === undefined) return [...issues, { field: 'directory', fault: 'not-found' }]
  const taken = await Promise.all(others.filter(({ way }) => way === 'command').map(other => directoryAt(other.directory)))
  return taken.includes(directory) ? [...issues, { field: 'directory', fault: 'taken' }] : issues
}
