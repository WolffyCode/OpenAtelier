/** Conversations beyond the one that goes on: handing one to a new Session, those made in a terminal, and the allowances they used. */
import { isDeepStrictEqual } from 'node:util'
import type { InstanceId, NativeOrigin } from '@openatelier/agent-contracts/host'
import type { AccountLimit, ForkBoundary, ForkRequest, ForkSnapshot, ImportableQuery, ImportableSession, LimitsQuery, SupplierId } from '@openatelier/agent-contracts/public'
import type { Runtime } from '@openatelier/paseo-runtime'
import { isProviderOf, sessionMetadataKey } from '@openatelier/paseo-runtime/supplier-names'
import type { KeptSession, PaseoAgent, PaseoSupplier, TerminalChoice } from './agent.ts'
import type { AgentSnapshot, PaseoClient as Client } from './client.ts'
import { ProviderFailure } from './failure.ts'
import { type Guard, valueOf, withLease } from './leases.ts'
import { loadedProvider } from './loaded-provider.ts'
import { currentKeys, endedSegments, officialSupplier, placesIn, supplierIdOf } from './standing.ts'
import { placesOf, supplierEntries } from './suppliers.ts'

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

/** Identify Sessions in the agent's own directory, which several connections can share.
 * @param guard The reading request.
 * @param agent The agent whose records to consult.
 * @param keys Its ids for the Sessions in question.
 * @returns The agent’s decision for each Session. Agents with a store per connection need no further lookup.
 */
export async function terminalChoices(
  guard: Guard<Client>, agent: PaseoAgent, keys: ReadonlySet<string>,
): Promise<ReadonlyMap<string, TerminalChoice> | undefined> {
  if (!agent.terminalConnections) return undefined
  if (keys.size === 0) return new Map()
  const snapshot = await loadedProvider(guard, agent)
  if (!snapshot) return new Map()
  const separate = new Set(agent.suppliers.filter(supplier => supplier.places !== undefined).map(supplier => supplier.id))
  const choices = new Map(supplierEntries(agent, snapshot).filter(({ id }) => !separate.has(id))
    .map(({ id, models }) => [id, models.map(model => model.id)]))
  return agent.terminalConnections(keys, choices)
}

async function capture(guard: Guard<Client>, id: string, boundary?: ForkBoundary): Promise<string> {
  const { attachment } = (await guard.run(client => client.buildAgentForkContext(id, {
    ...boundary?.position && { boundaryCursor: boundary.position },
    ...boundary?.messageId && { boundaryMessageId: boundary.messageId },
  }))).take()
  if (!attachment) throw new ProviderFailure('not-found', 'The daemon has no such conversation')
  return attachment.text
}

/** @param guard The creating request.
 * @param origin The snapshot selected in the draft, or a whole conversation.
 * @param instance The target installation.
 * @returns The text to attach to the first prompt.
 */
export async function textOfSession(
  guard: Guard<Client>, origin: Extract<NativeOrigin, { kind: 'session' }>, instance: InstanceId,
): Promise<string> {
  if (origin.native.instance !== instance) {
    throw new ProviderFailure('unsupported', 'Only a conversation of the private daemon can be carried over')
  }
  return origin.snapshot ?? capture(guard, origin.native.id)
}

/** Reads what one agent keeps outside any one conversation of ours. */
export class PaseoHistory {
  /** @param runtime Shared private daemon.
   * @param agent The agent served.
   */
  constructor(private readonly runtime: Runtime<Client>, private readonly agent: PaseoAgent) {}

  /** @param id Source agent.
   * @param request Selected reply and destination.
   * @param signal Caller cancellation.
   * @returns The captured conversation and optional new checkout.
   */
  async fork(id: string, request: ForkRequest, signal: AbortSignal): Promise<ForkSnapshot> {
    return withLease(this.runtime, signal, async (guard) => {
      const snapshot = await capture(guard, id, request.boundary)
      if (!request.workspace) return { snapshot }
      const source = (await guard.run(client => client.fetchAgent(id))).take()
      if (!source) throw new ProviderFailure('not-found', 'The source conversation is gone')
      const { cwd } = source.agent
      const status = (await guard.run(client => client.getCheckoutStatus(cwd))).take()
      if (status.error) throw new ProviderFailure('unsupported', status.error.message, { reason: status.error.message })
      if (!status.isGit) return { snapshot }
      const result = (await guard.run(client => client.createPaseoWorktree({ cwd }))).take()
      const path = result.workspace?.workspaceDirectory
      if (!path) throw new ProviderFailure('unsupported', 'Checkout failed', { reason: result.error ?? undefined })
      return { snapshot, path }
    }, ({ outcome }) => valueOf(outcome))
  }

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
      const ownPlaces = this.agent.place?.places
      const ownElsewhere = ownPlaces === undefined ? [] : [{ id: officialSupplier, places: ownPlaces }]
      const lists = await Promise.all([
        // The daemon lists those of the agent's usual place only.
        ...ownPlaces === undefined ? [this.shared(guard, missingIn(undefined, own))] : [],
        ...[...elsewhere, ...ownElsewhere].map(async ({ id, places }) => {
          const kept = await this.agent.keptSessions?.(id, { cwd, limit: importableSessions }) ?? []
          const sessions = missingIn(places, kept)
          return id === officialSupplier ? this.shared(guard, sessions) : this.listed(sessions, id)
        }),
      ])
      return lists.flat().map(session => ({ agentId, ...session })).sort((a, b) => b.updatedAt - a.updatedAt)
    }, ({ outcome }) => valueOf(outcome))
  }

  private async shared(guard: Guard<Client>, sessions: readonly KeptSession[]) {
    const matches = await terminalChoices(guard, this.agent, new Set(sessions.map(session => session.key)))
    return this.listed(sessions, officialSupplier, matches)
  }

  private async listed(
    sessions: readonly KeptSession[], store: SupplierId, matches?: ReadonlyMap<string, TerminalChoice>,
  ): Promise<Omit<ImportableSession, 'agentId'>[]> {
    const open = await this.agent.openSessions?.(store) ?? new Set<string>()
    return sessions.map((session) => {
      const choice = matches === undefined ? { supplierId: store } : matches.get(session.key)
      const supplierId = choice && 'supplierId' in choice ? choice.supplierId : undefined
      return { ...session, ...supplierId === undefined ? {} : { supplierId }, ...(open.has(session.key) ? { isOpen: true } : {}) }
    })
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
