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
export { SettingsDialog } from './dialog.tsx'
export { SettingsField, SettingsFields, SettingsFoot } from './form.tsx'
export type { SettingsFieldProps, SettingsFootProps } from './form.tsx'
export type { SettingsDialogProps } from './dialog.tsx'
export {
  SettingsAddButton, SettingsBar, SettingsChips, SettingsFinder, SettingsItemButton, SettingsItemSwitch, SettingsItemTextButton,
  SettingsNothing, SettingsProgressLine, SettingsRefresh, SettingsSaid, SettingsSpinner, SettingsTabs, useMinutesSince,
} from './gallery.tsx'
export type {
  SettingsAddButtonProps, SettingsBarProps, SettingsChip, SettingsChipsProps, SettingsFinderProps, SettingsNothingProps,
  SettingsRefreshProps, SettingsTab, SettingsTabsProps,
} from './gallery.tsx'
export { SettingsListEnd, SettingsTile, useListLimit } from './lazy.tsx'
export type { ListLimit } from './lazy.tsx'
export { SettingsQuestion } from './question.tsx'
export type { SettingsQuestionProps } from './question.tsx'
export { SettingsRow } from './rows.tsx'
export { useSaving } from './saving.ts'
export type { Saving } from './saving.ts'
export { nameInheritedValue } from './value-text.ts'
export type { ValueWords } from './value-text.ts'
export type { DataMarks, SettingsRestore, SettingsRowNote, SettingsRowProps } from './rows.tsx'

/** A card of rows. */
export interface SettingsGroupProps {
  /** Said over the card, only where the cards alone do not tell the rows apart. */
  readonly title?: string
  /** One sentence under the title; the group then stands further from the one before it. */
  readonly about?: string
  /** The rows. */
  readonly children: ReactNode
  readonly marks?: DataMarks
}

/**
 * Draw a card of rows, under its title when it has one.
 * @param props - the title and the rows.
 * @returns the card.
 */
export function SettingsGroup({ title, about, children, marks }: SettingsGroupProps) {
  return <SettingsPart title={title} about={about} marks={marks}><ul className={css.rows}>{children}</ul></SettingsPart>
}

/** A part of a page that is not a card of rows. */
export interface SettingsPartProps extends Omit<SettingsGroupProps, 'title' | 'about' | 'marks'> {
  readonly title?: string | undefined
  readonly about?: string | undefined
  readonly marks?: DataMarks | undefined
}

/**
 * Draw a part of a page under its title.
 * @param props - the title, a sentence on it and what the part holds.
 * @returns the part.
 */
export function SettingsPart({ title, about, children, marks }: SettingsPartProps) {
  return <section className={about === undefined ? css.group : `${css.group} ${css.explained}`} aria-label={title} {...marks}>
    {title !== undefined && <h3 className={css.title}>{title}</h3>}
    {about !== undefined && <p className={css.about}>{about}</p>}
    {children}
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
  /** Nothing is wrong: something is being done, and this much of a hundred is. */
  readonly percent?: number
}

/**
 * Draw a notice over the cards of a page, with what can be done about it at its end.
 * @param props - its words and buttons.
 * @returns the notice.
 */
export function SettingsNotice({ title, text, children, percent }: SettingsNoticeProps) {
  const isNews = percent !== undefined
  return <div className={css.notice} role={isNews ? 'status' : 'alert'} data-news={isNews ? '' : undefined}>
    <Icon name={isNews ? 'general/refresh' : 'lucide/triangle-alert'} size={16} />
    <div>
      <b>{title}</b><p>{text}</p>
      {isNews && <span className={css.progress}><i style={{ width: `${String(percent)}%` }} /></span>}
    </div>
    {children}
  </div>
}

/** What a page shows of settings the Host keeps. */
export interface SettingsLinkedProps {
  /** The Host is not connected, so nothing can be changed. */
  readonly isOffline: boolean
  readonly offlineTitle: string
  readonly offlineText: string
  readonly children: ReactNode
}

/**
 * Draw settings the Host keeps: greyed out under a notice while it is away.
 * @param props - whether it is, the words for it and the settings.
 * @returns the settings.
 */
export function SettingsLinked({ isOffline, offlineTitle, offlineText, children }: SettingsLinkedProps) {
  return <>
    {isOffline && <SettingsNotice title={offlineTitle} text={offlineText} />}
    <div className={css.linked} inert={isOffline} data-offline={isOffline ? '' : undefined}>{children}</div>
  </>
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
