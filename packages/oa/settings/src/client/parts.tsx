/**
 * The parts every settings page is made of: a titled group of rows, a row, a button, a text button and a notice. Their
 * look is only here (SettingsParts.module.css), so all pages change together; a page draws no row or group of its own.
 * @module
 */
import type { ButtonHTMLAttributes, ReactNode, Ref } from 'react'
import { Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { Icon, type IconName } from '@openatelier/ui-brand/client/icons'
import css from './SettingsParts.module.css'

/** Marks an element with `data-*` attributes, for its page to find it again. */
export type DataMarks = Readonly<Record<`data-${string}`, string | undefined>>

/** A group of rows. */
export interface SettingsGroupProps {
  readonly title: string
  /** The rows. */
  readonly children: ReactNode
  readonly marks?: DataMarks
}

/**
 * Draw a group: its title over its rows.
 * @param props - the title and the rows.
 * @returns the group.
 */
export function SettingsGroup({ title, children, marks }: SettingsGroupProps) {
  return <section className={css.group} aria-label={title} {...marks}>
    <h3 className={css.title}>{title}</h3>
    <ul className={css.rows}>{children}</ul>
  </section>
}

/** The line under the name of a row. */
export interface SettingsRowNote {
  readonly text: string
  /** Plain help, something to look at, or something that went wrong. */
  readonly tone: 'hint' | 'warn' | 'bad'
  /** What can be done about it, after the text. */
  readonly action?: ReactNode
}

/** One setting. */
export interface SettingsRowProps {
  readonly name: string
  readonly note?: SettingsRowNote | undefined
  /** It differs from its default. */
  readonly isModified?: boolean
  /** Gives the default back, offered while the pointer or the keyboard is on the row; `label` says what that is. */
  readonly restore?: { readonly label: string; readonly run: () => void } | undefined
  /** `active` while the row takes what the user does now, `asked` while another row asks for something of it. */
  readonly state?: 'active' | 'asked' | undefined
  /** The control at the end of the row. */
  readonly children?: ReactNode
  readonly marks?: DataMarks
}

/**
 * Draw a row: a name, a line under it when there is something to say, and its control. The line does not make the row
 * higher.
 * @param props - what the row says and its control.
 * @returns the row.
 */
export function SettingsRow({ name, note, isModified = false, restore, state, children, marks }: SettingsRowProps) {
  return <li className={css.row} data-modified={isModified ? '' : undefined} data-state={state} {...marks}>
    <div className={css.words}>
      <div>{name}</div>
      {note !== undefined && <p className={css.note} data-tone={note.tone} role="status">{note.text}{note.action}</p>}
    </div>
    {restore !== undefined && <Tooltip label={restore.label}>
      <button type="button" className={css.restore} aria-label={restore.label} onClick={restore.run}>
        <Icon name="lucide/rotate-ccw" size={15} />
      </button>
    </Tooltip>}
    {children}
  </li>
}

/** A button of a page. */
export interface SettingsButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'className' | 'type'> {
  readonly icon?: IconName
  /** 30 px high, 28 beside small text, 34 as an answer, or 36 beside the search field of a page. */
  readonly size?: 'small' | 'medium' | 'answer' | 'field'
}

/**
 * Draw a button with an edge.
 * @param props - the button's own attributes, its icon and size.
 * @returns the button.
 */
export function SettingsButton({ icon, size = 'medium', children, ...button }: SettingsButtonProps) {
  return <button type="button" className={css.button} data-size={size} {...button}>
    {icon !== undefined && <Icon name={icon} size={16} />}{children}
  </button>
}

/**
 * Draw a button that is only words, for what can be done within a row.
 * @param props - the button's own attributes; `ref` for giving it the keyboard.
 * @returns the button.
 */
export function SettingsTextButton(props: Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'className' | 'type'> & {
  readonly ref?: Ref<HTMLButtonElement>
}) {
  return <button type="button" className={css.textButton} {...props} />
}

/** Something about the whole page. */
export interface SettingsNoticeProps {
  readonly title: string
  readonly text: string
  /** Buttons at its end. */
  readonly children?: ReactNode
}

/**
 * Draw a notice over the rows of a page, with what can be done about it at its end.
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
