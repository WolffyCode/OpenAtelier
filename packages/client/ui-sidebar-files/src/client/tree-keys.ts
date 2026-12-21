/**
 * What a key does in the tree: where the keyboard goes, what is selected, and what is asked of the caller. The caller
 * of {@link treeKeyAction} carries the action out.
 */
import { lastRowUpTo, type EntryRow, type TreeRow } from './tree-rows.ts'
import { pinyinInitialsRange } from '@deepseek-ai/dsh-util-text-search/pinyin'
import { pickAll, pickFocusOnly, pickOnly, pickThrough, type TreeSelection } from './tree-selection.ts'

/** How a file is opened: with the keyboard going to it, or staying in the tree, or beside what is open. */
export type TreeOpening = 'open' | 'keep' | 'beside'

/** One key's effect. */
export type TreeKeyAction =
  /** The selection changes; the keyboard goes to its focus. */
  | { readonly type: 'select'; readonly selection: TreeSelection }
  | { readonly type: 'toggle'; readonly row: EntryRow }
  | { readonly type: 'open'; readonly rows: readonly EntryRow[]; readonly how: TreeOpening }
  | { readonly type: 'rename'; readonly row: EntryRow }
  | { readonly type: 'collapse-all' }

/** The parts of a keyboard event the tree reads. */
export type TreeKeyEvent = Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'>

/** The tree at the moment of the key. */
export interface TreeKeyContext {
  readonly rows: readonly TreeRow[]
  readonly selection: TreeSelection
  /** How many rows are in sight, for the page keys. */
  readonly pageRows: number
  /** Whether Command does what Control does elsewhere. */
  readonly isApple: boolean
  /** Whether Enter gives an entry another name, as in the Finder; it presses the row otherwise. */
  readonly canRename: boolean
}

/**
 * The nearest row of an entry.
 * @param rows - the tree's rows.
 * @param from - where to look first.
 * @param step - which way to go on.
 * @returns the row; undefined past the last.
 */
export function nextEntry(rows: readonly TreeRow[], from: number, step: 1 | -1): EntryRow | undefined {
  for (let at = from; at >= 0 && at < rows.length; at += step) {
    const row = rows[at]
    if (row?.type === 'entry') return row
  }
  return undefined
}

function movedTo(row: EntryRow | undefined, event: TreeKeyEvent, { selection, rows }: TreeKeyContext): TreeKeyAction | undefined {
  if (row === undefined) return undefined
  return { type: 'select', selection: event.shiftKey ? pickThrough(selection, row.key, rows) : pickOnly(row.key) }
}

/** The row a movement key goes to; undefined for another key, and where there is nowhere to go. */
function movementTarget(event: TreeKeyEvent, at: number, { rows, pageRows }: TreeKeyContext): EntryRow | undefined {
  switch (event.key) {
    case 'ArrowDown': return nextEntry(rows, at + 1, 1)
    case 'ArrowUp': return nextEntry(rows, at - 1, -1)
    case 'Home': return nextEntry(rows, 0, 1)
    case 'End': return nextEntry(rows, rows.length - 1, -1)
    case 'PageDown': return nextEntry(rows, Math.min(rows.length - 1, at + pageRows), -1)
    case 'PageUp': return nextEntry(rows, Math.max(0, at - pageRows), 1)
    default: return undefined
  }
}

/** The directory a row is in. */
function parentRow(rows: readonly TreeRow[], at: number): EntryRow | undefined {
  const depth = rows[at]?.depth ?? 0
  const above = rows[lastRowUpTo(rows, at, depth - 1)]
  return above?.type === 'entry' ? above : undefined
}

function right(row: EntryRow, at: number, event: TreeKeyEvent, context: TreeKeyContext): TreeKeyAction | undefined {
  if (!row.isExpandable) return undefined
  if (!row.isExpanded) return { type: 'toggle', row }
  const first = context.rows[at + 1]
  return first?.type === 'entry' && first.depth > row.depth ? movedTo(first, event, context) : undefined
}

function left(row: EntryRow, at: number, event: TreeKeyEvent, context: TreeKeyContext): TreeKeyAction | undefined {
  return row.isExpanded ? { type: 'toggle', row } : movedTo(parentRow(context.rows, at), event, context)
}

/** The files a key opens: the selected ones when the keyboard is on one of them. */
function filesToOpen(row: EntryRow, { rows, selection }: TreeKeyContext): readonly EntryRow[] {
  const picked = new Set(selection.picked.includes(row.key) ? selection.picked : [row.key])
  return rows.filter(each => each.type === 'entry' && each.kind === 'file' && picked.has(each.key)) as EntryRow[]
}

