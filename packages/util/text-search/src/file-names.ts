/**
 * How a file is found by its name. What was typed is split at its spaces, and every piece must be found: as a run of
 * characters in the name, as the pinyin first letters of Chinese in it, or, when loose, as an IDE finds a class by the
 * humps of its name, `fpm` for `FilePickerMenu` and `file-picker-menu`. A piece the name does not hold may be in the
 * folders on the way to it, as long as another is in the name.
 * @module @deepseek-ai/dsh-util-text-search/file-names
 */
import { chineseInitials, pinyinInitialsRange } from './pinyin.ts'

/** How far a match goes: `words` for runs of characters alone, `loose` for humps too. */
export type FileNameMatching = 'words' | 'loose'

/** Pieces of a name, `[start, end)` in UTF-16 units, from left to right and apart. */
export type FileNameRanges = readonly (readonly [number, number])[]

/** What one piece of the query came to. */
interface PieceMatch {
  readonly score: number
  /** Where it is in the name, `[start, end)`; empty for a piece found on the way to it. */
  readonly start: number
  readonly end: number
  /** Each character's place, for one whose characters are apart. */
  readonly positions?: readonly number[]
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

/**
 * Lower case with every character where it was; the few that grow keep their case.
 * @param text - a name or a path.
 * @returns what {@link FileNameQuery} compares.
 */
export function lowered(text: string): string {
  const lower = text.toLowerCase()
  if (lower.length === text.length) return lower
  return Array.from(text, (char) => {
    const small = char.toLowerCase()
    return small.length === char.length ? small : char
  }).join('')
}

/** What is no letter from `a` to `z` has a bit after theirs. */
const OTHER_ASCII_BIT = 1 << 26
const OTHER_BIT = 1 << 27
const [CODE_OF_A, CODE_OF_Z, LAST_ASCII_CODE] = [97, 122, 127]

function bitOf(code: number): number {
  if (code >= CODE_OF_A && code <= CODE_OF_Z) return 1 << (code - CODE_OF_A)
  return code <= LAST_ASCII_CODE ? OTHER_ASCII_BIT : OTHER_BIT
}

/** Chinese stands for itself here, however it is read. */
function lettersTyped(text: string): number {
  let letters = 0
  for (let at = 0; at < text.length; at += 1) letters |= bitOf(text.charCodeAt(at))
  return letters
}

/**
 * Which letters a name can be found by, those its Chinese is read with among them, for {@link FileNameQuery.mayFind} to
 * pass over most names without reading them.
 * @param lower - the name in {@link lowered} case.
 * @returns a set of bits.
 */
export function lettersOf(lower: string): number {
  let letters = lettersTyped(lower)
  if ((letters & OTHER_BIT) === 0) return letters
  for (const char of lower) for (const initial of chineseInitials(char)) letters |= bitOf(initial.charCodeAt(0))
  return letters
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

/** Whether the characters come in this order at all, which most names fail at once. */
function comeInOrder(lower: string, piece: string): boolean {
  let from = 0
  for (let index = 0; index < piece.length; index += 1) {
    const at = lower.indexOf(piece.charAt(index), from)
    if (at < 0) return false
    from = at + 1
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

function placesOf({ start, end, positions }: PieceMatch): readonly number[] {
  return positions ?? Array.from({ length: end - start }, (_, offset) => start + offset)
}

function joinedRanges(places: ReadonlySet<number>): FileNameRanges {
  const ranges: [number, number][] = []
  for (const at of [...places].sort((first, second) => first - second)) {
    const last = ranges.at(-1)
    if (last !== undefined && last[1] === at) last[1] = at + 1
    else ranges.push([at, at + 1])
  }
  return ranges
}

/** A query to put to many files. */
export class FileNameQuery {
  private readonly pieces: readonly string[]
  /** What a name must hold to hold each piece; nothing for one that reaches into the folders. */
  private readonly lettersNeeded: readonly number[]

  /**
   * @param text - what was typed.
   * @param matching - how far a match goes.
   */
  constructor(text: string, private readonly matching: FileNameMatching) {
    this.pieces = lowered(text).split(/\s+/u).filter(piece => piece !== '')
    this.lettersNeeded = this.pieces.map(piece => piece.includes('/') ? 0 : lettersTyped(piece))
  }

  /**
   * Whether a name can match at all, told without reading it.
   * @param letters - what {@link lettersOf} says of the name.
   * @returns false when it does not match, in whatever folder it is.
   */
  mayFind(letters: number): boolean {
    for (const needed of this.lettersNeeded) if ((letters & needed) === needed) return true
    return false
  }

  /**
   * Whether everything this query finds was found by another, so that it need only be put to those.
   * @param before - the other query.
   * @returns true when this one only goes on with the last piece of the other.
   */
  continues(before: FileNameQuery): boolean {
    const last = before.pieces.length - 1
    const [piece, piecePrevious] = [this.pieces[last], before.pieces[last]]
    if (piece === undefined || piecePrevious === undefined || this.pieces.length !== before.pieces.length) return false
    // A shorter piece is not looked for by its spelling, and one with a slash marks less of the name than before it.
    const isLookedForAlike = piecePrevious.length >= SHORTEST_SPELLING && !piece.includes('/')
    return isLookedForAlike && this.matching === before.matching && piece.startsWith(piecePrevious)
      && before.pieces.every((each, at) => at === last || each === this.pieces[at])
  }

  /**
   * Put the query to the files of one folder.
   * @param lowerFolder - the folder's path in {@link lowered} case, names joined by `/`; empty for the root.
   * @returns the query as it stands there.
   */
  inFolder(lowerFolder: string): FolderNameQuery {
    return new FolderNameQuery(this.pieces, this.matching, lowerFolder)
  }
}

/** A query put to the files of one folder. */
export class FolderNameQuery {
  /** The pieces the way to the folder holds, for those asked about so far. */
  private onTheWay: Map<string, boolean> | undefined
  private readonly lowerPrefix: string

  constructor(private readonly pieces: readonly string[], private readonly matching: FileNameMatching, lowerFolder: string) {
    this.lowerPrefix = lowerFolder === '' ? '' : `${lowerFolder}/`
  }

  /**
   * How well a file or folder matches.
   * @param name - its name.
   * @param lower - the name in {@link lowered} case, which whoever asks of the same names again keeps.
   * @returns higher for a better match, or undefined for none.
   */
  score(name: string, lower: string): number | undefined {
    let score = -(this.lowerPrefix.length + name.length)
    let isInName = false
    for (const piece of this.pieces) {
      const found = this.matchPiece(piece, name, lower)
      if (found === undefined) return undefined
      score += found.score
      isInName ||= found.end > found.start
    }
    return isInName ? score : undefined
  }

  /**
   * Where a name that matches does so.
   * @param name - a name {@link score} gave a score.
   * @param lower - the name in {@link lowered} case.
   * @returns `[start, end)` in UTF-16 units, from left to right and apart.
   */
  ranges(name: string, lower: string): FileNameRanges {
    const found = this.pieces.map(piece => this.matchPiece(piece, name, lower)).filter(match => match !== undefined)
    const [only] = found
    if (found.length === 1 && only?.positions === undefined) return only === undefined ? [] : [[only.start, only.end]]
    return joinedRanges(new Set(found.flatMap(placesOf)))
  }

  private matchPiece(piece: string, name: string, lower: string): PieceMatch | undefined {
    if (piece.includes('/')) return pathMatch(piece, this.lowerPrefix, lower)
    const at = lower.indexOf(piece)
    if (at >= 0) return { score: runScore(name, at), start: at, end: at + piece.length }
    if (piece.length >= SHORTEST_SPELLING) {
      const spelled = pinyinInitialsRange(name, piece)
      if (spelled !== undefined) return { score: SCORES.pinyin, ...spelled }
      const positions = this.matching === 'loose' ? humpPositions(name, lower, piece) : undefined
      const [start, last] = [positions?.[0], positions?.at(-1)]
      if (positions !== undefined && start !== undefined && last !== undefined) {
        return { score: SCORES.humps + humpBonus(name, positions) * HUMP.weight, start, end: last + 1, positions }
      }
    }
    return this.isOnTheWay(piece) ? ON_THE_WAY : undefined
  }

  private isOnTheWay(piece: string): boolean {
    // Nothing is found in a name on the strength of its folders alone.
    if (this.pieces.length === 1) return false
    const known = this.onTheWay?.get(piece)
    if (known !== undefined) return known
    const isThere = this.lowerPrefix.includes(piece)
    this.onTheWay ??= new Map()
    this.onTheWay.set(piece, isThere)
    return isThere
  }
}

const ON_THE_WAY: PieceMatch = { score: SCORES.folders, start: 0, end: 0 }

/** A piece of the way, `src/app`: it is found where the path holds it, and marks what of it is in the name. */
function pathMatch(piece: string, lowerPrefix: string, lowerName: string): PieceMatch | undefined {
  // The last one is the one that may reach into the name.
  const at = (lowerPrefix + lowerName).lastIndexOf(piece)
  if (at < 0) return undefined
  const [start, end] = [Math.max(0, at - lowerPrefix.length), Math.max(0, at + piece.length - lowerPrefix.length)]
  return { score: SCORES.path - at, start, end }
}
