/** The one card of these pages: for a CLI and for a directory, always of the same size. */
import type { CSSProperties, HTMLAttributes, ReactNode } from 'react'
import { Icon } from '@openatelier/ui-brand/client/icons'
import css from './Presets.module.css'

/** So many rows a card shows; the others are in its dialog. */
export const CARD_ROWS = 3

/** What a card shows. */
export interface PresetCardProps extends Omit<HTMLAttributes<HTMLElement>, 'about' | 'title'> {
  /** Gives the card its color, as `--models-color`. */
  readonly style?: CSSProperties
  readonly tile: ReactNode
  readonly title: ReactNode
  readonly about: ReactNode
  /** Stands at the end of the head. */
  readonly end: ReactNode
  /** Rows, or a word in the middle of where they would be. */
  readonly rows: ReactNode
  readonly foot: string
  /** The foot asks for something. */
  readonly isWarning?: boolean
  /** Opens everything the card has no room for. */
  readonly all?: { readonly label: string; readonly open: () => void } | undefined
  /** The CLI or provider the head is of, when a press on it opens the menu of roles. */
  readonly isHeadSeat?: boolean
}

/**
 * Draw the card.
 * @param props - its parts, and the attributes of its box.
 * @returns the card.
 */
export function PresetCard({ tile, title, about, end, rows, foot, isWarning = false, all, isHeadSeat = false, ...box }: PresetCardProps) {
  return <section className={css.card} {...box}>
    <header className={isHeadSeat ? css.seat : undefined}>
      {tile}
      <div><h4>{title}</h4><div className={css.about}>{about}</div></div>
      {end}
    </header>
    <ul>{rows}</ul>
    <footer>
      <span data-warning={isWarning ? '' : undefined}>{foot}</span>
      {all !== undefined && <button type="button" aria-haspopup="dialog" onClick={all.open}>{all.label}<Icon name="lucide/chevron-right" size={13} /></button>}
    </footer>
  </section>
}

/** Draw one word where a card has no rows. */
export function InsteadOfRows({ icon, children }: { readonly icon: ReactNode; readonly children: string }) {
  return <li className={css.instead}>{icon}{children}</li>
}
