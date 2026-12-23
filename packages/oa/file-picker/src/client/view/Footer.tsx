/** The path of what is selected, and below it what confirming answers. */
import { useCallback, useState, type ReactNode } from 'react'
import { Button, Menu, type MenuEntry } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { Icon } from '@openatelier/ui-brand/client/icons'
import { nameOf, shownPath } from '../model/paths.ts'
import type { Picker, PickerState } from '../model/picker.ts'
import type { PartProps } from './parts.tsx'
import { wayOf } from './Toolbar.tsx'
import { countText, type PickerTranslate } from './words.ts'
import css from './picker.module.css'

const ALL_FILES = 'all'
const ICON_PX = 12

function Count({ state, t }: Pick<PartProps, 'state' | 't'>): ReactNode {
  const { listing, look } = state
  if (listing.status !== 'complete' && listing.status !== 'partial') return null
  const hidden = look.isShowingHidden ? 0 : listing.entries.filter(entry => entry.isHidden).length
  const shown = t('count.items', { count: countText(listing.entries.length - hidden) })
  return <span className={css.count}>{shown}{hidden > 0 && t('count.hidden', { count: countText(hidden) })}</span>
}

/**
 * Draw the path: the folders on the way to what is selected, each of which can be gone to.
 * @param props - the picker.
 * @returns the path, and how many items the folder has.
 */
export function PathBar({ picker, state, t }: PartProps): ReactNode {
  const { rows, selection } = state
  const row = selection.paths.size === 1 ? rows.find(({ entry }) => selection.paths.has(entry.path)) : undefined
  const steps = [...wayOf(state), ...row !== undefined && row.depth === 0 ? [row.entry] : []]
  const isFile = row !== undefined && row.entry.kind !== 'folder'
  return (
    <div className={css.pathBar}>
      <ol>
        {steps.map(({ name, path }, index) => (
          <li key={path}>
            {index > 0 && <Icon name="lucide/chevron-right" size={ICON_PX} />}
            <button type="button" tabIndex={-1} title={path} onClick={() => { if (!isFile || path !== row.entry.path) picker.enter(path) }}>
              {index === 0 && <Icon name="lucide/hard-drive" size={ICON_PX} />}<span>{name}</span>
            </button>
          </li>
        ))}
      </ol>
      <Count state={state} t={t} />
    </div>
  )
}

const NOTHING_PICKED = { directory: 'target.reading', file: 'target.pickFile', files: 'target.pickFiles' } as const

function Target({ picker, state, t }: { readonly picker: Picker; readonly state: PickerState; readonly t: PickerTranslate }): ReactNode {
  const { mode, confirmLabel } = picker.options
  const { paths, blocker, isShownFolder } = state.target
  const [first] = paths
  const home = state.places?.known.home
  if (blocker?.type === 'unreadable') return <span data-warning>{t('target.unreadable', { name: blocker.name })}</span>
  if (blocker?.type === 'disabled') return <span data-warning>{t('target.disabled', { name: blocker.name, reason: blocker.reason })}</span>
  if (blocker !== undefined || first === undefined) return state.listing.status === 'failed' ? null : <span>{t(NOTHING_PICKED[mode])}</span>
  if (mode === 'directory') {
    return <span>{t('target.will', { action: confirmLabel })}<b>{nameOf(first)}</b> <small>{shownPath(first, home)}</small>{isShownFolder && t('target.shownFolder')}</span>
  }
  return <span>{t('target.files', { count: countText(paths.length) })}{paths.length === 1 && <> <small>{shownPath(first, home)}</small></>}</span>
}

function TypeChoice({ picker, state, t }: PartProps): ReactNode {
  const [isOpen, setOpen] = useState(false)
  const { filters = [], mode } = picker.options
  const close = useCallback((): void => { setOpen(false) }, [])
  const choose = useCallback((id: string): void => {
    setOpen(false)
    picker.setFilter(id === ALL_FILES ? undefined : filters[Number(id)])
  }, [picker, filters])
  if (filters.length === 0 || mode === 'directory') return null
  const items: readonly MenuEntry[] = [
    ...filters.map((filter, index): MenuEntry => ({ id: String(index), label: filter.label, checked: filter === state.filter })),
    { id: ALL_FILES, label: t('filter.all'), checked: state.filter === undefined },
  ]
  return (
    <Menu open={isOpen} onClose={close} items={items} portal autoFocus side="top" onSelect={choose} anchor={(
      <button type="button" className={css.types} aria-label={t('filter')} aria-haspopup="menu" aria-expanded={isOpen} data-oa-picker-types
        onClick={() => { setOpen(!isOpen) }}>
        <span>{state.filter?.label ?? t('filter.all')}</span><Icon name="lucide/chevron-down" size={ICON_PX} />
      </button>
    )} />
  )
}

/**
 * Draw the bottom row.
 * @param props - the picker.
 * @returns what confirming answers, or why it cannot, and the two buttons.
 */
export function Footer({ picker, state, t }: PartProps): ReactNode {
  const { mode, confirmLabel } = picker.options
  const { paths, blocker } = state.target
  const label = mode === 'files' && paths.length > 1 ? t('confirm.count', { label: confirmLabel, count: countText(paths.length) }) : confirmLabel
  return (
    <footer className={css.footer}>
      <TypeChoice picker={picker} state={state} t={t} />
      <div className={css.target} role="status" data-oa-picker-target><Target picker={picker} state={state} t={t} /></div>
      <Button variant="outline" size="sm" onClick={picker.cancel}>{t('cancel')}</Button>
      <Button variant="primary" size="sm" disabled={blocker !== undefined} data-oa-picker-confirm onClick={picker.confirm}>{label}</Button>
    </footer>
  )
}
