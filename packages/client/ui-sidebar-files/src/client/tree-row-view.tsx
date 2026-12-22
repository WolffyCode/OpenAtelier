/**
 * How one row of the file tree is drawn: its indent and lines, its arrow and icon, its name or names, and what a
 * directory says in place of entries. A row is drawn again only when one of its own facts changes.
 */
import { memo } from 'react'
import type { AriaAttributes, MouseEvent, ReactNode } from 'react'
import clsx from 'clsx'
import type { ContextMenuTriggerProps } from '@deepseek-ai/dsh-client-ui-context-menu/client'
import type { FactoryComponentPropsOf } from '@deepseek-ai/dsh-client-ui-slots/client'
import { FileTypeIcon, IconChevronRightOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { TreeEntry } from './FileTree.tsx'
import { matchRanges, type NameRanges } from './search-tree.ts'
import type { EntryRow, NamingRow, NoteRow } from './tree-rows.ts'
import css from './FileTree.module.css'

/** Names up to this long are cut only at their end. */
const LONG_NAME = 22
/** How much of a long name's end stays in sight at most, its extension and two letters before it. */
const LONG_NAME_END = 14
const NAME_END = /(?:\.(?:test|spec|stories|module|config|d|min))?\.[^.\s]+$/i
/** The piece of a name from one place to another, with the occurrences of the text to highlight marked. */
function NamePiece({ name, from, to, ranges }: {
  readonly name: string
  readonly from: number
  readonly to: number
  readonly ranges: readonly (readonly [number, number])[]
}): ReactNode {
  const parts: ReactNode[] = []
  let at = from
  for (const [rangeStart, rangeEnd] of ranges) {
    const start = Math.max(rangeStart, from)
    const end = Math.min(rangeEnd, to)
    if (start >= end) continue
    if (start > at) parts.push(name.slice(at, start))
    parts.push(<mark key={start} className={css.match}>{name.slice(start, end)}</mark>)
    at = end
  }
  if (at < to) parts.push(name.slice(at, to))
  return parts
}

const NOTHING_MARKED: NameRanges = []

/** What of the names in a row is highlighted: by the text to find in them, or by where each entry matched. */
export interface Highlighted {
  readonly text?: string | undefined
  readonly marks?: Pick<ReadonlyMap<string, NameRanges>, 'get' | 'has'> | undefined
}

const NOTHING_HIGHLIGHTED: Highlighted = {}

function rangesIn({ name, path }: TreeEntry, { text, marks }: Highlighted): NameRanges {
  return marks?.get(path) ?? (text === undefined ? NOTHING_MARKED : matchRanges(name, text))
}

/** One entry's name. A long one gives way in the middle, so that what kind of file it is stays in sight. */
const Name = memo(function Name({ name, ranges }: { readonly name: string; readonly ranges: NameRanges }): ReactNode {
  if (name.length <= LONG_NAME) return <span className={css.name}><NamePiece name={name} from={0} to={name.length} ranges={ranges} /></span>
  const ending = NAME_END.exec(name)?.[0].length ?? 0
  const cut = name.length - Math.min(LONG_NAME_END, ending + 2)
  return (
    <span className={clsx(css.name, css.longName)}>
      <span className={css.nameStart}><NamePiece name={name} from={0} to={cut} ranges={ranges} /></span>
      <span className={css.nameEnd}><NamePiece name={name} from={cut} to={name.length} ranges={ranges} /></span>
    </span>
  )
})

const NO_COLORS: readonly (string | undefined)[] = []

/** The lines that show which directory a row is in, one per level above it, in that directory's color if it has one. */
function Guides({ depth, lit, colors = NO_COLORS }: {
  readonly depth: number
  readonly lit: number | undefined
  readonly colors?: readonly (string | undefined)[]
}): ReactNode {
  return Array.from({ length: depth }, (_, level) => {
    const color = colors[level]
    const own = color === undefined ? {} : { '--files-guide-color': color }
    return (
      <i key={level} className={clsx(css.guide, level === lit && css.litGuide, color !== undefined && css.coloredGuide)}
        style={{ '--files-guide-level': level, ...own } as object} aria-hidden />
    )
  })
}

/** Where a row is while something is dragged over the directory it would go into. */
export type DropPart = 'into' | 'inside' | undefined

/** The colors of the lines before a row, joined so that rows can compare them; empty for none. */
const LINE_COLORS_END = ';'


/**
 * Join the colors of a row's lines.
 * @param colors - one per level, from the outermost.
 * @returns text that is the same for the same colors.
 */
export function joinLineColors(colors: readonly (string | undefined)[]): string {
  return colors.map(color => color ?? '').join(LINE_COLORS_END)
}

function splitLineColors(joined: string): readonly (string | undefined)[] {
  return joined === '' ? NO_COLORS : joined.split(LINE_COLORS_END).map(color => color === '' ? undefined : color)
}

/** What the caller says of an entry besides what it is, such as how it differs from the last commit. */
export interface RowDecoration {
  /** A CSS color for its name. */
  readonly color?: string
  /** One letter at the end of a file's row; a directory that is closed has a dot there. */
  readonly letter?: string
  /** What the color means, for whoever cannot see it. */
  readonly words?: string
  /** The row is drawn half as strong. */
  readonly isFaint?: boolean
  /** Shown over the row once the pointer rests on it. */
  readonly title?: string
}

/** What the rows ask of the tree; one object for its lifetime, so that a row is never drawn for it. */
export interface RowActions {
  readonly press: (row: EntryRow, event: MouseEvent) => void
  /** Bring a row that is out of sight back into it, with the keyboard on it. */
  readonly goTo: (row: EntryRow) => void
  readonly triggerProps: (entry: TreeEntry, kind: 'file' | 'directory') => ContextMenuTriggerProps | undefined
}

/** What is drawn of one entry's row besides the entry. */
export interface RowLook {
  readonly row: EntryRow
  readonly actions: RowActions
  readonly highlight: Highlighted
  readonly t: FactoryComponentPropsOf<'sidebar.files.tree'>['t']
}

/** The arrow, the icon and the name or names of a row. */
function RowContent({ row, actions, highlight, t, icon }: RowLook & { readonly icon: ReactNode }): ReactNode {
  const { entry, run, kind, isExpanded, isExpandable } = row
  const isLinked = entry.meta?.link !== undefined
  return (
    <>
      <i className={clsx(css.arrow, isExpanded && css.openArrow)} data-files-arrow={isExpandable || undefined} aria-hidden>
        {isExpandable && <IconChevronRightOutlineRegular size={12} />}
      </i>
      <i className={clsx(css.art, isLinked && css.linked, isLinked && kind === 'other' && css.brokenLink)}>{icon}</i>
      {run.length === 1
        ? <Name name={entry.name} ranges={rangesIn(entry, highlight)} />
        : <span className={css.run}>
          {run.map((part, at) => (
            <span key={part.path} className={css.runPart} data-files-part={part.path} {...withoutTabStop(actions.triggerProps(part, 'directory'))}>
              {at > 0 && <i className={css.slash} aria-hidden>/</i>}
              <Name name={part.name} ranges={rangesIn(part, highlight)} />
            </span>
          ))}
        </span>}
      {entry.meta?.isReadOnly === true && <i className={css.readOnly} title={t('entry.readOnly')}><LockGlyph /></i>}
    </>
  )
}

/** The names in a row take the pointer's menu; the keyboard's is the row's. */
function withoutTabStop(props: ContextMenuTriggerProps | undefined): ContextMenuTriggerProps {
  return props?.onContextMenu === undefined ? {} : { onContextMenu: props.onContextMenu }
}

function LockGlyph(): ReactNode {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      <rect x="4" y="11" width="16" height="10" rx="2" />
      <path d="M8 11V7a4 4 0 0 1 8 0v4" />
    </svg>
  )
}

