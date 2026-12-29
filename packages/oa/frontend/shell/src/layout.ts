import { BackendError, fitsLayout, methods, validLayoutTabs, type Backend, type LayoutSnapshot } from '@openatelier/contracts-backend'
import { createCanvas, validCanvasAppearance, type CanvasRecord, type TabRecord } from '@openatelier/frontend-canvas'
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

/** Do not attach a tab before validating the entire stored document. */
export function parseLayout(snapshot: LayoutSnapshot): Layout {
  if (snapshot.layout === null) return initial()
  let doc: Layout
  try { doc = JSON.parse(snapshot.layout) } catch { throw new BackendError('oa:error.invalid') }
  return validateLayout(doc)
}

export function validateLayout(doc: Layout): Layout {
  const invalid = () => new BackendError('oa:error.invalid')
  if (!validLayoutTabs(doc)) throw invalid()
  if (doc.defaults !== undefined && (!doc.defaults || !layoutOf(doc.defaults.bars) ||
      !['free', 'right', 'down', 'fixed'].includes(doc.defaults.mode))) throw invalid()
  function check({ canvas, bars }: Board) {
    if (!validCanvasAppearance(canvas) || (bars !== undefined && !layoutOf(bars))) throw invalid()
  }
  for (const board of doc.boards) check(board)
  for (const item of doc.deleted) check(item.board)
  return doc
}

/** The size limit covers all boards and undo records, including the extra escaping on the wire. */
export function layoutOverflow(doc: Layout) {
  if (fitsLayout(JSON.stringify(doc))) return
  return new BackendError('oa:error.overflow', '画布内容超过存档大小上限，未应用这次更改。')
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
  private writing?: Promise<void>
  private blocked = false
  private report: (error: unknown) => void
  private timer?: ReturnType<typeof setTimeout>

  constructor(snapshot: LayoutSnapshot, backend: LayoutSink, report: (error: unknown) => void) {
    this.current = snapshot
    this.backend = backend
    this.report = report
  }

  get dirty() { return !!this.pending || !!this.writing }

  enqueue(doc: Layout) {
    this.pending = doc
    if (!this.timer && !this.blocked) this.timer = setTimeout(() => void this.flush(), 100)
  }

  suspend() {
    this.generation++
    this.writing = undefined
    this.backend = undefined
    clearTimeout(this.timer)
    this.timer = undefined
  }

  resume(backend: LayoutSink, fresh: LayoutSnapshot) {
    if (fresh.revision < this.current.revision ||
      (fresh.revision === this.current.revision && fresh.layout !== this.current.layout)) throw new BackendError('oa:error.conflict')
    if (fresh.revision !== this.current.revision && this.dirty) {
      const committed = this.attempt?.layout === fresh.layout && this.attempt.revision + 1 === fresh.revision
      if (this.pending && JSON.stringify(this.pending) === fresh.layout) this.pending = undefined
      else if (!committed) throw new BackendError('oa:error.conflict')
    }
    if (this.writing && backend === this.backend && this.current.revision === fresh.revision) return
    this.generation++
    this.writing = undefined
    this.attempt = undefined
    this.backend = backend
    this.current = fresh
    this.blocked = false
    void this.flush()
  }

  /** Automatic saves report a failure once and wait for a reconnect or an explicit retry. */
  async flush() {
    clearTimeout(this.timer)
    this.timer = undefined
    if (this.writing || this.blocked || !this.backend) return
    const { generation } = this
    try { await this.save() } catch (error) {
      // The page already reports a lost connection.
      if (generation === this.generation) this.report(error)
    }
  }

  /** For quitting, which must wait for outstanding writes and learn whether they failed. */
  save(): Promise<void> {
    if (this.writing) return this.writing
    clearTimeout(this.timer)
    this.timer = undefined
    if (!this.pending) return Promise.resolve()
    if (!this.backend) return Promise.reject(new BackendError('oa:error.offline'))
    this.blocked = false
    const generation = this.generation
    this.writing = this.write(generation).finally(() => {
      if (generation === this.generation) this.writing = undefined
    })
    return this.writing
  }

  private async write(generation: number) {
    try {
      while (this.pending && this.backend) {
        const doc = this.pending
        const backend = this.backend
        const layout = JSON.stringify(doc)
        if (layout !== this.current.layout) {
          const request = { revision: this.current.revision, layout }
          // Validate exactly the bytes another window will read, before replacing the last good revision.
          parseLayout(request)
          this.attempt = request
          const saved = await backend[methods.saveLayout](request)
          if (generation !== this.generation) throw new BackendError('oa:error.offline')
          if (saved.layout !== layout || saved.revision !== this.current.revision + 1) throw new BackendError('oa:error.conflict')
          this.current = saved
          this.attempt = undefined
        }
        if (this.pending === doc) this.pending = undefined
      }
    } catch (error) {
      if (generation !== this.generation) throw new BackendError('oa:error.offline')
      this.blocked = true
      throw error
    }
  }
}
