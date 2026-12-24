/** The left of the settings panel: the way back, the search field and the tree of pages, as the model lists them. */
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode, type SyntheticEvent } from 'react'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'
import { Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { Icon } from '@openatelier/ui-brand/client/icons'
import { paletteVar } from '@openatelier/ui-brand/client/palette'
import type { SettingsHostProps, SettingsMarkCount } from '../contract.ts'
import type { SettingsRow, SettingsView } from './settings-model.ts'
import css from './SettingsPanel.module.css'

/** What the user can do at the left. */
export interface SettingsNavActions extends Pick<SettingsHostProps, 'showHost'> {
  readonly open: (pageId: string) => void
  readonly close: () => void
  readonly toggle: (key: string) => void
  readonly search: (query: string) => void
  /** Hand over how the search field takes the keyboard; returns taking it back. */
  readonly bindSearchField: (focus: () => void) => () => void
}

interface SettingsNavProps extends Omit<SettingsNavActions, 'showHost'> {
  readonly view: SettingsView
  /** Which host is shown, and turning to another. */
  readonly hostSwitch: ReactNode
  readonly closeKeys: readonly string[]
  readonly t: TranslateNS<'oaSettings'>
}

/** The name with what was typed marked in it, where it stands there as typed. */
function MarkedName({ label, query }: { label: string; query: string }) {
  const typed = query.trim().toLowerCase()
  const at = typed === '' ? -1 : label.toLowerCase().indexOf(typed)
  if (at < 0) return <span className={css.name}>{label}</span>
  const end = at + typed.length
  return <span className={css.name}>{label.slice(0, at)}<mark>{label.slice(at, end)}</mark>{label.slice(end)}</span>
}

/** What waits on a page: how much of it when that is counted, else a dot. */
function Mark({ label, count }: { readonly label: string; readonly count: SettingsMarkCount | undefined }) {
  if (count === undefined) return <span className={css.mark} role="img" aria-label={label} title={label} />
  return <span className={css.count} role="img" aria-label={label} title={label} data-bad={count.isBad ? '' : undefined}>{count.value}</span>
}

/** What is pressed in a control within a row is not for the row. */
const keepFromRow = (event: SyntheticEvent): void => { event.stopPropagation() }

/** @returns the index of the row a row is under; -1 for a group. */
function parentIndex(rows: readonly SettingsRow[], index: number): number {
  const level = rows[index]?.level ?? 1
  return rows.findLastIndex((row, at) => at < index && row.level < level)
}

/** Draw the left of the panel.
 * @param props - what the model shows, the host switch, and what the user can do.
 * @returns the navigation.
 */
export function SettingsNav({ view, hostSwitch, closeKeys, t, open, close, toggle, search, bindSearchField }: SettingsNavProps) {
  const { rows, query } = view
  const field = useRef<HTMLInputElement>(null)
  const tree = useRef<HTMLDivElement>(null)
  const [focusedKey, setFocusedKey] = useState<string>()
  useEffect(() => bindSearchField(() => {
    field.current?.focus()
    field.current?.select()
  }), [bindSearchField])
  const isSearching = query.trim() !== ''
  // One row takes Tab: the one the keyboard was on last, else the one shown as current.
  const tabKey = [rows.find(row => row.key === focusedKey), rows.find(row => row.isCurrent), rows[0]]
    .find(row => row !== undefined)?.key

  /** The rows are the only children of the tree, in the same order. */
  const focusRow = (index: number): void => {
    const row = tree.current?.children[index]
    if (row instanceof HTMLElement) row.focus()
  }
  const press = (row: SettingsRow): void => {
    if (row.pageId === undefined) toggle(row.key)
    else open(row.pageId)
  }
  const firstFound = rows.findIndex(row => row.isFound)
  const onFieldKey = (event: KeyboardEvent): void => {
    if (event.nativeEvent.isComposing) return
    const target = isSearching ? firstFound : rows.findIndex(row => row.key === tabKey)
    const row = rows[target]
    if (row === undefined) return
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      focusRow(target)
    }
    if (event.key === 'Enter' && isSearching) {
      event.preventDefault()
      focusRow(target)
      press(row)
    }
  }
  const onTreeKey = (event: KeyboardEvent): void => {
    const index = rows.findIndex(row => row.key === focusedKey)
    const row = rows[index]
    const isPlain = !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey
    if (row === undefined || !isPlain) return
    const canFold = !isSearching && row.isExpanded !== undefined
    const actions: Readonly<Record<string, () => void>> = {
      'ArrowDown': () => { focusRow(index + 1) },
      'ArrowUp': () => { focusRow(index - 1) },
      'Home': () => { focusRow(0) },
      'End': () => { focusRow(rows.length - 1) },
      'ArrowRight': () => {
        if (row.isExpanded) focusRow(index + 1)
        else if (canFold) toggle(row.key)
      },
      'ArrowLeft': () => {
        if (canFold && row.isExpanded) toggle(row.key)
        else focusRow(parentIndex(rows, index))
      },
      'Enter': () => { press(row) },
      ' ': () => { press(row) },
    }
    const action = actions[event.key]
    if (action === undefined) return
    event.preventDefault()
    action()
  }
  return <div className={css.nav}>
    <Tooltip label={t('back')} shortcutKeys={closeKeys} side="right">
      <button className={css.back} type="button" aria-label={t('back')} onClick={close}>
        <Icon name="lucide/arrow-left" size={16} /><span>{t('back')}</span>
      </button>
    </Tooltip>
    <label className={css.field}>
      <Icon name="lucide/search" size={16} />
      <input ref={field} type="text" role="searchbox" aria-label={t('search')} placeholder={t('search')} value={query}
        onChange={(event) => { search(event.target.value) }} onKeyDown={onFieldKey} />
      {query !== '' && <button type="button" aria-label={t('search.clear')} onClick={() => {
        search('')
        field.current?.focus()
      }}><Icon name="lucide/x" size={12} /></button>}
    </label>
    <div ref={tree} className={css.tree} role="tree" aria-label={t('title')} onKeyDown={onTreeKey}>
      {rows.map((row) => {
        const isHost = row.group === 'host'
        return <div key={row.key} className={css.row} role="treeitem" aria-level={row.level} aria-expanded={row.isExpanded}
          aria-selected={row.isCurrent} aria-label={row.label}
          title={row.pageId === undefined ? undefined : row.label} tabIndex={row.key === tabKey ? 0 : -1}
          data-oa-settings-row={row.key} data-holds-current={row.holdsCurrent || undefined}
          data-modal-autofocus={row.key === tabKey ? '' : undefined}
          onFocus={() => { setFocusedKey(row.key) }} onClick={() => { press(row) }}>
          {row.level < 3 && <span className={css.arrow} onClick={(event) => {
            if (row.isExpanded === undefined) return
            event.stopPropagation()
            toggle(row.key)
          }}>{row.isExpanded !== undefined && <Icon name={row.isExpanded ? 'lucide/chevron-down' : 'lucide/chevron-right'} size={13} />}</span>}
          {row.icon !== undefined && <span className={css.icon}
            style={row.iconColor === undefined ? undefined : { color: paletteVar(row.iconColor) }}>
            <Icon name={row.icon} size={16} />
          </span>}
          <MarkedName label={row.label} query={query} />
          {row.mark !== undefined && <Mark label={row.mark} count={row.markCount} />}
          {isHost && <div className={css.host} onClick={keepFromRow} onKeyDown={keepFromRow} onFocus={keepFromRow}>{hostSwitch}</div>}
        </div>
      })}
    </div>
    {rows.length === 0 && <p className={css.none} role="status">{t('search.none', { query: query.trim() })}</p>}
  </div>
}
