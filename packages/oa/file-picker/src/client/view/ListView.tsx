/** A folder as a list: name, date, size and kind, with folders that open in place. */
import { useState, type ReactNode } from 'react'
import { Icon } from '@openatelier/ui-brand/client/icons'
import { ROW_HEIGHT, rowsDrawn } from '../model/drawn-range.ts'
import type { OrderKey } from '../model/entries.ts'
import type { PickerRow } from '../model/rows.ts'
import { draftOf, EntryIcon, NameField, NameOf, Reason, rowProps, type FolderViewProps, type PartProps } from './parts.tsx'
import { useLineInSight, useViewport } from './use-viewport.ts'
import { dateText, kindText, sizeText } from './words.ts'
import css from './picker.module.css'

const COLUMNS: readonly OrderKey[] = ['name', 'modified', 'size', 'kind']
const INDENT_PX = 16
const ICON_PX = 16
const SIGN_PX = 12

function Head({ picker, state, t }: PartProps): ReactNode {
  const { by, isReversed } = state.look.order
  const direction = isReversed ? 'descending' : 'ascending'
  return (
    <div className={css.listHead} role="row">
      {COLUMNS.map(column => (
        <span key={column} role="columnheader" aria-sort={column === by ? direction : undefined}>
          <button type="button" tabIndex={-1} onClick={() => { picker.setOrder({ by: column, isReversed: column === by && !isReversed }) }}>
            {t(`order.${column}`)}
            {column === by && <Icon name={isReversed ? 'general/chevronDown' : 'general/chevronUp'} size={SIGN_PX} />}
          </button>
        </span>
      ))}
    </div>
  )
}

function Twisty({ row, picker, state }: Omit<PartProps, 't'> & { readonly row: PickerRow }): ReactNode {
  const { entry, isClosed } = row
  if (entry.kind !== 'folder' || isClosed) return <span className={css.twisty} />
  const isOpen = state.expanded.has(entry.path)
  return (
    <button type="button" tabIndex={-1} className={css.twisty} aria-expanded={isOpen} aria-label={entry.name}
      onDoubleClick={(event) => { event.stopPropagation() }}
      onClick={(event) => {
        event.stopPropagation()
        picker.setOpen(entry.path, !isOpen)
      }}><Icon name="lucide/chevron-right" size={SIGN_PX} /></button>
  )
}

/**
 * Draw the list. Only the rows in sight are drawn.
 * @param props - the picker, and what opens a menu.
 * @returns the list.
 */
export function ListView(props: FolderViewProps): ReactNode {
  const { picker, state, t } = props
  const { rows, naming, selection } = state
  const [scroller, viewport] = useViewport()
  const [now] = useState(() => Date.now())
  const draft = draftOf(naming)
  // What is being made stands before everything else.
  const lead = draft === undefined ? 0 : 1
  const focus = rows.findIndex(({ entry }) => entry.path === selection.focus)
  useLineInSight(scroller, draft === undefined ? focus : 0, ROW_HEIGHT)
  const drawn = rowsDrawn(rows.length + lead, viewport)
  const first = Math.max(0, drawn.first - lead)
  return (
    <>
      <Head picker={picker} state={state} t={t} />
      <div ref={scroller} className={css.scroller} role="listbox" aria-label={t('items')} aria-multiselectable={picker.options.mode === 'files'}>
        <div className={css.all} style={{ height: drawn.height }}>
          {draft !== undefined && naming !== undefined && (
            <div className={css.row} data-naming style={{ top: 0 }}>
              <span className={css.name}>
                <span className={css.twisty} />
                <EntryIcon entry={draft} size={ICON_PX} />
                <NameField picker={picker} naming={naming} t={t} />
              </span>
            </div>
          )}
          {rows.slice(first, drawn.end - lead).map((row, index) => (
            <div key={row.entry.path} className={css.row} style={{ top: (first + index + lead) * ROW_HEIGHT }} {...rowProps(row, props)}>
              <span className={css.name} style={{ paddingInlineStart: row.depth * INDENT_PX }}>
                <Twisty row={row} picker={picker} state={state} />
                <EntryIcon entry={row.entry} isClosed={row.isClosed} size={ICON_PX} />
                <NameOf row={row} picker={picker} state={state} t={t} />
                <Reason reason={row.disabledReason} />
              </span>
              <span className={css.fact}>{dateText(row.entry.modifiedMs, now, t)}</span>
              <span className={css.fact}>{sizeText(row.entry, t)}</span>
              <span className={css.fact}>{kindText(row.entry, t)}</span>
            </div>
          ))}
        </div>
      </div>
    </>
  )
}
