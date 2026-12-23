/** Two panes: a grouped list on the left, the picked item on the right; one above the other in a narrow card. */
import { useCallback, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode, type UIEvent } from 'react'
import clsx from 'clsx'
import { IconChevronDownOutlineRegular, IconChevronRightOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { StateMark, type CardState } from './marks.tsx'
import css from './parts.module.css'

/** One thing to pick. */
export interface PaneItem {
  readonly id: string
  readonly state: CardState
  /** Drawn in place of the state's sign, such as a frame's number. */
  readonly sign?: ReactNode
  readonly name: string
  /** Gray, on the right. */
  readonly side?: string
  /** Shown when only what matters is asked for. */
  readonly isBad: boolean
  /** Dealt with: struck through. */
  readonly isDone?: boolean
}

/** Things that belong together, such as the tests of a file. */
export interface PaneGroup {
  readonly id: string
  readonly label: string
  readonly state?: CardState
  readonly side?: string
  readonly isOpen: boolean
  readonly items: readonly PaneItem[]
  /** What is not listed one by one, such as "9 more passed". */
  readonly rest?: string
}

/** The words of the panes. */
export interface PanesWords {
  /** Opens a card that has nothing to worry about. */
  readonly seeAll: string
  readonly close: string
  readonly all: string
  readonly bad: string
}

interface PanesProps {
  readonly groups: readonly PaneGroup[]
  /** The item picked first. */
  readonly firstPick: string | undefined
  readonly detail: (id: string) => ReactNode
  /** ↩ on the picked item. */
  readonly onEnter?: (id: string) => void
  /** How many there are in all and how many matter; absent draws no switch. */
  readonly counts?: { readonly all: number; readonly bad: number } | undefined
  /** The last line of the list, such as "73 more files passed". */
  readonly more?: string | undefined
  /** Nothing to worry about: closed at first. */
  readonly isQuiet: boolean
  readonly words: PanesWords
}

/** Every line of the list is this high, so only the ones in sight are drawn. */
const ROW_HEIGHT = 34
const LIST_PADDING = 6
/** Lines drawn beyond the edges, for a scroll that is faster than drawing. */
const SPARE_ROWS = 12
const FIRST_SHOWN = 30

type ListRow =
  | { readonly kind: 'group'; readonly group: PaneGroup; readonly isOpen: boolean }
  | { readonly kind: 'item'; readonly item: PaneItem }
  | { readonly kind: 'rest'; readonly id: string; readonly text: string; readonly isIndented: boolean }

function rowsOf(groups: readonly PaneGroup[], opened: ReadonlyMap<string, boolean>, onlyBad: boolean, more: string | undefined): ListRow[] {
  const rows: ListRow[] = []
  for (const group of groups) {
    const items = onlyBad ? group.items.filter(item => item.isBad) : group.items
    if (onlyBad && items.length === 0) continue
    const isOpen = opened.get(group.id) ?? group.isOpen
    rows.push({ kind: 'group', group, isOpen })
    if (!isOpen) continue
    for (const item of items) rows.push({ kind: 'item', item })
    if (group.rest !== undefined && !onlyBad) rows.push({ kind: 'rest', id: group.id, text: group.rest, isIndented: true })
  }
  if (more !== undefined && !onlyBad) rows.push({ kind: 'rest', id: 'more', text: more, isIndented: false })
  return rows
}

function ListLine({ row, picked, onPick, onToggle }: {
  row: ListRow
  picked: string | undefined
  onPick: (id: string) => void
  onToggle: (id: string, isOpen: boolean) => void
}): ReactNode {
  const press = useCallback(() => {
    if (row.kind === 'item') onPick(row.item.id)
    if (row.kind === 'group') onToggle(row.group.id, !row.isOpen)
  }, [onPick, onToggle, row])
  if (row.kind === 'rest') {
    return <div className={clsx(css.item, !row.isIndented && css.outer)}><StateMark state="passed" /><span>{row.text}</span></div>
  }
  if (row.kind === 'group') {
    const { label, state, side } = row.group
    return (
      <button type="button" tabIndex={-1} className={css.group} role="treeitem" aria-level={1} aria-expanded={row.isOpen} onClick={press}>
        <IconChevronRightOutlineRegular size={14} />
        {state !== undefined && <StateMark state={state} />}
        <span>{label}</span>
        <em>{side}</em>
      </button>
    )
  }
  const { id, state, sign, name, side, isDone } = row.item
  return (
    <button type="button" tabIndex={-1} id={id} className={clsx(css.item, state === 'waiting' && css.faint, isDone && css.struck)}
      role="treeitem" aria-level={2} aria-selected={id === picked} title={name} onClick={press}>
      {sign ?? <StateMark state={state} />}
      <span>{name}</span>
      {side !== undefined && <em>{side}</em>}
    </button>
  )
}

/**
 * Draw the panes.
 * @param props - the groups, the detail of an item, and the words.
 * @returns the panes, under a line that opens them when all is well.
 */
export function Panes({ groups, firstPick, detail, onEnter, counts, more, isQuiet, words }: PanesProps): ReactNode {
  const [isShut, setShut] = useState(isQuiet)
  const [onlyBad, setOnlyBad] = useState(false)
  const [opened, setOpened] = useState<ReadonlyMap<string, boolean>>(new Map())
  const [chosen, setChosen] = useState<string>()
  const [sight, setSight] = useState({ top: 0, height: FIRST_SHOWN * ROW_HEIGHT })
  const list = useRef<HTMLDivElement>(null)
  const rows = rowsOf(groups, opened, onlyBad, more)
  const isThere = chosen !== undefined && groups.some(group => group.items.some(item => item.id === chosen))
  const picked = isThere ? chosen : firstPick

  useLayoutEffect(() => {
    const height = list.current?.clientHeight ?? 0
    if (height > 0) setSight(current => current.height === height ? current : { ...current, height })
  }, [isShut])
  const follow = useCallback((event: UIEvent<HTMLDivElement>) => {
    const { scrollTop: top, clientHeight: height } = event.currentTarget
    setSight({ top, height })
  }, [])
  const toggle = useCallback((id: string, isOpen: boolean) => { setOpened(current => new Map(current).set(id, isOpen)) }, [])
  const showAll = useCallback(() => { setOnlyBad(false) }, [])
  const showBad = useCallback(() => { setOnlyBad(true) }, [])
  const toggleShut = useCallback(() => { setShut(value => !value) }, [])

  const move = (by: number): void => {
    const places = rows.flatMap((row, index) => row.kind === 'item' ? [{ id: row.item.id, index }] : [])
    const at = places.findIndex(place => place.id === picked)
    const next = places[Math.min(places.length - 1, Math.max(0, at + by))]
    const element = list.current
    if (next === undefined || element === null) return
    setChosen(next.id)
    const top = LIST_PADDING + next.index * ROW_HEIGHT
    if (top < element.scrollTop) element.scrollTop = top
    if (top + ROW_HEIGHT > element.scrollTop + element.clientHeight) element.scrollTop = top + ROW_HEIGHT - element.clientHeight
  }
  const onKey = (event: KeyboardEvent): void => {
    if (event.key === 'ArrowDown') move(1)
    else if (event.key === 'ArrowUp') move(-1)
    else if (event.key === 'Enter' && picked !== undefined) onEnter?.(picked)
    else if (event.key === 'Escape' && onlyBad) setOnlyBad(false)
    else return
    event.preventDefault()
    event.stopPropagation()
  }

  const first = Math.max(0, Math.floor((sight.top - LIST_PADDING) / ROW_HEIGHT) - SPARE_ROWS)
  const last = Math.min(rows.length, Math.ceil((sight.top + sight.height) / ROW_HEIGHT) + SPARE_ROWS)
  return (
    <>
      {isQuiet && (
        <button type="button" className={css.seeAll} aria-expanded={!isShut} onClick={toggleShut}>
          {isShut ? words.seeAll : words.close}<IconChevronDownOutlineRegular size={14} />
        </button>
      )}
      {!isShut && (
        <div className={css.panes}>
          <div className={css.left}>
            {counts !== undefined && (
              <div className={css.tabs}>
                <button type="button" aria-pressed={!onlyBad} onClick={showAll}>{words.all}<i>{counts.all.toLocaleString('en-US')}</i></button>
                <button type="button" aria-pressed={onlyBad} onClick={showBad}>{words.bad}<i>{counts.bad.toLocaleString('en-US')}</i></button>
              </div>
            )}
            <div ref={list} className={css.list} role="tree" tabIndex={0} aria-activedescendant={picked} onScroll={follow} onKeyDown={onKey}>
              <div style={{ height: first * ROW_HEIGHT }} />
              {rows.slice(first, last).map((row, index) => (
                <ListLine key={first + index} row={row} picked={picked} onPick={setChosen} onToggle={toggle} />
              ))}
              <div style={{ height: (rows.length - last) * ROW_HEIGHT }} />
            </div>
          </div>
          <div className={css.right}>{picked !== undefined && <div key={picked} className={css.detail}>{detail(picked)}</div>}</div>
        </div>
      )}
    </>
  )
}
