/**
 * Schemas of the `openatelier_canvas` records (0310 §3.1) and the rules that turn one ordered write into stored records,
 * shared by Host storage and the browser; the record types are in `./types`, where the Remote boundary can name them.
 * @module
 */
import { z } from 'zod'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { HostId } from '@openatelier/hosts/types'
import type {
  CanvasChange, CanvasId, CanvasRecord, CanvasRevision, CardId, CardPatchFields, CardRecord, ComponentId, ComponentRecord,
  StoredChange,
} from './types.ts'

const canvasId = z.string().min(1).transform(brandString<CanvasId>)
const cardId = z.string().min(1).transform(brandString<CardId>)
const componentId = z.string().min(1).transform(brandString<ComponentId>)
const hostId = z.string().min(1).transform(brandString<HostId>)
const coordinate = z.number()
const extent = z.number().positive()

/** Validates a stored canvas. */
export const canvasRecordSchema: z.ZodType<CanvasRecord> = z.object({
  id: canvasId,
  name: z.string(),
  color: z.string(),
  order: z.number(),
  status: z.enum(['open', 'deleting']),
  deletingSince: z.number().exactOptional(),
}).strict()

/** Validates a stored card. */
export const cardRecordSchema: z.ZodType<CardRecord> = z.object({
  id: cardId,
  canvasId,
  x: coordinate,
  y: coordinate,
  w: extent,
  h: extent,
  z: z.number(),
  selected: componentId.exactOptional(),
  status: z.enum(['pending', 'open', 'closed']),
  closedAt: z.number().exactOptional(),
}).strict()

/** Validates a stored component; `release` is required, so a record without it is invalid and set aside. */
export const componentRecordSchema: z.ZodType<ComponentRecord> = z.object({
  id: componentId,
  cardId,
  order: z.number(),
  kind: z.string().min(1),
  hostId: hostId.exactOptional(),
  state: z.json(),
  alias: z.string().exactOptional(),
  release: z.enum(['none', 'releasing', 'released']),
  releaseIdentity: z.string().exactOptional(),
}).strict()

/**
 * The only way to build a new component record: a new component never starts releasing.
 * @param fields - the component's placement, kind, host and state.
 * @returns the record to write.
 */
export function newComponentRecord(fields: Omit<ComponentRecord, 'release' | 'alias' | 'releaseIdentity'>): ComponentRecord {
  return { ...fields, release: 'none' }
}

/** The card fields a patch can carry, in a fixed order. */
const PATCHABLE_CARD_FIELDS = ['x', 'y', 'w', 'h', 'z', 'selected', 'status', 'closedAt'] as const satisfies readonly (keyof CardPatchFields)[]

/**
 * The fields this window changed on a card: what differs between the card it saw and the card it wants.
 * @param seen - the card as this window saw it.
 * @param next - the card this window wants.
 * @returns the changed fields; a removed optional field is `null`.
 */
export function cardPatchOf(seen: CardRecord, next: CardRecord): CardPatchFields {
  const fields: Record<string, unknown> = {}
  for (const key of PATCHABLE_CARD_FIELDS) {
    if (seen[key] !== next[key]) fields[key] = next[key] ?? null
  }
  return fields
}

/**
 * A card with a patch applied.
 * @param current - the card now.
 * @param fields - the changed fields; `null` removes one.
 * @returns the checked card.
 */
export function patchedCard(current: CardRecord, fields: CardPatchFields): CardRecord {
  const merged: Record<string, unknown> = { ...current }
  for (const [key, value] of Object.entries(fields)) {
    if (value === null) Reflect.deleteProperty(merged, key)
    else merged[key] = value
  }
  return cardRecordSchema.parse(merged)
}

/**
 * Turn one ordered write into the whole records to store, against what is stored now. A patch of a card that is gone,
 * or one that moves, raises or reselects a closed card without reopening it, refuses the whole write: a window that
 * still saw the card open must not bring back a card another window closed.
 * @param changes - the write, in order.
 * @param storedCard - reads a stored card.
 * @returns the changes to store, every card as a whole record.
 * @throws {Error} when the write is refused; nothing of it is stored.
 */
export function committedChanges(changes: readonly CanvasChange[], storedCard: (id: string) => CardRecord | undefined): StoredChange[] {
  const written = new Map<string, CardRecord | undefined>()
  const cardNow = (id: string): CardRecord | undefined => written.has(id) ? written.get(id) : storedCard(id)
  return changes.map((change): StoredChange => {
    switch (change.type) {
      case 'card-patch': {
        const current = cardNow(change.id)
        if (current === undefined) throw new Error(`canvas: card ${change.id} is gone`)
        const isReopening = change.fields.status !== undefined && change.fields.status !== 'closed'
        if (current.status === 'closed' && !isReopening) throw new Error(`canvas: card ${change.id} is closed`)
        const value = patchedCard(current, change.fields)
        written.set(change.id, value)
        return { type: 'card', value }
      }
      case 'card':
        written.set(change.value.id, change.value)
        return change
      case 'delete':
        if (change.table === 'cards') written.set(change.id, undefined)
        return change
      case 'canvas':
      case 'component':
        return change
    }
  })
}

/**
 * Whether a baseline or a commit already holds a write the Host acknowledged: it came later in the same Host run, or
 * from a later run, which read every durable write back.
 * @param write - the revision the Host acknowledged the write with.
 * @param seen - the revision of the newest baseline or commit this window applied.
 * @returns true when the write needs no more showing on top of what the Host sent.
 */
export function isCoveredBy(write: CanvasRevision, seen: CanvasRevision): boolean {
  return write.epoch !== seen.epoch || write.seq <= seen.seq
}
