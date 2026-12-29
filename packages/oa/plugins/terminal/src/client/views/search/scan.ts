import type { IBufferCell, IBufferLine, Terminal } from '@xterm/xterm'

export interface Match { row: number; col: number; size: number }

const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' })

function searchable(text: string, sensitive: boolean) {
  return (sensitive ? text : text.toLowerCase()).normalize('NFD')
}

// Search offsets are UTF-16 indices. The two ends of a hit may each fall inside a different grapheme.
class LogicalLine {
  text = ''
  readonly starts: number[] = []
  readonly ends: number[] = []

  append(line: IBufferLine, next: IBufferLine | undefined, position: number, cell: IBufferCell) {
    const wrapped = next?.isWrapped
    const text = line.translateToString(!wrapped)
    const spare = wrapped && !line.getCell(line.length - 1, cell)!.getCode() && cell.getWidth() === 1 && next.getCell(0)!.getWidth() === 2
    const part = spare ? text.slice(0, -1) : text
    this.text += part
    for (let col = 0, index = 0; index < part.length && col < line.length; col++) {
      line.getCell(col, cell)
      const width = cell.getWidth()
      if (!width) continue
      const length = cell.getChars().length || 1
      for (let i = 0; i < length; i++) {
        this.starts.push(position + col)
        this.ends.push(position + col + width)
      }
      index += length
    }
  }

  fold(sensitive: boolean) {
    const folded = new LogicalLine()
    for (const { segment, index } of graphemes.segment(this.text)) {
      const text = searchable(segment, sensitive)
      folded.text += text
      for (let i = 0; i < text.length; i++) {
        folded.starts.push(this.starts[index]!)
        folded.ends.push(this.ends[index + segment.length - 1]!)
      }
    }
    return folded
  }
}

function collect(matches: Match[], cols: number, needle: string, text: string, offset: number, line?: LogicalLine) {
  let lastEnd = -1
  for (let i = text.indexOf(needle); i !== -1; i = text.indexOf(needle, i + needle.length)) {
    const start = line ? line.starts[i]! : offset + i
    if (start < lastEnd) continue
    const end = line ? line.ends[i + needle.length - 1]! : start + needle.length
    matches.push({ row: Math.floor(start / cols), col: start % cols, size: end - start })
    lastEnd = end
  }
}

/** @param terminal - Active xterm grid. @param term - Literal search text. @returns Matches in buffer order. */
export function findAll(terminal: Terminal, term: string) {
  const matches: Match[] = []
  if (!term) return matches
  const sensitive = term !== term.toLowerCase()
  const needle = searchable(term, sensitive)
  const { cols } = terminal
  const buffer = terminal.buffer.active
  const cell = buffer.getNullCell()
  let logical: LogicalLine | undefined
  for (let row = 0; row < buffer.length; row++) {
    const line = buffer.getLine(row)!
    const next = buffer.getLine(row + 1)
    if (!logical && !next?.isWrapped) {
      const text = line.translateToString(true)
      // ASCII indices already are columns. Dense logs need no per-character allocation.
      if (!/[^\x00-\x7f]/.test(text)) {
        collect(matches, cols, needle, sensitive ? text : text.toLowerCase(), row * cols)
        continue
      }
    }
    logical ??= new LogicalLine()
    logical.append(line, next, row * cols, cell)
    if (next?.isWrapped) continue
    const folded = logical.fold(sensitive)
    collect(matches, cols, needle, folded.text, 0, folded)
    logical = undefined
  }
  return matches
}
