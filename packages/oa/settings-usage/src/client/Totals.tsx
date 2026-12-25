/** The two large numbers, tokens and money, and the four kinds of tokens under them. @module */
import { useCallback } from 'react'
import { SettingsItemTextButton, SettingsTextButton } from '@openatelier/settings/client/parts'
import type { UsageSums } from '../types.ts'
import { isFiltered } from './filter.ts'
import type { PartProps } from './part-props.ts'
import { totalOf } from './sums.ts'
import css from './Usage.module.css'

/** From here on it is said how many times as much it is. */
const TIMES_FROM = 100
const NAMED_HOUSES = 3

function Large({ value, writing }: { readonly value: number } & Pick<PartProps, 'writing'>) {
  const { figure, unit } = writing.shortened(value)
  return <>{figure}{unit !== '' && <i>{unit}</i>}</>
}

function comparison({ report: { sums, before, from, to }, writing, t }: PartProps): string {
  const calls = t('calls', { count: writing.whole(sums.calls) })
  if (before === null || before === 0) return calls
  const days = to - from + 1
  const all = totalOf(sums)
  const percent = Math.round((all / before - 1) * 100)
  if (percent === 0) return t('than.same', { days })
  if (percent >= TIMES_FROM) return t('than.times', { days, times: writing.fixed(all / before, 1), calls })
  return t(percent > 0 ? 'than.more' : 'than.less', { days, percent: Math.abs(percent), calls })
}

function Tokens(props: PartProps) {
  const { report, query, writing, t } = props
  const all = totalOf(report.sums)
  const range = writing.range(query.range, report.from, report.to)
  return <div>
    <small>{t(isFiltered(query.filter) ? 'used.picked' : 'used', { range })}</small>
    <b title={t('tokens', { count: writing.whole(all) })}><Large value={all} writing={writing} /><i>{t('token')}</i></b>
    <p>{comparison(props)}</p>
  </div>
}

/** What is said under the money: what it is of, so that a small amount does not look wrong. */
function CostAbout({ report: { sums, unpriced, houses }, model, names, writing, t }: PartProps) {
  const listOf = (keys: readonly string[]): string => writing.list(keys.map(key => names.house(key)))
  const title = t(houses.subscribed.length > 0 ? 'cost.housesBoth' : 'cost.houses', { metered: listOf(houses.metered), subscribed: listOf(houses.subscribed) })
  const [house] = unpriced
  if (house !== undefined) {
    return <p title={title}>{writing.spaced(t('cost.unpriced', { names: listOf(unpriced) }))}
      <SettingsItemTextButton id={house} run={model.fillPrices}>{t('cost.fill')}</SettingsItemTextButton></p>
  }
  if (sums.subscribed === 0) return <p title={title}>{t('cost.all')}</p>
  return <p title={title}>{t('cost.split', { metered: writing.short(sums.metered), subscribed: writing.short(sums.subscribed) })}</p>
}

function subscribedHouses({ report: { houses: { subscribed } }, names, writing, t }: PartProps): string {
  const list = writing.list(subscribed.slice(0, NAMED_HOUSES).map(key => names.house(key)))
  return subscribed.length > NAMED_HOUSES ? writing.spaced(t('cost.more', { names: list, count: subscribed.length })) : list
}

function Cost(props: PartProps) {
  const { report: { sums, money }, model, writing, t } = props
  const isMetered = sums.metered > 0 || sums.unpriced > 0
  const showPrices = useCallback((): void => { model.fillPrices() }, [model])
  return <div data-oa-settings-item="prices">
    <small>{t('cost')}<SettingsTextButton onClick={showPrices}>{t('prices')}</SettingsTextButton></small>
    {isMetered ? <>
      <b title={writing.exactMoney(sums.cost, money)}>{sums.metered > 0 ? writing.money(sums.cost, money) : t('cost.unknown')}</b>
      <CostAbout {...props} />
    </> : <><b data-none="">{t('cost.none')}</b><p>{subscribedHouses(props)}</p></>}
    {money.showsEstimate && sums.estimate > 0 && <p>{t('cost.estimate', { amount: writing.money(sums.estimate, money) })}</p>}
  </div>
}

function kindsOf(sums: UsageSums, { writing, t }: PartProps): readonly { readonly kind: 'input' | 'cacheRead' | 'cacheWrite' | 'output'; readonly about: string }[] {
  const read = sums.input + sums.cacheRead + sums.cacheWrite
  return [
    { kind: 'input', about: t('input.about') }, { kind: 'cacheRead', about: t('cacheRead.about', { percent: writing.share(sums.cacheRead, read) }) },
    { kind: 'cacheWrite', about: sums.cacheWrite > 0 ? '' : t('cacheWrite.none') }, { kind: 'output', about: t('output.about') },
  ]
}

/**
 * Draw the totals.
 * @param props - the numbers and how they are written.
 * @returns the card.
 */
export function Totals(props: PartProps) {
  const { report: { sums }, writing, t } = props
  return <section className={css.totals} data-total={totalOf(sums)}>
    <div><Tokens {...props} /><Cost {...props} /></div>
    <dl>{kindsOf(sums, props).map(({ kind, about }) => <div key={kind}>
      <dt>{t(kind)}</dt><dd title={t('tokens', { count: writing.whole(sums[kind]) })}><Large value={sums[kind]} writing={writing} /></dd><dd>{about}</dd>
    </div>)}</dl>
  </section>
}
