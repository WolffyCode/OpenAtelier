/** The frame every page of Settings is drawn in: its title, and each group of settings as a titled card. */
import { useId } from 'react'
import type { ReactNode } from 'react'
import clsx from 'clsx'
import css from './SettingsPage.module.css'

/**
 * Draw a page.
 * @param props - its title and its groups.
 * @returns the page.
 */
export function SettingsPage({ title, children }: { readonly title: string; readonly children: ReactNode }): ReactNode {
  return <div className={css.page}>
    <h2 className={css.title}>{title}</h2>
    {children}
  </div>
}

/** Props of {@link SettingsGroup}. */
export interface SettingsGroupProps {
  readonly title: string
  /** For what only this page needs of the whole group. */
  readonly className?: string | undefined
  /** For what only this page needs of the card around the settings. */
  readonly cardClassName?: string | undefined
  readonly children: ReactNode
}

/**
 * Draw one group, named by its title.
 * @param props - its title and settings.
 * @returns the group.
 */
export function SettingsGroup({ title, className, cardClassName, children }: SettingsGroupProps): ReactNode {
  const id = useId()
  return <section className={clsx(css.group, className)} aria-labelledby={id}>
    <h3 id={id} className={css.groupTitle}>{title}</h3>
    <div className={clsx(css.card, cardClassName)}>{children}</div>
  </section>
}
