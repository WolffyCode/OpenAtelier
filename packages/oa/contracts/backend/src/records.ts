/** The same edit batch drives optimistic display and the durable layout. */
import { fitsLayout } from './document.ts'
import { BackendError } from './errors.ts'
import { z, id } from './schema.ts'
import { changes, fields, fieldShapes, record, recordId, type LayoutData, type LayoutRecord } from './layout-data.ts'

const edit = z.union([
  z.strictObject({ id: recordId, add: fields }),
  z.strictObject({ id: recordId, set: changes }),
  z.strictObject({ id: recordId, drop: z.literal(true) }),
])
export type Edit = z.infer<typeof edit>
export const editBatch = z.strictObject({
  pageId: id, sequence: z.int().positive(), baseRevision: z.int().nonnegative(), edits: z.array(edit).min(1),
})
export type EditBatch = z.infer<typeof editBatch>
export const receipt = z.strictObject({ revision: z.int().nonnegative() })
export type EditReceipt = z.infer<typeof receipt>
export type LayoutFeed = EditReceipt & { hostId: string; records: LayoutData }

type Index = Map<string, LayoutRecord>
type Ordered = Extract<LayoutRecord, { order: number }>

function invalid(): never {
  throw new BackendError('oa:error.invalid')
}

function indexOf(records: LayoutData): Index {
  const index = new Map(records.map(item => [item.id, item]))
  if (index.size !== records.length) invalid()
  return index
}

function checkParents(index: Index) {
  let roots = 0
  const occupied = new Set<string>()
  for (const item of index.values()) {
    if (item.type === 'layout') {
      const primary = index.get(item.primary)
      if (++roots > 1 || primary?.type !== 'canvas' || primary.deletedAt !== undefined) invalid()
    } else if (item.type === 'card') {
      if (index.get(item.canvasId)?.type !== 'canvas') invalid()
    } else if (item.type === 'tab') {
      if (index.get(item.cardId)?.type !== 'card') invalid()
      occupied.add(item.cardId)
    }
  }
  if (!roots) invalid()
  return occupied
}

const snapshot = receipt.extend({ hostId: recordId, records: z.array(record) })

/**
 * @param input - A complete layout from the feed or storage.
 * @returns Validated records. A broken reference or empty card invalidates the whole snapshot.
 */
export function parseLayoutFeed(input: unknown): LayoutFeed {
  const result = snapshot.safeParse(input)
  if (!result.success) invalid()
  if (!fitsLayout(result.data)) throw new BackendError('oa:error.overflow')
  const index = indexOf(result.data.records)
  const occupied = checkParents(index)
  for (const item of index.values()) if (item.type === 'card' && !occupied.has(item.id)) invalid()
  return result.data
}

function patch(item: LayoutRecord, set: z.infer<typeof changes>): LayoutRecord {
  if (item.type === 'card' && item.closedAt !== undefined && !('closedAt' in set && set.closedAt === null)) return item
  if (item.type === 'canvas' && item.deletedAt !== undefined && !('deletedAt' in set && set.deletedAt === null)) return item
  const next: Record<string, unknown> = { ...item, ...set }
  for (const [key, value] of Object.entries(set)) {
    if (key === 'type' || !Object.hasOwn(fieldShapes[item.type], key)) invalid()
    if (value === null) delete next[key]
  }
  if ('state' in set && set.state) {
    if (item.type !== 'tab') invalid()
    const state = { ...item.state, ...set.state.set }
    for (const key of set.state.drop ?? []) delete state[key]
    if (Object.keys(state).length) next.state = state
    else delete next.state
  }
  const result = record.safeParse(next)
  if (!result.success) invalid()
  return result.data
}

/**
 * @param before - Preceding order, omitted at the start.
 * @param after - Following order, omitted at the end.
 * @returns A numeric position between neighbours in the normalized group.
 */
export function orderBetween(before?: number, after?: number): number {
  if (before === undefined) return after === undefined ? 0 : after - 1
  if (after === undefined) return before + 1
  return before / 2 + after / 2
}

// Concurrent inserts can choose the same midpoint. Restore room before the next insertion rounds to an endpoint.
function spaceOrders(index: Index) {
  const groups = new Map<string | undefined, Ordered[]>()
  for (const item of index.values()) {
    if (item.type !== 'canvas' && item.type !== 'tab') continue
    const parent = item.type === 'tab' ? item.cardId : undefined
    const group = groups.get(parent) ?? []
    group.push(item)
    groups.set(parent, group)
  }
  for (const group of groups.values()) {
    group.sort((a, b) => a.order - b.order || (a.id < b.id ? -1 : 1))
    const crowded = group.some(({ order }, i) => {
      const previous = group[i - 1]?.order
      const middle = orderBetween(previous, order)
      return middle >= order || (previous !== undefined && middle <= previous) || order + 1 === order
    })
    if (crowded) group.forEach((item, order) => index.set(item.id, { ...item, order }))
  }
}

/**
 * @param records - Last complete layout, including recently closed cards and deleted canvases.
 * @param edits - One batch in arrival order. Only tabs are removed explicitly.
 * @returns A new layout, or the original array for a no-op. Cleanup runs after all moves.
 */
export function applyEdits(records: LayoutData, edits: readonly Edit[]): LayoutData {
  const index = indexOf(records)
  // A new card and its tabs may be sent in either order. A closed card still exists for undo.
  const addedCards = new Set<string>()
  for (const change of edits) {
    if ('add' in change && change.add.type === 'card') addedCards.add(change.id)
  }
  function deleted(canvasId: string) {
    const canvas = index.get(canvasId)
    return canvas?.type === 'canvas' && canvas.deletedAt !== undefined
  }
  function archived(cardId: string) {
    const card = index.get(cardId)
    return card?.type === 'card' && (card.closedAt !== undefined || deleted(card.canvasId))
  }
  function missingCard(id: string) {
    const parent = index.get(id)
    if (parent && parent.type !== 'card') invalid()
    return !parent && !addedCards.has(id)
  }
  for (const change of edits) {
    const current = index.get(change.id)
    if ('add' in change) {
      if (current) continue
      const added = record.safeParse({ ...change.add, id: change.id })
      if (!added.success) invalid()
      if (added.data.type === 'tab' && missingCard(added.data.cardId)) continue
      index.set(change.id, added.data)
    } else if (current && 'set' in change) {
      const next = patch(current, change.set)
      if (current.type === 'tab' && next.type === 'tab' && current.cardId !== next.cardId
        && (missingCard(next.cardId) || archived(current.cardId))) {
        index.set(change.id, { ...next, cardId: current.cardId, order: current.order })
      } else if (current.type === 'card' && next.type === 'card' && current.canvasId !== next.canvasId
        && deleted(current.canvasId) && !('closedAt' in change.set && change.set.closedAt === null)) {
        if (index.has(next.canvasId) && index.get(next.canvasId)?.type !== 'canvas') invalid()
        index.set(change.id, { ...next, canvasId: current.canvasId })
      } else index.set(change.id, next)
    } else if (current) {
      if (current.type !== 'tab') invalid()
      index.delete(change.id)
    }
  }
  const occupied = checkParents(index)
  for (const item of index.values()) {
    if (item.type === 'card' && !occupied.has(item.id)) index.delete(item.id)
  }
  spaceOrders(index)
  const next = [...index.values()]
  if (next.length === records.length && next.every((item, i) =>
    item === records[i] || JSON.stringify(item) === JSON.stringify(records[i]))) return records
  return next
}
