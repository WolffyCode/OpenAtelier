/**
 * A controlled file tree Component Factory. The caller owns the data, which directories are expanded, each directory's
 * listing state, what is selected, and what a click does; the tree puts every drawn level in order and draws it as one
 * flat list. Inside an element with `data-files-body`, which scrolls it, only the rows in sight are drawn, however many
 * there are. A row is drawn again only when something about that row changes. Given a query to highlight, it marks each
 * occurrence of the query inside a name.
 */
import { memo, useCallback, useEffect, useId, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { FocusEvent, KeyboardEvent, MouseEvent, ReactNode, RefObject } from 'react'
import { createPortal } from 'react-dom'
import clsx from 'clsx'
import { defaultRangeExtractor, useVirtualizer, type Range } from '@tanstack/react-virtual'
import type { WorkspaceDirectoryOrder } from '@deepseek-ai/dsh-api-workspace-files/types'
import type { FactoryComponentPropsOf } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ContextMenuTriggerProps } from '@deepseek-ai/dsh-client-ui-context-menu/client'
import type {} from './locales.ts'
import type { NameRanges } from './search-tree.ts'
import { nextEntry, treeKeyAction, typedRange, TYPING_ENDS_MS, TypedName, type TreeKeyAction, type TreeOpening, type TypedFound } from './tree-keys.ts'
import {
  Entry, joinLineColors, Naming, Note, StuckRow, type DropPart, type Highlighted, type RowActions, type RowDecoration,
} from './tree-row-view.tsx'
import {
  lastRowUpTo, levelsOf, TreeRowBuilder, withNaming,
  type EntryRow, type NestFiles, type TreeLevel, type TreeNaming, type TreeRow, type TreeVersions,
} from './tree-rows.ts'
import { commandRows, NO_SELECTION, pickAlso, pickOnly, pickThrough, rowAfter, type TreeSelection } from './tree-selection.ts'
import css from './FileTree.module.css'

/** What a row is: a directory toggles, a file opens, and anything else is listed without either. */
export type TreeEntryKind = 'file' | 'directory' | 'other'

/** The standard facts the tree reads about an entry; every field is optional. */
export interface TreeEntryMeta {
  /** What the entry is. Without it, an entry with other entries below its path is a directory, and any other is a file. */
  readonly kind?: TreeEntryKind
  /** The row is drawn subdued; the entry and those below it are still listed. */
  readonly hidden?: boolean
  /** Size in bytes; absent means unknown. The tree does not draw it. */
  readonly size?: number
  /** When it last changed, in milliseconds since the epoch; only read when ordering by it. */
  readonly modifiedMs?: number
  /** Present for a symbolic link; the row marks it, and a loop does not open. */
  readonly link?: { readonly target: string; readonly isLoop?: true }
  /** The row marks that the entry may not be changed. */
  readonly isReadOnly?: true
  /** For a directory whose only entry is a directory: that one's name, its only one's, and so on, before they are listed. */
  readonly onlyDirectories?: readonly string[]
}

/**
 * One tree entry. `path` identifies it and places it: its parent is the part
 * before the last `/`, or the tree's root when it has no `/`. `name` is what
 * the row shows and need not be the end of `path`.
 */
export interface TreeEntry {
  /** The entry's key; only `/` separates levels. */
  readonly path: string
  /** The name drawn on the row. */
  readonly name: string
  /** The standard facts the tree reads. */
  readonly meta?: TreeEntryMeta
}

/** What the caller knows about one directory's listing besides its entries; every field is optional. */
export interface TreeDirectoryState {
  /**
   * The listing is not known yet. `slow`: the directory shows a loading line instead of its entries; `soon`: it shows
   * nothing, as the entries are about to come.
   */
  readonly loading?: 'soon' | 'slow'
  /** Why the directory could not be listed, already localized; the entries known so far still show. */
  readonly failure?: string
  /** The rest of the listing is still coming. */
  readonly isPartial?: true
  /**
   * The caller left entries out, which changes what the directory says while
   * none is drawn: `hidden` says that its hidden entries are not shown, and
   * `unmatched`, for entries that are a selection such as search matches, says
   * nothing instead of that it is empty.
   */
  readonly omitted?: 'hidden' | 'unmatched'
}

/** A row to bring into sight. */
export interface TreeReveal {
  readonly key: string
  /** Whether the keyboard goes to it. */
  readonly takesKeyboard: boolean
}

/** An entry a command is for. */
export interface CommandEntry extends TreeEntry {
  /** The files listed under it while they are put away: they have no row to be meant by, and the command may be for them too. */
  readonly putAway?: readonly TreeEntry[] | undefined
}

/**
 * The tree as those outside of it ask it while it is drawn. Its rows alone say what a command is for and where the
 * keyboard goes next, so that no command is for something out of sight.
 */
