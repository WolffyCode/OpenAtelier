/** The one frame around a Markdown table: how it is ruled, its numbers as a chart, and copying it. */
import { useCallback, useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from 'react'
import clsx from 'clsx'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import {
  IconChartBarOutlineRegular, IconChartLineOutlineRegular, IconChartPieOutlineRegular, IconCheckOutlineRegular,
  IconCopyOutlineRegular, IconTableGridOutlineRegular, IconTableRowsOutlineRegular,
} from '../icons/index.tsx'
import { Tooltip } from '../Tooltip.tsx'
import { useClipboardCopy } from '../use-clipboard-copy.ts'
import { TableChart } from './TableChart.tsx'
import { chartKinds, type ChartKind, type TableChart as TableChartData } from './table-data.ts'
import css from './MarkdownTable.module.css'

/** Localized words of a table's actions. */
export interface MarkdownTableLabels {
  /** Ruled on every side. */
  grid: string
  /** Ruled between the rows alone. */
  rows: string
  bar: string
  line: string
  pie: string
  /** The pie's slices that share one color. */
  other: string
  copy: string
  copied: string
}

/** The keys of the shared dictionary a table's words come from. */
type MarkdownTableKey = 'table.grid' | 'table.rows' | 'table.bar' | 'table.line' | 'table.pie' | 'table.other' | 'copy' | 'copied'

/**
 * A table's words in the owner's language.
 * @param t - the owner's locale seat; every seat carries the shared dictionary.
 * @returns the words.
 */
export function markdownTableLabels(t: (key: MarkdownTableKey) => string): MarkdownTableLabels {
  return {
    grid: t('table.grid'), rows: t('table.rows'), bar: t('table.bar'), line: t('table.line'), pie: t('table.pie'),
    other: t('table.other'), copy: t('copy'), copied: t('copied'),
  }
}

/** How tables are ruled. */
type TableLook = 'grid' | 'rows'

/** The look the user picked last; every table has it, in conversations and in files, now and after a restart. */
const tableLook = createSnapshotStore<TableLook>('grid', { flush: 'sync', persist: { name: 'dsh.markdown.table-look' } })
const subscribeLook = (listener: () => void): (() => void) => tableLook.subscribe(listener)
const currentLook = (): TableLook => tableLook.getSnapshot()

const LOOKS = [['grid', IconTableGridOutlineRegular], ['rows', IconTableRowsOutlineRegular]] as const
const CHART_ICONS = { bar: IconChartBarOutlineRegular, line: IconChartLineOutlineRegular, pie: IconChartPieOutlineRegular }

/** One action over the table; it hands back what it stands for. */
function TableAction<Value extends string>({ label, value, pressed, onPick, children }: {
  label: string
  value: Value
  pressed?: boolean
  onPick: (value: Value) => void
  children: ReactNode
}): ReactNode {
  const pick = (): void => { onPick(value) }
  return (
    <Tooltip label={label} side="top" portal>
      <button type="button" className={css.action} aria-label={label} aria-pressed={pressed} onClick={pick}>{children}</button>
    </Tooltip>
  )
}

/** Whether the table is wider than its place, whether it is scrolled to its end, and how far its heading can move down it. */
interface TableOverflow {
  readonly isOver: boolean
  readonly isAtEnd: boolean
  readonly headTravel: number
}

const FITS: TableOverflow = { isOver: false, isAtEnd: true, headTravel: 0 }

function measureOverflow(frame: HTMLElement): TableOverflow {
  const isOver = frame.scrollWidth > frame.clientWidth + 1
  if (!isOver) return FITS
  const headHeight = frame.querySelector('thead')?.offsetHeight ?? 0
  return {
    isOver, isAtEnd: frame.scrollLeft + frame.clientWidth >= frame.scrollWidth - 1, headTravel: frame.clientHeight - headHeight,
  }
}

function isSameOverflow(left: TableOverflow, right: TableOverflow): boolean {
  return left.isOver === right.isOver && left.isAtEnd === right.isAtEnd && left.headTravel === right.headTravel
}

/**
 * Frame one table.
 * @param props.chart - its numbers; undefined when it has none to draw or is still being written.
 * @param props.copyText - the table as tab-separated text.
 * @param props.labels - the actions' words; without them the table has no actions.
 * @param props.streaming - whether the table is still being written; its actions then wait.
 * @param props.children - the `table` element.
 * @returns the framed table.
 */
export function MarkdownTable({ chart, copyText, labels, streaming, children }: {
  chart: TableChartData | undefined
  copyText: string
  labels: MarkdownTableLabels | undefined
  streaming: boolean
  children: ReactNode
}): ReactNode {
  const look = useSyncExternalStore(subscribeLook, currentLook, currentLook)
  const [shownChart, setShownChart] = useState<ChartKind>()
  const { copied, onCopy } = useClipboardCopy(copyText)
  const scroller = useRef<HTMLDivElement>(null)
  const [overflow, setOverflow] = useState(FITS)
  const kinds = chartKinds(chart)
  // A chart whose numbers are gone falls back to the table.
  const drawn = chart !== undefined && shownChart !== undefined && kinds.includes(shownChart) ? shownChart : undefined

  const measure = useCallback(() => {
    const element = scroller.current
    if (element === null) return
    const next = measureOverflow(element)
    setOverflow(current => isSameOverflow(current, next) ? current : next)
  }, [])
  useLayoutEffect(() => {
    measure()
    const element = scroller.current
    if (element === null || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    if (element.firstElementChild !== null) observer.observe(element.firstElementChild)
    return () => { observer.disconnect() }
  }, [measure, drawn, look])

  const showLook = useCallback((picked: TableLook): void => {
    setShownChart(undefined)
    tableLook.set(picked)
  }, [])
  const headMotion = overflow.isOver ? { '--dsl-table-head-travel': `${overflow.headTravel}px` } as CSSProperties : undefined
  const table = (
    <div ref={scroller} className={css.scroll} tabIndex={overflow.isOver ? 0 : undefined} onScroll={measure}>{children}</div>
  )
  return (
    <div className={clsx('md-table', css.table, overflow.isOver && css.over, overflow.isAtEnd && css.atEnd)}
      data-table-look={look} data-table-view={drawn ?? 'table'} style={headMotion}>
      {labels !== undefined && !streaming && (
        <div className={css.actions}>
          {LOOKS.map(([name, Icon]) => (
            <TableAction key={name} label={labels[name]} value={name} pressed={drawn === undefined && look === name} onPick={showLook}>
              <Icon size={14} />
            </TableAction>
          ))}
          {kinds.length > 0 && <i />}
          {kinds.map((kind) => {
            const Icon = CHART_ICONS[kind]
            return (
              <TableAction key={kind} label={labels[kind]} value={kind} pressed={drawn === kind} onPick={setShownChart}>
                <Icon size={14} />
              </TableAction>
            )
          })}
          <i />
          <TableAction label={copied ? labels.copied : labels.copy} value="copy" onPick={onCopy}>
            {copied ? <IconCheckOutlineRegular size={14} /> : <IconCopyOutlineRegular size={14} />}
          </TableAction>
        </div>
      )}
      <div className={css.frame}>
        {drawn !== undefined && chart !== undefined
          ? <div className={css.chart}><TableChart kind={drawn} chart={chart} otherLabel={labels?.other ?? ''} /></div>
          : table}
      </div>
    </div>
  )
}
