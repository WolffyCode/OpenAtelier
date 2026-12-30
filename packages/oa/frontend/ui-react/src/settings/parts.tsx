/**
 * The parts every settings page is made of: cards of rows, what stands at the end of a row, notices and the question.
 * Their look is only here, so all pages change together. A page draws no card, row, control or question of its own.
 */
import type { ReactNode } from 'react'
import { Icon } from '../Icon.tsx'
import css from './SettingsParts.module.css'

/** Marks an element with `data-*` attributes, for its page to find it again. */
export type DataMarks = Readonly<Record<`data-${string}`, string | undefined>>

/** A card of rows. */
export function SettingsGroup({ children, marks }: { readonly children: ReactNode; readonly marks?: DataMarks }) {
  return <section className={css.group} {...marks}><ul className={css.rows}>{children}</ul></section>
}

/** A value that is only read, at the end of a row. One that is too long ends in dots and shows whole in its tooltip. */
export function SettingsValue({ children }: { readonly children: string }) {
  return <span className={css.value} title={children}>{children}</span>
}

/** Something about the whole page, over its cards. */
export function SettingsNotice({ title, text }: { readonly title: string; readonly text: string }) {
  return <div className={css.notice} role="alert">
    <Icon name="lucide/triangle-alert" size={16} />
    <div><b>{title}</b><p>{text}</p></div>
  </div>
}
