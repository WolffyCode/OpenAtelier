/**
 * How a file is found by its name. What was typed is split at its spaces, and every piece must be found: as a run of
 * characters in the name, as the pinyin first letters of Chinese in it, or, when loose, as an IDE finds a class by the
 * humps of its name, `fpm` for `FilePickerMenu` and `file-picker-menu`. A piece the name does not hold may be in the
 * folders on the way to it, as long as another is in the name.
 * @module @deepseek-ai/dsh-util-text-search/file-names
 */
import { pinyinInitialsRange } from './pinyin.ts'

/** How far a match goes: `words` for runs of characters alone, `loose` for humps too. */
export type FileNameMatching = 'words' | 'loose'

/** One name found. */
export interface FileNameMatch {
  /** Higher for a better match. */
  readonly score: number
  /** Where the name matched, `[start, end)` in UTF-16 units, from left to right and apart. */
  readonly ranges: readonly (readonly [number, number])[]
}

/** What one piece of the query came to. */
interface PieceMatch {
  readonly score: number
  /** Positions in the name; none for a piece found on the way to it. */
  readonly positions: readonly number[]
}

const SEPARATORS = new Set(['/', '\\', '-', '_', '.', ' '])

/** What a piece found one way scores over any found the next. */
const SCORES = { start: 20_000, wordStart: 15_000, run: 12_000, pinyin: 11_000, humps: 10_000, path: 6_000, folders: 1_000 } as const
/** A hump match is worth this much for each character, for one that begins a word, and for one right after the last. */
const HUMP = { character: 1, wordStart: 8, next: 5, widestGap: 30, weight: 20 } as const
/** A name of many repeated letters is given up on after this many tries. */
const HUMP_TRIES = 2000
/** One letter runs along the pinyin of most Chinese names, and is a hump of most names. */
const SHORTEST_SPELLING = 2

/** Lower case with every character where it was; the few that grow keep their case. */
function lowered(text: string): string {
  const lower = text.toLowerCase()
  if (lower.length === text.length) return lower
  return Array.from(text, (char) => {
    const small = char.toLowerCase()
    return small.length === char.length ? small : char
  }).join('')
}

function isWordStart(text: string, at: number): boolean {
  if (at === 0) return true
  const previous = text.charAt(at - 1)
  if (SEPARATORS.has(previous)) return true
  const current = text.charAt(at)
  const isUpper = current !== current.toLowerCase()
  const isAfterLower = previous === previous.toLowerCase() && previous !== previous.toUpperCase()
  return isUpper && isAfterLower
}

/** A run is worth more at the start of the name, and at the start of a word in it. */
function runScore(name: string, at: number): number {
  if (at === 0) return SCORES.start
  return isWordStart(name, at) ? SCORES.wordStart : SCORES.run - at
}

function run(start: number, length: number): readonly number[] {
  return Array.from({ length }, (_, offset) => start + offset)
}

/** Whether the characters come in this order at all, which most names fail at once. */
function comeInOrder(lower: string, piece: string): boolean {
  let from = 0
  for (const char of piece) {
    const at = lower.indexOf(char, from)
    if (at < 0) return false
    from = at + char.length
  }
  return true
}

/** Each character right after the last one, or at the start of a word; the first at the start of one. */
function humpPositions(text: string, lower: string, piece: string): readonly number[] | undefined {
  if (!comeInOrder(lower, piece)) return undefined
  const positions: number[] = []
  let triesLeft = HUMP_TRIES
  const place = (index: number, from: number): boolean => {
    if (index === piece.length) return true
    triesLeft -= 1
    if (triesLeft < 0) return false
    const char = piece.charAt(index)
    if (index > 0 && lower.charAt(from) === char) {
      positions[index] = from
      if (place(index + 1, from + 1)) return true
    }
    for (let at = lower.indexOf(char, from); at >= 0; at = lower.indexOf(char, at + 1)) {
      const isTriedAlready = index > 0 && at === from
      if (isTriedAlready || !isWordStart(text, at)) continue
      positions[index] = at
      if (place(index + 1, at + 1)) return true
    }
    return false
  }
  return place(0, 0) ? positions.slice(0, piece.length) : undefined
}

function humpBonus(text: string, positions: readonly number[]): number {
  let bonus = 0
  for (const [index, at] of positions.entries()) {
    bonus += HUMP.character
    if (isWordStart(text, at)) bonus += HUMP.wordStart
    if (index > 0 && positions[index - 1] === at - 1) bonus += HUMP.next
  }
  const width = (positions.at(-1) ?? 0) - (positions[0] ?? 0) + 1
  return bonus - Math.min(HUMP.widestGap, width - positions.length)
}

function rangesOf(positions: ReadonlySet<number>): readonly (readonly [number, number])[] {
  const ranges: [number, number][] = []
  for (const at of [...positions].sort((first, second) => first - second)) {
    const last = ranges.at(-1)
    if (last !== undefined && last[1] === at) last[1] = at + 1
    else ranges.push([at, at + 1])
  }
  return ranges
}

/** A query to put to many files. */
export class FileNameQuery {
  private readonly pieces: readonly string[]

  /**
   * @param text - what was typed.
   * @param matching - how far a match goes.
   */
  constructor(text: string, private readonly matching: FileNameMatching) {
    this.pieces = lowered(text).split(/\s+/u).filter(piece => piece !== '')
  }

  /**
   * Put the query to one file or folder.
   * @param path - where it is, names joined by `/`; its own name is the last.
   * @returns how well it matches, or undefined when it does not.
   */
  match(path: string): FileNameMatch | undefined {
    const name = path.slice(path.lastIndexOf('/') + 1)
    const lowerPath = lowered(path)
    const lowerName = lowerPath.slice(lowerPath.length - name.length)
    const positions = new Set<number>()
    let score = -path.length
    for (const piece of this.pieces) {
      const found = this.matchPiece(piece, name, lowerName, lowerPath)
      if (found === undefined) return undefined
      score += found.score
      for (const at of found.positions) positions.add(at)
    }
    return positions.size === 0 ? undefined : { score, ranges: rangesOf(positions) }
  }

  private matchPiece(piece: string, name: string, lowerName: string, lowerPath: string): PieceMatch | undefined {
    if (piece.includes('/')) return pathMatch(piece, name, lowerPath)
    const at = lowerName.indexOf(piece)
    if (at >= 0) {
      return { score: runScore(name, at), positions: run(at, piece.length) }
    }
    if (piece.length >= SHORTEST_SPELLING) {
      const spelled = pinyinInitialsRange(name, piece)
      if (spelled !== undefined) return { score: SCORES.pinyin, positions: run(spelled.start, spelled.end - spelled.start) }
      const humps = this.matching === 'loose' ? humpPositions(name, lowerName, piece) : undefined
      if (humps !== undefined) return { score: SCORES.humps + humpBonus(name, humps) * HUMP.weight, positions: humps }
    }
    return lowerPath.includes(piece) ? { score: SCORES.folders, positions: [] } : undefined
  }
}

/** A piece of the way, `src/app`: it is found where the path holds it, and marks what of it is in the name. */
function pathMatch(piece: string, name: string, lowerPath: string): PieceMatch | undefined {
  // The last one is the one that may reach into the name.
  const at = lowerPath.lastIndexOf(piece)
  if (at < 0) return undefined
  const before = lowerPath.length - name.length
  return { score: SCORES.path - at, positions: run(at, piece.length).map(each => each - before).filter(each => each >= 0) }
}
