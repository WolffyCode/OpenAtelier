/** The bar over the page: the time, and which CLIs, providers and models are looked at. All of it is one row of cells. @module */
import { useCallback, useState, type ReactNode } from 'react'
import { Menu } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { SettingsItemTextButton, SettingsTextButton } from '@openatelier/settings/client/parts'
import { cliColor, colorStyle } from '@openatelier/settings-models/client/looks'
import { CliMark, Icon } from '@openatelier/ui-brand/client/icons'
import { providerOf, type UsageQuery } from '../types.ts'
import { Calendar } from './Calendar.tsx'
import { FILTER_KINDS, type FilterKind, isFiltered, type ListedKind } from './filter.ts'
import { FilterList } from './FilterList.tsx'
import type { PartProps } from './part-props.ts'
import { KEPT_RANGES, type KeptRange } from './usage-model.ts'
import css from './Usage.module.css'

/** So many are looked over at a glance; more can be searched. */
const GLANCE = 8
/** So many are named; of more only the number is said. */
const NAMED = 2
const MOST_MARKS = 4

/** The numbers, and what the user looks at now, which may be ahead of them. */
export interface FilterBarProps extends PartProps { readonly wanted: UsageQuery }

function rangeName({ report, wanted: { range }, writing, t }: FilterBarProps): string {
  if (range === 'all') return t('range.any')
  return typeof range === 'object' ? writing.days(range.from, range.to) : writing.range(range, report.from, report.to)
}

function TimeCell(props: FilterBarProps) {
  const { report, wanted: { range }, model, writing, t } = props
  const [isOpen, setOpen] = useState(false)
  const close = useCallback((): void => { setOpen(false) }, [])
  const pickRange = (picked: KeptRange): void => {
    close()
    model.pickRange(picked)
  }
  const pickDays = useCallback((from: number, to: number): void => {
    close()
    model.pickDays(from, to)
  }, [close, model])
  const name = rangeName(props)
  const cell = <button type="button" className={css.value} aria-label={t('colon', { name: t('time'), value: name })} aria-haspopup="menu" aria-expanded={isOpen}
    onClick={() => { setOpen(!isOpen) }}><span>{name}</span><Icon name="lucide/chevron-down" size={12} /></button>
  return <div className={css.cell} data-time="">
    <Menu open={isOpen} portal autoFocus anchor={cell} listClassName={`${css.menu} ${css.timeMenu}`} onClose={close}>
      {KEPT_RANGES.map(kept => <button key={kept} type="button" className={css.choice} role="menuitemradio" aria-checked={range === kept}
        onClick={() => { pickRange(kept) }}>{t(kept === 'all' ? 'range.any' : `range.${kept}`)}{range === kept && <Icon name="lucide/check" size={14} />}</button>)}
      <Calendar today={report.today} since={report.since ?? report.today} picked={typeof range === 'object' ? range : undefined} onPick={pickDays} writing={writing} t={t} />
    </Menu>
  </div>
}

/** Say what is picked: one or two by name, more by their number; a provider several CLIs share by all their names. */
function saidOf(kind: FilterKind, keys: readonly string[], { names, writing, t }: FilterBarProps): string {
  const isListed = kind !== 'conversations' && kind !== 'projects'
  if (keys.length === 0 && isListed) return t(`all.${kind}`)
  const [first, ...others] = keys
  const isShared = kind === 'providers' && first !== undefined && others.length > 0
    && others.every(key => providerOf(key).house === providerOf(first).house)
  if (isShared) return names.of(keys.map(key => providerOf(key).cli), names.provider(first))
  if (keys.length > NAMED && isListed) return t(`count.${kind}`, { count: keys.length })
  return writing.list(keys.map(key => names.picked(kind, key)))
}

/** The marks of the CLIs what is picked belongs to. */
function Marks({ kind, keys, names }: Pick<FilterBarProps, 'names'> & { readonly kind: FilterKind; readonly keys: readonly string[] }) {
  if (kind === 'conversations') return <Icon name="lucide/message-square" size={14} />
  if (kind === 'projects') return <Icon name="lucide/folder" size={14} />
  if (kind === 'models') return null
  const clis = [...new Set(keys.map(key => kind === 'providers' ? providerOf(key).cli : key))]
  return <span className={css.marks}>{clis.slice(0, MOST_MARKS).map((cli) => {
    const look = names.cliLook(cli)
    return <span key={cli} style={colorStyle(cliColor(look))}><CliMark cliId={look.icon} size={11} /></span>
  })}</span>
}

