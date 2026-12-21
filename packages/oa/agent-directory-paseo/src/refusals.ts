/** The calls the user refused. The daemon's history shows each as a call that failed, like one that ran and went wrong. */
import type { AgentSnapshot, PaseoClient as Client } from './client.ts'
import type { PermissionRequest } from './agent.ts'

/** Agent metadata that marks each refused call, so it is still told apart after a restart. */
const refusedCallPrefix = 'oa.refusedCall.'

/** @param request A request of the agent.
 * @returns The call it is about, as the history names it, or undefined when the daemon does not say.
 */
export function callOf(request: PermissionRequest): string | undefined {
  const id = request.metadata?.toolUseId
  return typeof id === 'string' && id.trim() !== '' ? id : undefined
}

/** Refused calls of one provider's agents. */
export class Refusals {
  private readonly calls = new Map<string, Set<string>>()

  /** Known before the refusal is sent: the daemon announces it before it answers.
   * @param agentId Agent refused.
   * @param callId Its call.
   */
  add(agentId: string, callId: string): void {
    const calls = this.calls.get(agentId) ?? new Set()
    this.calls.set(agentId, calls.add(callId))
  }

  /** @param client Connected daemon.
   * @param agentId Agent refused.
   * @param callId Its call.
   * @returns The daemon's call that remembers it across restarts, already sent.
   */
  keep(client: Client, agentId: string, callId: string): Promise<unknown> {
    return client.setAgentMetadata(agentId, { [refusedCallPrefix + callId]: true })
  }

  /** @param agentId Agent asked about.
   * @param snapshot The agent as the daemon holds it.
   * @returns Its refused calls, kept ones and those of this Host's own time.
   */
  of(agentId: string, snapshot: AgentSnapshot | null): string[] {
    const kept = Object.keys(snapshot?.metadata ?? {}).filter(key => key.startsWith(refusedCallPrefix))
    return [...kept.map(key => key.slice(refusedCallPrefix.length)), ...this.calls.get(agentId) ?? []]
  }
}
