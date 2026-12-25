/** Conversations beyond the one that goes on: handing one to a new Session, those made in a terminal, and the allowances they used. */
import { isDeepStrictEqual } from 'node:util'
import type { InstanceId, NativeOrigin } from '@openatelier/agent-contracts/host'
import type { AccountLimit, ImportableQuery, ImportableSession, LimitsQuery, SupplierId } from '@openatelier/agent-contracts/public'
import type { Runtime } from '@openatelier/paseo-runtime'
import { isProviderOf, sessionMetadataKey } from '@openatelier/paseo-runtime/supplier-names'
import type { KeptSession, PaseoAgent, PaseoSupplier } from './agent.ts'
import type { AgentSnapshot, PaseoClient as Client, TimelineEntry, TimelinePage, TimelineQuery } from './client.ts'
import { ProviderFailure } from './failure.ts'
import { isPauseSentHere } from './goals.ts'
import { type Guard, valueOf, withLease } from './leases.ts'
import { currentKeys, endedSegments, officialSupplier, placesIn, supplierIdOf } from './standing.ts'
import { placesOf } from './suppliers.ts'

const pageRows = 200
const importableSessions = 200
const allAgents = { filter: { includeArchived: true }, page: { limit: 200 } } as const

/** @param guard The reading request.
 * @returns Every agent of the daemon.
 */
async function agentsOf(guard: Guard<Client>): Promise<AgentSnapshot[]> {
  const found: AgentSnapshot[] = []
  let page = (await guard.run(client => client.fetchAgents(allAgents))).take()
  for (;;) {
    found.push(...page.entries.map(({ agent }) => agent))
    const { hasMore, nextCursor: cursor } = page.pageInfo
    if (!hasMore || !cursor) {
      return found
    }
    page = (await guard.run(client => client.fetchAgents({ ...allAgents, page: { ...allAgents.page, cursor } }))).take()
  }
}

/** @param guard The reading request.
 * @param agent The agent served.
 * @param key A Session the agent made elsewhere.
 * @returns The daemon's agent that goes on with it, if there is one.
 */
export async function importedAs(guard: Guard<Client>, agent: PaseoAgent, key: string): Promise<AgentSnapshot | undefined> {
  const agents = await agentsOf(guard)
  return agents.find(({ provider, persistence }) => isProviderOf(agent.provider, provider) && persistence?.sessionId === key)
}

/** A command sent here, which may stand in the middle of a turn, is none. */
function isUserMessage({ item }: TimelineEntry): boolean {
  return item.type === 'user_message' && !isPauseSentHere(item)
}

/** @param guard The reading request.
 * @param agentId The earlier Session's agent.
 * @param isLast Tells the last user message to keep.
 * @returns The row before the next user message, or undefined when nothing follows.
 */
async function endOf(
  guard: Guard<Client>, agentId: string, isLast: (entry: TimelineEntry) => boolean,
): Promise<{ epoch: string; seq: number } | undefined> {
  let entries: TimelineEntry[] = []
  let query: TimelineQuery = { direction: 'tail', limit: pageRows, wholeTurns: true }
  for (;;) {
    const asked: TimelineQuery = query
    const page: TimelinePage = (await guard.run(client => client.fetchAgentTimeline(agentId, asked))).take()
    entries = [...page.entries, ...entries]
    const kept = entries.findIndex(isLast)
    if (kept >= 0) {
      const next = entries.findIndex((entry, index) => index > kept && isUserMessage(entry))
      const end = entries[next - 1]
      return end && { epoch: page.epoch, seq: end.seqEnd }
    }
    const [first] = page.entries
    if (!page.hasOlder || !first) {
      throw new ProviderFailure('not-found', 'The conversation has no such message')
    }
    query = { direction: 'before', cursor: { epoch: page.epoch, seq: first.seqStart }, limit: pageRows, wholeTurns: true }
  }
}

function isMessage(id: string): (entry: TimelineEntry) => boolean {
  return ({ item }) => item.type === 'user_message' && (item.messageId === id || item.clientMessageId === id)
}

/** @param guard The creating request.
 * @param origin The earlier Session, which may be another agent's of the same daemon, and the last message to keep.
 * @param instance This provider's installation.
 * @returns Its conversation as text. The daemon shortens tool calls, and drops the oldest part of a long one.
 */
export async function textOfSession(
  guard: Guard<Client>, origin: Extract<NativeOrigin, { kind: 'session' }>, instance: InstanceId,
): Promise<string> {
  const { native, until } = origin
  if (native.instance !== instance) {
    throw new ProviderFailure('unsupported', 'Only a conversation of the private daemon can be carried over')
  }
  const end = until === undefined ? undefined : await endOf(guard, native.id, isMessage(until))
  const { attachment } = (await guard.run(client => client.buildAgentForkContext(native.id, end ? { boundaryCursor: end } : {}))).take()
  if (!attachment) {
    throw new ProviderFailure('not-found', 'The daemon has no such conversation')
  }
  return attachment.text
}

/** Reads what one agent keeps outside any one conversation of ours. */
export class PaseoHistory {
  /** @param runtime Shared private daemon.
   * @param agent The agent served.
   */
  constructor(private readonly runtime: Runtime<Client>, private readonly agent: PaseoAgent) {}

