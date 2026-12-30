/** Turn what the user did into edits of the shared records. Everything about the view is left out by construction. */
import { orderBetween, type Edit, type LayoutData, type LayoutRecord } from '@openatelier/contracts-backend'
import type { CardRecord, TabRecord } from '@openatelier/frontend-canvas'
import { equal } from './equal.ts'
import type { Board, Layout } from './layout.ts'

type Change = Extract<Edit, { set: object }>['set']
type Fields = Extract<Edit, { add: object }>['add']
type Placed = { id: string; order?: number }

/** @returns The indexes of the longest run already in order, so that moving one item rewrites only that item. */
function inPlace(items: readonly Placed[]) {
  const ends: number[] = []
  const parent: number[] = []
  for (const [i, { order }] of items.entries()) {
    if (order === undefined) continue
    let lo = 0
    let hi = ends.length
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2)
      if (items[ends[mid]!]!.order! < order) lo = mid + 1
      else hi = mid
    }
    parent[i] = ends[lo - 1] ?? -1
    ends[lo] = i
  }
  const kept = new Set<number>()
  for (let i = ends.at(-1) ?? -1; i >= 0; i = parent[i]!) kept.add(i)
  return kept
}

function ordersOf(items: readonly Placed[]) {
  const kept = inPlace(items)
  const orders = new Map<string, number>()
  let before: number | undefined
  let boundary = 0
  for (const [i, { id, order }] of items.entries()) {
    if (boundary <= i) {
      boundary = i + 1
      while (boundary < items.length && !kept.has(boundary)) boundary++
    }
    const after = items[boundary]?.order
    let next = order
    if (!kept.has(i)) {
      next = orderBetween(before, after)
      if (after !== undefined && boundary > i + 1) {
        if (before === undefined) next = after - (boundary - i)
        else next = before + (after - before) / (boundary - i + 1)
      }
      // If there is no representable midpoint, renumber only this group in the user's order.
      if (!Number.isFinite(next) || (before !== undefined && next <= before) || (after !== undefined && next >= after)) {
        return new Map(items.map((item, index) => [item.id, index]))
      }
    }
    before = next!
    orders.set(id, before)
  }
  return orders
}

function present<T extends object>(fields: T): T {
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)) as T
}

/** Null clears a field that the record had. */
function changed(record: LayoutRecord, fields: object): Change | undefined {
  const known = record as Record<string, unknown>
  const set = Object.fromEntries(Object.entries(fields)
    .filter(([key, value]) => !equal(known[key], value)).map(([key, value]) => [key, value ?? null]))
  return Object.keys(set).length ? set as Change : undefined
}

/** Each top-level key of a tab's state is its own field: two windows can change different ones. */
function stateChange(before: TabRecord['state'] = {}, after: TabRecord['state'] = {}) {
  const set = Object.fromEntries(Object.entries(after).filter(([key, value]) => value !== undefined && !equal(before[key], value)))
  const drop = Object.keys(before).filter(key => !Object.hasOwn(after, key) || after[key] === undefined)
  if (!drop.length && !Object.keys(set).length) return
  return { ...(Object.keys(set).length && { set }), ...(drop.length && { drop }) }
}

function canvasFields({ canvas, bars }: Board, order: number) {
  const { name, color, mode, extent } = canvas
  return { name, color, order, bars, extent: extent ?? { mode } }
}

function cardFields(card: CardRecord, canvasId: string) {
  const { x, y, w, h, pinned, name, linkGroups } = card
  return { canvasId, rect: { x, y, w, h }, pinned, name, linkGroups, collapsed: card.collapsed }
}

const boardsOf = (layout: Layout) => [...layout.boards, ...layout.deleted.map(item => item.board)]
const cardsOf = (layout: Layout) => boardsOf(layout).flatMap(({ canvas }) => [...canvas.cards, ...canvas.closed])

/**
 * @param records - The data behind the layout on screen.
 * @param before - The layout on screen.
 * @param after - The same layout as the user left it.
 * @param now - The time written on what was closed.
 * @returns The edits that make the records match, in an order they can be applied in; none if only the view changed.
 */
