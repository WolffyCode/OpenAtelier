import { createCanvas, type CanvasRecord, type TabRecord } from '@openatelier/frontend-canvas'
import { PROJECT_COLOR_NAMES } from '@openatelier/frontend-ui-base'
import { DEFAULT_BAR_LAYOUT, type BarLayout } from './bar-layout.ts'
import { equal } from './equal.ts'

export type Board = { canvas: CanvasRecord; bars?: BarLayout; hidden: boolean }
export type Design = { mode: CanvasRecord['mode']; bars: BarLayout }
export const factory: Design = { mode: 'free', bars: DEFAULT_BAR_LAYOUT }
export function defaultsOf({ defaultMode, defaultBars }: Pick<Layout, 'defaultMode' | 'defaultBars'>): Design {
  return { mode: defaultMode ?? factory.mode, bars: defaultBars ?? factory.bars }
}
export type Deleted = { board: Board; index: number; time: number }
/** What the shell draws: the shared records joined with this window's own view. Neither is stored in this form. */
export type Layout = {
  /** The host whose records these are. */
  hostId: string
  selected: string
  primary: string
  /** What new canvases and those without their own bars take. Absent while it is the one built in. */
  defaultMode?: Design['mode'] | undefined
  defaultBars?: BarLayout | undefined
  boards: Board[]
  deleted: Deleted[]
}
export function freshBoard(boards: Board[], name?: string, color?: string): Board {
  const used = new Set(boards.map(item => item.canvas.name))
  let index = 1
  while (used.has('画布 ' + index)) index++
  const next = PROJECT_COLOR_NAMES.find(hue => !boards.some(item => item.canvas.color === hue))
  const canvas = createCanvas(name ?? '画布 ' + index, color ?? next ?? 'purple')
  return { canvas, hidden: false }
}
/** Closed cards and deleted canvases do not hold any open tab. */
export function openTabs(doc: Layout): TabRecord[] {
  return doc.boards.flatMap(({ canvas }) => canvas.cards.flatMap(card => card.tabs))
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

export function patchTabs(doc: Layout, ids: ReadonlySet<string>, patch: Partial<TabRecord>): Layout {
  let changed = false
  const boards = doc.boards.map((board) => {
    let edited = false
    const cards = board.canvas.cards.map((card) => {
      const tabs = card.tabs.map((tab) => {
        if (!ids.has(tab.id) || Object.entries(patch).every(([key, value]) => equal(tab[key as keyof TabRecord], value))) return tab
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
