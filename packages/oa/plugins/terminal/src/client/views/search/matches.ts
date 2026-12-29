import { SearchAddon } from '@xterm/addon-search'
import type { IMarker, Terminal } from '@xterm/xterm'
import { matchColors } from '../colors.ts'

interface Match { row: number; col: number; size: number }

// The public search operation selects, scrolls and caps highlighted results. Use 0.16's engine for
// wrapped/wide-cell positions, keeping navigation and visible decorations independent of the count.
function findAll(terminal: Terminal, term: string) {
  const matches: Match[] = []
  if (!term) return matches
  const search = new SearchAddon()
  search.activate(terminal)
  try {
    const { _engine } = search as SearchAddon & { _engine: { find(term: string, row: number, col: number): Match | undefined } }
    let row = 0
    let col = 0
    while (row < terminal.buffer.active.length) {
      const match = _engine.find(term, row, col)
      if (!match) break
      matches.push(match)
      const end = match.col + match.size
      row = match.row + Math.floor(end / terminal.cols)
      col = end % terminal.cols
    }
    return matches
  } finally {
    search.dispose()
  }
}

function markerAt(terminal: Terminal, row: number) {
  const buffer = terminal.buffer.active
  return terminal.registerMarker(row - buffer.baseY - buffer.cursorY)
}

/** A marker follows the chosen line as old history is trimmed. Only visible matches need decoration nodes. */
export class Matches {
  private readonly terminal: Terminal
  private items: Match[] = []
  private index = 0
  private anchor?: IMarker
  private readonly highlights: IMarker[] = []

  constructor(terminal: Terminal) {
    this.terminal = terminal
  }

  get label() {
    if (!this.items.length) return '共 0 处'
    return `第 ${this.index + 1} 处，共 ${this.items.length} 处`
  }

  update(term: string, live: boolean) {
    const column = this.items[this.index]?.col
    this.items = findAll(this.terminal, term)
    const same = live ? this.items.findIndex(m => m.row === this.anchor?.line && m.col === column) : -1
    this.index = same < 0 ? 0 : same
    this.select(!live)
  }

  move(direction: number) {
    if (!this.items.length) return
    this.index = (this.index + direction + this.items.length) % this.items.length
    this.select(true)
  }

  private select(reveal: boolean) {
    const terminal = this.terminal
    this.anchor?.dispose()
    const match = this.items[this.index]
    if (!match) {
      terminal.clearSelection()
      this.clearHighlights()
      return
    }
    this.anchor = markerAt(terminal, match.row)
    terminal.select(match.col, match.row, match.size)
    const top = terminal.buffer.active.viewportY
    if (reveal && (match.row < top || match.row >= top + terminal.rows)) {
      terminal.scrollToLine(match.row - Math.floor(terminal.rows / 2))
    }
    this.paint()
  }

  paint() {
    this.clearHighlights()
    const { terminal } = this
    const top = terminal.buffer.active.viewportY
    for (const match of this.items) {
      let { row, col, size } = match
      if (row >= top + terminal.rows) break
      if (row * terminal.cols + col + size <= top * terminal.cols) continue
      const active = match === this.items[this.index]
      while (size > 0 && row < top + terminal.rows) {
        const width = Math.min(terminal.cols - col, size)
        if (row >= top) {
          const marker = markerAt(terminal, row)
          this.highlights.push(marker)
          terminal.registerDecoration({ marker, x: col, width, layer: active ? 'top' : 'bottom',
            backgroundColor: active ? matchColors.active : matchColors.background, foregroundColor: matchColors.foreground })
        }
        size -= width
        row++
        col = 0
      }
    }
  }

  private clearHighlights() {
    for (const marker of this.highlights) marker.dispose()
    this.highlights.length = 0
  }

  dispose() {
    this.clearHighlights()
    this.anchor?.dispose()
    this.terminal.clearSelection()
    this.items = []
  }
}
