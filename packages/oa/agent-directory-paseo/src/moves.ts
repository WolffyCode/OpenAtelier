/**
 * Moves of a Session to another agent or connection. One that waits in the daemon's queue runs without a request of the Host, so
 * the agent's metadata keeps where each such message takes it, and what a move leaves behind is written down once it happened.
 */
import { brandString } from '@deepseek-ai/dsh-brand'
import type { AgentId, MessageId, SupplierId } from '@openatelier/agent-contracts/public'
import { fieldsOf } from '@openatelier/agent-directory/parsing'
import { isProviderOf } from '@openatelier/paseo-runtime/supplier-names'
import type { JsonValue } from '@getpaseo/protocol/agent-types'
import type { PaseoAgent } from './agent.ts'
import { launchMetadata, launchOf } from './brought.ts'
import type { AgentSnapshot, PaseoClient as Client } from './client.ts'
import { modeSetNow, noGoal } from './goals.ts'
import type { Guard } from './leases.ts'
import { chosenIn } from './planning.ts'
import { endedSegments, moving, officialSupplier } from './standing.ts'
import { currentPlaces, ownProviderOf, providerFor } from './suppliers.ts'

type Metadata = AgentSnapshot['metadata']

const queuedPrefix = 'oa.queued.'
/** A move is among the newest rows when it is told of, but for one that happened while no Host ran. */
const searchedRows = 200

/** Where a message takes its Session: the daemon's provider, and the connection it stands for. */
export interface Landing { readonly provider: string; readonly supplierId: SupplierId; readonly modeId: string }

/** @param messageId A message about to wait.
 * @param landing Where it takes its Session.
 * @returns The change of the agent's metadata that remembers it.
 */
export function queuedMove(messageId: MessageId, { provider, supplierId, modeId }: Landing): Record<string, JsonValue> {
  return { [queuedPrefix + messageId]: { provider, supplierId, modeId } }
}

/** @param messageId A message that waits no more, or never did.
 * @returns The change of the agent's metadata that forgets where it was to take the Session.
 */
export function noQueuedMove(messageId: MessageId): Record<string, null> {
  return { [queuedPrefix + messageId]: null }
}

/** @param metadata The agent's metadata.
 * @returns Where the messages that wait take the Session, by their ids.
 */
export function queuedMoves(metadata: Metadata): ReadonlyMap<string, Landing> {
  return new Map(Object.entries(metadata ?? {}).filter(([key]) => key.startsWith(queuedPrefix)).map(([key, value]) => {
    const { provider, supplierId, modeId } = fieldsOf(value)
    return [key.slice(queuedPrefix.length), {
      provider: String(provider), supplierId: brandString<SupplierId>(String(supplierId)), modeId: String(modeId),
    }]
  }))
}

/** @param agent Daemon agent.
 * @returns Whether a message that waited may have taken it to the provider it is on.
 */
export function hasArrived(agent: AgentSnapshot): boolean {
  return [...queuedMoves(agent.metadata).values()].some(({ provider }) => provider === agent.provider)
}

/** @param agents The agents of the daemon.
 * @param provider A provider of the daemon.
 * @returns The agent it runs, with the connection it stands for where it stands for one alone.
 */
export function seatOf(
  agents: Iterable<PaseoAgent>, provider: string,
): { readonly agentId: AgentId; readonly supplierId?: SupplierId } | undefined {
  const agent = [...agents].find(candidate => isProviderOf(candidate.provider, provider))
  if (agent === undefined) return undefined
  const isIts = (supplier: PaseoAgent['suppliers'][number] | undefined) =>
    provider === providerFor(agent, supplier) || provider === ownProviderOf(agent, supplier)
  const connections = [...isIts(undefined) ? [officialSupplier] : [], ...agent.suppliers.filter(isIts).map(({ id }) => id)]
  const [supplierId] = connections
  return { agentId: agent.id, ...(supplierId !== undefined && connections.length === 1 ? { supplierId } : {}) }
}

