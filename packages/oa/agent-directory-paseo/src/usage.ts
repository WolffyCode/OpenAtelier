/** The model calls of a Session, from the files its agent keeps: the daemon passes on only a part of them. */
import type { CallBatch, CallSource, InstanceId, NativeRef } from '@openatelier/agent-contracts/host'
import type { Runtime } from '@openatelier/paseo-runtime'
import type { PaseoAgent, SessionRecords } from './agent.ts'
import type { PaseoClient as Client } from './client.ts'
import { ProviderFailure } from './failure.ts'
import { valueOf, withLease } from './leases.ts'
import { requireOwnAgent } from './sessions.ts'
import { currentKeys, placesIn } from './standing.ts'
import { placesOf } from './suppliers.ts'

/** Finds the files of a Session and has its agent read them. */
export class PaseoUsage {
  /** @param runtime Shared private daemon.
   * @param instance Installation that owns the agents.
   * @param agent The agent served.
   */
  constructor(private readonly runtime: Runtime<Client>, private readonly instance: InstanceId, private readonly agent: PaseoAgent) {}

  /** @param source A Session, or an ended segment of one, for which the daemon is not asked.
   * @param mark Where the last reading ended.
   * @param signal Caller cancellation.
   * @returns Its calls, in batches. An agent that has not begun has none.
   */
  async *calls(source: CallSource, mark: string | undefined, signal: AbortSignal): AsyncGenerator<CallBatch> {
    const records = source.kind === 'session'
      ? await this.recordsOf(source.native, signal) : { ...source.records, updatedAt: source.endedAt }
    yield* this.agent.callsOf?.(records, mark, signal) ?? []
  }

  /** The daemon is let go before the files are read, which may take long. */
  private recordsOf(native: NativeRef, signal: AbortSignal): Promise<SessionRecords> {
    requireOwnAgent(native, this.agent, this.instance)
    return withLease(this.runtime, signal, async (guard) => {
      const agent = (await guard.run(client => client.fetchAgent(native.id))).take()?.agent
      if (agent === undefined) throw new ProviderFailure('not-found', 'The daemon has no such agent')
      // What the conversation went back from was called as well.
      return { keys: currentKeys(agent), places: placesIn(placesOf(this.agent, agent)), updatedAt: Date.parse(agent.updatedAt) }
    }, ({ outcome }) => valueOf(outcome))
  }
}
