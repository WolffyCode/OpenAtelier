/** The buttons of the settings pages: one with an edge, and one that is only words. */
import type { ButtonHTMLAttributes, Ref } from 'react'
import { Icon, type IconName } from '@openatelier/ui-brand/client/icons'
import css from './SettingsParts.module.css'

/** A button of a page. */
export interface SettingsButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'className' | 'type'> {
  readonly icon?: IconName
  /** The one thing to do here: filled. At most one in a place. */
  readonly isPrimary?: boolean
  /** Something to do that may stand in many places at once: tinted in the main button's color, never filled. */
  readonly isSoft?: boolean
  /** What it does cannot be taken back. */
  readonly isDanger?: boolean
  /** For giving it the keyboard. */
  readonly ref?: Ref<HTMLButtonElement>
}

/**
 * Draw a button.
 * @param props - the button's own attributes, its icon and whether it is the main one.
 * @returns the button.
 */
export function SettingsButton({ icon, isPrimary = false, isSoft = false, isDanger = false, children, ...button }: SettingsButtonProps) {
  return <button type="button" className={css.button} data-primary={isPrimary ? '' : undefined} data-soft={isSoft ? '' : undefined}
    data-danger={isDanger ? '' : undefined} {...button}>
    {icon !== undefined && <Icon name={icon} size={16} />}{children}
  </button>
}

/**
 * Draw a link to a page of the web, which opens in the browser.
 * @param props - the address and its words.
 * @returns the link.
 */
export function SettingsLink({ href, children }: { readonly href: string; readonly children: string }) {
  return <a className={css.link} href={href} target="_blank" rel="noreferrer" title={children}>{children}</a>
}

/**
 * Draw a button that is only words, for what can be done within a line.
 * @param props - the button's own attributes; `ref` for giving it the keyboard.
 * @returns the button.
 */
export function SettingsTextButton({ isQuiet = false, ...props }: Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'className' | 'type'> & {
  readonly ref?: Ref<HTMLButtonElement>
  /** Within a sentence, looks like the words around it until it is pointed at. */
  readonly isQuiet?: boolean
}) {
  return <button type="button" className={isQuiet ? `${css.textButton} ${css.quietLink}` : css.textButton} {...props} />
}