/** One entry's row. */
export const Entry = memo(function Entry({
  row, top, isOpenable, isCurrent, isPicked, isDimmed, isJoinedAbove, isJoinedBelow, isStop, litGuide, highlight, currentRef,
  actions, Accessory, t, color, lineColors, dropPart, isDraggable, tone, letter, words, isFaint, title, badge, levelSize, end,
}: RowLook & {
  /** What stands at the end of the root's row. */
  readonly end?: ReactNode
  /** The parts of its {@link RowDecoration}, apart so that a row is drawn again only when one of them changes. */
  readonly tone: RowDecoration['color']
  readonly letter: RowDecoration['letter']
  readonly words: RowDecoration['words']
  readonly isFaint: boolean
  readonly title: RowDecoration['title']
  /** How much of what is looked for is in a directory that is closed. */
  readonly badge: number | undefined
  /** How many rows are in its level, for a tree that says so to a screen reader; undefined for one that is a list of buttons. */
  readonly levelSize: number | undefined
  /** The CSS color of the bar before the row. */
  readonly color: string | undefined
  /** The CSS colors of the lines before the row, from {@link joinLineColors}. */
  readonly lineColors: string
  readonly dropPart: DropPart
  readonly isDraggable: boolean
  /** Where the row is when only the rows in sight are drawn. */
  readonly top: number | undefined
  readonly isOpenable: boolean
  readonly isCurrent: boolean
  readonly isPicked: boolean
  /** The caller wants it subdued, as an entry that is about to be moved away. */
  readonly isDimmed: boolean
  readonly isJoinedAbove: boolean
  readonly isJoinedBelow: boolean
  /** The row takes the keyboard when it comes to the tree. */
  readonly isStop: boolean
  readonly litGuide: number | undefined
  readonly currentRef: ((row: HTMLElement | null) => void) | undefined
  readonly Accessory: ReturnType<FactoryComponentPropsOf<'sidebar.files.tree'>['useFactorySlot']>
}): ReactNode {
  const { entry, kind, depth, isExpanded } = row
  const isDirectory = kind === 'directory'
  const icon = <FileTypeIcon {...isDirectory ? { folder: entry.path, isOpen: isExpanded } : { path: entry.path }} size={16}
    className={isDirectory ? css.icon : css.fileIcon} />
  const content = <RowContent row={row} actions={actions} highlight={highlight} t={t} icon={kind === 'other' && entry.meta?.link === undefined ? null : icon} />
  const subdued = clsx(
    entry.meta?.hidden === true && css.hidden, isDimmed && css.dimmed, isFaint && css.faint, tone !== undefined && css.toned,
  )
  const isPressable = isDirectory || isOpenable
  const isClosedDirectory = isDirectory && !isExpanded
  const buttonProps = { 'aria-expanded': isDirectory ? isExpanded : undefined }
  const itemProps = levelSize === undefined ? buttonProps : treeItemProps({ row, isPicked, levelSize, words, badge, t })
  const lineProps = levelSize === undefined ? { 'aria-level': depth + 1 } : { role: 'none' }
  const menuKind = isDirectory ? 'directory' : 'file'
  const ownRef = isCurrent ? currentRef : undefined
  const tabIndex = isStop ? 0 : -1
  return (
    <li className={clsx(css.item, top !== undefined && css.placed)} style={{ '--files-depth': depth, '--files-tone': tone, top } as object}
      data-files-entry={kind} data-files-path={entry.path} data-files-drop={dropPart} {...lineProps}>
      <div className={clsx(
        css.row, isCurrent && css.current, isPicked && css.picked, isJoinedAbove && css.joinedAbove, isJoinedBelow && css.joinedBelow,
        !isPressable && css.inactive, row.isRoot === true && css.root, dropPart === 'into' && css.dropInto, dropPart === 'inside' && css.dropInside,
      )} draggable={isDraggable || undefined}>
        {color !== undefined && <i className={css.colorBar} style={{ '--files-guide-color': color } as object} aria-hidden />}
        {isPressable
          ? <button type="button" className={clsx(css.action, subdued)} title={title} {...itemProps}
            aria-current={isCurrent || undefined} ref={ownRef}
            onClick={(event) => { actions.press(row, event) }}
            {...actions.triggerProps(entry, menuKind)} tabIndex={tabIndex}>
            {content}
          </button>
          // A file the caller refuses is listed like anything else that does not open.
          : <span className={clsx(css.action, subdued, css.other)} {...itemProps} aria-disabled="true" title={unopenableReason(row, t)}>{content}</span>}
        {badge !== undefined && isClosedDirectory && <span className={css.badge} aria-hidden>{badge}</span>}
        {letter !== undefined && !isDirectory && <span className={css.letter} data-files-letter aria-hidden>{letter}</span>}
        {letter !== undefined && isClosedDirectory && <i className={css.dot} aria-hidden />}
        <div className={css.accessory}><Accessory entry={entry} /></div>
        {end !== undefined && <div className={css.end}>{end}</div>}
        <Guides depth={depth} lit={litGuide} colors={splitLineColors(lineColors)} />
      </div>
    </li>
  )
})

