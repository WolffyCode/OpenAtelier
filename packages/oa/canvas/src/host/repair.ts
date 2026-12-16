/**
 * Read-time repair (0310 §3.1, scheme §3.5). There are no cross-table transactions, so writes follow an order and the
 * Host repairs what an interrupted order left when it opens the domain, before any window reads it:
 * - a `pending` card with no component is deleted; with components it becomes `open`;
 * - components whose card is gone are gathered into a new card, so nothing the user had is dropped;
 * - a `selected` that names no component of its card falls back to the lowest `order`;
 * - a link group naming a card that is gone (or not on the card's canvas) is dropped, and so is a tab's `openedFrom`
 *   naming a tab that is gone.
 * @module
 */
import { brandString } from '@deepseek-ai/dsh-brand'
import { randomUUID } from 'node:crypto'
import { slideRightToClear } from '../layout/placement.ts'
import { boundsOf, type Extent } from '../layout/world.ts'
import { openCanvasesInOrder } from '../records.ts'
import type { StoredChange, CanvasRecord, CanvasSnapshot, CardId, CardRecord, ComponentRecord } from '../types.ts'

/** Size of a card that gathers recovered tabs; their kinds' sizes are unknown to the Host. */
export const RECOVERED_CARD_SIZE: Extent = { w: 560, h: 480 }

/** The components of one card, with the one that comes first in its tab strip. */
interface CardComponents {
  readonly all: ComponentRecord[]
  first: ComponentRecord
}

function componentsByCard(components: readonly ComponentRecord[]): Map<string, CardComponents> {
  const grouped = new Map<string, CardComponents>()
  for (const component of components) {
    const group = grouped.get(component.cardId)
    if (group === undefined) {
      grouped.set(component.cardId, { all: [component], first: component })
      continue
    }
    group.all.push(component)
    if (component.order < group.first.order) group.first = component
  }
  return grouped
}

// Recovered tabs go where the user always finds them: the default canvas, which cannot be deleted.
function canvasForRecovered(canvases: readonly CanvasRecord[]): CanvasRecord | undefined {
  return canvases.find(canvas => canvas.isDefault === true) ?? openCanvasesInOrder(canvases)[0]
}

/** The card with only the link groups that name a card kept on its own canvas; the same object when all do. */
function withLiveLinks(card: CardRecord, kept: ReadonlyMap<string, CardRecord>): CardRecord {
  if (card.links === undefined) return card
  const live = Object.entries(card.links).filter(([, target]) => kept.get(target)?.canvasId === card.canvasId)
  if (live.length === Object.keys(card.links).length) return card
  const { links: _links, ...rest } = card
  return live.length === 0 ? rest : { ...rest, links: Object.fromEntries(live) }
}

/** The component without an `openedFrom` that names a tab no longer stored; the same object otherwise. */
function withLiveOrigin(component: ComponentRecord, componentIds: ReadonlySet<string>): ComponentRecord {
  if (component.openedFrom === undefined || componentIds.has(component.openedFrom)) return component
  const { openedFrom: _openedFrom, ...rest } = component
  return rest
}

function repairCard(
  card: CardRecord, components: CardComponents | undefined, kept: ReadonlyMap<string, CardRecord>,
): StoredChange | undefined {
  if (components === undefined && card.status === 'pending') return { type: 'delete', table: 'cards', id: card.id }
  const linked = withLiveLinks(card, kept)
  if (components === undefined) return linked === card ? undefined : { type: 'card', value: linked }
  const selected = components.all.find(component => component.id === card.selected)?.id ?? components.first.id
  const isRepaired = card.status !== 'pending' && selected === card.selected && linked === card
  if (isRepaired) return undefined
  const status = card.status === 'pending' ? 'open' : card.status
  return { type: 'card', value: { ...linked, status, selected } }
}

/**
 * Collect the writes that repair a snapshot. Recovered cards go to the default canvas (else the first open one), right
 * of the top-left of its cards; without one the orphans wait for the next start, after the browser has created one.
 * @param snapshot - every record read at open.
 * @param newCardId - mints the id of a recovered card.
 * @returns the ordered writes; empty when nothing needs repair.
 */
export function repairChanges(snapshot: CanvasSnapshot, newCardId: () => CardId = () => brandString<CardId>(randomUUID())): StoredChange[] {
  const grouped = componentsByCard(snapshot.components)
  // A pending card without a tab is deleted below, so a link to it is no link.
  const kept = new Map<string, CardRecord>(snapshot.cards
    .filter(card => card.status !== 'pending' || grouped.has(card.id))
    .map(card => [card.id, card]))
  const changes: StoredChange[] = []
  for (const card of snapshot.cards) {
    const change = repairCard(card, grouped.get(card.id), kept)
    if (change !== undefined) changes.push(change)
  }
  const cardIds = new Set<string>(snapshot.cards.map(card => card.id))
  const componentIds = new Set<string>(snapshot.components.map(component => component.id))
  for (const component of snapshot.components) {
    if (!cardIds.has(component.cardId)) continue
    const live = withLiveOrigin(component, componentIds)
    if (live !== component) changes.push({ type: 'component', value: live })
  }
  const orphanGroups = [...grouped.entries()].filter(([cardId]) => !cardIds.has(cardId))
  const canvas = canvasForRecovered(snapshot.canvases)
  if (canvas === undefined || orphanGroups.length === 0) return changes
  const placed = snapshot.cards.filter(card => card.canvasId === canvas.id)
  const others = [...placed]
  const bounds = boundsOf(placed) ?? { x: 0, y: 0, w: 0, h: 0 }
  let topZ = Math.max(0, ...placed.map(card => card.z))
  for (const [, orphans] of orphanGroups) {
    const rect = slideRightToClear({ x: bounds.x, y: bounds.y, ...RECOVERED_CARD_SIZE }, others)
    topZ += 1
    const card: CardRecord = {
      id: newCardId(), canvasId: canvas.id, ...rect, z: topZ, status: 'pending',
    }
    others.push(card)
    changes.push({ type: 'card', value: card })
    for (const orphan of orphans.all) {
      changes.push({ type: 'component', value: { ...withLiveOrigin(orphan, componentIds), cardId: card.id } })
    }
    changes.push({ type: 'card', value: { ...card, status: 'open', selected: orphans.first.id } })
  }
  return changes
}