  /** @param query Directory, or all of them.
   * @param signal Caller cancellation.
   * @returns Sessions the agent made elsewhere and that are not here yet, archived ones included, the latest first.
   */
  async importable({ cwd }: ImportableQuery, signal: AbortSignal): Promise<readonly ImportableSession[]> {
    const { id: agentId, provider } = this.agent
    return withLease(this.runtime, signal, async (guard) => {
      const request = { providers: [provider], limit: importableSessions, ...(cwd === undefined ? {} : { cwd }) }
      const { entries } = (await guard.run(client => client.fetchRecentProviderSessions(request))).take()
      const agents = await agentsOf(guard)
      const isOwn = (agent: AgentSnapshot) => isProviderOf(provider, agent.provider)
      const isClaimed = ({ metadata }: AgentSnapshot) => metadata?.[sessionMetadataKey] !== undefined
      // A transcript copied to another connection's directory has the same id there, and is another Session.
      const missingIn = (places: PaseoSupplier['places'], sessions: readonly KeptSession[]) => {
        const isThere = (kept: PaseoSupplier['places']) => isDeepStrictEqual(kept, places ?? {})
        const claimed = agents.filter(isClaimed)
        const known = new Set([
          ...claimed.filter(agent => isOwn(agent) && isThere(placesIn(placesOf(this.agent, agent)))).flatMap(currentKeys),
          // A conversation that went on with another agent since.
          ...claimed.flatMap(endedSegments)
            .filter(segment => segment.agentId === agentId && isThere(segment.places))
            .flatMap(({ keys }) => keys),
        ])
        return sessions.filter(({ key }) => !known.has(key))
      }
      // The daemon lists none it has an agent for, also when that was left by a take-over that did not finish.
      const abandoned = agents.filter(agent => isOwn(agent) && !agent.internal && !agent.background && !isClaimed(agent)
        && isDeepStrictEqual(placesOf(this.agent, agent), {}) && (cwd === undefined || agent.cwd === cwd))
      const own = [
        ...entries.map((entry): KeptSession => ({
          key: entry.providerHandleId, title: entry.title ?? entry.firstPromptPreview ?? '', cwd: entry.cwd,
          updatedAt: Date.parse(entry.lastActivityAt),
        })),
        ...abandoned.flatMap(({ persistence, title, cwd: directory, updatedAt }): KeptSession[] => (
          persistence ? [{ key: persistence.sessionId, title: title ?? '', cwd: directory, updatedAt: Date.parse(updatedAt) }] : []
        )),
      ]
      const elsewhere = this.agent.suppliers.filter(({ places }) => places !== undefined && this.agent.keptSessions !== undefined)
      const { hasOwnAccount = true } = this.agent
      const ownPlaces = this.agent.place?.places
      const ownElsewhere = !hasOwnAccount || ownPlaces === undefined ? [] : [{ id: officialSupplier, places: ownPlaces }]
      const lists = await Promise.all([
        // The daemon lists those of the agent's usual place only.
        ...hasOwnAccount && ownPlaces === undefined ? [this.listed(missingIn(undefined, own), officialSupplier)] : [],
        ...[...elsewhere, ...ownElsewhere].map(async ({ id, places }) => (
          this.listed(missingIn(places, await this.agent.keptSessions?.(id, { cwd, limit: importableSessions }) ?? []), id)
        )),
      ])
      return lists.flat().map(session => ({ agentId, ...session })).sort((a, b) => b.updatedAt - a.updatedAt)
    }, ({ outcome }) => valueOf(outcome))
  }

  /** @param sessions Sessions of one connection.
   * @param supplierId The connection.
   * @returns Them with it, and marked where a terminal has one open.
   */
  private async listed(sessions: readonly KeptSession[], supplierId: SupplierId): Promise<Omit<ImportableSession, 'agentId'>[]> {
    const open = await this.agent.openSessions?.(supplierId) ?? new Set<string>()
    return sessions.map(session => ({
      ...session, supplierId, ...(open.has(session.key) ? { isOpen: true } : {}),
    }))
  }

  /** The daemon tells the allowances of the account an agent runs on, so one that runs on it is asked.
   * @param query The connection.
   * @param signal Caller cancellation.
   * @returns How much of each allowance is used. Empty while no such agent runs, and for a connection by key.
   */
  async limits({ supplierId = officialSupplier }: LimitsQuery, signal: AbortSignal): Promise<readonly AccountLimit[]> {
    return withLease(this.runtime, signal, async (guard) => {
      const agents = await agentsOf(guard)
      const running = agents.find(agent => (
        isProviderOf(this.agent.provider, agent.provider) && agent.status !== 'closed' && !agent.archivedAt && supplierIdOf(agent) === supplierId
      ))
      if (!running || supplierId !== officialSupplier) {
        return []
      }
      const { reports } = (await guard.run(client => client.listUsageReports({ agentId: running.id }))).take()
      return reports.flatMap(({ report }) => (report.status === 'available' ? report.windows : [])).flatMap(({ label, usedPct, resetsAt }) => {
        const reset = resetsAt ? { resetsAt: Date.parse(resetsAt) } : {}
        return usedPct == null ? [] : [{ name: label, usedPercent: usedPct, ...reset }]
      })
    }, ({ outcome }) => valueOf(outcome))
  }
}