/** The row as a screen reader hears it in a tree: its name, what is told of it by color and picture, and its place. */
function treeItemProps({ row, isPicked, levelSize, words, badge, t }: {
  readonly row: EntryRow
  readonly isPicked: boolean
  readonly levelSize: number
  readonly words: string | undefined
  readonly badge: number | undefined
  readonly t: RowLook['t']
}): AriaAttributes & { readonly role: 'treeitem' } {
  const { entry, run, isExpandable, isExpanded, depth, place } = row
  const { link, isReadOnly } = entry.meta ?? {}
  const facts = [
    run.map(({ name }) => name).join('/'),
    link === undefined ? undefined : t('entry.linkTo', { target: link.target }),
    isReadOnly === true ? t('entry.readOnly') : undefined,
    words,
    badge === undefined || isExpanded ? undefined : t('find.inside', { count: String(badge) }),
  ].filter(fact => fact !== undefined)
  return {
    'role': 'treeitem', 'aria-label': facts.join(', '), 'aria-level': depth + 1, 'aria-posinset': place, 'aria-setsize': levelSize,
    'aria-selected': isPicked, ...isExpandable ? { 'aria-expanded': isExpanded } : {},
  }
}

/** Why a row that does nothing does nothing. */
function unopenableReason({ kind, entry }: EntryRow, t: RowLook['t']): string {
  if (kind === 'file') return t('entry.noViewer')
  const target = entry.meta?.link?.target
  return target === undefined ? t('entry.other') : t('entry.brokenLink', { target })
}

