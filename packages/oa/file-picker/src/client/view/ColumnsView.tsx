/** A folder as the last of a row of columns, each showing what is in the item selected in the one before it. */
import { useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react'
import { Icon } from '@openatelier/ui-brand/client/icons'
import { ROW_HEIGHT, rowsDrawn } from '../model/drawn-range.ts'
import { folderOf, shownPath } from '../model/paths.ts'
import type { PickerColumn, PickerRow } from '../model/rows.ts'
import { EntryIcon, EntryName, Reason, rowProps, type FolderViewProps, type PartProps } from './parts.tsx'
import { useLineInSight, useViewport } from './use-viewport.ts'
import { countText, dateText, kindText, sizeText } from './words.ts'
import css from './picker.module.css'

const ICON_PX = 16
const PREVIEW_ICON_PX = 64
const SIGN_PX = 12

/** What an item of another column than the folder shown answers: that column's folder is shown first. */
function besideProps(row: PickerRow, column: PickerColumn, { picker, state, openMenu }: Omit<FolderViewProps, 't'>) {
  const { entry, refusal } = row
  const enter = (): void => { picker.enter(column.folder, refusal === undefined ? entry.path : undefined) }
  return {
    ...rowProps(row, { picker, state, openMenu }),
    'aria-selected': column.leadsTo === entry.path,
    'onClick': () => {
      if (refusal === undefined) enter()
      else picker.press(row, 'only')
    },
    'onContextMenu': (event: MouseEvent) => {
      event.preventDefault()
      event.stopPropagation()
      enter()
      openMenu([entry.path], { x: event.clientX, y: event.clientY })
    },
  } as const
}

function Column({ column, ...props }: FolderViewProps & { readonly column: PickerColumn }): ReactNode {
  const { state, t } = props
  const { rows, listing, folder, leadsTo } = column
  const isShown = folder === state.folder
  const [scroller, viewport] = useViewport()
  const marked = isShown ? state.selection.focus : leadsTo
  useLineInSight(scroller, rows.findIndex(({ entry }) => entry.path === marked), ROW_HEIGHT)
  const drawn = rowsDrawn(rows.length, viewport)
  return (
    <div ref={scroller} className={css.column} role="listbox" aria-label={folder} data-shown={isShown || undefined}>
      {listing.status === 'failed' && <p className={css.columnNote}>{t(`list.${listing.failure ?? 'failed'}`)}</p>}
      {listing.status === 'complete' && rows.length === 0 && <p className={css.columnNote}>{t('empty')}</p>}
      <div className={css.all} style={{ height: drawn.height }}>
        {rows.slice(drawn.first, drawn.end).map((row, index) => (
          <div key={row.entry.path} className={css.columnRow} style={{ top: (drawn.first + index) * ROW_HEIGHT }}
            {...isShown ? rowProps(row, props) : besideProps(row, column, props)}>
            <EntryIcon entry={row.entry} isClosed={row.isClosed} size={ICON_PX} />
            <EntryName name={row.entry.name} hit={row.hit} />
            <Reason reason={row.disabledReason} />
            {row.entry.kind === 'folder' && !row.isClosed && <Icon name="lucide/chevron-right" size={SIGN_PX} className={css.leads ?? ''} />}
          </div>
        ))}
      </div>
    </div>
  )
}

/** What is known of the one item selected; nothing is read from it. */
function Preview({ state, t }: Pick<PartProps, 'state' | 't'>): ReactNode {
  const [now] = useState(() => Date.now())
  const { rows, columns, selection, places } = state
  const row = selection.paths.size === 1 ? rows.find(({ entry }) => selection.paths.has(entry.path)) : undefined
  if (row === undefined) return null
  const { entry, isClosed } = row
  const own = columns.find(column => column.folder === entry.path)
  const isCounted = own?.listing.status === 'complete'
  const amount = isCounted ? t('count.items', { count: countText(own.rows.length) }) : sizeText(entry, t)
  return (
    <div className={css.preview}>
      <EntryIcon entry={entry} isClosed={isClosed} size={PREVIEW_ICON_PX} />
      <b>{entry.name}</b>
      <span>{kindText(entry, t)} · {amount}</span>
      <dl>
        <dt>{t('preview.modified')}</dt><dd>{dateText(entry.modifiedMs, now, t)}</dd>
        <dt>{t('preview.where')}</dt><dd>{shownPath(folderOf(entry.path) ?? entry.path, places?.known.home)}</dd>
      </dl>
    </div>
  )
}

/**
 * Draw the columns.
 * @param props - the picker, and what opens a menu.
 * @returns the columns, with the last in sight.
 */
export function ColumnsView(props: FolderViewProps): ReactNode {
  const { state, t } = props
  const strip = useRef<HTMLDivElement>(null)
  const last = state.columns.map(column => column.folder).join('\n')
  const selected = state.selection.focus
  useLayoutEffect(() => {
    if (strip.current !== null) strip.current.scrollLeft = strip.current.scrollWidth
  }, [last, selected])
  return (
    <div ref={strip} className={css.columns} role="group" aria-label={t('items')}>
      {state.columns.map(column => <Column key={column.folder} column={column} {...props} />)}
      <Preview state={state} t={t} />
    </div>
  )
}
