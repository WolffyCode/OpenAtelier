/** CLIs and model providers as the presets show them: with their pictures' facts, their names and their roles. @module */
import type { CSSProperties } from 'react'
import type { RoleSeat } from '@openatelier/agent-contracts/roles'
import type { CliSettings, ProviderSettings } from '@openatelier/settings-models/types'
import type { RoleChoice } from '@openatelier/agent-directory/role-choice'
import type { ShownSeat } from '../types.ts'
import type { Words } from './part-props.ts'

/** One CLI, or one model provider of it, in one place. */
export interface Seat {
  readonly key: string
  readonly shown: ShownSeat
  readonly cli: CliSettings
  /** Undefined for the CLI itself. */
  readonly provider: ProviderSettings | undefined
  /** What the user knows it by, within its CLI. */
  readonly name: string
}

/** One CLI in one place, with those of its providers that are offered. */
export interface CliSeats {
  readonly cli: CliSettings
  readonly own: Seat
  readonly providers: readonly Seat[]
}

/** @param seat - a CLI or provider. @returns what tells it from all others. */
export function seatKey({ cliId, providerId }: RoleSeat): string {
  return providerId === undefined ? cliId : `${cliId}/${providerId}`
}

/**
 * Put the roles of one place beside the CLIs they are for.
 * @param clis - the CLIs, in their order.
 * @param seats - the roles of the place.
 * @param nameOf - names a provider.
 * @returns every CLI that is offered. A provider that is turned off is left out, and what is set for it stays.
 */
export function cliSeatsOf(
  clis: readonly CliSettings[], seats: readonly ShownSeat[], nameOf: (provider: ProviderSettings) => string,
): readonly CliSeats[] {
  const byKey = new Map(seats.map(seat => [seatKey(seat), seat]))
  return clis.filter(({ standing }) => standing === undefined).flatMap((cli): CliSeats[] => {
    const shown = byKey.get(cli.id)
    if (shown === undefined) return []
    const providers = cli.providers.filter(({ isOn }) => isOn).flatMap((provider): Seat[] => {
      const key = seatKey({ cliId: cli.id, providerId: provider.id })
      const own = byKey.get(key)
      return own === undefined ? [] : [{ key, shown: own, cli, provider, name: nameOf(provider) }]
    })
    return [{ cli, own: { key: cli.id, shown, cli, provider: undefined, name: cli.name }, providers }]
  })
}

/** @param seat - a CLI or provider. @param t - the copy. @returns its name where its CLI is not said beside it. */
export function fullName({ cli, provider, name }: Pick<Seat, 'cli' | 'provider' | 'name'>, t: Words): string {
  return provider === undefined ? name : t('seat.provider', { cli: cli.name, provider: name })
}

/** @param clis - the CLIs of a place. @returns those that are set there by themselves, a CLI before its providers. */
export function ownSeats(clis: readonly CliSeats[]): readonly Seat[] {
  return clis.flatMap(({ own, providers }) => [own, ...providers]).filter(({ shown }) => shown.isOwn)
}

/**
 * Say what a role comes from.
 * @param seat - whose role it is.
 * @param followed - the role and its source.
 * @param directory - the place it is shown in; undefined for everywhere.
 * @param t - the copy.
 * @returns the words.
 */
export function sourceWords(seat: Seat, { source }: RoleChoice, directory: string | undefined, t: Words): string {
  if (source.kind === 'default') return t('source.default')
  const isSame = source.seat.providerId === seat.shown.providerId
  // A provider that follows does so by its CLI.
  if (source.directory === directory) return t('source.here', { seat: seat.cli.name })
  return isSame ? t('source.everywhere') : t('source.everywhereSeat', { seat: seat.cli.name })
}

/** What narrows the CLIs shown. */
export interface Narrowing { readonly query: string; readonly isOwnOnly: boolean }

/** A CLI as far as it was looked for. */
export interface FoundCli extends CliSeats {
  /** Only providers of it were found, not the CLI. */
  readonly isByProvider: boolean
  /** How many providers it has in all. */
  readonly total: number
}

/**
 * Narrow the CLIs: one found by its name stays whole, one found by a provider keeps only those found.
 * @param clis - the CLIs.
 * @param narrowing - what is typed, and whether only what is set by itself is shown.
 * @returns those left.
 */
export function foundClis(clis: readonly CliSeats[], { query, isOwnOnly }: Narrowing): readonly FoundCli[] {
  const typed = query.trim().toLowerCase()
  const matches = (name: string): boolean => name.toLowerCase().includes(typed)
  return clis.flatMap((entry): FoundCli[] => {
    const isFound = matches(entry.cli.name)
    const found = entry.providers.filter(({ name }) => isFound || matches(name)).filter(({ shown }) => !isOwnOnly || shown.isOwn)
    const isShown = found.length > 0 || isFound && (!isOwnOnly || entry.own.shown.isOwn)
    return isShown ? [{ ...entry, providers: found, isByProvider: !isFound, total: entry.providers.length }] : []
  })
}

/** The colors of directories, in the order they were added; none is that of a CLI. */
const DIRECTORY_COLORS = ['#56b6c2', '#e5c07b', '#98c379', '#e08a9b', '#8fa3d6', '#cfd36b', '#a7b0bf'] as const

/** @param directory - its place among the directories. @returns the style that gives it its color, as `--models-color`. */
export function directoryStyle({ index }: { readonly index: number }): CSSProperties {
  return { '--models-color': DIRECTORY_COLORS[index % DIRECTORY_COLORS.length] } as CSSProperties
}
