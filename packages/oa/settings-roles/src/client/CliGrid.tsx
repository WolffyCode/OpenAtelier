/** The CLIs of one place, a card for each, and what narrows them. */
import { useCallback, useState } from 'react'
import { cliColor, CliTile, colorStyle } from '@openatelier/settings-models/client/looks'
import { SettingsButton, SettingsFinder, SettingsNothing } from '@openatelier/settings/client/parts'
import { Icon } from '@openatelier/ui-brand/client/icons'
import { AllSeats } from './AllSeats.tsx'
import type { Place, PresetPartProps, Words } from './part-props.ts'
import { CARD_ROWS, InsteadOfRows, PresetCard } from './PresetCard.tsx'
import css from './Presets.module.css'
import { roleIn } from './presets-model.ts'
import { type CliSeats, type FoundCli, foundClis, type Narrowing, ownSeats, type Seat } from './seats.ts'
import { QuietRow, SeatRole, SeatRow } from './SeatRow.tsx'
import { WorkModePicker } from './WorkModePicker.tsx'

const HEAD_TILE = 42

/** What the user narrowed the CLIs to, and which rows come first. */
export interface Finding extends Narrowing {
  readonly find: (query: string) => void
  readonly turnOwnOnly: () => void
  /** Those set by themselves as the page was opened. They come first and stay there while the user changes things. */
  readonly first: ReadonlySet<string>
  /** Put those first that are set by themselves now. */
  readonly rank: () => void
}

function ownKeys(clis: readonly CliSeats[]): ReadonlySet<string> {
  return new Set(ownSeats(clis).map(({ key }) => key))
}

/** @param clis - the CLIs of the page. @returns what they are narrowed to for as long as the page is open. */
export function useFinding(clis: readonly CliSeats[]): Finding {
  const [query, find] = useState('')
  const [isOwnOnly, setOwnOnly] = useState(false)
  const [first, setFirst] = useState(() => ownKeys(clis))
  const rank = useCallback((): void => { setFirst(ownKeys(clis)) }, [clis])
  const turnOwnOnly = (): void => {
    setOwnOnly(!isOwnOnly)
    rank()
  }
  return { query, isOwnOnly, find, turnOwnOnly, first, rank }
}

/** Draw the search and the button that leaves only what is set by itself. */
export function Finder({ clis, finding, t }: { readonly clis: readonly CliSeats[]; readonly finding: Finding; readonly t: Words }) {
  const { query, isOwnOnly, find, turnOwnOnly } = finding
  const count = ownSeats(clis).length
  return <div className={css.finder}>
    <SettingsFinder label={t('seat.find')} query={query} onChange={find}>
      <button type="button" role="checkbox" aria-checked={isOwnOnly} disabled={count === 0 && !isOwnOnly} onClick={turnOwnOnly}>
        {t('own.only')} <small>{count}</small>
      </button>
    </SettingsFinder>
  </div>
}

function footOf({ providers, isByProvider, total }: FoundCli, own: number, t: Words): string {
  if (isByProvider) return t('foot.found', { count: providers.length })
  if (total === 0) return t('foot.none')
  if (own === 0) return t('foot.follow')
  return own === total ? t('foot.own') : t('foot.some', { own, rest: total - own })
}

interface CliCardProps extends PresetPartProps {
  readonly found: FoundCli
  /** How many of its providers are set by themselves, found or not. */
  readonly own: number
  readonly finding: Finding
  readonly place: Place
  readonly onOpen: (cliId: string) => void
}

function AddProvider({ cliId, model, t }: Pick<CliCardProps, 'model' | 't'> & { readonly cliId: string }) {
  const add = useCallback((): void => { model.showCli(cliId) }, [model, cliId])
  return <QuietRow icon={<Icon name="lucide/plus" size={14} />} onPress={add}>{t('provider.add')}</QuietRow>
}

/** Say what is not listed, else offer to add a provider, while there is room for a row. */
function Rest({ found: { cli, providers, total }, finding, model, t }: Pick<CliCardProps, 'found' | 'finding' | 'model' | 't'>) {
  const left = total - providers.length
  if (providers.length >= CARD_ROWS) return null
  if (finding.isOwnOnly && providers.length === 0 && total > 0) {
    return <InsteadOfRows icon={<Icon name="lucide/link" size={20} />}>{t('rest.allFollow', { count: total })}</InsteadOfRows>
  }
  if (left === 0) return <AddProvider cliId={cli.id} model={model} t={t} />
  const words = t(finding.isOwnOnly ? 'rest.follow' : 'rest.unlisted', { count: left })
  return <QuietRow icon={<Icon name="lucide/ellipsis" size={14} />}>{words}</QuietRow>
}

