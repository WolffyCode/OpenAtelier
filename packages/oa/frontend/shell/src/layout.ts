import { BackendError, methods, type Backend, type LayoutSnapshot } from '@openatelier/contracts-backend'
import { createCanvas, isCanvas, type CanvasRecord, type TabRecord } from '@openatelier/frontend-canvas'
import { PROJECT_COLOR_NAMES } from '@openatelier/frontend-ui-base'
import { DEFAULT_BAR_LAYOUT, layoutOf, type BarLayout } from './bar-layout.ts'

export type Board = { canvas: CanvasRecord; bars?: BarLayout; hidden: boolean }
export type Design = { mode: CanvasRecord['mode']; bars: BarLayout }
export const factory: Design = { mode: 'free', bars: DEFAULT_BAR_LAYOUT }
export type Deleted = { board: Board; index: number; time: number }
export type Layout = {
  version: 1
  selected: string
  primary: string
  defaults?: Design
  boards: Board[]
  deleted: Deleted[]
  muted: boolean
}
export function freshBoard(boards: Board[], name?: string, color?: string): Board {
  const used = new Set(boards.map(item => item.canvas.name))
  let index = 1
  while (used.has('画布 ' + index)) index++
  const next = PROJECT_COLOR_NAMES.find(hue => !boards.some(item => item.canvas.color === hue))
  const canvas = createCanvas(name ?? '画布 ' + index, color ?? next ?? 'purple')
  return { canvas, hidden: false }
}
function initial(): Layout {
  const board = freshBoard([])
  return { version: 1, selected: board.canvas.id, primary: board.canvas.id, boards: [board], deleted: [], muted: false }
}
export function active(doc: Layout): Board {
  return doc.boards.find(board => board.canvas.id === doc.selected)!
}
export function updateBoard(doc: Layout, id: string, change: (board: Board) => Board): Layout {
  return { ...doc, boards: doc.boards.map(board => board.canvas.id === id ? change(board) : board) }
}
export function removeBoard(doc: Layout, id: string, time = Date.now()): Layout {
  const index = doc.boards.findIndex(board => board.canvas.id === id)
  if (id === doc.primary || index < 0) return doc
  const boards = doc.boards.slice()
  const [board] = boards.splice(index, 1)
  const selected = doc.selected === id ? boards[Math.max(0, index - 1)]!.canvas.id : doc.selected
  return { ...doc, boards, selected, deleted: [{ board: board!, index, time }, ...doc.deleted] }
}
export function restoreBoard(doc: Layout, id: string): Layout {
  const item = doc.deleted.find(entry => entry.board.canvas.id === id)
  if (!item) return doc
  const boards = doc.boards.slice()
  boards.splice(item.index, 0, item.board)
  return { ...doc, boards, selected: id, deleted: doc.deleted.filter(entry => entry !== item) }
}

/** Do not attach a tab before validating the entire stored document and its instance/workspace scope. */
export function parseLayout(snapshot: LayoutSnapshot): Layout {
  if (snapshot.layout === null) return initial()
  const invalid = () => new BackendError('oa:error.invalid')
  let doc: Layout
  try { doc = JSON.parse(snapshot.layout) } catch { throw invalid() }
  if (doc?.version !== 1 || !Array.isArray(doc.boards) || !Array.isArray(doc.deleted) || typeof doc.muted !== 'boolean') throw invalid()
  if (doc.defaults !== undefined && (!doc.defaults || !layoutOf(doc.defaults.bars) ||
      !['free', 'right', 'down', 'fixed'].includes(doc.defaults.mode))) throw invalid()
  const ids = new Set<string>()
  function unique(id: string) {
    if (ids.has(id)) throw invalid()
    ids.add(id)
  }
  function check(board: Board) {
    if (!isCanvas(board?.canvas) || (board.bars !== undefined && !layoutOf(board.bars)) || typeof board.hidden !== 'boolean') throw invalid()
    unique(board.canvas.id)
    for (const card of [...board.canvas.cards, ...board.canvas.closed]) {
      unique(card.id)
      for (const tab of card.tabs) {
        unique(tab.id)
        if (tab.target && (tab.target.instanceId !== snapshot.instanceId || tab.target.workspaceId !== snapshot.workspaceId)) {
          throw new BackendError('oa:error.forbidden')
        }
      }
    }
  }
  for (const board of doc.boards) check(board)
  if (!active(doc) || !doc.boards.some(board => board.canvas.id === doc.primary)) throw invalid()
  for (const item of doc.deleted) {
    if (!Number.isSafeInteger(item?.index) || item.index < 0 || !Number.isSafeInteger(item.time)) throw invalid()
    check(item.board)
  }
  return doc
}

