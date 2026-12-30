import { BackendError } from '@openatelier/contracts-backend'
import { focus, placeTab, tabAt, withoutTab, type AreaSize, type CanvasRecord, type TabRecord } from '@openatelier/frontend-canvas'
import type { OpenRequest } from '@openatelier/frontend-plugin-kernel'
import { openTabs, updateBoard, type Layout } from './layout.ts'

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
    const deleted = doc.deleted.map(entry => entry === item ? { ...item, board: { ...item.board, canvas } } : entry)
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

/** A canvas or card with this id would swallow the new tab. */
function isTaken(doc: Layout, id: string) {
  return [...doc.boards, ...doc.deleted.map(item => item.board)].some(({ canvas }) =>
    canvas.id === id || [...canvas.cards, ...canvas.closed].some(card => card.id === id))
}

type Request = OpenRequest & Pick<TabRecord, 'target'>

/** The one on the canvas of the referring tab comes first. */
function shownConversation(doc: Layout, { kind, target, beside }: Request) {
  if (!target || !beside) return
  const isShown = (tab: TabRecord) => tab.kind === kind && tab.hostId === doc.hostId && tab.target?.agentId === target.agentId
  const near = doc.boards.filter(board => tabAt(board.canvas, beside))
  return openTabs({ ...doc, boards: [...near, ...doc.boards] }).find(isShown)?.id
}

/**
 * Extraction and placement are one change, so no saved revision loses or duplicates an id.
 * A conversation that another one refers to is shown where it is already open. Search can still open it twice.
 */
export function openTab(doc: Layout, request: Request, area: AreaSize, destination?: string) {
  const { beside, ...initial } = request
  const requested = initial.id ?? shownConversation(doc, request) ?? (beside ? undefined : destination)
  const live = requested && showLive(doc, requested, initial.kind, destination)
  if (requested && live) return { id: requested, layout: live }
  const id = requested ?? crypto.randomUUID()
  const archived = requested ? takeArchived(doc, id, initial.kind) : undefined
  if (!archived && isTaken(doc, id)) throw new BackendError('oa:error.invalid')
  // The kind and the rest of the request are checked with the edit it becomes.
  const tab = archived?.tab ?? { hostId: doc.hostId, ...initial, id } as TabRecord
  const target = beside && doc.boards.find(board => tabAt(board.canvas, beside))
  const selected = target ? target.canvas.id : doc.selected
  const layout = updateBoard(archived?.layout ?? doc, selected, board => ({
    ...board, canvas: placeTab(board.canvas, area, structuredClone(tab), beside, destination),
  }))
  return { id, layout: { ...layout, selected } }
}
