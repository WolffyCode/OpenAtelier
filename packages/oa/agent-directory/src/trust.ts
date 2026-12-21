/** Which directories the user's trust covers. */
import { homedir } from 'node:os'
import { dirname, sep } from 'node:path'
import type { DirectoryReport, TrustedDirectories } from '@openatelier/agent-contracts/host'
import type { AgentId } from '@openatelier/agent-contracts/public'
import type { IndexStore } from './index-store.ts'

/** One directory the user trusts, and the ones above it that were known then. */
interface Trusted { readonly directory: string; readonly layers: readonly string[] }

/** @returns Whether a directory is another one or in it. */
function isIn(directory: string, other: string): boolean {
  return directory === other || directory.startsWith(other.endsWith(sep) ? other : other + sep)
}

/**
 * Trust reaches the directories below, as in Claude Code, but trusting the home directory or the root does not trust
 * everything the user ever downloads there.
 * @param directory Real path of the directory asked about.
 * @param layers Directories an agent takes files from there.
 * @param trusted Directories the user trusts.
 * @returns Whether the agent may be started there: every layer is in a trusted directory that reaches it, or was known when
 * that one was trusted.
 */
export function isTrusted(directory: string, layers: readonly string[], trusted: readonly Trusted[]): boolean {
  const reaches = (above: string) => above !== homedir() && above !== dirname(above) && isIn(directory, above)
  return trusted.some(known => (
    (known.directory === directory || reaches(known.directory))
    && layers.every(layer => isIn(layer, known.directory) || known.layers.includes(layer))
  ))
}

/** @param directory Real path of a directory.
 * @returns Whether the home directory is in it, so an agent given it would get everything the user has.
 */
export function holdsHome(directory: string): boolean {
  return isIn(homedir(), directory)
}

/** The user's trust as the index keeps it. */
export class Trust implements TrustedDirectories {
  constructor(private readonly store: Pick<IndexStore, 'state' | 'update'>) {}

  covers(agentId: AgentId, directory: string, { trusted: own, layers }: Pick<DirectoryReport, 'trusted' | 'layers'>): boolean {
    const { trusted, trustedLayers } = this.store.state
    const kept = trustedLayers.filter(row => row.agentId === agentId && trusted.includes(row.directory))
    // An agent's own interface does not tell what it knew of the directories above.
    return isTrusted(directory, layers, [...kept, ...own.map(path => ({ directory: path, layers: [] }))])
  }

  /** @param directory Real path of the directory the user trusts, for every agent.
   * @param known What each agent takes there, as far as it could be told. The others ask when they are to start there.
   */
  async add(directory: string, known: ReadonlyMap<AgentId, readonly string[]>): Promise<void> {
    await this.store.update((state) => {
      if (!state.trusted.includes(directory)) state.trusted.push(directory)
      for (const [agentId, layers] of known) {
        const row = state.trustedLayers.find(kept => kept.agentId === agentId && kept.directory === directory)
        if (row) row.layers = [...new Set([...row.layers, ...layers])]
        else state.trustedLayers.push({ directory, agentId, layers: [...layers] })
      }
    })
  }
}
