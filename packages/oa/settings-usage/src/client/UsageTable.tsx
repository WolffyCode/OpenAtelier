/**
 * The tables: what the chart is split by, and which conversations and projects use the most. A press on a row looks at it
 * alone.
 * @module
 */
import { useCallback, useState, type ReactNode } from 'react'
import { SettingsItemTextButton, SettingsListEnd, SettingsTabs } from '@openatelier/settings/client/parts'
import { CliTile, ProviderTile } from '@openatelier/settings-models/client/looks'
import { Icon } from '@openatelier/ui-brand/client/icons'
import { providerKey, type UsageRow, type UsageSums } from '../types.ts'
import { seriesStyle } from './Chart.tsx'
import type { FilterKind } from './filter.ts'
import type { PartProps } from './part-props.ts'
import { totalOf, valueOf } from './sums.ts'
import { type CostlyKind, FIRST_LISTED, type UsageView } from './usage-model.ts'
import css from './Usage.module.css'

const TILE = 30
const FIRST_GROUPS = 8
/** With more on subscriptions than this, the rest is said to be all of it. */
const NEARLY_ALL = 0.995
const KINDS = { cli: 'clis', house: 'providers', model: 'models' } as const
const COSTLY: readonly CostlyKind[] = ['conversations', 'projects']

/** What is said under the money of a row. */
function restOf(sums: UsageSums, { report: { money }, writing, t }: PartProps): string {
  if (sums.subscribed === 0) return t(sums.unpriced > 0 ? 'money.someUnpriced' : 'money.metered')
  if (money.showsEstimate) return t('money.estimate', { amount: writing.money(sums.estimate, money) })
  const all = totalOf(sums)
  return sums.subscribed / all > NEARLY_ALL ? t('money.mostSubscribed') : t('money.restSubscribed', { percent: writing.share(sums.subscribed, all) })
}

/** What a row costs: what is paid above, and what the rest is below, so that a small amount does not look wrong. */
function Cost({ row: { sums, unpriced }, ...props }: PartProps & { readonly row: UsageRow }) {
  const { report: { money }, model, writing, t } = props
  const isPriced = sums.metered > 0
  if (!isPriced && sums.unpriced === 0) {
    return <span className={css.cost}><b>{t('money.none')}</b>
      <small>{money.showsEstimate ? t('money.estimate', { amount: writing.money(sums.estimate, money) }) : t('money.subscribed')}</small></span>
  }
  if (!isPriced) {
    return <span className={css.cost}><SettingsItemTextButton id={unpriced[0] ?? ''} run={model.fillPrices}>{t('money.fill')}</SettingsItemTextButton>
      <small>{sums.subscribed > 0 ? restOf(sums, props) : t('money.unknown')}</small></span>
  }
  return <span className={css.cost}><b>{writing.money(sums.cost, money)}{sums.unpriced > 0 && '+'}</b><small>{restOf(sums, props)}</small></span>
}

/** What a table lists. */
type Listed = keyof typeof KINDS | CostlyKind

function pictureOf(listed: Listed, key: string, index: number, { names, report }: PartProps): ReactNode {
  if (listed === 'cli') return <CliTile cli={names.cliLook(key)} size={TILE} />
  const house = report.names.houses[key]
  if (listed === 'house' && house !== undefined) {
    return <ProviderTile cli={house} provider={house} size={TILE} />
  }
  return listed === 'projects' ? <span className={css.folder}><Icon name="lucide/folder" size={16} /></span> : <span className={css.number}>{index + 1}</span>
}

function aboutOf(listed: Listed, { key, sums, clis, houses, models }: UsageRow, { names, report, writing, t }: PartProps): string {
  const cliNames = writing.list(clis.map(cli => names.cli(cli)))
  if (listed === 'cli') return t('row.cli', { houses: houses.length, calls: writing.whole(sums.calls) })
  if (listed === 'house') return t(report.names.houses[key]?.isSubscribed === true ? 'row.subscribed' : 'row.metered', { clis: cliNames })
  if (listed === 'model') return writing.list(houses.map(house => names.house(house)))
  if (key === '') return t(listed === 'projects' ? 'row.gone.project' : 'row.gone.about')
  if (listed === 'projects') return names.path(key)
  return [names.projectOf(key), names.cli(clis[0] ?? ''), names.model(models[0] ?? '')].join(' · ')
}

function nameOf(listed: Listed, key: string, { names }: PartProps): string {
  if (listed === 'conversations') return names.conversation(key)
  return listed === 'projects' ? names.project(key) : names.row(listed, key)
}

/** @returns what a row of the table stands for in the filter. */
function pickOf(listed: Listed, { key, clis }: UsageRow): readonly [FilterKind, readonly string[]] {
  if (listed === 'house') return ['providers', clis.map(cli => providerKey(cli, key))]
  // The deleted conversations are told apart only by having no project.
  if (listed === 'projects' || key === '') return ['projects', [key]]
  return listed === 'conversations' ? ['conversations', [key]] : [KINDS[listed], [key]]
}

interface TableProps extends PartProps {
  readonly listed: Listed
  readonly rows: readonly UsageRow[]
  readonly title: string
  /** The value the longest bar stands for. */
  readonly most: number
  /** Stands under the rows. */
  readonly children?: ReactNode
}

