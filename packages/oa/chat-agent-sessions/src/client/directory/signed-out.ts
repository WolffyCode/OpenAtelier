/** Whether anybody is signed in where a conversation would run. */
import type { AgentEntry, SupplierId } from '@openatelier/agent-contracts/public'

/**
 * Tell whether a connection wants a sign-in first.
 * @param agent - the agent, as seen from the conversation's directory.
 * @param supplierId - the connection; its default one when absent.
 * @returns whether that is certain.
 */
export function isSignedOut(agent: AgentEntry | undefined, supplierId: SupplierId | undefined): boolean {
  return agent?.suppliers.find(({ id }) => id === (supplierId ?? agent.defaults.supplierId))?.problem === 'signed-out'
}
