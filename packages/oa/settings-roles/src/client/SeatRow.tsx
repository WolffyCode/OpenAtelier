/** A CLI or model provider with the role it begins with. */
import { useCallback, type ReactNode } from 'react'
import type { RoleId } from '@openatelier/agent-contracts/roles'
import { CliTile, ProviderTile, type TileSize } from '@openatelier/settings-models/client/looks'
import type { Place, PresetPartProps } from './part-props.ts'
import css from './Presets.module.css'
import { roleIn } from './presets-model.ts'
import { RoleChip, RolePicker } from './RolePicker.tsx'
import { fullName, type Seat, sourceWords } from './seats.ts'

const ROW_TILE: TileSize = 26

/** Draw the role of a CLI or provider, with the way back to following. A press anywhere on the box around it opens the menu. */
export function SeatRole({ seat, place, view, model, t }: PresetPartProps & { readonly seat: Seat; readonly place: Place }) {
  const { shown } = seat
  const path = place?.path
  const pick = useCallback((id: RoleId | undefined): void => { model.assign(path, shown, id) }, [model, path, shown])
  const role = roleIn(view.roles, shown.choice.roleId)
  const followed = roleIn(view.roles, shown.followed.roleId)
  // The roles and who has which come one after the other; for a moment one of them is newer.
  if (role === undefined || followed === undefined) return null
  const name = fullName(seat, t)
  const where = place === undefined ? name : t('seat.in', { directory: place.name, seat: name })
  const source = sourceWords(seat, shown.followed, path, t)
  return <>
    {shown.isOwn && <button type="button" className={css.back} onClick={() => { pick(undefined) }}>{t('followAgain')}</button>}
    <RolePicker view={view} model={model} t={t} heading={t('pick', { seat: where })} role={role} look={shown.isOwn ? 'own' : 'follows'}
      state={t('pick.state', { seat: name, role: role.name, source: shown.isOwn ? t('source.own') : source })}
      follow={t('pick.follow.about', { source, role: followed.name })} onPick={pick} />
  </>
}

function SeatTiles({ seat: { cli, provider }, isWithCli }: { readonly seat: Seat; readonly isWithCli: boolean }) {
  return <span className={css.tiles}>
    {(isWithCli || provider === undefined) && <CliTile cli={cli} size={ROW_TILE} />}
    {provider !== undefined && <ProviderTile cli={cli} provider={provider} size={ROW_TILE} />}
  </span>
}

/** The row of one CLI or provider. */
export interface SeatRowProps extends PresetPartProps {
  readonly seat: Seat
  readonly place: Place
  /** Say its CLI as well, where rows of several stand together. */
  readonly isWithCli?: boolean
  /** Only show the role. */
  readonly isFixed?: boolean
}

/**
 * Draw the row.
 * @param props - whose it is, where, and how much of it is said.
 * @returns the row.
 */
export function SeatRow({ seat, place, isWithCli = false, isFixed = false, ...parts }: SeatRowProps) {
  const name = isWithCli ? fullName(seat, parts.t) : seat.name
  const role = roleIn(parts.view.roles, seat.shown.choice.roleId)
  return <li className={isFixed ? css.row : `${css.row} ${css.seat}`} data-own={seat.shown.isOwn ? '' : undefined} data-oa-seat={seat.key}>
    <SeatTiles seat={seat} isWithCli={isWithCli} />
    <b title={name}>{name}</b>
    {isFixed ? role !== undefined && <RoleChip role={role} /> : <SeatRole seat={seat} place={place} {...parts} />}
  </li>
}

/** Draw a row that is no CLI and no provider: what else there is, in grey. */
export function QuietRow({ icon, children, onPress }: {
  readonly icon: ReactNode
  readonly children: string
  readonly onPress?: () => void
}) {
  const content = <><i>{icon}</i>{children}</>
  if (onPress === undefined) return <li className={css.row} data-quiet="">{content}</li>
  return <li data-quiet=""><button type="button" className={css.row} data-quiet="" onClick={onPress}>{content}</button></li>
}
