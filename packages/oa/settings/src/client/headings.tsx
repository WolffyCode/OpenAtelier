/** What stands over and around the cards of a settings page: a heading with buttons, a search field, and an undo. */
import type { ReactNode } from 'react'
import { Icon } from '@openatelier/ui-brand/client/icons'
import { SettingsTextButton } from './buttons.tsx'
import css from './SettingsHeadings.module.css'

/** A heading. */
export interface SettingsHeadingProps {
  readonly title: string
  /** Said after the title, in grey. */
  readonly note?: string | undefined
  /** The note stands under the title instead. */
  readonly isNoteUnder?: boolean
  /** Said after that, to be noticed. */
  readonly warning?: string | undefined
  /** `part` for a part of the page, `list` for one of several short lists in it. */
  readonly level?: 'part' | 'list'
  /** Stands at the end of the line. */
  readonly children?: ReactNode
}

/**
 * Draw a heading over something other than a card of rows, whose title the card itself draws.
 * @param props - its words and what stands at its end.
 * @returns the heading.
 */
export function SettingsHeading({ title, note, isNoteUnder = false, warning, level = 'part', children }: SettingsHeadingProps) {
  return <div className={css.heading} data-level={level}>
    <div className={css.words} data-stacked={isNoteUnder ? '' : undefined}>
      <h3 title={title}>{title}</h3>
      {note !== undefined && <small>{note}</small>}
    </div>
    {warning !== undefined && <small className={css.warning}>{warning}</small>}
    <span className={css.end}>{children}</span>
  </div>
}

/** A small search field over a list. */
export interface SettingsSearchProps {
  /** What it finds, said in the empty field. */
  readonly label: string
  readonly value: string
  readonly onChange: (value: string) => void
}

/**
 * Draw a search field; Escape empties it before it does anything else.
 * @param props - what is typed and what typing does.
 * @returns the field.
 */
export function SettingsSearch({ label, value, onChange }: SettingsSearchProps) {
  return <label className={css.search}>
    <Icon name="lucide/search" size={13} />
    <input type="text" aria-label={label} placeholder={label} value={value} spellCheck={false}
      onChange={(event) => { onChange(event.target.value) }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || value === '' || event.nativeEvent.isComposing) return
        event.preventDefault()
        onChange('')
      }} />
  </label>
}

/**
 * Draw what was just done at the foot of the settings.
 * @param props - its words.
 * @returns the line.
 */
export function SettingsDone({ children }: { readonly children: string }) {
  return <div className={css.undo} role="status">{children}</div>
}

/** What was just done, for as long as it can be taken back. */
export interface SettingsUndoProps {
  readonly text: string
  readonly undoLabel: string
  readonly onUndo: () => void
}

/**
 * Draw what was just done at the foot of the settings, with a way back.
 * @param props - its words and undoing it.
 * @returns the line.
 */
export function SettingsUndo({ text, undoLabel, onUndo }: SettingsUndoProps) {
  return <div className={css.undo} role="status">{text}<SettingsTextButton onClick={onUndo}>{undoLabel}</SettingsTextButton></div>
}