export interface TreeHandle {
  /** Select the next or the row before, and bring it into sight; the keyboard stays where it is. @param step - which way. */
  readonly move: (step: 1 | -1) => void
  /**
   * What a command is for: the selected rows, or the one it was given on when that is not among them, which is then selected.
   * @param key - the key of the row it was given on; the selection without it.
   * @returns the entries from the top, without those in a directory that is among them.
   */
  readonly commandEntries: (key?: string) => readonly CommandEntry[]
  /** @returns the entry of the row the keyboard is on, or was last. */
  readonly focused: () => TreeEntry | undefined
  /**
   * Where the keyboard goes once entries are gone. Asked while they still have their rows.
   * @param keys - their keys.
   * @returns the key of the row to go to; undefined when there is none.
   */
  readonly entryAfter: (keys: readonly string[]) => string | undefined
}

/** The root's own row, above the others. */
export interface RootRow {
  readonly name: string
  /** Shown over the row once the pointer rests on it. */
  readonly title?: string | undefined
  /** What stands at its end, always in sight. */
  readonly end?: ReactNode
  /** Where it is drawn, outside of what scrolls, so that it stays; nowhere until that is there. */
  readonly place: HTMLElement | null
}

/** The `sidebar.files.tree` Factory's input: data and callbacks only. */
export interface FileTreeInput {
  /** The root's key; without {@link rootRow} it has no row and its entries are always shown. */
  readonly root: string
  /**
   * Draw the root as the first row, which opens and closes as {@link expanded} says, and is no entry a command is for.
   * Keep it stable between renders.
   */
  readonly rootRow?: RootRow | undefined
  /**
   * Every entry the caller knows, in any order, each `path` once. Entries
   * whose `path` equals `root` are ignored, including when both are empty.
   * A parent key below the root without an entry of its own gets a directory
   * entry named after the key's last segment; the empty
   * key is never added. An entry under neither the root nor an expanded
   * directory is not drawn.
   */
  readonly entries?: readonly TreeEntry[] | undefined
  /**
   * The same entries already grouped: each directory's by its key, the root's under {@link root}. A caller of a large
   * tree keeps a directory's list the same while its entries are, so that only what changed is worked out again; no
   * directory is added for a path here. Used instead of {@link entries}.
   */
  readonly levels?: ReadonlyMap<string, TreeLevel> | undefined
  /** The order of every level; directories first, then by name, without it. Keep it stable between renders. */
  readonly order?: WorkspaceDirectoryOrder | undefined
  /** Draw a directory whose only entry is a directory in one row with it. */
  readonly isCompact?: boolean | undefined
  /** What is selected; the tree keeps a selection of its own without it. */
  readonly selection?: TreeSelection | undefined
  /** The selection changed. @param selection - the new one, to give back as {@link selection}. */
  readonly onSelect?: ((selection: TreeSelection) => void) | undefined
  /** Keys of the expanded directories. */
  readonly expanded: readonly string[]
  /** Listing state by directory key, root included; a directory absent here is listed and complete. */
  readonly directories?: Readonly<Record<string, TreeDirectoryState>> | undefined
  /** Text whose occurrences inside each name are highlighted, ignoring case; nothing is highlighted without it. */
  readonly highlight?: string | undefined
  /** What to highlight in names by their entries' keys. Keep it stable between renders. */
  readonly marks?: Pick<ReadonlyMap<string, NameRanges>, 'get' | 'has'> | undefined
  /**
   * What else to show of an entry. Keep it stable between renders; another function draws the rows in sight anew.
   * @param entry - the entry.
   * @param isDirectory - whether it is a directory.
   * @returns the decoration; undefined for none.
   */
  readonly decorate?: ((entry: TreeEntry, isDirectory: boolean) => RowDecoration | undefined) | undefined
  /** List files under others of their directory. Keep it stable between renders. */
  readonly nest?: NestFiles | undefined
  /** Keys of the files whose own files are shown. */
  readonly openNests?: readonly string[] | undefined
  /** The files listed under a file should be shown or put away. @param entry - the file. @param isOpening - which. */
  readonly onToggleNest?: ((entry: TreeEntry, isOpening: boolean) => void) | undefined
  /** The tree's name for a screen reader, which then hears it as a tree; a list of buttons without it. */
  readonly label?: string | undefined
  /** Set while the tree is drawn. */
  readonly handle?: RefObject<TreeHandle | null> | undefined
  /** The tree is what a search found, whose directories are in none of {@link expanded} and {@link directories}. */
  readonly results?: TreeResults | undefined
  /** Key of the row to mark as current, when it is drawn: a file a tab shows, or a directory it revealed. */
  readonly current?: string | undefined
  /** Receives the current row's main button while drawn. @param row - the button, or `null` once it goes. */
  readonly currentRef?: ((row: HTMLElement | null) => void) | undefined
  /**
   * A directory row was pressed.
   * @param entry - the caller's directory entry, or the one the tree added.
   * @param expanded - whether the press asks to expand it.
   * @param run - for a row that stands for several directories, all of them from the first; `entry` is the last.
   */
  readonly onToggle: (entry: TreeEntry, expanded: boolean, run?: readonly TreeEntry[]) => void
  /**
   * An entry is being named, in a field of the caller's: over the entry's row, or in a new row at the top of a directory
   * that is open. The caller puts the keyboard in the field, and takes the naming away once it ends.
   */
  readonly naming?: (TreeNaming & { readonly field: ReactNode }) | undefined
  /** Keys of the entries drawn subdued. */
  readonly dimmed?: ReadonlySet<string> | undefined
  /** CSS colors of directories by key: a bar before the row, and the line of what is below it. */
  readonly colors?: ReadonlyMap<string, string> | undefined
  /** Key of the directory something dragged would go into; the root's for the whole tree. */
  readonly dropInto?: string | undefined
  /** The rows can be dragged; the caller hears of it as the events reach it. */
  readonly isDraggable?: boolean | undefined
  /** A directory was pressed with the key that opens everything in it. @param entry - the directory. */
  readonly onExpandAll?: ((entry: TreeEntry) => void) | undefined
  /** Bring a row into sight once it is there; another object asks again. */
  readonly reveal?: TreeReveal | undefined
  /** Enter was pressed on an entry, to give it another name; Enter presses the row without it. @param entry - the entry. */
  readonly onRename?: ((entry: TreeEntry) => void) | undefined
  /** Every directory should be collapsed. */
  readonly onCollapseAll?: (() => void) | undefined
  /**
   * A file should open: its row was pressed, or a key on it.
   * @param entry - the caller's entry.
   * @param how - `keep` leaves the keyboard in the tree, and `beside` opens it next to what is open; a plain opening without it.
   */
  readonly onOpen: (entry: TreeEntry, how?: Exclude<TreeOpening, 'open'>) => void
  /**
   * The selected files should open at once, by one key. {@link onOpen} is called for each without it.
   * @param entries - the caller's entries, more than one.
   * @param how - as for {@link onOpen}.
   */
  readonly onOpenTogether?: ((entries: readonly TreeEntry[], how?: Exclude<TreeOpening, 'open'>) => void) | undefined
  /**
   * Whether a file opens; a file it refuses is dimmed and titled with the localized no-viewer message. Every file opens without it.
   * @param entry - the caller's entry.
   * @returns `false` to refuse it.
   */
  readonly canOpen?: ((entry: TreeEntry) => boolean) | undefined
  /**
   * Context menu handlers for a directory row or an openable file row's main button, and for each name of a row that
   * stands for several directories.
   * @param entry - the caller's entry, or the directory the tree added.
   * @param kind - the kind the tree resolved for the row.
   * @param entries - what a command on the row is for, to be read when the menu opens; as {@link TreeHandle.commandEntries} says.
   * @returns the handlers spread onto the row's button.
   */
  readonly rowTriggerProps?: ((
    entry: TreeEntry, kind: 'file' | 'directory', entries: () => readonly CommandEntry[],
  ) => ContextMenuTriggerProps) | undefined
}

