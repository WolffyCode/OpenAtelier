// Adapted from OpenAtelier 2.0 plugin-market PluginsPage (MIT, see NOTICE).
import { useCallback, useState } from 'react'
import type { PluginRecord } from '@openatelier/contracts-plugin'
import {
  SettingsButton, SettingsChips, SettingsFinder, SettingsHeading, SettingsListEnd, SettingsNothing, SettingsSelect,
  SettingsTile, useListLimit, type ListLimit,
} from '@openatelier/frontend-ui-react'
import {
  INSTALLED_PARTS, installedRows, MARKET_ORDERS, MARKET_PARTS, marketRows, type InstalledPart, type MarketOrder, type MarketPart,
} from '../model/selection.ts'
import { t } from './locales.ts'
import { InstalledCard, MarketCard } from './PluginCards.tsx'
import type { PluginControls } from './parts.ts'
import css from './Plugins.module.css'

interface ListProps {
  plugins: readonly PluginRecord[]
  controls: PluginControls
  open(id: string): void
}

const FIRST_INSTALLED = 24
const FIRST_OFFERED = 12
const NEXT_LOT = 12
/** A row of cards. */
const PLACEHOLDERS = [0, 1, 2]

function Placeholders({ isTall }: { readonly isTall: boolean }) {
  return <div className={css.grid} aria-hidden="true">
    {PLACEHOLDERS.map(index => <div key={index} className={css.placeholder} data-tall={isTall ? '' : undefined}><i /><i /></div>)}
  </div>
}

/** What narrows a list, and how much of it is shown. */
interface Narrowing<Part extends string> extends ListLimit {
  readonly query: string
  readonly part: Part
  readonly find: (query: string) => void
  readonly pick: (part: Part) => void
}

/** What is typed or picked starts the list over, from its top. */
function useNarrowing<Part extends string>(everything: Part, first: number): Narrowing<Part> {
  const [query, setQuery] = useState('')
  const [part, setPart] = useState<Part>(everything)
  const list = useListLimit(first, NEXT_LOT)
  const { restart } = list
  const find = useCallback((next: string): void => {
    setQuery(next)
    restart()
  }, [restart])
  const pick = useCallback((next: Part): void => {
    setPart(next)
    restart()
  }, [restart])
  return { ...list, query, part, find, pick }
}

export function InstalledList({ plugins, controls, open, goToMarket }: ListProps & { goToMarket(): void }) {
  const { query, part, limit, find, pick, more } = useNarrowing<InstalledPart>('all', FIRST_INSTALLED)
  const { user, system } = installedRows(plugins, part, query)
  const userCount = plugins.filter(p => p.kind === 'user').length
  const counts = { all: plugins.length, user: userCount, system: plugins.length - userCount }
  // The system's come once all of the user's are there.
  const systemRoom = Math.max(0, limit - user.length)
  const hasNoUserPlugins = userCount === 0 && part !== 'system' && query.trim() === '' && !controls.model.readOnly
  const cards = (plugins: readonly PluginRecord[]) => <div className={css.grid}>
    {plugins.map(plugin => <SettingsTile key={plugin.manifest.id}>
      <InstalledCard controls={controls} open={open} plugin={plugin} />
    </SettingsTile>)}
  </div>
  return <>
    <SettingsFinder label={t('find.installed')} query={query} onChange={find} />
    <SettingsChips chips={INSTALLED_PARTS.map(value => ({ value, label: t(`part.${value}`), count: counts[value] }))} shown={part} onPick={pick} />
    {(user.length > 0 || hasNoUserPlugins) && <SettingsHeading title={t('part.user')} note={t('count', { count: user.length })} />}
    {user.length > 0 && cards(user.slice(0, limit))}
    {hasNoUserPlugins && <SettingsNothing isSmall icon="lucide/puzzle" title={t('none.installed')}>
      <SettingsButton isPrimary onClick={goToMarket}>{t('none.installed.go')}</SettingsButton>
    </SettingsNothing>}
    {system.length > 0 && systemRoom > 0 && <>
      <SettingsHeading title={t('part.system')} note={t('count', { count: system.length })} />
      {cards(system.slice(0, systemRoom))}
    </>}
    {user.length + system.length > limit && <SettingsListEnd key={limit} onNear={more}><Placeholders isTall={false} /></SettingsListEnd>}
    {user.length + system.length === 0 && !hasNoUserPlugins && <SettingsNothing icon="lucide/search" title={query.trim() ? t('none.found', { query: query.trim() }) : t('none.category')} />}
  </>
}

export function MarketList({ plugins, controls, open }: ListProps) {
  const { query, part, limit, find, pick, more, restart } = useNarrowing<MarketPart>('all', FIRST_OFFERED)
  const [order, setOrder] = useState<MarketOrder>('recommended')
  const reorder = useCallback((next: MarketOrder): void => {
    setOrder(next)
    restart()
  }, [restart])
  const rows = marketRows(plugins, part, order, query)
  const orders = MARKET_ORDERS.map(value => ({ value, label: t(`order.${value}`) }))
  const choices = MARKET_PARTS.map(value => ({ value, label: t(value === 'all' ? 'part.all' : `category.${value}`) }))
  const nothing = query.trim() === '' ? t('none.category') : t('none.found', { query: query.trim() })
  const heading = (): string => {
    if (part !== 'all') return t(part === 'system' ? 'part.system' : `category.${part}`)
    return t(query.trim() === '' ? 'part.all' : 'found')
  }
  return <>
    <SettingsFinder label={t('find.market')} query={query} onChange={find}>
      <span className={css.order}><SettingsSelect label={t('order')} value={order} options={orders} onPick={reorder} /></span>
    </SettingsFinder>
    <SettingsChips label={t('category')} chips={choices} shown={part} onPick={pick} />
    {rows.length === 0
      ? <SettingsNothing icon="lucide/search" title={nothing} />
      : <SettingsHeading title={heading()} note={t('count', { count: rows.length })} />}
    <div className={css.grid}>
      {rows.slice(0, limit).map(plugin => (
        <SettingsTile key={plugin.manifest.id}><MarketCard controls={controls} open={open} plugin={plugin} /></SettingsTile>
      ))}
    </div>
    {rows.length > limit && <SettingsListEnd key={limit} onNear={more}><Placeholders isTall /></SettingsListEnd>}
  </>
}
