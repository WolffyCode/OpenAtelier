/** Conversations beyond the one that goes on: handing one to a new Session, those made in a terminal, and the allowances they used. */
import type { InstanceId, NativeOrigin } from '@openatelier/agent-contracts/host'
import type { AccountLimit, ImportableQuery, ImportableSession, LimitsQuery } from '@openatelier/agent-contracts/public'
import { fieldsOf } from '@openatelier/agent-directory/parsing'
import type { Runtime } from '@openatelier/paseo-runtime'
import type { PaseoAgent } from './agent.ts'
import type { AgentSnapshot, ConversationText, PaseoClient as Client, TimelineEntry, TimelinePage, TimelineQuery } from './client.ts'
import { ProviderFailure } from './failure.ts'
import { type Guard, valueOf, withLease } from './leases.ts'
import { officialSupplier, supplierIdOf } from './suppliers.ts'

const pageRows = 200
const importableSessions = 200
const allAgents = { filter: { includeArchived: true }, page: { limit: 200 } } as const

/** What a new Session keeps of the one it goes on from. */
interface Earlier {
  readonly agentId: string
  /** The last user message that goes along, or null when there was none. */
  readonly until: string | null
}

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
  return agents.find(({ provider, persistence }) => provider === agent.provider && persistence?.sessionId === key)
}

function isUserMessage({ item }: TimelineEntry): boolean {
  return item.type === 'user_message'
}

/** @param guard The reading request.
 * @param agentId The earlier Session's agent.
 * @param found Tells the user message looked for from the newest history on.
 * @returns The whole turns from the ones with that message to the newest, or undefined when there is no such message.
 */
async function historyFrom(
  guard: Guard<Client>, agentId: string, found: (entry: TimelineEntry) => boolean,
): Promise<{ readonly epoch: string; readonly entries: readonly TimelineEntry[] } | undefined> {
  let entries: TimelineEntry[] = []
  let query: TimelineQuery = { direction: 'tail', limit: pageRows, wholeTurns: true }
  for (;;) {
    const asked: TimelineQuery = query
    const page: TimelinePage = (await guard.run(client => client.fetchAgentTimeline(agentId, asked))).take()
    entries = [...page.entries, ...entries]
    if (page.entries.some(found)) {
      return { epoch: page.epoch, entries }
    }
    const [first] = page.entries
    if (!page.hasOlder || !first) {
      return undefined
    }
    query = { direction: 'before', cursor: { epoch: page.epoch, seq: first.seqStart }, limit: pageRows, wholeTurns: true }
  }
}

function isMessage(id: string): (entry: TimelineEntry) => boolean {
  return ({ item }) => item.type === 'user_message' && (item.messageId === id || item.clientMessageId === id)
}

/** Settles at creation what goes along, so nothing said in the earlier Session afterwards does.
 * @param guard The creating request.
 * @param origin The earlier Session, which may be another agent's of the same daemon, and the last message to keep.
 * @param instance This provider's installation.
 * @returns What the new Session keeps of it. The text is only made as it is sent, since the daemon would otherwise hand
 * it out with every list of its agents.
 */
export async function earlierOf(
  guard: Guard<Client>, origin: Extract<NativeOrigin, { kind: 'session' }>, instance: InstanceId,
): Promise<Earlier> {
  const { native, until } = origin
  if (native.instance !== instance) {
    throw new ProviderFailure('unsupported', 'Only a conversation of the private daemon can be carried over')
  }
  const history = await historyFrom(guard, native.id, until === undefined ? isUserMessage : isMessage(until))
  if (until !== undefined && !history) {
    throw new ProviderFailure('not-found', 'The conversation has no such message')
  }
  const last = history?.entries.findLast(isUserMessage)?.item
  const newest = last?.type === 'user_message' ? last.clientMessageId ?? last.messageId : undefined
  return { agentId: native.id, until: until ?? newest ?? null }
}

/** @param guard The sending request.
 * @param kept What the Session keeps of the earlier one, read back from the daemon.
 * @returns The earlier conversation as text. The daemon shortens tool calls, and drops the oldest part of a long one.
 */
export async function earlierConversation(guard: Guard<Client>, kept: unknown): Promise<ConversationText> {
  const { agentId, until } = fieldsOf(kept)
  if (typeof agentId !== 'string') {
    throw new ProviderFailure('invalid', 'The daemon does not say which conversation goes along')
  }
  const isLast = typeof until === 'string' ? isMessage(until) : undefined
  const history = isLast && await historyFrom(guard, agentId, isLast)
  if (isLast && !history) {
    throw new ProviderFailure('not-found', 'The message is gone from the earlier conversation', { reason: 'The earlier conversation was taken back' })
  }
  const entries = history?.entries ?? []
  const last = isLast ? entries.findIndex(isLast) : -1
  const next = entries.findIndex((entry, index) => index > last && isUserMessage(entry))
  const end = entries[next - 1]
  const options = history && end ? { boundaryCursor: { epoch: history.epoch, seq: end.seqEnd } } : {}
  const { attachment } = (await guard.run(client => client.buildAgentForkContext(agentId, options))).take()
  if (!attachment) {
    throw new ProviderFailure('not-found', 'The daemon has no such conversation')
  }
  return { type: 'text', mimeType: 'text/plain', contextKind: 'chat_history', title: 'Chat history', text: attachment.text }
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
      const known = new Set((await agentsOf(guard)).map(({ persistence }) => persistence?.sessionId))
      const open = await this.agent.openSessions?.() ?? new Set<string>()
      return entries.filter(({ providerHandleId }) => !known.has(providerHandleId)).map((entry): ImportableSession => ({
        agentId, key: entry.providerHandleId, title: entry.title ?? entry.firstPromptPreview ?? '', cwd: entry.cwd,
        updatedAt: Date.parse(entry.lastActivityAt), ...(open.has(entry.providerHandleId) ? { isOpen: true } : {}),
      }))
    }, ({ outcome }) => valueOf(outcome))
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
        agent.provider === this.agent.provider && agent.status !== 'closed' && !agent.archivedAt && supplierIdOf(agent) === supplierId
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
