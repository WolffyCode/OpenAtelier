/**
 * What the daemon's agent remembers of the connection its Session is on, and of the ones it was on before. A Session that
 * moves to another agent, or to a connection that keeps its Sessions elsewhere, goes on there in a Session of that agent's own,
 * so it has one segment for each.
 */
import { brandString } from '@deepseek-ai/dsh-brand'
import type { NativeSegment } from '@openatelier/agent-contracts/host'
import type { AgentId, Seat, SegmentId, SupplierId } from '@openatelier/agent-contracts/public'
import { type Fields, fieldsOf, listOf, textOf } from '@openatelier/agent-directory/parsing'
import {
  movedMetadataPrefix, type Places, placesMetadataKey, sessionMetadataKey, supplierMetadataKey,
} from '@openatelier/paseo-runtime/supplier-names'
import type { JsonValue } from '@getpaseo/protocol/agent-types'
import type { PaseoAgent } from './agent.ts'
import type { AgentSnapshot } from './client.ts'

/** The connection that uses the command's own sign-in and settings. */
export const officialSupplier = brandString<SupplierId>('official')

/** Agent metadata that marks each history the agent left behind when it went back, by the agent's own id. */
export const leftPrefix = 'oa.left.'

type Metadata = Readonly<Record<string, unknown>> | undefined

/** As much of a daemon agent as tells its connection. */
export interface Standing { readonly provider: string; readonly metadata?: Metadata }

/** A connection a Session was on from a time on, in milliseconds since the epoch. */
interface Stay { readonly supplierId: SupplierId; readonly since: number }

/** An earlier segment, with all that is needed to read what the agent recorded of it. */
export interface EndedSegment {
  readonly agentId: AgentId
  readonly modelId?: string
  readonly lastPromptAt?: number
  /** The connections it was on, which all keep their Sessions in one place. Never empty. */
  readonly suppliers: readonly Stay[]
  /** The agent's own ids of it. */
  readonly keys: readonly string[]
  /** Where the agent kept it then, empty for its usual place. */
  readonly places: Places
  readonly endedAt: number
}

/** @param value A value read back from the daemon.
 * @returns The connections in it.
 */
function staysOf(value: unknown): Stay[] {
  return listOf(value).flatMap((stay) => {
    const { supplierId, since } = fieldsOf(stay)
    return typeof supplierId === 'string' && typeof since === 'number' ? [{ supplierId: brandString<SupplierId>(supplierId), since }] : []
  })
}

/** @param value Variables read back from the daemon.
 * @returns Those with a text.
 */
export function placesIn(value: unknown): Places {
  return Object.fromEntries(Object.entries(fieldsOf(value)).flatMap(([name, place]) => (typeof place === 'string' ? [[name, place]] : [])))
}

/** What a move wrote down, under the provider moved to. Nothing reads it while the Session is on another one, so one that did
 * not come about leaves nothing to take back.
 */
interface Moved { readonly suppliers: readonly Stay[]; readonly places: Fields | undefined; readonly earlier: readonly EndedSegment[] }

function movedOf({ provider, metadata }: Standing): Moved | undefined {
  const { suppliers, places, earlier } = fieldsOf(metadata?.[movedMetadataPrefix + provider])
  const stays = staysOf(suppliers)
  if (stays.length === 0) {
    return undefined
  }
  return {
    suppliers: stays, places: places === undefined ? undefined : fieldsOf(places),
    earlier: listOf(earlier).map((segment): EndedSegment => {
      const fields = fieldsOf(segment)
      const modelId = textOf(fields.modelId)
      const { lastPromptAt } = fields
      return {
        agentId: brandString<AgentId>(String(fields.agentId)), ...(modelId === undefined ? {} : { modelId }),
        ...(typeof lastPromptAt === 'number' ? { lastPromptAt } : {}),
        suppliers: staysOf(fields.suppliers),
        keys: listOf(fields.keys).filter(key => typeof key === 'string'), places: placesIn(fields.places), endedAt: Number(fields.endedAt),
      }
    }),
  }
}

/** @param standing Daemon agent.
 * @returns The connection its Session is on.
 */
export function supplierIdOf(standing: Standing): SupplierId {
  const moved = movedOf(standing)?.suppliers.at(-1)?.supplierId
  const created = standing.metadata?.[supplierMetadataKey]
  return moved ?? (typeof created === 'string' ? brandString<SupplierId>(created) : officialSupplier)
}

/** @param standing Daemon agent.
 * @returns The variables that say where its Session is kept, as they were written down; undefined for the agent's usual place.
 */
export function keptPlaces(standing: Standing): Fields | undefined {
  const moved = movedOf(standing)
  const created = standing.metadata?.[placesMetadataKey]
  if (moved !== undefined) return moved.places
  return created === undefined ? undefined : fieldsOf(created)
}

/** @param standing Daemon agent.
 * @returns The segments before the one it is in, the oldest first.
 */
export function endedSegments(standing: Standing): readonly EndedSegment[] {
  return movedOf(standing)?.earlier ?? []
}

/** @param metadata An agent's metadata.
 * @returns The histories it left behind, by the agent's own ids. The agent still lists them as Sessions.
 */
export function leftBehind(metadata: Metadata): string[] {
  return Object.keys(metadata ?? {}).filter(key => key.startsWith(leftPrefix)).map(key => key.slice(leftPrefix.length))
}

/** @param agent Daemon agent.
 * @returns The agent's own ids of the segment it is in: the one it goes on under, and those it left behind there.
 */
