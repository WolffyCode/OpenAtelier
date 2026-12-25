/** The page of prices: how each provider charges, and what its models cost. @module */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { SettingsGroup, SettingsRow, SettingsSelect, SettingsSpinner, SettingsSwitch, SettingsTabs } from '@openatelier/settings/client/parts'
import { ProviderTile } from '@openatelier/settings-models/client/looks'
import { Icon } from '@openatelier/ui-brand/client/icons'
import { type HousePrices, type ModelPrice, type MoneyStyle, type OwnRate, type PriceSettings, providerOf } from '../types.ts'
import type { UsageLocaleKey } from './locales.ts'
import type { NameProvider } from './names.ts'
import type { PageProps } from './part-props.ts'
import { PriceField } from './PriceField.tsx'
import type { UsageModel } from './usage-model.ts'
import { Framed, useFollowing } from './UsagePage.tsx'
import { type Words, Writing } from './words.ts'
import css from './Usage.module.css'

const TILE = 30
const NO_RATE: OwnRate = { input: null, cacheRead: null, cacheWrite: null, output: null }
const KINDS: readonly { readonly kind: keyof OwnRate; readonly name: UsageLocaleKey }[] = [
  { kind: 'input', name: 'input' }, { kind: 'cacheRead', name: 'price.cacheRead' }, { kind: 'cacheWrite', name: 'price.cacheWrite' }, { kind: 'output', name: 'output' },
]
const CURRENCIES = ['CNY', 'USD'] as const
const WAYS = ['metered', 'subscribed'] as const

/** What the parts of the page share. */
interface PriceProps {
  readonly settings: PriceSettings
  readonly model: UsageModel
  readonly nameProvider: NameProvider
  readonly writing: Writing
  readonly t: Words
}

function MoneyRows({ settings: { money }, model, t }: PriceProps) {
  const setRate = useCallback((rate: number | null | undefined): void => { if (rate) model.setMoney({ rate }) }, [model])
  const setCurrency = useCallback((currency: MoneyStyle['currency']): void => { model.setMoney({ currency }) }, [model])
  const setEstimate = useCallback((showsEstimate: boolean): void => { model.setMoney({ showsEstimate }) }, [model])
  return <SettingsGroup>
    <SettingsRow name={t('currency')}><SettingsSelect label={t('currency')} value={money.currency} onPick={setCurrency}
      options={CURRENCIES.map(value => ({ value, label: t(`currency.${value}`) }))} /></SettingsRow>
    {money.currency === 'CNY' && <SettingsRow name={t('rate')} description={t('rate.about')}><span className={css.rate}>
      <PriceField label={t('rate')} value={money.rate} onLeave={setRate} /></span></SettingsRow>}
    <SettingsRow name={t('estimate')} description={t('estimate.about')}><SettingsSwitch label={t('estimate')} isOn={money.showsEstimate}
      onChange={setEstimate} /></SettingsRow>
  </SettingsGroup>
}

const isWhole = (rate: OwnRate | undefined): boolean => rate !== undefined && Object.values(rate).every(price => price !== null)

function standingOf({ own, listed }: ModelPrice): 'price.own' | 'price.listed' | 'price.missing' {
  if (own !== undefined) return 'price.own'
  return listed === undefined ? 'price.missing' : 'price.listed'
}

/** The field something wrong was typed into. */
interface Wrong { readonly model: string; readonly kind: keyof OwnRate }

function RateField({ price, kind, name, rate, isWrong, onSet, t }: Pick<PriceProps, 't'> & {
  readonly price: ModelPrice
  readonly kind: keyof OwnRate
  readonly name: UsageLocaleKey
  readonly rate: OwnRate
  readonly isWrong: boolean
  readonly onSet: (kind: keyof OwnRate, value: number | null | undefined) => void
}) {
  const leave = useCallback((value: number | null | undefined): void => { onSet(kind, value) }, [onSet, kind])
  return <PriceField sign="$" label={`${price.name}${t('separator')}${t(name)}`} value={rate[kind]} emptyLabel={t('price.empty')} isWrong={isWrong}
    onLeave={leave} />
}

