/** The Host rows that give a window suite an agent directory, until the deployment has one itself. */
import { join } from 'node:path'

/** One agent the directory lists, in the order given. */
interface ConfiguredAgent { readonly id: string; readonly label: string }

/**
 * Host plugin rows of a directory with DSH's own agent and whatever else is configured.
 * @param agents - every agent it lists; one no provider answers for is shown as not connected.
 * @returns rows for `openCanvas`.
 */
export function directoryPlugins(agents: readonly ConfiguredAgent[]) {
  return [
    { id: 'fixture-host-source', name: join(import.meta.dirname, 'local-host-source.mjs') },
    { id: 'oa-agent-directory', name: '@openatelier/agent-directory', config: { agents: agents.map(agent => ({ ...agent, enabled: true })) } },
    { id: 'oa-agent-directory-builtin', name: '@openatelier/agent-directory-builtin' },
  ]
}