function CellWords({ kind, keys, bar }: { readonly kind: FilterKind; readonly keys: readonly string[]; readonly bar: FilterBarProps }) {
  const said = saidOf(kind, keys, bar)
  const hasShort = keys.length === NAMED && kind !== 'conversations' && kind !== 'projects'
  return <>
    {keys.length > 0 && <Marks kind={kind} keys={keys} names={bar.names} />}
    <span data-long={hasShort ? '' : undefined}>{said}</span>
    {hasShort && <span data-short="">{bar.t(`count.${kind}`, { count: keys.length })}</span>}
  </>
}

/** A cell with something picked, or with everything: its end is a cross or an arrow. */
function Cell({ kind, keys, bar, children }: {
  readonly kind: FilterKind
  readonly keys: readonly string[]
  readonly bar: FilterBarProps
  readonly children: ReactNode
}) {
  const { model, t } = bar
  const isPicked = keys.length > 0
  return <div className={css.cell} data-picked={isPicked ? '' : undefined}>
    {children}
    {isPicked && <button type="button" className={css.drop} aria-label={t(`any.${kind}`)} title={t(`any.${kind}`)} onClick={() => { model.pick(kind, []) }}>
      <Icon name="lucide/x" size={12} /></button>}
  </div>
}

function ListedCell({ kind, bar }: { readonly kind: ListedKind; readonly bar: FilterBarProps }) {
  const { report, wanted, names, writing, t } = bar
  const [isOpen, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const close = useCallback((): void => {
    setOpen(false)
    setQuery('')
  }, [])
  const keys = wanted.filter[kind]
  const full = writing.list(keys.map(key => names.picked(kind, key)))
  const button = <button type="button" className={css.value} aria-label={t('colon', { name: t(`kind.${kind}`), value: saidOf(kind, keys, bar) })}
    title={keys.length === 0 ? undefined : full} aria-haspopup="menu" aria-expanded={isOpen} onClick={() => { setOpen(!isOpen) }}>
    <CellWords kind={kind} keys={keys} bar={bar} />{keys.length === 0 && <Icon name="lucide/chevron-down" size={12} />}
  </button>
  const search = report.options[kind].length > GLANCE ? { search: { label: t(`find.${kind}`), value: query, onChange: setQuery } } : {}
  return <Cell kind={kind} keys={keys} bar={bar}>
    <Menu open={isOpen} portal autoFocus anchor={button} listClassName={`${css.menu} ${css.filterMenu}`} onClose={close} {...search}>
      <FilterList kind={kind} search={query.trim()} bar={bar} />
    </Menu>
  </Cell>
}

/** A conversation or a project can only be picked in the tables, and be let go of here. */
function PickedCell({ kind, bar }: { readonly kind: 'conversations' | 'projects'; readonly bar: FilterBarProps }) {
  const keys = bar.wanted.filter[kind]
  if (keys.length === 0) return null
  return <Cell kind={kind} keys={keys} bar={bar}>
    <span className={css.value} title={saidOf(kind, keys, bar)}><CellWords kind={kind} keys={keys} bar={bar} /></span>
  </Cell>
}

/**
 * Draw the bar.
 * @param bar - the numbers, what is looked at and what picking does.
 * @returns the bar.
 */
export function FilterBar(bar: FilterBarProps) {
  const { report, wanted: { filter }, model, t } = bar
  const [conversation, another] = filter.conversations
  const isThere = conversation !== undefined && another === undefined && report.names.conversations[conversation] !== undefined
  return <div className={css.bar} data-oa-settings-item="tokens">
    <div className={css.cells} role="group" aria-label={t('bar')}>
      <TimeCell {...bar} />
      {FILTER_KINDS.map(kind => kind === 'conversations' || kind === 'projects'
        ? <PickedCell key={kind} kind={kind} bar={bar} /> : <ListedCell key={kind} kind={kind} bar={bar} />)}
    </div>
    {isFiltered(filter) && <SettingsTextButton onClick={model.clear}>{t('clear')}</SettingsTextButton>}
    {isThere && <SettingsItemTextButton id={conversation} run={model.showConversation}>{t('open')}</SettingsItemTextButton>}
  </div>
}
