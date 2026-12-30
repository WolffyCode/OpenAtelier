/** The buttons of the settings pages: one with an edge, and one that is only words. */
import type { ButtonHTMLAttributes } from 'react'
import css from './SettingsParts.module.css'

type ButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'className' | 'type'>

export interface SettingsButtonProps extends ButtonProps {
  /** The one thing to do here: filled. At most one in a place. */
  readonly isPrimary?: boolean
  /** Something to do that may stand in many places at once: tinted in the main button's color, never filled. */
  readonly isSoft?: boolean
  /** What it does cannot be taken back. */
  readonly isDanger?: boolean
}

export function SettingsButton({ isPrimary = false, isSoft = false, isDanger = false, ...button }: SettingsButtonProps) {
  return <button type="button" className={css.button} data-primary={isPrimary ? '' : undefined} data-soft={isSoft ? '' : undefined}
    data-danger={isDanger ? '' : undefined} {...button} />
}

/** A link to a page of the web, which opens in the browser. */
export function SettingsLink({ href, children }: { readonly href: string; readonly children: string }) {
  return <a className={css.link} href={href} target="_blank" rel="noreferrer" title={children}>{children}</a>
}

/** A button that is only words, for what can be done within a line. */
export function SettingsTextButton(props: ButtonProps) {
  return <button type="button" className={css.textButton} {...props} />
}