function noteText(row: NoteRow, t: RowLook['t']): string | undefined {
  switch (row.note) {
    case 'loading': return t('loading')
    case 'empty': return t('empty')
    case 'hidden-only': return t('emptyHidden')
    case 'rest': return t('loadingRest')
    case 'failed': return row.text
  }
}

/** The row an entry is being named in, with the caller's field where its icon and name would be. */
export function Naming({ row, top, field }: {
  readonly row: NamingRow
  readonly top: number | undefined
  readonly field: ReactNode
}): ReactNode {
  return (
    <li className={clsx(css.item, top !== undefined && css.placed)} style={{ '--files-depth': row.depth, top } as object} data-files-naming>
      <div className={css.row}>
        <span className={css.action}><i className={css.arrow} aria-hidden />{field}</span>
        <Guides depth={row.depth} lit={undefined} />
      </div>
    </li>
  )
}

/** What a directory says in place of entries. */
export function Note({ row, top, t }: { readonly row: NoteRow; readonly top: number | undefined; readonly t: RowLook['t'] }): ReactNode {
  return (
    <li className={clsx(css.note, top !== undefined && css.placed)} style={{ '--files-depth': row.depth, top } as object} data-files-row={row.note}>
      {noteText(row, t)}
      <Guides depth={row.depth} lit={undefined} />
    </li>
  )
}

/** A directory held at the top while its entries scroll; pressing it goes back to its own row. */
export function StuckRow({ row, actions, t }: Omit<RowLook, 'highlight'>): ReactNode {
  const icon = <FileTypeIcon folder={row.entry.path} isOpen size={16} className={css.icon} />
  return (
    <button type="button" tabIndex={-1} className={css.stuckRow} style={{ '--files-depth': row.depth } as object}
      onClick={() => { actions.goTo(row) }}>
      <RowContent row={row} actions={actions} highlight={NOTHING_HIGHLIGHTED} t={t} icon={icon} />
    </button>
  )
}
