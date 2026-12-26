import type { PaseoAgent } from './agent.ts'
import type { PaseoClient as Client, ProviderSnapshot } from './client.ts'
import type { Guard } from './leases.ts'

/**
 * The daemon answers for a directory it has not looked at yet, as after it started, with an entry that is still loading and
 * names no model and no mode. That is not an agent without them, so whoever needs an answer once waits here. Its list of
 * modes is the question that is answered only then (paseo 0.22.4 getProviderSnapshotEntryForRead).
 * @param guard The asking request.
 * @param agent The agent described.
 * @param cwd Directory asked for, absent for the agent-wide catalog.
 * @returns The agent's daemon entry, ready or with the reason it is not; undefined when the daemon has none.
 */
export async function loadedProvider(guard: Guard<Client>, agent: PaseoAgent, cwd?: string): Promise<ProviderSnapshot | undefined> {
  const { provider } = agent
  const query = cwd === undefined ? {} : { cwd }
  const read = async () => {
    const { entries } = (await guard.run(client => client.getProvidersSnapshot(query))).take()
    return entries.find(entry => entry.provider === provider)
  }
  const entry = await read()
  if (entry?.status !== 'loading') {
    return entry
  }
  // What went wrong is in the entry afterwards.
  await guard.run(client => client.listProviderModes(provider, query))
  return read()
}