/** One native agent can have several views, including views on other canvases. */
export function openTabs(doc: Layout) {
  return doc.boards.flatMap(({ canvas }) => canvas.cards.flatMap(card => card.tabs))
}

export function patchTabs(doc: Layout, ids: ReadonlySet<string>, patch: Partial<TabRecord>): Layout {
  let changed = false
  const boards = doc.boards.map((board) => {
    let edited = false
    const cards = board.canvas.cards.map((card) => {
      const tabs = card.tabs.map((tab) => {
        if (!ids.has(tab.id) || Object.entries(patch).every(([key, value]) => tab[key as keyof TabRecord] === value)) return tab
        edited = true
        return { ...tab, ...patch }
      })
      return edited ? { ...card, tabs } : card
    })
    if (!edited) return board
    changed = true
    return { ...board, canvas: { ...board.canvas, cards } }
  })
  return changed ? { ...doc, boards } : doc
}

type LayoutSink = Pick<Backend, typeof methods.saveLayout>

/** Coalesces edits while one write is in flight. A conflict never overwrites another window's work. */
export class LayoutWriter {
  private current: LayoutSnapshot
  private pending?: Layout
  private backend?: LayoutSink
  private attempt?: { layout: string; revision: number }
  private generation = 0
  private writing = false
  private blocked = false
  private report: (error: unknown) => void
  private timer?: ReturnType<typeof setTimeout>

  constructor(snapshot: LayoutSnapshot, backend: LayoutSink, report: (error: unknown) => void) {
    this.current = snapshot
    this.backend = backend
    this.report = report
  }

  get dirty() { return !!this.pending || this.writing }

  enqueue(doc: Layout) {
    this.pending = doc
    if (!this.timer && !this.blocked) this.timer = setTimeout(() => void this.flush(), 100)
  }

  suspend() {
    this.generation++
    this.writing = false
    this.backend = undefined
    clearTimeout(this.timer)
    this.timer = undefined
  }

  resume(backend: LayoutSink, fresh: LayoutSnapshot) {
    if (fresh.instanceId !== this.current.instanceId || fresh.workspaceId !== this.current.workspaceId) {
      throw new BackendError('oa:error.forbidden')
    }
    if (fresh.revision < this.current.revision ||
      (fresh.revision === this.current.revision && fresh.layout !== this.current.layout)) throw new BackendError('oa:error.conflict')
    if (fresh.revision !== this.current.revision && this.dirty) {
      const committed = this.attempt?.layout === fresh.layout && this.attempt.revision + 1 === fresh.revision
      if (this.pending && JSON.stringify(this.pending) === fresh.layout) this.pending = undefined
      else if (!committed) throw new BackendError('oa:error.conflict')
    }
    if (this.writing && backend === this.backend && this.current.revision === fresh.revision) return
    this.generation++
    this.writing = false
    this.attempt = undefined
    this.backend = backend
    this.current = fresh
    this.blocked = false
    void this.flush()
  }

  async flush() {
    clearTimeout(this.timer)
    this.timer = undefined
    if (this.writing || this.blocked) return
    const generation = this.generation
    this.writing = true
    try {
      while (this.pending && this.backend) {
        const doc = this.pending
        const backend = this.backend
        const layout = JSON.stringify(doc)
        if (layout !== this.current.layout) {
          this.attempt = { layout, revision: this.current.revision }
          const saved = await backend[methods.saveLayout]({ ...this.current, layout })
          if (generation !== this.generation) return
          if (saved.instanceId !== this.current.instanceId || saved.workspaceId !== this.current.workspaceId ||
              saved.layout !== layout || saved.revision !== this.current.revision + 1) throw new BackendError('oa:error.conflict')
          this.current = saved
          this.attempt = undefined
        }
        if (this.pending === doc) this.pending = undefined
      }
    } catch (error) {
      if (generation !== this.generation) return
      this.blocked = true
      this.report(error)
    } finally {
      if (generation === this.generation) this.writing = false
    }
  }
}