/** What a search found, as a tree that may still grow. */
export interface TreeResults {
  /**
   * Tells these results from others: while it stays the same, rows that come or go do not move the selected row in sight,
   * or the first in sight without one. Any other tree keeps its scroll offset instead.
   */
  readonly series: number
  /** Keys of the directories the reader put away; the others are open. */
  readonly collapsed: readonly string[]
  /** The entries found, by key; the other rows are only the way to them. */
  readonly found: Pick<ReadonlySet<string>, 'has'>
  readonly versions: TreeVersions
}

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface SlotFactoryMap {
    /** A controlled file tree over caller-supplied entries; the caller decides what a click does. */
    'sidebar.files.tree': {
      scope: 'root'
      props: FileTreeInput
      locale: 'sidebarFiles'
      slots: {
        /** Independent content beside each row's main action. */
        accessory: { scope: 'root'; props: { readonly entry: TreeEntry } }
      }
    }
  }
}

/** No row accessory unless the caller selects a local Component. */
function EmptyAccessory(): null {
  return null
}

/** The height of a row before one is measured. */
const ASSUMED_ROW_HEIGHT = 28
/** Every row of a shorter list is drawn. */
const DRAW_ALL_UP_TO = 100
/** Rows drawn above and below those in sight. */
const OVERSCAN = 8
/** How many directories stay at the top while what is in them scrolls. */
const STUCK_MAX = 5
const SCROLLER = '[data-files-body]'
/** A row's main button, not what else is in the row. */
const ROW_BUTTON = '[data-files-path] > div > button'
const PATH_ATTRIBUTE = 'data-files-path'

