/** The two pages of the interface plugins: what is installed, and the market. */
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import type { HostObservable, InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import { SETTINGS_PAGES } from '@openatelier/settings/client/contract'
import { SettingsButton, SettingsHeading, SettingsNotice, SettingsSelect } from '@openatelier/settings/client/parts'
import { Icon } from '@openatelier/ui-brand/client/icons'
import { LazyTile, ListEnd } from './LazyTile.tsx'
import { ListsDialog } from './ListsDialog.tsx'
import type { MarketModel, MarketView } from './market-model.ts'
import { PageBar } from './PageBar.tsx'
import type { PartProps } from './part-props.ts'
import { InstalledCard, MarketCard } from './PluginCards.tsx'
import { NoPluginDialog, PluginDialog } from './PluginDialog.tsx'
import { RemoveQuestion } from './RemoveQuestion.tsx'
import {
  INSTALLED_PARTS, installedRows, MARKET_ORDERS, MARKET_PARTS, marketRows, type InstalledPart, type MarketOrder, type MarketPart,
} from './selection.ts'
import type { ShownPlugin } from './shown-plugin.ts'
import css from './Plugins.module.css'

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

/** A field that finds by typing; Escape empties it before it closes anything. */
function Find({ label, query, onChange, children }: {
  readonly label: string
  readonly query: string
  readonly onChange: (query: string) => void
  readonly children?: ReactNode
}) {
  return <div className={css.finder}>
    <label><Icon name="lucide/search" size={16} />
      <input type="text" role="searchbox" aria-label={label} placeholder={label} value={query} spellCheck={false}
        onChange={(event) => { onChange(event.target.value) }} onKeyDown={(event) => {
          if (event.key !== 'Escape' || query === '' || event.nativeEvent.isComposing) return
          event.preventDefault()
          onChange('')
        }} /></label>
    {children}
  </div>
}

/** One part of a list, as its button says it. */
interface PartChoice<Part extends string> {
  readonly value: Part
  readonly label: string
  readonly count?: number
}

function Parts<Part extends string>({ parts, shown, onPick }: {
  readonly parts: readonly PartChoice<Part>[]
  readonly shown: Part
  readonly onPick: (part: Part) => void
}) {
  return <div className={css.parts} role="radiogroup">
    {parts.map(({ value, label, count }) => <button key={value} type="button" role="radio" aria-checked={value === shown}
      onClick={() => { onPick(value) }}>{label}{count !== undefined && <small>{count}</small>}</button>)}
  </div>
}

function Nothing({ title, isSmall = false, children, icon }: {
  readonly title: string
  readonly isSmall?: boolean
  readonly icon: 'lucide/search' | 'lucide/puzzle'
  readonly children?: ReactNode
}) {
  return <div className={css.nothing} data-small={isSmall ? '' : undefined}><Icon name={icon} size={28} /><b>{title}</b>{children}</div>
}

/** What narrows a list, and how much of it is shown. */
interface Narrowing<Part extends string> {
  readonly query: string
  readonly part: Part
  readonly limit: number
  readonly find: (query: string) => void
  readonly pick: (part: Part) => void
  readonly more: () => void
  /** Show the list from its top again, after something else changed what is in it. */
  readonly restart: () => void
}

/** What is typed or picked starts the list over, from its top. */
function useNarrowing<Part extends string>(everything: Part, first: number): Narrowing<Part> {
  const [query, setQuery] = useState('')
  const [part, setPart] = useState<Part>(everything)
  const [limit, setLimit] = useState(first)
  const restart = useCallback((): void => {
    setLimit(first)
    document.querySelector('[data-oa-settings-page]')?.scrollTo({ top: 0 })
  }, [first])
  const find = useCallback((next: string): void => {
    setQuery(next)
    restart()
  }, [restart])
  const pick = useCallback((next: Part): void => {
    setPart(next)
    restart()
  }, [restart])
  const more = useCallback((): void => { setLimit(before => before + NEXT_LOT) }, [])
  return { query, part, limit, find, pick, more, restart }
}

function InstalledList(parts: PartProps & { readonly openPage: (pageId: string) => void }) {
  const { view, t, openPage } = parts
  const { query, part, limit, find, pick, more } = useNarrowing<InstalledPart>('all', FIRST_INSTALLED)
  const goToMarket = useCallback((): void => { openPage(SETTINGS_PAGES.uiPluginsMarket) }, [openPage])
  const { user, system } = installedRows(view.plugins, view.systems, view.jobs, part, query)
  const userCount = view.plugins.filter(plugin => plugin.installed !== undefined).length
  const systemCount = view.systems.length
  const counts: Readonly<Record<InstalledPart, number>> = { all: userCount + systemCount, user: userCount, system: systemCount }
  // The system's come once all of the user's are there.
  const systemRoom = Math.max(0, limit - user.length)
  const hasNoUserPlugins = userCount === 0 && part !== 'system' && query.trim() === ''
  const cards = (plugins: readonly ShownPlugin[]) => <div className={css.grid}>
    {plugins.map(plugin => <LazyTile key={plugin.id} className={css.tile}><InstalledCard {...parts} plugin={plugin} /></LazyTile>)}
  </div>
  return <>
    <Find label={t('find.installed')} query={query} onChange={find} />
    <Parts parts={INSTALLED_PARTS.map(value => ({ value, label: t(`part.${value}`), count: counts[value] }))} shown={part} onPick={pick} />
    {(user.length > 0 || hasNoUserPlugins) && <SettingsHeading title={t('part.user')} note={t('count', { count: user.length })} />}
    {user.length > 0 && cards(user.slice(0, limit))}
    {hasNoUserPlugins && <Nothing isSmall icon="lucide/puzzle" title={t('none.installed')}>
      <SettingsButton isPrimary onClick={goToMarket}>{t('none.installed.go')}</SettingsButton>
    </Nothing>}
    {system.length > 0 && systemRoom > 0 && <>
      <SettingsHeading title={t('part.system')} note={t('count', { count: system.length })} />
      {cards(system.slice(0, systemRoom))}
    </>}
    {user.length + system.length > limit && <ListEnd key={limit} onNear={more}><Placeholders isTall={false} /></ListEnd>}
    {user.length + system.length === 0 && !hasNoUserPlugins && <Nothing icon="lucide/search" title={t('none.found', { query: query.trim() })} />}
  </>
}

/** Why the list is not the current one, over the plugins. */
function ListNotice({ view, model, t, language }: PartProps) {
  const { state, fetchedAt } = view.list
  if (state === 'fresh' || state === 'loading') return null
  const when = fetchedAt === undefined ? '' : new Intl.DateTimeFormat(language, { dateStyle: 'short', timeStyle: 'short' }).format(fetchedAt)
  const [title, text] = {
    none: [t('list.none'), t('list.none.about')],
    kept: [t('list.kept'), t('list.kept.about', { when })],
    refused: [t('list.refused'), fetchedAt === undefined ? t('list.none.about') : t('list.refused.about', { when })],
  }[state]
  return <SettingsNotice title={title ?? ''} text={text ?? ''}>
    <SettingsButton disabled={view.isChecking} onClick={model.checkNow}>{t('retry')}</SettingsButton>
  </SettingsNotice>
}

function MarketList(parts: PartProps) {
  const { view, t } = parts
  const { query, part, limit, find, pick, more, restart } = useNarrowing<MarketPart>('all', FIRST_OFFERED)
  const [order, setOrder] = useState<MarketOrder>('recommended')
  const reorder = useCallback((next: MarketOrder): void => {
    setOrder(next)
    restart()
  }, [restart])
  const isFetching = view.isLoading || view.list.state === 'loading' && view.isChecking
  const rows = marketRows(view.plugins, view.systems, part, order, query)
  const orders = MARKET_ORDERS.map(value => ({ value, label: t(`order.${value}`) }))
  const choices = MARKET_PARTS.map(value => ({ value, label: t(value === 'all' ? 'part.all' : `category.${value}`) }))
  const nothing = query.trim() === '' ? t('none.category') : t('none.found', { query: query.trim() })
  const heading = (): string => {
    if (part !== 'all') return t(part === 'system' ? 'part.system' : `category.${part}`)
    return t(query.trim() === '' ? 'part.all' : 'found')
  }
  if (isFetching) return <><Placeholders isTall /><Placeholders isTall /></>
  return <>
    <ListNotice {...parts} />
    <Find label={t('find.market')} query={query} onChange={find}>
      <span className={css.order}><SettingsSelect label={t('order')} value={order} options={orders} onPick={reorder} /></span>
    </Find>
    <Parts parts={choices} shown={part} onPick={pick} />
    {rows.length === 0
      ? <Nothing icon="lucide/search" title={nothing} />
      : <SettingsHeading title={heading()} note={t('count', { count: rows.length })} />}
    <div className={css.grid}>
      {rows.slice(0, limit).map(plugin => (
        <LazyTile key={plugin.id} className={css.tile}><MarketCard {...parts} plugin={plugin} /></LazyTile>
      ))}
    </div>
    {rows.length > limit && <ListEnd key={limit} onNear={more}><Placeholders isTall /></ListEnd>}
  </>
}

/** What is open over the page. */
function Overlays({ parts, hasPage, openPage }: {
  readonly parts: PartProps
  readonly hasPage: (pageId: string) => boolean
  readonly openPage: (pageId: string) => void
}) {
  const { view, model, t } = parts
  const { opened, openedPackage, removing, areListsOpen, said } = view
  const leaveTo = (pageId: string): void => {
    model.close()
    openPage(pageId)
  }
  const ways = { hasPage, openPage: leaveTo }
  return <>
    {opened !== undefined && <PluginDialog key={opened.id} {...parts} {...ways} plugin={opened} />}
    {openedPackage?.plugin !== undefined && <PluginDialog {...parts} {...ways} plugin={openedPackage.plugin} found={openedPackage} />}
    {openedPackage !== undefined && openedPackage.plugin === undefined && <NoPluginDialog model={model} t={t} />}
    {removing !== undefined && <RemoveQuestion removing={removing} model={model} t={t} />}
    {areListsOpen && <ListsDialog view={view} model={model} t={t} />}
    {said !== undefined && <div className={css.said} role="status">{said}</div>}
  </>
}

/** What the pages are given besides the slot's own. */
export type PluginsPageInjected = {
  readonly model: MarketModel
  readonly pageId: string
  readonly isDesktop: boolean
  readonly hasPage: (pageId: string) => boolean
  readonly openPage: (pageId: string) => void
  readonly hooks: { readonly view: HostObservable<MarketView>; readonly language: HostObservable<string> }
}

/**
 * Draw one of the two pages.
 * @param props - the model, its view, which page it is and the copy.
 * @returns the page.
 */
export function PluginsPage({ model, pageId, isDesktop, hasPage, openPage, useView, useLanguage, t }:
PropsRuntime<'oa.settings.page'> & PropsLocale<'oaPluginMarket'> & InjectFace<PluginsPageInjected>) {
  const view = useView(state => state)
  const language = useLanguage(id => id)
  const parts: PartProps = { view, model, t, language, isDesktop }
  useEffect(() => {
    void model.check(false)
    return model.leave
  }, [model])
  return <>
    {view.isOffline && <SettingsNotice title={t('offline')} text={t('offline.about')} />}
    <div className={css.page} inert={view.isOffline} data-offline={view.isOffline ? '' : undefined}>
      <PageBar {...parts} pageId={pageId} openPage={openPage} />
      {pageId === SETTINGS_PAGES.uiPluginsMarket ? <MarketList {...parts} /> : <InstalledList {...parts} openPage={openPage} />}
    </div>
    <Overlays parts={parts} hasPage={hasPage} openPage={openPage} />
  </>
}
