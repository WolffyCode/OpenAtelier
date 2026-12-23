/** A folder as icons, as many beside each other as there is room for. */
import { useLayoutEffect, type ReactNode } from 'react'
import { TILE, tilesAcross, tilesDrawn } from '../model/drawn-range.ts'
import { draftOf, EntryIcon, NameField, NameOf, Reason, rowProps, type FolderViewProps } from './parts.tsx'
import { useLineInSight, useViewport } from './use-viewport.ts'
import css from './picker.module.css'

const ICON_PX = 48

/**
 * Draw the icons. Only those in sight are drawn.
 * @param props - the picker, what opens a menu, and what is told how many are beside each other, for the arrow keys.
 * @returns the icons.
 */
export function IconsView({ onAcross, ...props }: FolderViewProps & { readonly onAcross: (across: number) => void }): ReactNode {
  const { picker, state, t } = props
  const { rows, naming, selection } = state
  const [scroller, viewport] = useViewport()
  const across = tilesAcross(viewport.width)
  useLayoutEffect(() => { onAcross(across) }, [onAcross, across])
  const draft = draftOf(naming)
  const lead = draft === undefined ? 0 : 1
  const focus = rows.findIndex(({ entry }) => entry.path === selection.focus)
  const isFocusThere = draft === undefined && focus >= 0
  const line = isFocusThere ? Math.floor(focus / across) : lead - 1
  useLineInSight(scroller, line, TILE.height)
  const drawn = tilesDrawn(rows.length + lead, across, viewport)
  const first = Math.max(0, drawn.first - lead)
  const placeOf = (index: number) => ({ left: (index % across) * TILE.width, top: Math.floor(index / across) * TILE.height })
  return (
    <div ref={scroller} className={css.scroller} role="listbox" aria-label={t('items')} aria-multiselectable={picker.options.mode === 'files'}>
      <div className={css.all} style={{ height: drawn.height }}>
        {draft !== undefined && naming !== undefined && (
          <div className={css.tile} data-naming style={placeOf(0)}>
            <EntryIcon entry={draft} size={ICON_PX} />
            <NameField picker={picker} naming={naming} t={t} />
          </div>
        )}
        {rows.slice(first, drawn.end - lead).map((row, index) => (
          <div key={row.entry.path} className={css.tile} title={row.entry.name} style={placeOf(first + index + lead)}
            {...rowProps(row, props)}>
            <EntryIcon entry={row.entry} isClosed={row.isClosed} size={ICON_PX} />
            <NameOf row={row} picker={picker} state={state} t={t} />
            <Reason reason={row.disabledReason} />
          </div>
        ))}
      </div>
    </div>
  )
}
