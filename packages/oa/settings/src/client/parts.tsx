/**
 * The parts every settings page is made of: cards of rows, what stands at the end of a row, notices and the question.
 * Their look is only here (SettingsParts.module.css), so all pages change together; a page draws no card, row, control
 * or question of its own.
 * @module
 */
import type { ReactNode } from 'react'
import { Icon } from '@openatelier/ui-brand/client/icons'
import { SettingsTextButton } from './buttons.tsx'
import type { DataMarks } from './rows.tsx'
import css from './SettingsParts.module.css'

export { SettingsButton, SettingsLink, SettingsTextButton } from './buttons.tsx'
export type { SettingsButtonProps } from './buttons.tsx'
export { SettingsNumber, SettingsSelect, SettingsSwitch } from './controls.tsx'
export type { SettingsNumberProps, SettingsSelectOption, SettingsSelectProps, SettingsSwitchProps } from './controls.tsx'
export { SettingsDone, SettingsHeading, SettingsSearch, SettingsUndo } from './headings.tsx'
export type { SettingsHeadingProps, SettingsSearchProps, SettingsUndoProps } from './headings.tsx'
export { SettingsQuestion } from './question.tsx'
export type { SettingsQuestionProps } from './question.tsx'
export { SettingsRow } from './rows.tsx'
export type { DataMarks, SettingsRestore, SettingsRowNote, SettingsRowProps } from './rows.tsx'

/** A card of rows. */
export interface SettingsGroupProps {
  /** Said over the card, only where the cards alone do not tell the rows apart. */
  readonly title?: string
  /** The rows. */
  readonly children: ReactNode
  readonly marks?: DataMarks
}

/**
 * Draw a card of rows, under its title when it has one.
 * @param props - the title and the rows.
 * @returns the card.
 */
export function SettingsGroup({ title, children, marks }: SettingsGroupProps) {
  return <section className={css.group} aria-label={title} {...marks}>
    {title !== undefined && <h3 className={css.title}>{title}</h3>}
    <ul className={css.rows}>{children}</ul>
  </section>
}

/**
 * Draw a value that is only read, at the end of a row; one that is too long ends in dots and shows whole in its tooltip.
 * @param props - the value.
 * @returns the value.
 */
export function SettingsValue({ children }: { readonly children: string }) {
  return <span className={css.value} title={children}>{children}</span>
}

/** Something about the whole page. */
export interface SettingsNoticeProps {
  readonly title: string
  readonly text: string
  /** Buttons at its end. */
  readonly children?: ReactNode
}

/**
 * Draw a notice over the cards of a page, with what can be done about it at its end.
 * @param props - its words and buttons.
 * @returns the notice.
 */
export function SettingsNotice({ title, text, children }: SettingsNoticeProps) {
  return <div className={css.notice} role="alert">
    <Icon name="lucide/triangle-alert" size={16} />
    <div><b>{title}</b><p>{text}</p></div>
    {children}
  </div>
}

/** What was not saved. */
export interface SettingsFailureProps {
  readonly text: string
  readonly retryLabel: string
  readonly onRetry: () => void
}

/**
 * Draw what was not saved, under the card it is about.
 * @param props - the reason and trying again.
 * @returns the line.
 */
export function SettingsFailure({ text, retryLabel, onRetry }: SettingsFailureProps) {
  return <p className={css.failure} role="alert">{text}<SettingsTextButton onClick={onRetry}>{retryLabel}</SettingsTextButton></p>
}
