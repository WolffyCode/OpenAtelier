import type { IMarker, Terminal } from '@xterm/xterm'
import { matchColors } from '../colors.ts'
import { findAll, type Match } from './scan.ts'

function markerAt(terminal: Terminal, row: number) {
  const buffer = terminal.buffer.active
  return terminal.registerMarker(row - buffer.baseY - buffer.cursorY)
}

/** A marker follows the chosen line as old history is trimmed. Only visible matches need decoration nodes. */
export class Matches {
  private readonly terminal: Terminal
  private items: Match[] = []
  private index = -1
  private anchor?: IMarker
  private tail?: { marker: IMarker; row: number }
  private readonly highlights: IMarker[] = []

  constructor(terminal: Terminal) {
    this.terminal = terminal
  }

  get label() {
    const number = this.index < 0 ? '' : `第 ${this.items.length - this.index} 处，`
    return number + `共 ${this.items.length} 处`
  }

  update(term: string, reason: 'start' | 'edit' | 'output') {
    const row = this.anchor?.line
    const col = this.items[this.index]?.col
    this.tail?.marker.dispose()
    const last = this.terminal.buffer.active.length - 1
    this.tail = term ? { marker: markerAt(this.terminal, last), row: last } : undefined
    this.items = findAll(this.terminal, term)
    this.index = this.items.length - 1
    if (reason === 'output') {
      this.index = this.items.findIndex(m => m.row === row && m.col === col)
      if (this.index < 0) this.releaseAnchor()
      this.paint()
      return
    }
    if (reason === 'edit' && row !== undefined && col !== undefined) {
      const previous = this.items.findLastIndex(m => m.row < row || (m.row === row && m.col <= col))
      if (previous >= 0) this.index = previous
    }
    this.select()
  }

  move(direction: number) {
    const count = this.items.length
    if (!count) return
    if (this.index < 0) this.index = direction < 0 ? count - 1 : 0
    else this.index = (this.index + direction + count) % count
    this.select()
  }

  private releaseAnchor() {
    this.anchor?.dispose()
    this.anchor = undefined
  }

  private select() {
    const terminal = this.terminal
    this.releaseAnchor()
    const match = this.items[this.index]
    if (!match) {
      terminal.clearSelection()
      this.clearHighlights()
      return
    }
    this.anchor = markerAt(terminal, match.row)
    terminal.select(match.col, match.row, match.size)
    const top = terminal.buffer.active.viewportY
    const last = match.row + Math.floor((match.col + match.size - 1) / terminal.cols)
    if (match.row < top || last >= top + terminal.rows) {
      terminal.scrollToLine(Math.floor((match.row + last - terminal.rows) / 2))
    }
    this.paint()
  }

  paint() {
    this.clearHighlights()
    const { terminal, tail } = this
    if (!tail || tail.marker.isDisposed) return
    // A full scrollback trims from the front between scans. Positions move with the last line of that scan.
    const shift = tail.marker.line - tail.row
    const top = terminal.buffer.active.viewportY
    for (const match of this.items) {
      let row = match.row + shift
      let { col, size } = match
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
    this.releaseAnchor()
    this.tail?.marker.dispose()
    this.tail = undefined
    this.index = -1
    this.terminal.clearSelection()
    this.items = []
  }
}
