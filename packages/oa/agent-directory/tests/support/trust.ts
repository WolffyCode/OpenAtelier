/** What the user does when asked about a directory, for a test that is about something else. */
import type { AgentCatalog, TrustQuery } from '@openatelier/agent-contracts/public'

/** @param catalog Asked and told as the interface does it.
 * @param query The directory, and the agent it is asked about for.
 * @param signal Caller cancellation.
 */
export async function trustAsShown(
  catalog: Pick<AgentCatalog, 'trust' | 'trustDirectory'>, { hostId, agentId, cwd }: TrustQuery, signal: AbortSignal,
): Promise<void> {
  const { shown } = await catalog.trust({ hostId, agentId, cwd }, signal)
  await catalog.trustDirectory({ hostId, cwd, shown }, signal)
}