export function currentKeys(agent: Pick<AgentSnapshot, 'provider' | 'metadata' | 'persistence'>): string[] {
  const { persistence, metadata } = agent
  const earlier = new Set(endedSegments(agent).flatMap(({ keys }) => keys))
  return [...persistence ? [persistence.sessionId] : [], ...leftBehind(metadata)].filter(key => !earlier.has(key))
}

/** @param agent Daemon agent.
 * @returns The connections its present segment was on, the first since the Session was made or moved there.
 */
function currentStays(agent: Pick<AgentSnapshot, 'provider' | 'metadata' | 'createdAt'>): readonly Stay[] {
  return movedOf(agent)?.suppliers ?? [{ supplierId: supplierIdOf(agent), since: Date.parse(agent.createdAt) }]
}

/** @param agent Daemon agent.
 * @returns When the user last sent a message to its present segment, which the daemon only tells of the whole conversation. One
 * taken over may have had its last message before the daemon knew of it.
 */
function lastPromptIn(agent: AgentSnapshot): { readonly lastPromptAt?: number } {
  const lastPromptAt = agent.lastUserMessageAt ? Date.parse(agent.lastUserMessageAt) : undefined
  const [first] = movedOf(agent)?.earlier.length ? currentStays(agent) : []
  return lastPromptAt === undefined || first !== undefined && lastPromptAt < first.since ? {} : { lastPromptAt }
}

/** @param agent Daemon agent as just read.
 * @param supplierId Another connection that keeps its Sessions in the same place.
 * @returns The change of its metadata that says the same Session goes on there.
 */
export function reconnected(agent: AgentSnapshot, supplierId: SupplierId): Record<string, JsonValue> {
  const suppliers = [...currentStays(agent), { supplierId, since: Date.now() }]
  const kept = keptPlaces(agent)
  const places = kept && placesIn(kept)
  return written(agent.provider, { suppliers, places, earlier: endedSegments(agent) })
}

/** @param definition The agent it is on now.
 * @param agent Daemon agent as just read, between turns.
 * @param to The provider it moves to, the connection there and where that keeps its Sessions.
 * @param at When it moves.
 * @returns The change of its metadata that says so.
 */
export function moving(
  definition: Pick<PaseoAgent, 'id'>, agent: AgentSnapshot,
  to: { readonly provider: string; readonly supplierId: SupplierId; readonly places: Places | undefined },
  at: number,
): Record<string, JsonValue> {
  const ended: EndedSegment = {
    agentId: definition.id, ...(agent.model ? { modelId: agent.model } : {}), ...lastPromptIn(agent),
    suppliers: currentStays(agent), keys: currentKeys(agent),
    places: placesIn(keptPlaces(agent)), endedAt: at,
  }
  return written(to.provider, {
    suppliers: [{ supplierId: to.supplierId, since: at }], places: to.places, earlier: [...endedSegments(agent), ended],
  })
}

function written(
  provider: string,
  { suppliers, places, earlier }: {
    readonly suppliers: readonly Stay[]
    readonly places: Places | undefined
    readonly earlier: readonly EndedSegment[]
  },
): Record<string, JsonValue> {
  const stays = (all: readonly Stay[]) => all.map(({ supplierId, since }) => ({ supplierId, since }))
  return {
    [movedMetadataPrefix + provider]: {
      suppliers: stays(suppliers), ...(places === undefined ? {} : { places: { ...places } }),
      earlier: earlier.map(segment => ({
        ...segment, suppliers: stays(segment.suppliers), keys: [...segment.keys], places: { ...segment.places },
      })),
    },
  }
}

/** @param definition The agent it is on now.
 * @param agent Daemon agent.
 * @returns Its segments as the directory lists them, the present one last.
 */
export function segmentsOf(definition: Pick<PaseoAgent, 'id'>, agent: AgentSnapshot): NativeSegment[] {
  const ended = endedSegments(agent)
  const reserved = agent.metadata?.[sessionMetadataKey]
  const session = typeof reserved === 'string' ? reserved : agent.id
  const idOf = (index: number) => brandString<SegmentId>(`${session}/${String(index)}`)
  return [
    ...ended.map(({ agentId, modelId, lastPromptAt, suppliers, endedAt, keys, places }, index): NativeSegment => ({
      id: idOf(index), agentId, suppliers, endedAt, records: { keys, places }, ...(modelId === undefined ? {} : { modelId }),
      ...(lastPromptAt === undefined ? {} : { lastPromptAt }),
    })),
    {
      id: idOf(ended.length), agentId: definition.id, suppliers: currentStays(agent), ...(agent.model ? { modelId: agent.model } : {}),
      ...lastPromptIn(agent),
    },
  ]
}

/** Both ends of each move of a conversation, by the agent's own id of the Session it left. */
export type Moves = ReadonlyMap<string, { readonly from: Seat; readonly to: Seat }>

/** @param definition The agent it is on now.
 * @param agent Daemon agent.
 * @returns Between which agents the conversation went.
 */
export function movesOf(definition: Pick<PaseoAgent, 'id'>, agent: AgentSnapshot): Moves {
  const seats = segmentsOf(definition, agent).map(({ agentId, modelId, suppliers }): { left: Seat; entered: Seat } => {
    const seat = (stay: Stay | undefined): Seat => ({ agentId, ...(stay === undefined ? {} : { supplierId: stay.supplierId }) })
    return { left: { ...seat(suppliers.at(-1)), ...(modelId === undefined ? {} : { modelId }) }, entered: seat(suppliers[0]) }
  })
  return new Map(endedSegments(agent).flatMap(({ keys }, index) => {
    const [from, to] = [seats[index], seats[index + 1]]
    return from === undefined || to === undefined ? [] : keys.map(key => [key, { from: from.left, to: to.entered }] as const)
  }))
}
