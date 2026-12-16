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
  pinned: z.object({ x: coordinate, y: coordinate, w: extent, h: extent, scale: extent }).strict().exactOptional(),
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
const PATCHABLE_CARD_FIELDS = [
  'x', 'y', 'w', 'h', 'z', 'selected', 'status', 'closedAt', 'pinned',
] as const satisfies readonly (keyof CardPatchFields)[]

/**
 * Whether a card is pinned to the screen. A pinned card is not a card in the world: what is computed over world
 * rectangles (fitting all cards, where a new card goes, snapping, the minimap, stacks, off-screen hints) leaves it out.
 * @param card - the card.
 * @returns true while it is pinned.
 */
export function isPinned(card: CardRecord): boolean {
  return card.pinned !== undefined
}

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

/** What is stored when a write's turn comes, as the settlement reads it. */
export interface StoredRecords {
  card(id: string): CardRecord | undefined
  component(id: string): ComponentRecord | undefined
  /** Every component of a card, in any order. */
  componentsOf(cardId: string): readonly ComponentRecord[]
}

/** The stored records with what the write settled so far laid over them, so a later change sees an earlier one. */
class SettlingRecords {
  private readonly cards = new Map<string, CardRecord | undefined>()
  private readonly components = new Map<string, ComponentRecord | undefined>()

  constructor(private readonly stored: StoredRecords) {}

  card(id: string): CardRecord | undefined {
    return this.cards.has(id) ? this.cards.get(id) : this.stored.card(id)
  }

  component(id: string): ComponentRecord | undefined {
    return this.components.has(id) ? this.components.get(id) : this.stored.component(id)
  }

  /** A card's components in tab strip order. */
  componentsOf(cardId: string): ComponentRecord[] {
    const byId = new Map<string, ComponentRecord>(this.stored.componentsOf(cardId).map(component => [component.id, component]))
    for (const [id, component] of this.components) {
      if (component?.cardId === cardId) byId.set(id, component)
      else byId.delete(id)
    }
    return [...byId.values()].toSorted((left, right) => left.order - right.order)
  }

  put(change: StoredChange): StoredChange {
    if (change.type === 'card') this.cards.set(change.value.id, change.value)
    if (change.type === 'component') this.components.set(change.value.id, change.value)
    if (change.type === 'delete' && change.table === 'cards') this.cards.set(change.id, undefined)
    if (change.type === 'delete' && change.table === 'components') this.components.set(change.id, undefined)
    return change
  }
}

/**
 * The tab a card shows after one of its tabs closes: the next in the strip, else the one before.
 * @param components - the card's components in strip order, the closing one included.
 * @param closing - the tab that closes.
 * @returns the tab to show; undefined when none is left.
 */
export function selectionAfterClosing(components: readonly ComponentRecord[], closing: ComponentId): ComponentId | undefined {
  const index = components.findIndex(component => component.id === closing)
  return (components[index + 1] ?? components[index - 1])?.id
}

/**
 * Settle one ordered write against what is stored now, the one rule set the Host stores by and a window predicts its
 * own writes with (0310 §3.1). A change that no longer fits refuses the whole write, so nothing of it is stored and
 * the window that sent it falls back to what the Host has:
 * - a new card or component must be new, and a new component's card still there and not closed;
 * - a patch needs its card; on a closed card it must open it again; a `selected` must name one of the card's tabs;
 * - a new state needs its component;
 * - closing a tab needs the tab in an open card; it deletes the tab, closes the card when that was its last tab
 *   (unless the window keeps a placeholder there), and else moves `selected` off it;
 * - closing a card needs it not closed; a pending card with no tab goes, any other is kept closed with its tabs;
 * - releasing a card deletes it while it is pending with no tab and leaves it alone otherwise, never refusing;
 * - moving a tab needs the tab in an open card and an open card to go to, and a `before` that is another tab of that
 *   card; it goes between its new neighbours without renumbering them, the card it leaves moves `selected` off it, and
 *   a card it leaves empty is deleted: nothing is left in it to open again (spec 4-09).
 * @param changes - the write, in order.
 * @param stored - reads what is stored.
 * @param now - the time a card closes at.
 * @returns the changes to store, every record whole.
 * @throws {Error} when the write is refused.
 */
export function committedChanges(changes: readonly CanvasChange[], stored: StoredRecords, now: number): StoredChange[] {
  const records = new SettlingRecords(stored)
  return changes.flatMap(change => settledChange(change, records, now).map(settled => records.put(settled)))
}

function settledChange(change: CanvasChange, records: SettlingRecords, now: number): StoredChange[] {
  switch (change.type) {
    case 'card':
      if (records.card(change.value.id) !== undefined) throw new Error(`canvas: card ${change.value.id} already exists`)
      return [change]
    case 'card-patch':
      return [{ type: 'card', value: settledPatch(change.id, change.fields, records) }]
    case 'component': {
      if (records.component(change.value.id) !== undefined) throw new Error(`canvas: component ${change.value.id} already exists`)
      unclosedCard(change.value.cardId, records)
      return [change]
    }
    case 'component-state': {
      const component = records.component(change.id)
      if (component === undefined) throw new Error(`canvas: component ${change.id} is gone`)
      return [{ type: 'component', value: { ...component, state: change.state } }]
    }
    case 'close-tab':
      return settledTabClose(change.id, change.keepsCard, records, now)
    case 'close-card':
      return settledCardClose(change.id, records, now)
    case 'release-card':
      return settledCardRelease(change.id, records)
    case 'move-tab':
      return settledTabMove(change.id, change.cardId, change.before, records)
  }
}