function isAppleKeyboard(): boolean {
  return /mac|iphone|ipad/i.test(navigator.platform)
}

/**
 * The directories whose entries are at the top of what is in sight, while their own rows are not.
 * @param rows - the tree's rows.
 * @param firstInSight - which row is at the top; it may be there in part.
 * @param topDepth - how deep the outermost rows that scroll are.
 * @returns the rows from the outermost.
 */
function stuckRows(rows: readonly TreeRow[], firstInSight: number, topDepth: number): readonly EntryRow[] {
  const stuck: EntryRow[] = []
  for (let level = topDepth; level < topDepth + STUCK_MAX; level += 1) {
    // Each row held at the top covers one more, so the next is asked of the first row below them.
    const underAt = firstInSight + level - topDepth
    const under = rows[underAt]
    if (under === undefined || under.depth <= level) break
    const holder = rows[lastRowUpTo(rows, underAt, level)]
    if (holder?.type !== 'entry') break
    stuck.push(holder)
  }
  return stuck
}

function placeOfKey(rows: readonly TreeRow[], key: string | undefined): number {
  return key === undefined ? -1 : rows.findIndex(row => row.key === key)
}

/**
 * How many rows came above the one the reader is at, less those that went.
 * @param before - the rows as they were.
 * @param now - the rows as they are.
 * @param selected - the key of the selected row, which the reader is at while it is in sight.
 * @param sight - the places the rows in sight had, from the first to before the last.
 * @returns the count; none when nothing that was in sight is left.
 */
function rowsMovedBy(
  before: readonly TreeRow[], now: readonly TreeRow[], selected: string | undefined, sight: { readonly from: number; readonly to: number },
): number {
  const inSight = before.slice(sight.from, sight.to).map((row, at) => ({ key: row.key, at: sight.from + at }))
  const kept = [...inSight.filter(({ key }) => key === selected), ...inSight]
  for (const { key, at } of kept) {
    const nowAt = now[at]?.key === key ? at : now.findIndex(row => row.key === key)
    if (nowAt >= 0) return nowAt - at
  }
  return 0
}

/** Which rows are the entries of one directory: from the first to before the last, and how deep. */
interface LitLevel {
  readonly from: number
  readonly to: number
  readonly guide: number
}

/** The rows beside the one the keyboard is on, whose line is drawn stronger. */
function litLevelOf(rows: readonly TreeRow[], focusAt: number): LitLevel | undefined {
  const depth = rows[focusAt]?.depth ?? 0
  if (depth === 0) return undefined
  let to = focusAt + 1
  while (to < rows.length && (rows[to]?.depth ?? 0) >= depth) to += 1
  return { from: lastRowUpTo(rows, focusAt, depth - 1) + 1, to, guide: depth - 1 }
}

/** The scroll container the tree is in, and how high its rows are, once it is in the document. */
function useMeasuredList(list: RefObject<HTMLUListElement | null>, hasRows: boolean) {
  const [scroller, setScroller] = useState<HTMLElement | null>()
  const [rowHeight, setRowHeight] = useState(ASSUMED_ROW_HEIGHT)
  const [offset, setOffset] = useState(0)
  useLayoutEffect(() => {
    const element = list.current
    if (element === null) return
    setScroller(element.closest<HTMLElement>(SCROLLER))
    setOffset(element.offsetTop)
    const row = element.firstElementChild
    // Layout pixels: the canvas may draw the card at another scale.
    const height = row === null ? Number.NaN : Number.parseFloat(getComputedStyle(row).height)
    if (height > 0) setRowHeight(height)
  }, [list, hasRows])
  return { scroller, rowHeight, offset }
}

/** The line of a colored directory that is open, before everything in it. */
interface ColoredLine {
  /** What the keys of everything in it begin with. */
  readonly inside: string
  readonly level: number
  readonly color: string
}

function coloredLinesOf(rows: readonly TreeRow[], colors: ReadonlyMap<string, string> | undefined): readonly ColoredLine[] {
  if (colors === undefined || colors.size === 0) return []
  return rows.flatMap((row): ColoredLine[] => {
    const color = row.type === 'entry' && row.isExpanded ? colors.get(row.key) : undefined
    return color === undefined ? [] : [{ inside: `${row.key}/`, level: row.depth, color }]
  })
}