function ranked(providers: readonly Seat[], total: number, first: ReadonlySet<string>): readonly Seat[] {
  if (total <= CARD_ROWS) return providers
  return [...providers.filter(({ key }) => first.has(key)), ...providers.filter(({ key }) => !first.has(key))]
}

function CliCard({ found, own, finding, place, onOpen, ...parts }: CliCardProps) {
  const { t, view, model } = parts
  const { cli, own: seat, providers, total } = found
  const rows = ranked(providers, total, finding.first).slice(0, CARD_ROWS)
  const hasModes = cli.kind === 'deepseek' && place === undefined && view.modes.length > 0
  const about = <><span data-yields={hasModes ? '' : undefined}>{total === 0 ? t('providers.none') : t('providers.count', { count: total })}</span>
    {hasModes && <WorkModePicker modes={view.modes} onPick={model.setMode} t={t} />}</>
  return <PresetCard isHeadSeat style={colorStyle(cliColor(cli))} data-own={seat.shown.isOwn ? '' : undefined} data-oa-preset-card={cli.id}
    tile={<CliTile cli={cli} size={HEAD_TILE} />} title={<span title={cli.name}>{cli.name}</span>} about={about}
    end={<SeatRole seat={seat} place={place} {...parts} />} foot={footOf(found, own, t)}
    all={total > rows.length ? { label: t('all.providers', { count: total }), open: () => { onOpen(cli.id) } } : undefined}
    rows={<>
      {rows.map(provider => <SeatRow key={provider.key} seat={provider} place={place} {...parts} />)}
      <Rest found={found} finding={finding} model={model} t={t} />
    </>} />
}

function AllProviders({ clis: { cli, own, providers }, place, onClose, ...parts }: PresetPartProps & {
  readonly clis: CliSeats
  readonly place: Place
  readonly onClose: () => void
}) {
  const { t, view } = parts
  const role = roleIn(view.roles, own.shown.choice.roleId)?.name ?? ''
  const about = place === undefined ? t('all.about', { cli: cli.name, role }) : t('all.aboutIn', { directory: place.name, cli: cli.name, role })
  return <AllSeats {...parts} title={t('all.title', { cli: cli.name, count: providers.length })} about={about} style={colorStyle(cliColor(cli))}
    seats={providers} place={place} isWithCli={false} onClose={onClose} />
}

/**
 * Draw the cards, or why there is none.
 * @param props - the CLIs, what they are narrowed to and where they are shown.
 * @returns the cards.
 */
export function CliGrid({ clis, finding, place, ...parts }: PresetPartProps & {
  readonly clis: readonly CliSeats[]
  readonly finding: Finding
  readonly place: Place
}) {
  const { t, model } = parts
  const [openId, setOpenId] = useState<string>()
  const opened = clis.find(({ cli }) => cli.id === openId)
  const found = foundClis(clis, finding)
  const { rank } = finding
  const close = useCallback((): void => {
    setOpenId(undefined)
    rank()
  }, [rank])
  if (clis.length === 0) {
    return <SettingsNothing icon="lucide/cpu" title={t('none.clis')}><p>{t('none.clis.about')}</p>
      <SettingsButton isSoft onClick={model.showClis}>{t('none.clis.go')}</SettingsButton></SettingsNothing>
  }
  const nothing = finding.query.trim() === '' ? t('none.own') : t('none.seats', { query: finding.query.trim() })
  return <>
    <div className={css.cards}><div>
      {found.map(entry => <CliCard key={entry.cli.id} {...parts} found={entry} finding={finding} place={place} onOpen={setOpenId}
        own={clis.find(({ cli }) => cli.id === entry.cli.id)?.providers.filter(({ shown }) => shown.isOwn).length ?? 0} />)}
    </div></div>
    {found.length === 0 && <SettingsNothing isSmall icon="lucide/search" title={nothing} />}
    {opened !== undefined && <AllProviders {...parts} clis={opened} place={place} onClose={close} />}
  </>
}