function withCommand(event: TreeKeyEvent, row: EntryRow | undefined, context: TreeKeyContext): TreeKeyAction | undefined {
  if (event.altKey || event.shiftKey) return undefined
  switch (event.key) {
    case 'a': return { type: 'select', selection: pickAll(context.selection, context.rows) }
    case 'ArrowLeft': return { type: 'collapse-all' }
    case 'ArrowDown': return row?.kind === 'file' ? { type: 'open', rows: filesToOpen(row, context), how: 'open' } : undefined
    default: return undefined
  }
}

/**
 * What a key does.
 * @param event - the key and its modifiers.
 * @param context - the tree.
 * @returns the action; undefined for a key the tree leaves alone.
 */
export function treeKeyAction(event: TreeKeyEvent, context: TreeKeyContext): TreeKeyAction | undefined {
  const { rows, selection, isApple } = context
  const at = rows.findIndex(row => row.key === selection.focus)
  const focused = rows[at]
  const row = focused?.type === 'entry' ? focused : undefined
  const hasCommand = isApple ? event.metaKey : event.ctrlKey
  if (hasCommand) return withCommand(event, row, context)
  if (event.metaKey || event.ctrlKey || event.altKey) return undefined
  const target = movementTarget(event, at, context)
  if (target !== undefined) return target.key === selection.focus && !event.shiftKey ? undefined : movedTo(target, event, context)
  if (event.key === 'Escape') {
    const only = pickFocusOnly(selection)
    return only === selection ? undefined : { type: 'select', selection: only }
  }
  if (row === undefined) return undefined
  switch (event.key) {
    case 'ArrowRight': return right(row, at, event, context)
    case 'ArrowLeft': return left(row, at, event, context)
    case ' ': return row.kind === 'directory' ? { type: 'toggle', row } : { type: 'open', rows: filesToOpen(row, context), how: 'keep' }
    case 'Enter':
      if (event.shiftKey) return row.kind === 'file' ? { type: 'open', rows: filesToOpen(row, context), how: 'beside' } : undefined
      return context.canRename ? { type: 'rename', row } : undefined
    default: return undefined
  }
}

/** How long after a letter the next one still adds to it. */
export const TYPING_ENDS_MS = 1200

/**
 * Where the letters typed on the tree are in a name.
 * @param name - the name.
 * @param text - the letters, in lower case.
 * @returns the piece of the name, by its characters or the pinyin first letters of Chinese; undefined when they are not in it.
 */
export function typedRange(name: string, text: string): readonly [number, number] | undefined {
  const at = name.toLowerCase().indexOf(text)
  if (at >= 0) return [at, at + text.length]
  const spelled = pinyinInitialsRange(name, text)
  return spelled === undefined ? undefined : [spelled.start, spelled.end]
}

/** What the letters typed so far came to. */
export interface TypedFound {
  /** The letters, in lower case. */
  readonly text: string
  /** The row they lead to; undefined when no name has them. */
  readonly row: EntryRow | undefined
  /** How many names have them. */
  readonly count: number
}

/** Finds a row by the letters typed on the tree. */
export class TypedName {
  private text = ''
  private lastAt = Number.NEGATIVE_INFINITY

  /**
   * Whether letters are being typed, so that a space is one of them.
   * @param now - the time.
   * @returns true while the next letter adds to them.
   */
  isTyping(now: number): boolean {
    return this.text !== '' && now - this.lastAt < TYPING_ENDS_MS
  }

  /**
   * Take a letter and find the row it leads to.
   * @param letter - what was typed.
   * @param now - the time.
   * @param rows - the tree's rows.
   * @param focus - the row the keyboard is on.
   * @returns the first row from the focus on whose name begins with the letters, going round at the end, or else the first
   *   whose name has them.
   */
  type(letter: string, now: number, rows: readonly TreeRow[], focus: string | undefined): TypedFound {
    const isNew = !this.isTyping(now)
    this.text = isNew ? letter.toLowerCase() : this.text + letter.toLowerCase()
    this.lastAt = now
    const at = rows.findIndex(row => row.key === focus)
    // A first letter goes on to the next row; more letters may still mean the row the first one led to.
    const from = isNew ? at + 1 : Math.max(at, 0)
    let beginsWith: EntryRow | undefined
    let has: EntryRow | undefined
    let count = 0
    for (let step = 0; step < rows.length; step += 1) {
      const row = rows[(from + step) % rows.length]
      const range = row?.type === 'entry' ? typedRange(row.entry.name, this.text) : undefined
      if (row?.type !== 'entry' || range === undefined) continue
      count += 1
      has ??= row
      if (range[0] === 0) beginsWith ??= row
    }
    return { text: this.text, row: beginsWith ?? has, count }
  }
}