function settledPatch(id: CardId, fields: CardPatchFields, records: SettlingRecords): CardRecord {
  const current = records.card(id)
  if (current === undefined) throw new Error(`canvas: card ${id} is gone`)
  if (fields.status !== undefined && fields.status !== 'open') throw new Error(`canvas: card ${id} closes only by close-card`)
  const isReopening = fields.status === 'open'
  if (current.status === 'closed' && !isReopening) throw new Error(`canvas: card ${id} is closed`)
  const isForeignSelection = typeof fields.selected === 'string' && records.component(fields.selected)?.cardId !== id
  if (isForeignSelection) throw new Error(`canvas: card ${id} has no tab ${String(fields.selected)}`)
  return patchedCard(current, fields)
}

function unclosedCard(id: CardId, records: SettlingRecords): CardRecord {
  const card = records.card(id)
  if (card === undefined) throw new Error(`canvas: card ${id} is gone`)
  if (card.status === 'closed') throw new Error(`canvas: card ${id} is closed`)
  return card
}

function settledTabClose(id: ComponentId, keepsCard: boolean, records: SettlingRecords, now: number): StoredChange[] {
  const component = records.component(id)
  if (component === undefined) throw new Error(`canvas: component ${id} is gone`)
  const card = records.card(component.cardId)
  // A closed card keeps its tabs for identity matching (0310 §6.2); a pending card's tab is still being placed.
  if (card?.status !== 'open') throw new Error(`canvas: card ${component.cardId} is ${card?.status ?? 'gone'}`)
  const tabs = records.componentsOf(card.id)
  const deleted: StoredChange = { type: 'delete', table: 'components', id }
  const isLastTab = tabs.length === 1 && !keepsCard
  if (isLastTab) return [deleted, { type: 'card', value: patchedCard(card, { status: 'closed', closedAt: now, selected: null }) }]
  if (card.selected !== id) return [deleted]
  const next = selectionAfterClosing(tabs, id) ?? null
  return [deleted, { type: 'card', value: patchedCard(card, { selected: next }) }]
}

function settledTabMove(id: ComponentId, cardId: CardId, before: ComponentId | null, records: SettlingRecords): StoredChange[] {
  const component = records.component(id)
  if (component === undefined) throw new Error(`canvas: component ${id} is gone`)
  const source = openCard(component.cardId, records)
  const target = openCard(cardId, records)
  const neighbours = records.componentsOf(target.id).filter(tab => tab.id !== id)
  const beforeIndex = before === null ? neighbours.length : neighbours.findIndex(tab => tab.id === before)
  if (beforeIndex < 0) throw new Error(`canvas: card ${target.id} has no other tab ${String(before)}`)
  const moved: StoredChange = { type: 'component', value: { ...component, cardId: target.id, order: orderBetween(neighbours, beforeIndex) } }
  if (source.id === target.id) return [moved]
  const left = records.componentsOf(source.id)
  if (left.length === 1) return [moved, { type: 'delete', table: 'cards', id: source.id }]
  if (source.selected !== id) return [moved]
  const next = selectionAfterClosing(left, id) ?? null
  return [moved, { type: 'card', value: patchedCard(source, { selected: next }) }]
}

/**
 * The order of a tab put before the tab at an index of a strip, or after the last: halfway between its neighbours.
 * @param tabs - the strip in order, the moved tab left out.
 * @param index - where it goes.
 * @returns its order.
 */
function orderBetween(tabs: readonly ComponentRecord[], index: number): number {
  const previous = tabs[index - 1]
  const next = tabs[index]
  if (next === undefined) return previous === undefined ? 0 : previous.order + 1
  if (previous === undefined) return next.order - 1
  return (previous.order + next.order) / 2
}

function openCard(id: CardId, records: SettlingRecords): CardRecord {
  const card = records.card(id)
  if (card?.status !== 'open') throw new Error(`canvas: card ${id} is ${card?.status ?? 'gone'}`)
  return card
}

function settledCardRelease(id: CardId, records: SettlingRecords): StoredChange[] {
  // Whether the window's last write landed is unknown to it; what is stored decides, so an opened card stays.
  const isUnopened = records.card(id)?.status === 'pending' && records.componentsOf(id).length === 0
  return isUnopened ? [{ type: 'delete', table: 'cards', id }] : []
}

function settledCardClose(id: CardId, records: SettlingRecords, now: number): StoredChange[] {
  const card = unclosedCard(id, records)
  // A card still waiting for its first tab was never open: it goes rather than being kept closed.
  const isUnopened = card.status === 'pending' && records.componentsOf(id).length === 0
  if (isUnopened) return [{ type: 'delete', table: 'cards', id }]
  return [{ type: 'card', value: patchedCard(card, { status: 'closed', closedAt: now }) }]
}

/**
 * Whether a baseline or a commit already holds a write the Host acknowledged: it came later in the same Host run, or
 * the write's run is one this window already saw a later run replace, and a later run read every durable write back.
 * A write acknowledged by a run whose baseline has not reached this window yet is newer than anything it shows.
 * @param write - the revision the Host acknowledged the write with.
 * @param seen - the revision of the newest baseline or commit this window applied.
 * @param isEndedRun - whether this window saw a baseline of a later run after one of this epoch.
 * @returns true when the write needs no more showing on top of what the Host sent.
 */
export function isCoveredBy(write: CanvasRevision, seen: CanvasRevision, isEndedRun: (epoch: string) => boolean): boolean {
  if (write.epoch === seen.epoch) return write.seq <= seen.seq
  return isEndedRun(write.epoch)
}
