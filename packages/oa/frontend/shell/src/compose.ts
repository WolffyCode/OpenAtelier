/** Join the shared records with what this window looks at. Only the records are data; the rest never leaves as an edit. */
import type { LayoutData, LayoutFeed, LayoutRecord, LayoutView, ReadingPosition } from '@openatelier/contracts-backend'
import type { CanvasRecord, CardRecord, TabRecord } from '@openatelier/frontend-canvas'
import { equal } from './equal.ts'
import type { Board, Deleted, Layout } from './layout.ts'

type Of<Type extends LayoutRecord['type']> = Extract<LayoutRecord, { type: Type }>

/** Where a window starts when nothing was remembered: the primary canvas at its origin. */
export const startingView: LayoutView = { selected: '', canvases: {}, cards: {}, reading: {} }

const byOrder = (a: { order: number; id: string }, b: { order: number; id: string }) =>
  a.order - b.order || (a.id < b.id ? -1 : 1)

function group<T>(items: readonly T[], keyOf: (item: T) => string) {
  const groups = new Map<string, T[]>()
  for (const item of items) {
    const list = groups.get(keyOf(item))
    if (list) list.push(item)
    else groups.set(keyOf(item), [item])
  }
  return groups
}

/** Objects of the layout on screen, reused while they still hold, so that an unrelated change redraws nothing. */
function known(layout?: Layout) {
  const boards = [...layout?.boards ?? [], ...layout?.deleted.map(item => item.board) ?? []]
  const cards = boards.flatMap(({ canvas }) => [...canvas.cards, ...canvas.closed])
  return {
    boards: new Map(boards.map(board => [board.canvas.id, board])),
    cards: new Map(cards.map(card => [card.id, card])),
    tabs: new Map(cards.flatMap(card => card.tabs.map(tab => [tab.id, tab]))),
  }
}

function keep<T>(previous: T | undefined, next: T): T {
  return previous !== undefined && equal(previous, next) ? previous : next
}

/** A tab that left takes the reader to its neighbour, as closing it here would. */
function readTab(tabs: readonly TabRecord[], wanted: string | undefined, before?: CardRecord) {
  if (tabs.some(tab => tab.id === wanted)) return wanted!
  const index = before?.tabs.findIndex(tab => tab.id === wanted) ?? -1
  if (before && index >= 0) {
    const surviving = new Set(tabs.map(tab => tab.id))
    for (let distance = 1; distance < before.tabs.length; distance++) {
      const right = before.tabs[index + distance]
      const left = before.tabs[index - distance]
      if (right && surviving.has(right.id)) return right.id
      if (left && surviving.has(left.id)) return left.id
    }
  }
  return tabs[0]!.id
}

/** A canvas deleted elsewhere takes its reader to the one before it. */
function readCanvas(records: LayoutData, live: readonly Of<'canvas'>[], wanted: string, primary: string) {
  if (live.some(canvas => canvas.id === wanted)) return wanted
  const gone = records.find(item => item.type === 'canvas' && item.id === wanted)
  if (gone?.type !== 'canvas') return primary
  return (live.findLast(canvas => canvas.order < gone.order) ?? live[0]!).id
}

function tabOf({ type, cardId, order, ...tab }: Of<'tab'>, reading?: ReadingPosition): TabRecord {
  return reading === undefined ? tab : { ...tab, reading }
}

function boardOf({ type, order, extent, bars, deletedAt, ...fields }: Of<'canvas'>, live: CardRecord[], closed: CardRecord[],
  seen?: LayoutView['canvases'][string]): Board {
  const canvas: CanvasRecord = { ...fields, mode: extent.mode, camera: seen?.camera ?? { x: 0, y: 0, zoom: 1 }, cards: live, closed }
  if (extent.mode !== 'free') canvas.extent = extent
  if (live.some(card => card.id === seen?.focus)) canvas.focus = seen!.focus
  return { canvas, hidden: seen?.hidden ?? false, ...(bars && { bars }) }
}

/**
 * @param feed - The records on screen: the last ones pushed plus this window's own unsettled edits.
 * @param view - What this window looked at. Anything it names may have gone, and new cards are not in it.
 * @param previous - The layout drawn before, which knows the neighbours of what has gone.
 * @returns The canvases as the shell draws them. Settling the view here is never an edit.
 */
export function composeLayout({ hostId, records }: LayoutFeed, view: LayoutView, previous?: Layout): Layout {
  const before = known(previous)
  const root = records.find(item => item.type === 'layout')!
  const canvases = records.filter(item => item.type === 'canvas').toSorted(byOrder)
  const cards = group(records.filter(item => item.type === 'card'), card => card.canvasId)
  const tabs = group(records.filter(item => item.type === 'tab').toSorted(byOrder), tab => tab.cardId)

  function board(canvas: Of<'canvas'>): Board {
    const seen = view.canvases[canvas.id]
    const records = cards.get(canvas.id) ?? []
    let top = Math.max(0, ...records.map(card => view.cards[card.id]?.z ?? 0))
    function card(record: Of<'card'>): CardRecord {
      const { type, canvasId, rect, closedAt, ...fields } = record
      const old = before.cards.get(record.id)
      const own = tabs.get(record.id)!.map(tab => keep(before.tabs.get(tab.id), tabOf(tab, view.reading[tab.id])))
      const looked = view.cards[record.id]
      const next: CardRecord = { ...fields, ...rect, tabs: own, z: looked?.z ?? ++top, selected: readTab(own, looked?.selected, old) }
      if (seen?.maximized === record.id && closedAt === undefined) next.maximized = true
      return keep(old, next)
    }
    const live = records.filter(record => record.closedAt === undefined)
    const closed = records.filter(record => record.closedAt !== undefined).toSorted((a, b) => a.closedAt! - b.closedAt!)
    return keep(before.boards.get(canvas.id), boardOf(canvas, live.map(card), closed.map(card), seen))
  }

  const live = canvases.filter(canvas => canvas.deletedAt === undefined)
  const deleted = canvases.filter(canvas => canvas.deletedAt !== undefined).toSorted((a, b) => b.deletedAt! - a.deletedAt!)
  const layout: Layout = {
    hostId, primary: root.primary, selected: readCanvas(records, live, view.selected, root.primary),
    boards: live.map(board),
    deleted: deleted.map((canvas): Deleted => ({
      board: board(canvas), time: canvas.deletedAt!, index: live.filter(item => byOrder(item, canvas) < 0).length,
    })),
  }
  if (root.defaultMode) layout.defaultMode = root.defaultMode
  if (root.defaultBars) layout.defaultBars = keep(previous?.defaultBars, root.defaultBars)
  return layout
}

/** @returns What this window looks at. Closed cards and deleted canvases stay in it, for when they come back. */
export function viewOf(layout: Layout): LayoutView {
  const view: LayoutView = { selected: layout.selected, canvases: {}, cards: {}, reading: {} }
  for (const { canvas, hidden } of [...layout.boards, ...layout.deleted.map(item => item.board)]) {
    const maximized = canvas.cards.find(card => card.maximized)?.id
    view.canvases[canvas.id] = {
      camera: canvas.camera, hidden, ...(canvas.focus && { focus: canvas.focus }), ...(maximized && { maximized }),
    }
    for (const card of [...canvas.cards, ...canvas.closed]) {
      view.cards[card.id] = { selected: card.selected, z: card.z }
      for (const tab of card.tabs) if (tab.reading !== undefined) view.reading[tab.id] = tab.reading
    }
  }
  return view
}