function Row({ row, index, color, most, ...props }: Omit<TableProps, 'rows' | 'title' | 'children'> & {
  readonly row: UsageRow
  readonly index: number
  readonly color: number | undefined | 'plain'
}) {
  const { listed, report, query, model, writing } = props
  const [kind, keys] = pickOf(listed, row)
  const isAlone = query.filter[kind].length > 0 && report[listed === 'conversations' || listed === 'projects' ? listed : 'groups'].count === 1
  const value = valueOf(row.sums, query.measure, report.money.showsEstimate)
  const name = nameOf(listed, row.key, props)
  const about = aboutOf(listed, row, props)
  const tokens = totalOf(row.sums)
  const pick = (): void => {
    model.pick(kind, keys)
    document.querySelector('[data-oa-settings-page]')?.scrollTo({ top: 0 })
  }
  return <li data-key={row.key} data-total={tokens} style={color === 'plain' ? undefined : seriesStyle(color)}>
    {pictureOf(listed, row.key, index, props)}
    <div>{isAlone ? <b title={name}>{name}</b> : <button type="button" title={name} onClick={pick}>{name}</button>}<small title={about}>{about}</small></div>
    <span className={css.meter}><i style={{ width: `${String(value / (most || 1) * 100)}%` }} /></span>
    <span title={writing.whole(tokens)}>{writing.short(tokens)}</span>
    <span className={css.part}>{writing.share(value, valueOf(report.sums, query.measure, report.money.showsEstimate))}</span>
    <Cost {...props} row={row} />
    {isAlone ? <span /> : <Icon name="lucide/chevron-right" size={14} />}
  </li>
}

function Table({ rows, title, children, ...props }: TableProps) {
  const { listed, report: { chart }, t } = props
  const colorOf = (key: string): number | undefined | 'plain' => listed === 'conversations' || listed === 'projects'
    ? 'plain' : chart.series.find(series => series.key === key)?.color
  return <div className={css.table} data-table={listed}>
    <div aria-hidden="true">
      <span /><span>{title}</span><span /><span>{t('token')}</span><span className={css.part}>{t('column.share')}</span><span>{t('column.cost')}</span><span />
    </div>
    <ul aria-label={title}>
      {rows.map((row, index) => <Row key={row.key} {...props} row={row} index={index} color={colorOf(row.key)} />)}
    </ul>
    {children}
  </div>
}

function More({ isOpen, count, first, onPress, t }: Pick<PartProps, 't'> & {
  readonly isOpen: boolean
  readonly count: number
  readonly first: number
  readonly onPress: () => void
}) {
  if (count <= first) return null
  return <button type="button" className={css.more} aria-expanded={isOpen} onClick={onPress}>{isOpen ? t('less', { count: first }) : t('more', { count })}</button>
}

/** @returns what the longest bar of a table stands for. */
function mostOf(rows: readonly UsageRow[], { report, query }: PartProps): number {
  return Math.max(0, ...rows.slice(0, 1).map(({ sums }) => valueOf(sums, query.measure, report.money.showsEstimate)))
}

/**
 * Draw the table right under the chart, split the same way and in the same colors.
 * @param props - the numbers and how they are written.
 * @returns the table.
 */
export function GroupTable(props: PartProps) {
  const { report: { by, groups }, t } = props
  const [isOpen, setOpen] = useState(false)
  const turn = useCallback((): void => { setOpen(before => !before) }, [])
  const rows = isOpen ? groups.rows : groups.rows.slice(0, FIRST_GROUPS)
  return <Table {...props} listed={by} title={t(`dimension.${by}`)} rows={rows} most={mostOf(groups.rows, props)}>
    <More isOpen={isOpen} count={groups.count} first={FIRST_GROUPS} onPress={turn} t={t} />
  </Table>
}

/**
 * Draw the conversations or the projects that use the most.
 * @param props - the numbers, and which list is shown whole.
 * @returns the table; nothing when a single conversation is looked at.
 */
export function CostlyTable({ opened, ...props }: PartProps & Pick<UsageView, 'opened'>) {
  const { report, query: { filter }, model, t } = props
  const [wanted, setWanted] = useState<CostlyKind>('conversations')
  const kinds = COSTLY.filter(kind => kind !== 'projects' || filter.projects.length !== 1)
  const kind = kinds.includes(wanted) ? wanted : 'conversations'
  const turn = useCallback((): void => { model.openList(kind) }, [model, kind])
  if (filter.conversations.length === 1) return null
  const { rows, count } = report[kind]
  const isOpen = opened.has(kind)
  return <>
    <header className={css.costly}><h3>{t('most')}</h3>
      <SettingsTabs isSmall label={t('most')} shown={kind} onPick={setWanted} tabs={kinds.map(id => ({ id, name: t(`kind.${id}`) }))} /></header>
    <Table {...props} listed={kind} title={t(`kind.${kind}`)} rows={isOpen ? rows : rows.slice(0, FIRST_LISTED)} most={mostOf(rows, props)}>
      {isOpen && rows.length < count && <SettingsListEnd onNear={model.more}><span /></SettingsListEnd>}
      <More isOpen={isOpen} count={count} first={FIRST_LISTED} onPress={turn} t={t} />
    </Table>
  </>
}
