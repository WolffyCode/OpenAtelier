/** The box with everything a card has no room for. What is changed in it holds at once. */
import { useState, type CSSProperties } from 'react'
import { SettingsDialog, SettingsFinder, SettingsNothing } from '@openatelier/settings/client/parts'
import type { Place, PresetPartProps } from './part-props.ts'
import css from './Presets.module.css'
import type { Seat } from './seats.ts'
import { SeatRow } from './SeatRow.tsx'

/** So many are found at a glance. */
const FOUND_AT_A_GLANCE = 6

/** What the box shows. */
export interface AllSeatsProps extends PresetPartProps {
  readonly title: string
  readonly about: string
  /** Gives the box its color, as `--models-color`. */
  readonly style: CSSProperties
  readonly seats: readonly Seat[]
  readonly place: Place
  /** The rows are of several CLIs. */
  readonly isWithCli: boolean
  readonly onClose: () => void
}

/**
 * Draw the box.
 * @param props - its words, its rows and closing it.
 * @returns the box.
 */
export function AllSeats({ title, about, style, seats, place, isWithCli, onClose, ...parts }: AllSeatsProps) {
  const { t } = parts
  const [query, setQuery] = useState('')
  const typed = query.trim().toLowerCase()
  const found = seats.filter(({ name }) => name.toLowerCase().includes(typed))
  return <SettingsDialog label={title} className={css.all} style={style} closeLabel={t('close')} onClose={onClose}>
    <header><h4>{title}</h4><p>{about}</p></header>
    {seats.length > FOUND_AT_A_GLANCE && <SettingsFinder label={t('provider.find')} query={query} onChange={setQuery} />}
    <ul>
      {found.map(seat => <SeatRow key={seat.key} seat={seat} place={place} isWithCli={isWithCli} {...parts} />)}
      {found.length === 0 && <li><SettingsNothing isSmall icon="lucide/search" title={t('thing.notFound', { query: query.trim() })} /></li>}
    </ul>
  </SettingsDialog>
}
