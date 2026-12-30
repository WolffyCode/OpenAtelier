/** Adapted from DeepSeek Harness (MIT), packages/client/ui-primitives/src/client/MenuRow.tsx. */
import { useId, type ReactNode } from 'react'
import { Icon } from '../Icon.tsx'
import css from './Menu.module.css'

interface MenuItem {
  readonly id: string
  readonly label: ReactNode
  readonly icon?: ReactNode
  /** A few words at its end. */
  readonly note?: string | undefined
  /** Set on every one of the choices that exclude each other. The one that is true has the mark. */
  readonly checked?: boolean | undefined
  readonly disabled?: boolean | undefined
  /** Why it is disabled, at its end in place of the note. */
  readonly disabledReason?: string | undefined
}

export type MenuEntry =
  | MenuItem
  | { readonly type: 'separator'; readonly id: string }
  /** The name of the rows under it. */
  | { readonly type: 'label'; readonly id: string; readonly text: string }

export function MenuRow({ entry, onSelect }: { readonly entry: MenuEntry; readonly onSelect: (id: string) => void }) {
  const noteId = useId()
  if ('type' in entry) {
    if (entry.type === 'separator') return <div className={css.separator} role="separator" />
    return <div className={css.label} role="presentation">{entry.text}</div>
  }
  const { id, label, icon, checked, disabled = false } = entry
  const note = disabled ? entry.disabledReason : entry.note
  // A disabled row keeps the focus, so that its reason can be read with the keyboard.
  return <button type="button" className={css.row} role={checked === undefined ? 'menuitem' : 'menuitemradio'} aria-checked={checked}
    aria-disabled={disabled || undefined} aria-describedby={note === undefined ? undefined : noteId}
    onClick={disabled ? undefined : () => { onSelect(id) }}>
    {icon !== undefined && <span className={css.icon} aria-hidden="true">{icon}</span>}
    <span className={css.name}>{label}</span>
    {note !== undefined && <span id={noteId} className={css.note} aria-hidden="true">{note}</span>}
    {checked === true && <Icon name="lucide/check" className={css.check} />}
  </button>
}