/** The colors of the lines before a row; empty while none has one. */
function lineColorsFor(key: string, lines: readonly ColoredLine[]): string {
  const around = lines.filter(line => key.startsWith(line.inside))
  if (around.length === 0) return ''
  const colors: (string | undefined)[] = []
  for (const { level, color } of around) colors[level] = color
  return joinLineColors(Array.from(colors))
}

const PLAIN: Highlighted = {}
/** A directory of results without any in it says nothing of being empty. */
const ONLY_MATCHES: TreeDirectoryState = { omitted: 'unmatched' }

/** Whether something dragged would go into the directory a row stands for, or into one the row is in. */
function dropPartOf(row: EntryRow, dropInto: string | undefined): DropPart {
  if (dropInto === undefined) return undefined
  if (row.run.some(entry => entry.path === dropInto)) return 'into'
  return row.key.startsWith(`${dropInto}/`) ? 'inside' : undefined
}

/**
 * The tree from its root.
 * @param props - the caller's entries, expansion, states, callbacks, and framework seats.
 * @returns the rows, below the directories held at the top while their entries scroll.
 */
function FileTreeView({ t, useFactorySlot, ...input }: FactoryComponentPropsOf<'sidebar.files.tree'>): ReactNode {
  const { root, entries, levels: grouped, order, isCompact = false, directories, current, highlight, currentRef, canOpen } = input
  const Accessory = useFactorySlot('accessory', EmptyAccessory)
  const levels = useMemo(() => grouped ?? levelsOf(entries ?? [], root), [grouped, entries, root])
  const { results } = input
  const collapsed = results?.collapsed
  const expanded = useMemo((): Pick<ReadonlySet<string>, 'has'> => {
    if (collapsed === undefined) return new Set(input.expanded)
    const closed = new Set(collapsed)
    return { has: path => !closed.has(path) }
  }, [collapsed, input.expanded])
  const [builder] = useState(() => new TreeRowBuilder())
  const { naming, dimmed, reveal, colors, dropInto, isDraggable = false, rootRow } = input
  const rootName = rootRow?.name
  // The root's row is the first of all, and is drawn apart from those that scroll.
  const firstListed = rootRow === undefined ? 0 : 1
  const apart = useMemo(() => colors === undefined || colors.size === 0 ? undefined : new Set(colors.keys()), [colors])
  const { nest, marks, decorate, label } = input
  const openNests = useMemo(() => new Set(input.openNests), [input.openNests])
  const versions = results?.versions
  const otherDirectories = results === undefined ? undefined : ONLY_MATCHES
  const entryRows = useMemo(
    () => builder.rows({
      root, rootName, levels, expanded, directories, otherDirectories, versions, order, isCompact, apart, nest, openNests,
    }),
    [builder, root, rootName, levels, expanded, directories, otherDirectories, versions, order, isCompact, apart, nest, openNests],
  )
  const rows = useMemo(() => naming === undefined ? entryRows : withNaming(entryRows, naming, root), [entryRows, naming, root])
  const [ownSelection, setOwnSelection] = useState(NO_SELECTION)
  const selection = input.selection ?? ownSelection
  const select = input.onSelect ?? setOwnSelection
  const picked = useMemo(() => new Set(selection.picked), [selection.picked])
  const focusAt = useMemo(() => placeOfKey(rows, selection.focus), [rows, selection.focus])
  const currentAt = useMemo(() => placeOfKey(rows, current), [rows, current])
  const namingAt = useMemo(() => naming === undefined ? -1 : rows.findIndex(row => row.type === 'naming'), [rows, naming])
  const coloredLines = useMemo(() => coloredLinesOf(rows, colors), [rows, colors])
  const lit = useMemo(() => litLevelOf(rows, focusAt), [rows, focusAt])

  const list = useRef<HTMLUListElement>(null)
  const { scroller, rowHeight, offset } = useMeasuredList(list, rows.length > firstListed)
  const isScrolled = scroller !== undefined && scroller !== null
  const drawsAll = !isScrolled || rows.length <= DRAW_ALL_UP_TO
  const virtualizer = useVirtualizer<HTMLElement, HTMLLIElement>({
    count: rows.length - firstListed,
    enabled: isScrolled,
    getScrollElement: useCallback(() => scroller ?? null, [scroller]),
    // The list moves the element to where it takes it to be, and a tree drawn again is already where the reader left it.
    initialOffset: useCallback(() => scroller?.scrollTop ?? 0, [scroller]),
    getItemKey: useCallback((index: number) => rows[index + firstListed]?.key ?? index, [rows, firstListed]),
    estimateSize: useCallback(() => rowHeight, [rowHeight]),
    scrollMargin: offset,
    overscan: OVERSCAN,
    rangeExtractor: useCallback((range: Range) => {
      // The row with the keyboard, the marked one and the one being named stay in the document, or they would be lost to
      // whoever holds them.
      const kept = [focusAt, currentAt, namingAt].map(at => at - firstListed).filter(at => at >= 0 && at < range.count)
      return [...new Set([...defaultRangeExtractor(range), ...kept])].sort((first, second) => first - second)
    }, [focusAt, currentAt, namingAt, firstListed]),
  })
  // Another height makes every place kept from before wrong.
  useLayoutEffect(() => { virtualizer.measure() }, [virtualizer, rowHeight])
  const firstInSight = firstListed + Math.max(0, Math.floor(((virtualizer.scrollOffset ?? 0) - offset) / rowHeight))
  // What was found is gone through from top to bottom, and its folders go with it.
  const hasStuck = isScrolled && results === undefined
  const stuck = useMemo(() => hasStuck ? stuckRows(rows, firstInSight, firstListed) : [], [hasStuck, rows, firstInSight, firstListed])

  const showRowAt = (at: number): void => {
    // The root's row is always in sight.
    if (scroller === null || scroller === undefined || at < firstListed) return
    const covered = results !== undefined ? 0 : Math.min((rows[at]?.depth ?? 0) - firstListed, STUCK_MAX) * rowHeight
    const top = offset + (at - firstListed) * rowHeight
    const bottom = top + rowHeight - scroller.clientHeight
    if (top - covered < scroller.scrollTop) scroller.scrollTop = Math.max(0, top - covered)
    else if (bottom > scroller.scrollTop) scroller.scrollTop = bottom
  }
  const showRow = (key: string): void => { showRowAt(rows.findIndex(row => row.key === key)) }

  // Before anything is brought into sight, so that it is measured from where the reader is.
  const series = results?.series
  const drawnBefore = useRef({ rows, series })
  useLayoutEffect(() => {
    const before = drawnBefore.current
    drawnBefore.current = { rows, series }
    if (series === undefined || series !== before.series || rows === before.rows || scroller === null || scroller === undefined) return
    const moved = rowsMovedBy(before.rows, rows, selection.focus, {
      from: firstListed + Math.max(0, Math.floor((scroller.scrollTop - offset) / rowHeight)),
      to: firstListed + Math.ceil((scroller.scrollTop - offset + scroller.clientHeight) / rowHeight),
    })
    if (moved !== 0) scroller.scrollTop += moved * rowHeight
  })

  // The naming row is brought into sight when it comes, and may be scrolled away from then.
  const isNamingShown = useRef(false)
  useLayoutEffect(() => {
    if (scroller === undefined) return
    if (namingAt >= 0 && !isNamingShown.current) showRowAt(namingAt)
    isNamingShown.current = namingAt >= 0
  })

  // The keyboard goes to a row once that row is drawn.
  const pendingFocus = useRef<string | undefined>(undefined)
  // What is asked for may only be listed later.
  const pendingReveal = useRef<TreeReveal | undefined>(undefined)
  useLayoutEffect(() => { pendingReveal.current = reveal }, [reveal])
  useLayoutEffect(() => {
    const asked = pendingReveal.current
    if (asked === undefined || scroller === undefined) return
    if (!rows.some(row => row.key === asked.key)) {
      const holder = rows.find(row => row.key === builder.holderOf(asked.key))
      if (holder?.type === 'entry' && !holder.isExpanded) input.onToggleNest?.(holder.entry, true)
      return
    }
    pendingReveal.current = undefined
    showRow(asked.key)
    if (asked.takesKeyboard) pendingFocus.current = asked.key
  })
  useLayoutEffect(() => {
    const key = pendingFocus.current
    if (key === undefined) return
    const button = [rootRow?.place, list.current].flatMap(within => [...within?.querySelectorAll<HTMLElement>(ROW_BUTTON) ?? []])
      .find(each => each.closest(`[${PATH_ATTRIBUTE}]`)?.getAttribute(PATH_ATTRIBUTE) === key)
    if (button === undefined) return
    pendingFocus.current = undefined
    button.focus({ preventScroll: true })
  })
  const moveTo = (next: TreeSelection): void => {
    pendingFocus.current = next.focus
    select(next)
    if (next.focus !== undefined) showRow(next.focus)
  }

  const toggle = (row: EntryRow): void => {
    if (!row.isExpandable) return
    if (row.kind === 'file') input.onToggleNest?.(row.entry, !row.isExpanded)
    else if (row.run.length === 1) input.onToggle(row.entry, !row.isExpanded)
    else input.onToggle(row.entry, !row.isExpanded, row.run)
  }
  const open = (opened: readonly EntryRow[], how: TreeOpening): void => {
    const entries = opened.map(row => row.entry).filter(entry => canOpen?.(entry) !== false)
    const way = how === 'open' ? [] : [how] as const
    if (entries.length > 1 && input.onOpenTogether !== undefined) input.onOpenTogether(entries, ...way)
    else for (const entry of entries) input.onOpen(entry, ...way)
  }
  const perform = (action: TreeKeyAction): void => {
    switch (action.type) {
      case 'select':
        moveTo(action.selection)
        break
      case 'toggle':
        toggle(action.row)
        break
      case 'open':
        open(action.rows, action.how)
        break
      case 'rename':
        input.onRename?.(action.row.entry)
        break
      case 'collapse-all':
        input.onCollapseAll?.()
        break
    }
  }
  const press = (row: EntryRow, event: MouseEvent): void => {
    const isAdding = isAppleKeyboard() ? event.metaKey : event.ctrlKey
    if (isAdding) {
      select(pickAlso(selection, row.key, rows))
      return
    }
    if (event.shiftKey) {
      select(pickThrough(selection, row.key, rows))
      return
    }
    select(pickOnly(row.key))
    if (row.kind === 'file' && row.isExpandable && (event.target as Element).closest('[data-files-arrow]') !== null) {
      toggle(row)
      return
    }
    if (row.kind === 'directory' && event.altKey && !row.isExpanded && input.onExpandAll !== undefined) input.onExpandAll(row.entry)
    else if (row.kind === 'directory') toggle(row)
    else open([row], event.altKey ? 'beside' : 'open')
  }

  // The rows keep one object of actions, and each action reads the tree as it is when it is used.
  const commandEntries = (key?: string): readonly CommandEntry[] => {
    const meant = commandRows(selection, key, rows)
    if (key !== undefined && meant.length > 0 && !selection.picked.includes(key)) select(pickOnly(key))
    return meant.map((row) => {
      const isHolding = row.kind === 'file' && row.isExpandable && !row.isExpanded
      return isHolding ? { ...row.entry, putAway: builder.listedUnder(row.key) } : row.entry
    })
  }
  const goTo = (row: EntryRow): void => { moveTo(pickOnly(row.key)) }
  const latest = useRef({ press, goTo, commandEntries })
  useLayoutEffect(() => { latest.current = { press, goTo, commandEntries } })
  const { rowTriggerProps } = input
  const actions = useMemo((): RowActions => ({
    press: (row, event) => { latest.current.press(row, event) },
    goTo: (row) => { latest.current.goTo(row) },
    // The root's menu is its surroundings', which is the caller's.
    triggerProps: (entry, kind) => rootName !== undefined && entry.path === root ? undefined : rowTriggerProps?.(entry, kind, () => {
      const meant = latest.current.commandEntries(entry.path)
      // A directory inside a run has no row of its own.
      return meant.length === 0 ? [entry] : meant
    }),
  }), [rowTriggerProps, root, rootName])

  useImperativeHandle(input.handle, () => ({
    commandEntries,
    focused: () => {
      const row = rows[focusAt]
      return row?.type === 'entry' ? row.entry : undefined
    },
    entryAfter: keys => rowAfter(rows, new Set(keys), results?.found)?.key,
    move: (step) => {
      const next = nextEntry(rows, focusAt < firstListed ? firstListed : focusAt + step, step)
      if (next === undefined || next.isRoot === true) return
      select(pickOnly(next.key))
      showRow(next.key)
    },
  }))

  const [typed] = useState(() => new TypedName())
  const [typedFound, setTypedFound] = useState<TypedFound>()
  useEffect(() => {
    if (typedFound === undefined) return undefined
    const ending = setTimeout(() => { setTypedFound(undefined) }, TYPING_ENDS_MS)
    return () => { clearTimeout(ending) }
  }, [typedFound])
  const onKeyDown = (event: KeyboardEvent<HTMLElement>): void => {
    if (event.defaultPrevented || event.nativeEvent.isComposing || !(event.target as Element).matches(`${ROW_BUTTON}, ${SCROLLER}`)) return
    // When the key was pressed, as a busy page may get to it late.
    const now = event.timeStamp
    const isLetter = event.key.length === 1 && !event.metaKey && !event.ctrlKey && !event.altKey
    if (isLetter && (event.key !== ' ' || typed.isTyping(now))) {
      event.preventDefault()
      const found = typed.type(event.key, now, rows, selection.focus)
      setTypedFound(found)
      if (found.row !== undefined) moveTo(pickOnly(found.row.key))
      return
    }
    const pageRows = Math.max(1, Math.floor((scroller?.clientHeight ?? 0) / rowHeight) - 1)
    const action = treeKeyAction(event, { rows, selection, pageRows, isApple: isAppleKeyboard(), canRename: input.onRename !== undefined })
    if (action === undefined) return
    event.preventDefault()
    perform(action)
  }
  const onFocus = (event: FocusEvent<HTMLElement>): void => {
    const path = event.target.closest(`[${PATH_ATTRIBUTE}]`)?.getAttribute(PATH_ATTRIBUTE)
    if (path !== null && path !== undefined && path !== selection.focus) select({ ...selection, focus: path })
  }

  // Where the tree scrolls is not known in its first pass, which then stops at what fits any window.
  const drawnAtMost = scroller === undefined ? DRAW_ALL_UP_TO : undefined
  const isPickedAt = (at: number): boolean => {
    const row = rows[at]
    return row?.type === 'entry' && picked.has(row.key)
  }
  const textHighlighted = useMemo((): Highlighted => ({ text: highlight, marks }), [highlight, marks])
  const highlightedIn = (row: EntryRow): Highlighted => {
    if (typedFound !== undefined) {
      const range = typedRange(row.entry.name, typedFound.text)
      return range === undefined ? PLAIN : { marks: new Map([[row.key, [range]]]) }
    }
    const isMarked = highlight !== undefined || (marks !== undefined && row.run.some(entry => marks.has(entry.path)))
    return isMarked ? textHighlighted : PLAIN
  }
  const drawRow = (at: number, top: number | undefined): ReactNode => {
    const row = rows[at]
    if (row === undefined) return null
    if (row.type === 'note') return <Note key={row.key} row={row} top={top} t={t} />
    if (row.type === 'naming') return <Naming key={row.key} row={row} top={top} field={naming?.field} />
    const isPicked = isPickedAt(at)
    const own = row.isRoot === true ? rootRow : undefined
    const decoration = own === undefined ? decorate?.(row.entry, row.kind === 'directory') : undefined
    return (
      <Entry key={row.key} row={row} top={top} isOpenable={row.kind === 'file' && canOpen?.(row.entry) !== false}
        isCurrent={at === currentAt} isPicked={isPicked} isDimmed={dimmed?.has(row.key) === true}
        color={colors?.get(row.key)} lineColors={lineColorsFor(row.key, coloredLines)} isDraggable={isDraggable && own === undefined}
        dropPart={dropPartOf(row, dropInto)}
        isJoinedAbove={isPicked && isPickedAt(at - 1)} isJoinedBelow={isPicked && isPickedAt(at + 1)} isStop={at === Math.max(focusAt, 0)}
        litGuide={lit !== undefined && at >= lit.from && at < lit.to ? lit.guide : undefined}
        tone={decoration?.color} letter={decoration?.letter} words={decoration?.words} isFaint={decoration?.isFaint === true}
        title={own === undefined ? decoration?.title : own.title} end={own?.end}
        levelSize={label === undefined ? undefined : builder.sizeOf(row.level)}
        highlight={highlightedIn(row)} currentRef={at === currentAt ? currentRef : undefined}
        actions={actions} Accessory={Accessory} t={t} />
    )
  }
  const rootId = useId()
  const rootPlace = rootRow?.place ?? null
  // The root's row is drawn elsewhere in the document, and is still the tree's to a screen reader.
  const ownedRow = rootPlace === null ? undefined : rootId
  return (
    <div className={css.tree} onKeyDown={onKeyDown} onFocus={onFocus}>
      {rootPlace !== null && createPortal(<ul id={rootId} role="none" className={clsx(css.tree, css.level)}>{drawRow(0, undefined)}</ul>, rootPlace)}
      {(stuck.length > 0 || (rootPlace !== null && (virtualizer.scrollOffset ?? 0) > 0)) && (
        <div className={css.stuck} data-files-stuck aria-hidden>
          <div className={css.stuckRows}>
            {stuck.map(row => <StuckRow key={row.key} row={row} actions={actions} t={t} />)}
          </div>
        </div>
      )}
      {typedFound !== undefined && (
        <div className={css.typed} role="status">
          <span className={typedFound.count === 0 ? css.missed : undefined} data-files-typed>
            <b>{typedFound.text}</b>{typedFound.count === 0 ? t('typed.none') : t('search.results', { count: String(typedFound.count) })}
          </span>
        </div>
      )}
      <ul ref={list} {...label === undefined ? {} : { 'role': 'tree', 'aria-label': label, 'aria-multiselectable': true, 'aria-owns': ownedRow }}
        className={css.level} style={drawsAll ? undefined : { height: (rows.length - firstListed) * rowHeight }}>
        {drawsAll
          ? rows.slice(firstListed, drawnAtMost).map((_, at) => drawRow(at + firstListed, undefined))
          : virtualizer.getVirtualItems().map(item => drawRow(item.index + firstListed, item.start - offset))}
      </ul>
    </div>
  )
}

/** The file tree. It redraws when a prop changes, so a caller keeps its inputs stable between renders. */
export const FileTree = memo(FileTreeView)
