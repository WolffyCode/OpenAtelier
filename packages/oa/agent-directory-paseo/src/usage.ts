/** The model calls of a Session, from the files its agent keeps: the daemon passes on only a part of them. */
import type { CallBatch, InstanceId, NativeRef } from '@openatelier/agent-contracts/host'
import type { Runtime } from '@openatelier/paseo-runtime'
import type { PaseoAgent, SessionRecords } from './agent.ts'
import type { PaseoClient as Client } from './client.ts'
import { ProviderFailure } from './failure.ts'
import { valueOf, withLease } from './leases.ts'
import { leftBehind, requireOwnAgent } from './sessions.ts'
import { placesOf } from './suppliers.ts'

/** Finds the files of a Session and has its agent read them. */
export class PaseoUsage {
  /** @param runtime Shared private daemon.
   * @param instance Installation that owns the agents.
   * @param agent The agent served.
   */
  constructor(private readonly runtime: Runtime<Client>, private readonly instance: InstanceId, private readonly agent: PaseoAgent) {}

  /** @param native A Session.
   * @param mark Where the last reading ended.
   * @param signal Caller cancellation.
   * @returns Its calls, in batches. An agent that has not begun has none.
   */
  async *calls(native: NativeRef, mark: string | undefined, signal: AbortSignal): AsyncGenerator<CallBatch> {
    requireOwnAgent(native, this.agent, this.instance)
    const records = await this.recordsOf(native, signal)
    yield* this.agent.callsOf?.(records, mark, signal) ?? []
  }

  /** The daemon is let go before the files are read, which may take long. */
  private recordsOf(native: NativeRef, signal: AbortSignal): Promise<SessionRecords> {
    return withLease(this.runtime, signal, async (guard) => {
      const agent = (await guard.run(client => client.fetchAgent(native.id))).take()?.agent
      if (agent === undefined) throw new ProviderFailure('not-found', 'The daemon has no such agent')
      const { persistence, metadata, updatedAt } = agent
      const said = Object.entries(placesOf(this.agent, agent))
      return {
        // What the conversation went back from was called as well.
        keys: [...persistence ? [persistence.sessionId] : [], ...leftBehind(metadata)],
        places: Object.fromEntries(said.flatMap(([name, place]) => (typeof place === 'string' ? [[name, place]] : []))),
        updatedAt: Date.parse(updatedAt),
      }
    }, ({ outcome }) => valueOf(outcome))
  }
}
