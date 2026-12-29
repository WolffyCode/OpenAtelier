import { BackendError, validTab, type TabRecord } from '@openatelier/contracts-backend'
import { focus, placeTab, tabAt, withoutTab, type AreaSize, type CanvasRecord } from '@openatelier/frontend-canvas'
import type { OpenRequest } from '@openatelier/frontend-plugin-kernel'
import { layoutOverflow, updateBoard, validateLayout, type Layout } from './layout.ts'

function checkKind(tab: TabRecord, requested: string) {
  if (tab.kind !== requested) throw new BackendError('oa:error.forbidden')
}

function take(canvas: CanvasRecord, key: 'cards' | 'closed', id: string, kind: string) {
  const card = canvas[key].find(item => item.tabs.some(tab => tab.id === id))
  if (!card) return
  const tab = card.tabs.find(item => item.id === id)!
  checkKind(tab, kind)
  const remaining = withoutTab(card, id)
  const cards = canvas[key].slice()
  const index = cards.indexOf(card)
  if (remaining) cards[index] = remaining
  else cards.splice(index, 1)
  const next = { ...canvas, [key]: cards }
  if (!remaining && next.focus === card.id) delete next.focus
  return { tab, canvas: next }
}

function takeArchived(doc: Layout, id: string, kind: string) {
  for (const board of doc.boards) {
    const result = take(board.canvas, 'closed', id, kind)
    if (result) return {
      tab: result.tab,
      layout: updateBoard(doc, board.canvas.id, item => ({ ...item, canvas: result.canvas })),
    }
  }
  for (const item of doc.deleted) {
    const source = item.board.canvas
    const result = take(source, 'cards', id, kind) ?? take(source, 'closed', id, kind)
    if (!result) continue
    const { canvas, tab } = result
    const deleted = doc.deleted.slice()
    const index = deleted.indexOf(item)
    if (!canvas.cards.length && !canvas.closed.length) deleted.splice(index, 1)
    else deleted[index] = { ...item, board: { ...item.board, canvas } }
    return { tab, layout: { ...doc, deleted } }
  }
}

function showLive(doc: Layout, id: string, kind: string, destination?: string) {
  for (const { canvas } of doc.boards) {
    const live = tabAt(canvas, id)
    if (!live) continue
    if (id === destination && live.tab.kind === 'oa:grid') return
    checkKind(live.tab, kind)
    const next = focus(canvas, live.card.id, id)
    if (next === canvas && doc.selected === canvas.id) return doc
    const layout = updateBoard(doc, canvas.id, board => ({ ...board, canvas: next }))
    return { ...layout, selected: canvas.id }
  }
}

function opened(id: string, layout: Layout) {
  const error = layoutOverflow(layout)
  if (error) throw error
  return { id, layout }
}

type Request = OpenRequest & Pick<TabRecord, 'target' | 'pendingMessageId'>

/** Publish extraction and placement together so no saved revision loses or duplicates an id. */
export function openTab(doc: Layout, request: Request, area: AreaSize, destination?: string) {
  const { beside, ...initial } = request
  const requested = initial.id ?? (beside ? undefined : destination)
  const live = requested && showLive(doc, requested, initial.kind, destination)
  if (requested && live) return opened(requested, live)
  const id = requested ?? crypto.randomUUID()
  const archived = requested ? takeArchived(doc, id, initial.kind) : undefined
  const tab = archived?.tab ?? { ...initial, id }
  if (!validTab(tab)) throw new BackendError('oa:error.invalid')
  const target = beside && doc.boards.find(board => tabAt(board.canvas, beside))
  const selected = target ? target.canvas.id : doc.selected
  const layout = updateBoard(archived?.layout ?? doc, selected, board => ({
    ...board, canvas: placeTab(board.canvas, area, structuredClone(tab), beside, destination),
  }))
  // Only the complete layout knows which ids are already owned by cards and boards, including undo history.
  return opened(id, validateLayout({ ...layout, selected }))
}