function ModelRow({ house, price, wrong, onWrong, model, t }: Pick<PriceProps, 'model' | 't'> & {
  readonly house: string
  readonly price: ModelPrice
  readonly wrong: Wrong | undefined
  readonly onWrong: (wrong: Wrong | undefined) => void
}) {
  const { own, listed } = price
  const rate: OwnRate = own ?? listed ?? NO_RATE
  const set = useCallback((kind: keyof OwnRate, value: number | null | undefined): void => {
    if (value === undefined) {
      onWrong({ model: price.model, kind })
      return
    }
    onWrong(undefined)
    const changed: OwnRate = { ...rate, [kind]: value }
    const isEmpty = KINDS.every(each => changed[each.kind] === null)
    model.setPrice(house, price.model, isEmpty ? null : changed)
  }, [rate, onWrong, model, house, price.model])
  return <li data-model={price.model}>
    <b title={price.model}>{price.name}<small>{t(standingOf(price))}</small></b>
    {KINDS.map(({ kind, name }) => <RateField key={kind} price={price} kind={kind} name={name} rate={rate} onSet={set} t={t}
      isWrong={wrong?.model === price.model && wrong.kind === kind} />)}
    {own !== undefined && listed !== undefined ? <button type="button" title={t('price.restore')} aria-label={t('price.restore')}
      onClick={() => { model.setPrice(house, price.model, null) }}><Icon name="general/undo" size={14} /></button> : <span />}
  </li>
}

function Models({ prices, model, t }: Pick<PriceProps, 'model' | 't'> & { readonly prices: HousePrices }) {
  const [wrong, setWrong] = useState<Wrong>()
  const { models, house, hasCheapHours } = prices
  const isListed = hasCheapHours && models.some(({ own, listed }) => own === undefined && listed !== undefined)
  const isIncomplete = models.some(({ own, listed }) => own === undefined ? listed === undefined : !isWhole(own))
  if (models.length === 0) return null
  return <>
    <div className={css.prices}>
      <div aria-hidden="true"><span>{t('price.model')}</span>{KINDS.map(({ kind, name }) => <span key={kind}>{t(name)}</span>)}<span /></div>
      <ul>{models.map(price => (
        <ModelRow key={price.model} house={house} price={price} wrong={wrong} onWrong={setWrong} model={model} t={t} />
      ))}</ul>
    </div>
    {wrong !== undefined && <p className={css.wrong} role="alert">{t('price.wrong')}</p>}
    {isListed && <p className={css.about}>{t('price.cheapHours')}</p>}
    {isIncomplete && <p className={css.about} data-warning="">{t('price.incomplete')}</p>}
  </>
}

function HouseCard({ prices, isAsked, settings, model, nameProvider, writing, t }: PriceProps & {
  readonly prices: HousePrices
  /** Its fields are to have the keyboard. */
  readonly isAsked: boolean
}) {
  const card = useRef<HTMLElement>(null)
  const { house, way, place, clis, isSubscribed } = prices
  const cliName = (cli: string): string => settings.clis[cli]?.name ?? cli
  const name = way === 'own' ? t('account', { cli: cliName(providerOf(house).cli), name: nameProvider(prices) }) : prices.name
  useEffect(() => {
    if (!isAsked) return
    const fields = [...card.current?.querySelectorAll('input') ?? []]
    const wanted = fields.find(field => field.value === '') ?? fields[0]
    card.current?.scrollIntoView({ block: 'center' })
    wanted?.focus({ preventScroll: true })
    model.askedIsShown()
  }, [isAsked, model])
  const pickWay = useCallback((picked: typeof WAYS[number]): void => { model.setSubscribed(house, picked === 'subscribed') }, [model, house])
  const used = t(clis.length > 1 ? 'price.usedBySome' : 'price.usedByOne', { clis: writing.list(clis.map(cliName)) })
  return <section ref={card} className={css.house} data-house={house} data-oa-settings-item={house}>
    <header>
      <ProviderTile cli={prices} provider={prices} size={TILE} />
      <div><b title={name}>{name}</b><small>{[way === 'own' ? t('price.account') : place, used, ...isSubscribed ? [t('price.flat')] : []].filter(Boolean).join(' · ')}</small></div>
      <SettingsTabs isSmall label={writing.spaced(t('price.way', { name }))} shown={isSubscribed ? 'subscribed' : 'metered'} onPick={pickWay}
        tabs={WAYS.map(id => ({ id, name: t(`price.${id}`) }))} />
    </header>
    {!isSubscribed && <Models prices={prices} model={model} t={t} />}
  </section>
}

/**
 * Draw the page.
 * @param props - the view, the model and the copy.
 * @returns the page.
 */
export function PricesPage({ useView, model, nameProvider, t }: PageProps) {
  const view = useView(state => state)
  const { prices: settings, askedHouse, language } = view
  useFollowing(model, 'prices')
  const writing = useMemo(() => new Writing(t, language), [t, language])
  return <Framed view={view} t={t}>
    {settings === undefined ? <SettingsSpinner /> : <>
      <p className={css.lead}>{t('price.about')}</p>
      <MoneyRows settings={settings} model={model} nameProvider={nameProvider} writing={writing} t={t} />
      {settings.houses.map(prices => <HouseCard key={prices.house} prices={prices} isAsked={prices.house === askedHouse} settings={settings}
        model={model} nameProvider={nameProvider} writing={writing} t={t} />)}
    </>}
  </Framed>
}
