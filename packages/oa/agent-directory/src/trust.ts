/** Which directories the user's trust covers. */
import { homedir } from 'node:os'
import { dirname, sep } from 'node:path'

/**
 * Trust reaches the directories below, as in Claude Code, but trusting the home directory or the root does not trust
 * everything the user ever downloads there.
 * @param directory Real path of the directory asked about.
 * @param trusted Directories the user trusts.
 * @returns Whether an agent may be started there.
 */
export function isTrusted(directory: string, trusted: readonly string[]): boolean {
  if (trusted.includes(directory)) return true
  const home = homedir()
  let above = dirname(directory)
  while (above !== dirname(above)) {
    if (above !== home && trusted.includes(above)) return true
    above = dirname(above)
  }
  return false
}

/** @param directory Real path of a directory.
 * @returns Whether the home directory is in it, so an agent given it would get everything the user has.
 */
export function holdsHome(directory: string): boolean {
  return `${homedir()}${sep}`.startsWith(directory.endsWith(sep) ? directory : directory + sep)
}
