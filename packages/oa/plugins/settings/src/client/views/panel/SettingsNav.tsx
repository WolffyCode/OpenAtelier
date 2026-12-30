/** The left of the settings: the way back, the search field and the tree of pages, as the model lists them. */
import { useRef, useState, type KeyboardEvent } from 'react'
import type { SettingsMark } from '@openatelier/frontend-plugin-kernel'
import { paletteVar } from '@openatelier/frontend-ui-base'
import { Icon, Tooltip } from '@openatelier/frontend-ui-react'
import type { PanelModel, PanelView, TreeRow } from '../../model/panel.ts'
import css from './SettingsPanel.module.css'

/** The name with what was typed marked in it, where it stands there as typed. */
function MarkedName({ label, query }: { readonly label: string; readonly query: string }) {
  const typed = query.trim().toLowerCase()
  const at = typed ? label.toLowerCase().indexOf(typed) : -1
  if (at < 0) return <span className={css.name}>{label}</span>
  const end = at + typed.length
  return <span className={css.name}>{label.slice(0, at)}<mark>{label.slice(at, end)}</mark>{label.slice(end)}</span>
}

/** What waits on a page: how much of it when that is counted, else a dot. */
function Mark({ text, title, tone }: SettingsMark) {
  if (text === undefined) return <span className={css.mark} role="img" aria-label={title} title={title} />
  return <span className={css.count} role="img" aria-label={title} title={title} data-bad={tone === 'bad' ? '' : undefined}>{text}</span>
}

/** The keys that close the settings. */
const closeKeys = ['Esc']

function parentIndex(rows: readonly TreeRow[], index: number) {
  return rows.findLastIndex((row, at) => at < index && row.level < rows[index]!.level)
}

interface RowProps {
  readonly row: TreeRow
  readonly query: string
  readonly takesTab: boolean
  readonly onFocus: () => void
  readonly model: PanelModel
}
function Row({ row, query, takesTab, onFocus, model }: RowProps) {
  const { isExpanded } = row
  const isFoldable = isExpanded !== undefined
  return <div className={css.row} role="treeitem" aria-level={row.level} aria-expanded={isExpanded} aria-selected={row.isCurrent}
    aria-label={row.label} title={row.level === 1 ? undefined : row.label} tabIndex={takesTab ? 0 : -1} data-oa-settings-row={row.id}
    data-holds-current={row.holdsCurrent || undefined} data-oa-autofocus={takesTab ? '' : undefined}
    onFocus={onFocus} onClick={() => { model.press(row) }}>
    {row.level < 3 && <span className={css.arrow} onClick={(event) => {
      if (!isFoldable) return
      event.stopPropagation()
      model.toggle(row.id)
    }}>{isFoldable && <Icon name={isExpanded ? 'lucide/chevron-down' : 'lucide/chevron-right'} size={13} />}</span>}
    {row.glyph !== undefined && <span className={css.icon} style={row.color === undefined ? undefined : { color: paletteVar(row.color) }}>
      <Icon name={row.glyph} size={16} />
    </span>}
    <MarkedName label={row.label} query={query} />
    {row.mark && <Mark {...row.mark} />}
  </div>
}

export function SettingsNav({ model, view, close }: {
  readonly model: PanelModel
  readonly view: PanelView
  readonly close: () => void
}) {
  const { tree: rows, query } = view
  const field = useRef<HTMLInputElement>(null)
  const tree = useRef<HTMLDivElement>(null)
  const [focusedId, setFocusedId] = useState<string>()
  const isSearching = query.trim() !== ''
  // One row takes Tab: the one the keyboard was on last, else the one shown as current.
  const tabRow = rows.find(row => row.id === focusedId) ?? rows.find(row => row.isCurrent) ?? rows[0]

  /** The rows are the only children of the tree, in the same order. */
  function focusRow(index: number) {
    const row = tree.current?.children[index]
    if (row instanceof HTMLElement) row.focus()
  }
  function onFieldKey(event: KeyboardEvent) {
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Escape' && query !== '') {
      event.preventDefault()
      model.search('')
      return
    }
    const target = isSearching ? rows.find(row => row.isFound) : tabRow
    const opens = event.key === 'Enter' && isSearching
    if (!target || (event.key !== 'ArrowDown' && !opens)) return
    event.preventDefault()
    focusRow(rows.indexOf(target))
    if (opens) model.press(target)
  }
  function onTreeKey(event: KeyboardEvent) {
    const index = rows.findIndex(row => row.id === focusedId)
    const row = rows[index]
    const isPlain = !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey
    if (!row || !isPlain) return
    const canFold = !isSearching && row.isExpanded !== undefined
    switch (event.key) {
      case 'ArrowDown': focusRow(index + 1); break
      case 'ArrowUp': focusRow(index - 1); break
      case 'Home': focusRow(0); break
      case 'End': focusRow(rows.length - 1); break
      case 'ArrowRight':
        if (row.isExpanded) focusRow(index + 1)
        else if (canFold) model.toggle(row.id)
        break
      case 'ArrowLeft':
        if (canFold && row.isExpanded) model.toggle(row.id)
        else focusRow(parentIndex(rows, index))
        break
      case 'Enter':
      case ' ': model.press(row); break
      default: return
    }
    event.preventDefault()
  }

  return <div className={css.nav}>
    <Tooltip label="回到画布" shortcutKeys={closeKeys} side="right">
      <button className={css.back} type="button" aria-label="回到画布" onClick={close}>
        <Icon name="lucide/arrow-left" size={16} /><span>回到画布</span>
      </button>
    </Tooltip>
    <label className={css.field}>
      <Icon name="lucide/search" size={16} />
      <input ref={field} type="text" role="searchbox" aria-label="搜索设置" placeholder="搜索设置" value={query}
        onChange={(event) => { model.search(event.target.value) }} onKeyDown={onFieldKey} />
      {query !== '' && <button type="button" aria-label="清掉" onClick={() => {
        model.search('')
        field.current?.focus()
      }}><Icon name="lucide/x" size={12} /></button>}
    </label>
    <div ref={tree} className={css.tree} role="tree" aria-label="设置" onKeyDown={onTreeKey}>
      {rows.map(row => <Row key={row.id} row={row} query={query} takesTab={row === tabRow} model={model}
        onFocus={() => { setFocusedId(row.id) }} />)}
    </div>
    {rows.length === 0 && <p className={css.none} role="status">没找到“{query.trim()}”</p>}
  </div>
}