export function editsBetween(records: LayoutData, before: Layout, after: Layout, now = Date.now()): Edit[] {
  const index = new Map(records.map(item => [item.id, item]))
  const drawn = new Map(cardsOf(before).map(card => [card.id, card]))
  // What comes into being or comes back, then the tabs that move there, then the rest: a closed card takes no edits.
  const opening: Edit[] = []
  const moving: Edit[] = []
  const closing: Edit[] = []

  function write(id: string, type: 'canvas' | 'card', fields: object, time: { key: 'closedAt' | 'deletedAt'; value?: number }) {
    const record = index.get(id)
    if (!record) {
      opening.push({ id, add: present({ type, ...fields, [time.key]: time.value }) as Fields })
      return
    }
    const wasGone = time.key in record && Reflect.get(record, time.key) !== undefined
    const isGone = time.value !== undefined
    // Undo brings a thing back as it was. While it is gone nothing about it can change.
    if (wasGone && isGone) return
    const recovered = record.type === 'card' && 'canvasId' in fields && fields.canvasId !== record.canvasId && isArchived(id)
    const set = changed(record, wasGone === isGone ? fields : { ...fields, [time.key]: time.value })
    if (set && recovered && !isGone) Object.assign(set, { closedAt: null })
    if (set) (isGone ? closing : opening).push({ id, set })
  }

  function isArchived(cardId: string) {
    const card = index.get(cardId)
    if (card?.type !== 'card') return false
    const canvas = index.get(card.canvasId)
    return card.closedAt !== undefined || (canvas?.type === 'canvas' && canvas.deletedAt !== undefined)
  }

  function writeTab(tab: TabRecord, cardId: string, order: number) {
    const { id, kind, name, target, links, state } = tab
    // An empty tab becomes this host's once something opens in it.
    const hostId = tab.hostId ?? (kind === 'oa:grid' ? undefined : after.hostId)
    const fields = { cardId, order, kind, hostId, name, target, links }
    const record = index.get(id)
    const taken = record?.type === 'tab' && record.cardId !== cardId && isArchived(record.cardId)
    // Moving a tab out of a closed card would revive one closed elsewhere. Taking it out on purpose opens it anew.
    if (taken) moving.push({ id, drop: true })
    if (record?.type !== 'tab' || taken) {
      moving.push({ id, add: present({ type: 'tab', ...fields, state }) as Fields })
      return
    }
    const set = changed(record, fields)
    const change = stateChange(record.state, state)
    if (set || change) moving.push({ id, set: { ...set, ...(change && { state: change }) } as Change })
  }

  function writeCard(card: CardRecord, canvasId: string, closedAt?: number) {
    const record = index.get(card.id)
    const wasClosed = record?.type === 'card' && record.closedAt !== undefined
    const moved = record?.type === 'card' && record.canvasId !== canvasId
    if (!moved && drawn.get(card.id) === card && wasClosed === (closedAt !== undefined)) return
    const fields = cardFields(card, canvasId)
    if (record?.type === 'card' && !record.collapsed && !fields.collapsed) fields.collapsed = record.collapsed
    write(card.id, 'card', fields, { key: 'closedAt', value: closedAt })
    const orders = ordersOf(card.tabs.map(({ id }) => {
      const tab = index.get(id)
      return { id, order: tab?.type === 'tab' && tab.cardId === card.id ? tab.order : undefined }
    }))
    for (const tab of card.tabs) writeTab(tab, card.id, orders.get(tab.id)!)
  }

  const root = records.find(item => item.type === 'layout')!
  const positions = [...after.boards]
  for (const { board, index: position } of after.deleted) {
    if (!index.has(board.canvas.id)) positions.splice(position, 0, board)
  }
  const orders = ordersOf(positions.map(({ canvas: { id } }) => {
    const canvas = index.get(id)
    return { id, order: canvas?.type === 'canvas' ? canvas.order : undefined }
  }))
  const place = (id: string) => {
    const canvas = index.get(id)
    return orders.get(id) ?? (canvas?.type === 'canvas' ? canvas.order : 0)
  }
  const gone = new Map(after.deleted.map(item => [item.board.canvas.id, item.time]))
  for (const board of boardsOf(after)) {
    const { canvas } = board
    write(canvas.id, 'canvas', canvasFields(board, place(canvas.id)), { key: 'deletedAt', value: gone.get(canvas.id) })
    for (const card of canvas.cards) writeCard(card, canvas.id)
    let latest = now - 1
    for (const card of canvas.closed) {
      const record = index.get(card.id)
      const closedAt = record?.type === 'card' ? record.closedAt : undefined
      latest = closedAt ?? Math.max(now, latest + 1)
      writeCard(card, canvas.id, latest)
    }
  }
  const open = new Set(cardsOf(after).flatMap(card => card.tabs.map(tab => tab.id)))
  for (const card of drawn.values()) {
    for (const { id } of card.tabs) if (!open.has(id)) moving.push({ id, drop: true })
  }
  const set = changed(root, { primary: after.primary, defaultMode: after.defaultMode, defaultBars: after.defaultBars })
  if (set) closing.push({ id: root.id, set })
  return [...opening, ...moving, ...closing]
}