/** What a move changes in an agent's metadata. */
export interface Changes {
  /** What it leaves behind, and the connection it goes to. */
  readonly record: Record<string, JsonValue>
  /** What the Session brings to the other agent. */
  readonly brought: Record<string, JsonValue>
  /** What was set for the agent before and does not hold for the other one. */
  readonly settled: Record<string, JsonValue>
}

/** @param agent The agent it goes to.
 * @param from The agent it is on.
 * @param source Daemon agent as it is before.
 * @param to Where it goes.
 * @param at When it goes.
 * @returns The changes of its metadata.
 */
export async function changesOf(agent: PaseoAgent, from: AgentId, source: AgentSnapshot, to: Landing, at: number): Promise<Changes> {
  const { provider, supplierId, modeId } = to
  const places = currentPlaces(agent, agent.suppliers.find(({ id }) => id === supplierId))
  const { personaId, ...launch } = launchOf(source.metadata)
  const personas = await agent.personasIn?.(source.cwd, supplierId) ?? []
  const hasPersona = personaId !== undefined && personas.some(({ id }) => id === personaId)
  return {
    record: { ...moving({ id: from }, source, { provider, supplierId, places }, at), ...modeSetNow(agent) },
    brought: launchMetadata({ ...launch, ...(hasPersona ? { personaId } : {}) }),
    settled: { ...noGoal, ...chosenIn(agent, modeId) },
  }
}

/** Writes down a move a message in the queue made, by what the daemon's history tells of it: the metadata the agent came with is
 * that of before.
 * @param guard The request that found it.
 * @param agent The agent it is on now.
 * @param agents The agents of the daemon.
 * @param snapshot Daemon agent as just read, for which `hasArrived` holds.
 * @returns The agent as it is then.
 */
export async function recordArrival(
  guard: Guard<Client>, agent: PaseoAgent, agents: Iterable<PaseoAgent>, snapshot: AgentSnapshot,
): Promise<AgentSnapshot> {
  const mine = [...queuedMoves(snapshot.metadata)].filter(([, { provider }]) => provider === snapshot.provider)
  const forgotten = Object.assign({}, ...mine.map(([id]) => noQueuedMove(brandString<MessageId>(id)))) as Record<string, null>
  const { entries } = (await guard.run(client => (
    client.fetchAgentTimeline(snapshot.id, { direction: 'tail', limit: searchedRows, wholeTurns: true })
  ))).take()
  const index = entries.findLastIndex(({ item }) => item.type === 'provider_switch')
  const entry = entries[index]
  const [first] = mine
  const landing = first?.[1]
  if (landing === undefined || entry?.item.type !== 'provider_switch' || entry.item.toProvider !== snapshot.provider) return snapshot
  const { fromProvider, fromModel, fromSessionId } = entry.item
  const at = Date.parse(entry.timestamp)
  const isRecorded = endedSegments(snapshot)
    .some(({ endedAt, keys }) => endedAt >= at || fromSessionId != null && keys.includes(fromSessionId))
  const from = seatOf(agents, fromProvider)
  const written = async (change: Record<string, JsonValue>): Promise<AgentSnapshot> => {
    await guard.write(client => client.setAgentMetadata(snapshot.id, change))
    return (await guard.run(client => client.fetchAgent(snapshot.id))).take()?.agent ?? snapshot
  }
  if (isRecorded || from === undefined) return written(forgotten)
  const lastPrompt = entries.slice(0, index).findLast(({ item }) => item.type === 'user_message')
  const source: AgentSnapshot = {
    ...snapshot, provider: fromProvider, model: fromModel ?? null, lastUserMessageAt: lastPrompt?.timestamp ?? null,
    persistence: fromSessionId ? { provider: fromProvider, sessionId: fromSessionId } : null,
  }
  const { record, brought, settled } = await changesOf(agent, from.agentId, source, landing, at)
  return written({ ...forgotten, ...record, ...brought, ...settled })
}
