/** The page of the agent market: what the sources have, and what was added. */
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import type { HostObservable, InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import { SETTINGS_PAGES } from '@openatelier/settings/client/contract'
import {
  SettingsAddButton, SettingsBar, SettingsButton, SettingsChips, SettingsFinder, SettingsHeading, SettingsItemButton,
  SettingsItemTextButton, SettingsListEnd, SettingsNothing, SettingsNotice, SettingsQuestion, SettingsRefresh, SettingsSaid,
  SettingsTextButton, SettingsTile, useListLimit, useMinutesSince,
} from '@openatelier/settings/client/parts'
import { Icon } from '@openatelier/ui-brand/client/icons'
import { MARKET_KINDS, type MarketKind } from '../types.ts'
import { feedKey } from './feeds.ts'
import { useHandler } from './fields.tsx'
import type { AgentMarketModel, AgentMarketView, ShownSource } from './market-model.ts'
import type { PartProps } from './part-props.ts'
import { ServerForm } from './ServerForm.tsx'
import { SourcesDialog } from './SourcesDialog.tsx'
import { AddedCard, MarketCard } from './ThingCard.tsx'
import { DirectoryDialog, RefusedDialog, ThingDialog } from './ThingDialog.tsx'
import { jobOf, listedThings, matching, urgencyOf, type Thing } from './things.ts'
import css from './AgentMarket.module.css'

/** Holds the place of the link in a sentence, which stands elsewhere in every language. */
const LINK = '\n'
const FIRST = 24
const NEXT_LOT = 24
/** Cards of a source while everything is shown. */
const OF_EACH = 6
const OF_REGISTRY = 4
const MINUTES_OF_HOUR = 60
const HOURS_OF_DAY = 24
const EVERYTHING = 'all'
/** What the user added without a source. */
const OWN = 'own'
/** The names the search of the settings finds these buttons by. */
export const ADD_ANCHOR = 'agent-market.add'
/** The button that shows the sources. */
export const SOURCES_ANCHOR = 'agent-market.sources'

type KindFilter = MarketKind | typeof EVERYTHING

interface PageProps extends PartProps {
  readonly openPage: (pageId: string) => void
}

/** What narrows both lists. It stays while the user turns from one to the other. */
interface Narrowing {
  readonly query: string
  readonly sourceId: string
  readonly kind: KindFilter
  readonly find: (query: string) => void
  readonly pickSource: (sourceId: string) => void
  readonly pickKind: (kind: KindFilter) => void
}

function useCheckedWords({ isChecking, checkedAt }: AgentMarketView, t: PartProps['t']): string {
  const minutes = useMinutesSince(checkedAt)
  if (isChecking) return t('checking')
  if (minutes === undefined) return ''
  if (minutes < 1) return t('checked.now')
  if (minutes < MINUTES_OF_HOUR) return t('checked.minutes', { count: minutes })
  const hours = Math.floor(minutes / MINUTES_OF_HOUR)
  return hours < HOURS_OF_DAY ? t('checked.hours', { count: hours }) : t('checked.days', { count: Math.floor(hours / HOURS_OF_DAY) })
}

function Bar({ isAdded, view, model, t, openPage }: PageProps & { readonly isAdded: boolean }) {
  const words = useCheckedWords(view, t)
  const updatable = model.updatable().length
  const add = useCallback((id: string): void => {
    if (id === 'server') model.write()
    else void model.pick(id === 'skill' ? 'skill' : 'plugin')
  }, [model])
  const tabs = [
    { id: SETTINGS_PAGES.agentMarket, name: t('tab.market') }, { id: SETTINGS_PAGES.agentMarketInstalled, name: t('tab.added'), count: view.added.length },
  ]
  return <SettingsBar tabs={tabs} shown={isAdded ? SETTINGS_PAGES.agentMarketInstalled : SETTINGS_PAGES.agentMarket} onPick={openPage}>
    <SettingsRefresh words={words} label={t('check')} isTurning={view.isChecking} onRefresh={model.checkNow} />
    {updatable > 0 && !areAllAway(view) && <SettingsButton isSoft icon="lucide/download" onClick={model.updateAll}>{t('update.all', { count: updatable })}</SettingsButton>}
    <span data-oa-settings-item={ADD_ANCHOR}><SettingsAddButton label={t('add')} onPick={add} items={[
      { id: 'skill', label: t('add.skill'), icon: <Icon name="lucide/folder" size={16} /> }, { id: 'plugin', label: t('add.plugin'), icon: <Icon name="lucide/folder" size={16} /> },
      { type: 'separator', id: 'by-hand' }, { id: 'server', label: t('add.server'), icon: <Icon name="lucide/plug" size={16} /> },
    ]} /></span>
  </SettingsBar>
}

/** Nothing can be fetched from any source. */
function areAllAway({ sources }: AgentMarketView): boolean {
  const on = sources.filter(({ isOn }) => isOn)
  return on.length > 0 && on.every(({ failure }) => failure === 'network')
}

function Filters({ sources, kinds, narrowing, children, t }: {
  readonly sources: readonly { readonly id: string; readonly name: string }[]
  /** Those there is something of. */
  readonly kinds: ReadonlySet<MarketKind>
  readonly narrowing: Pick<Narrowing, 'sourceId' | 'kind' | 'pickSource' | 'pickKind'>
  readonly children?: ReactNode
  readonly t: PartProps['t']
}) {
  const { sourceId, kind, pickSource, pickKind } = narrowing
  return <div className={css.filters}>
    <span>{t('filter.source')}</span>
    <div><SettingsChips label={t('filter.source')} shown={sourceId} onPick={pickSource}
      chips={[{ value: EVERYTHING, label: t('all') }, ...sources.map(({ id, name }) => ({ value: id, label: name }))]} />{children}</div>
    <span>{t('filter.kind')}</span>
    <SettingsChips<KindFilter> label={t('filter.kind')} shown={kind} onPick={pickKind} chips={[
      { value: EVERYTHING, label: t('all') }, ...MARKET_KINDS.map(value => ({ value, label: t(`kind.${value}`), isDisabled: !kinds.has(value) })),
    ]} />
  </div>
}

function Placeholders() {
  return <div className={css.grid} aria-hidden="true">{[0, 1, 2, 3].map(index => <div key={index} className={css.placeholder}><i /><i /></div>)}</div>
}

function Cards({ things, isSourceKnown, ...parts }: PartProps & { readonly things: readonly Thing[]; readonly isSourceKnown: boolean }) {
  return <div className={css.grid}>
    {things.map(thing => <SettingsTile key={thing.key}>
      <MarketCard {...parts} thing={thing} isSourceKnown={isSourceKnown} />
    </SettingsTile>)}
  </div>
}

/** One source while everything is shown: its first things. */
function SourceSection({ source, pick, ...parts }: PartProps & { readonly source: ShownSource; readonly pick: (id: string) => void }) {
  const { view, model, t } = parts
  const { id, name, count, failure, state, kinds } = source
  const things = view.listed.get(id)
  const isRegistry = kinds.includes('mcp')
  const isAway = failure !== undefined && !areAllAway(view)
  const isWaiting = things === undefined && failure === undefined
  return <section aria-label={name}>
    <SettingsHeading title={name} note={count === undefined ? undefined : t('count', { count })}>
      {things !== undefined && things.length > 0 && <SettingsItemTextButton id={id} run={pick}>{t('showAll')}</SettingsItemTextButton>}
    </SettingsHeading>
    {isAway && <p className={css.away}><span role="alert">{t(state === 'kept' ? 'source.away.kept' : 'source.away.others')}</span>
      <SettingsTextButton onClick={model.checkNow}>{t('retry')}</SettingsTextButton></p>}
    {isRegistry && things !== undefined && <p className={css.away}>{t('registry.about')}</p>}
    {isWaiting && <Placeholders />}
    {things !== undefined && <Cards {...parts} things={things.slice(0, isRegistry ? OF_REGISTRY : OF_EACH)} isSourceKnown />}
  </section>
}

/** What a list of the market has to show, registries that are asked page by page included. */
function useMarketList({ view, model }: PartProps, sources: readonly ShownSource[], kind: KindFilter, query: string) {
  const registries = sources.filter(({ kinds }) => kinds.includes('mcp') && (kind === EVERYTHING || kind === 'mcp')).map(({ id }) => id)
  const asked = registries.join('\n')
  useEffect(() => { model.lookAt(asked === '' ? [] : asked.split('\n'), query) }, [model, asked, query])
  const feeds = registries.map(id => ({ id, feed: view.feeds.get(feedKey(id, query)) }))
  const things = matching(sources.flatMap(({ id }): readonly Thing[] => {
    const listed = (view.listed.get(id) ?? []).filter(thing => (kind === EVERYTHING || thing.kind === kind))
    const feed = feeds.find(entry => entry.id === id)?.feed
    if (feed === undefined || feed.state === 'failed' && feed.items.length === 0) return listed
    // The registry matches names in its own way, so what it found stays, in its order.
    const found = listedThings(feed.items, view.added)
    const known = new Set(found.map(({ key }) => key))
    return [...listed.filter(thing => thing.kind !== 'mcp' && !known.has(thing.key)), ...found]
  }), query)
  return {
    things, isAsking: feeds.some(({ feed }) => feed?.state === 'asking'), hasFailed: feeds.some(({ feed }) => feed?.state === 'failed'),
    hasMore: feeds.some(({ feed }) => feed?.next !== undefined),
    more: (): void => { for (const { id, feed } of feeds) if (feed?.state === 'idle') model.more(id, query) },
    again: (): void => { for (const { id, feed } of feeds) if (feed?.state === 'failed') model.more(id, query) },
  }
}

/** A list of the market that was narrowed, which goes on as the user scrolls. */
function MarketList({ sources, narrowing: { query, kind, sourceId }, ...parts }: PartProps & {
  readonly sources: readonly ShownSource[]
  readonly narrowing: Narrowing
}) {
  const { view, t } = parts
  const { things, isAsking, hasFailed, hasMore, more, again } = useMarketList(parts, sources, kind, query)
  const { limit, more: drawMore, restart } = useListLimit(FIRST, NEXT_LOT)
  useEffect(restart, [restart, query, kind, sourceId])
  const isWaiting = sources.some(({ id, failure }) => !view.listed.has(id) && failure === undefined)
  const isSearching = query.trim() !== ''
  const title = (): string => {
    if (isSearching) return t('found')
    return [sourceId === EVERYTHING ? '' : sources[0]?.name ?? '', kind === EVERYTHING ? '' : t(`kind.${kind}`)].filter(part => part !== '').join(' · ')
  }
  const isWhole = !hasMore && !isAsking && !hasFailed && !isWaiting
  const next = useHandler((): void => {
    if (things.length > limit) drawMore()
    else more()
  })
  const askAgain = useHandler(again)
  return <>
    {things.length > 0 && <SettingsHeading title={title()} note={isWhole ? t('count', { count: things.length }) : undefined} />}
    <Cards {...parts} things={things.slice(0, limit)} isSourceKnown={sourceId !== EVERYTHING} />
    {(isWaiting || isAsking && things.length === 0 && !isSearching) && <Placeholders />}
    {(things.length > limit || hasMore && !isAsking) && <SettingsListEnd key={`${String(limit)} ${String(things.length)}`} onNear={next}>{null}</SettingsListEnd>}
    {isAsking && (isSearching || things.length > 0) && <p className={css.asking} role="status">{t(isSearching ? 'registry.searching' : 'registry.more')}</p>}
    {hasFailed && <p className={css.away}><span role="alert">{t('registry.failed')}</span><SettingsTextButton onClick={askAgain}>{t('retry')}</SettingsTextButton></p>}
    {things.length === 0 && isWhole && <SettingsNothing icon="lucide/search" title={isSearching ? t('none.found', { query: query.trim() }) : t('none.kind')} />}
  </>
}

/** Why the lists are not the current ones, over them. */
function AwayNotice({ view, model, t, language }: PartProps) {
  if (!areAllAway(view)) return null
  const readAt = Math.max(0, ...view.sources.filter(({ isOn }) => isOn).map(source => source.readAt ?? 0))
  const when = new Intl.DateTimeFormat(language, { dateStyle: 'short', timeStyle: 'short' }).format(readAt)
  return <SettingsNotice title={t(readAt === 0 ? 'away.never' : 'away')} text={readAt === 0 ? t('away.never.about') : t('away.about', { when })}>
    <SettingsButton disabled={view.isChecking} onClick={model.checkNow}>{t('retry')}</SettingsButton>
  </SettingsNotice>
}

function Market({ narrowing, ...parts }: PageProps & { readonly narrowing: Narrowing }) {
  const { view, model, t } = parts
  const on = view.sources.filter(({ isOn }) => isOn)
  const sourceId = on.some(({ id }) => id === narrowing.sourceId) ? narrowing.sourceId : EVERYTHING
  const picked = on.filter(({ id }) => sourceId === EVERYTHING || id === sourceId)
  const kinds = new Set(picked.flatMap(source => source.kinds))
  const kind: KindFilter = narrowing.kind !== EVERYTHING && kinds.has(narrowing.kind) ? narrowing.kind : EVERYTHING
  const shown = { ...narrowing, sourceId, kind }
  const isNarrowed = sourceId !== EVERYTHING || kind !== EVERYTHING || narrowing.query.trim() !== ''
  if (view.isLoading) return <Placeholders />
  if (on.length === 0) {
    const hasSome = view.sources.length > 0
    return <SettingsNothing icon="lucide/globe" title={t(hasSome ? 'sources.allOff' : 'sources.none')}>
      <p>{t(hasSome ? 'sources.allOff.about' : 'sources.none.about')}</p>
      <SettingsButton isSoft onClick={model.openSources}>{t('sources.manage')}</SettingsButton>
    </SettingsNothing>
  }
  return <>
    <AwayNotice {...parts} />
    <SettingsFinder label={t('find.market')} query={narrowing.query} onChange={narrowing.find} />
    <Filters sources={on} kinds={kinds} narrowing={shown} t={t}>
      <span className={css.manage} data-oa-settings-item={SOURCES_ANCHOR}><Icon name="lucide/settings" size={14} />
        <SettingsTextButton onClick={model.openSources}>{t('sources.manage')}</SettingsTextButton></span>
    </Filters>
    {isNarrowed
      ? <MarketList {...parts} sources={picked.filter(source => kind === EVERYTHING || source.kinds.includes(kind))} narrowing={shown} />
      : on.map(source => <SourceSection key={source.id} {...parts} source={source} pick={narrowing.pickSource} />)}
  </>
}

function Added({ narrowing, openPage, ...parts }: PageProps & { readonly narrowing: Narrowing }) {
  const { view, t } = parts
  const { added, sources, jobs } = view
  const { limit, more, restart } = useListLimit(FIRST, NEXT_LOT)
  useEffect(restart, [restart, narrowing.query, narrowing.kind, narrowing.sourceId])
  if (view.isLoading) return <Placeholders />
  if (added.length === 0) {
    return <SettingsNothing icon="lucide/puzzle" title={t('none.added')}>
      <p>{t('none.added.about')}</p>
      <SettingsItemButton isSoft id={SETTINGS_PAGES.agentMarket} run={openPage}>{t('none.added.go')}</SettingsItemButton>
    </SettingsNothing>
  }
  const originOf = (thing: Thing): string => thing.sourceId ?? OWN
  const placeOf = (id: string): number => {
    if (id === OWN) return sources.length + 1
    const place = sources.findIndex(source => source.id === id)
    return place < 0 ? sources.length : place
  }
  const nameOf = (id: string): string => (id === OWN ? t('from.own') : sources.find(source => source.id === id)?.name ?? t('from.removed'))
  const origins = [...new Set(added.map(originOf))].sort((a, b) => placeOf(a) - placeOf(b)).map(id => ({ id, name: nameOf(id) }))
  const sourceId = origins.some(({ id }) => id === narrowing.sourceId) ? narrowing.sourceId : EVERYTHING
  const picked = added.filter(thing => sourceId === EVERYTHING || originOf(thing) === sourceId)
  const kinds = new Set(picked.map(thing => thing.kind))
  const kind: KindFilter = narrowing.kind !== EVERYTHING && kinds.has(narrowing.kind) ? narrowing.kind : EVERYTHING
  const things = matching(picked.filter(thing => kind === EVERYTHING || thing.kind === kind), narrowing.query)
    .toSorted((a, b) => urgencyOf(a, jobOf(a, jobs)) - urgencyOf(b, jobOf(b, jobs)))
  const [before, after] = t('added.about', { page: LINK }).split(LINK)
  return <>
    <SettingsFinder label={t('find.added')} query={narrowing.query} onChange={narrowing.find} />
    <Filters sources={origins} kinds={kinds} narrowing={{ ...narrowing, sourceId, kind }} t={t} />
    <p className={css.away}><span>{before}
      <SettingsItemTextButton id={SETTINGS_PAGES.agentAbilities} run={openPage}>{t('added.about.go')}</SettingsItemTextButton>{after}</span></p>
    <div className={css.grid}>
      {things.slice(0, limit).map(thing => <SettingsTile key={thing.key}><AddedCard {...parts} thing={thing} /></SettingsTile>)}
    </div>
    {things.length > limit && <SettingsListEnd key={limit} onNear={more}>{null}</SettingsListEnd>}
    {things.length === 0 && <SettingsNothing icon="lucide/search" title={t('none.found', { query: narrowing.query.trim() })} />}
  </>
}

/** The question before something goes. */
function RemoveQuestion({ removing, model, t }: Pick<PartProps, 'model' | 't'> & { readonly removing: Thing }) {
  const confirm = useCallback((): void => { void model.remove() }, [model])
  const consequence = (): string => {
    if (removing.sourceId !== undefined) return t('remove.fromMarket')
    return t(removing.kind === 'mcp' ? 'remove.byHand' : 'remove.fromDirectory')
  }
  return <SettingsQuestion isDanger title={t('remove.title', { name: removing.title })} cancelLabel={t('cancel')} confirmLabel={t('remove')} onCancel={model.close} onConfirm={confirm}>
    <p>{consequence()}</p>
  </SettingsQuestion>
}

/** What is open over the page. */
function Overlays(parts: PartProps) {
  const { view, model, t } = parts
  const { opened, openedDirectory, refused, removing, writing, areSourcesOpen, said } = view
  return <>
    {opened !== undefined && <ThingDialog key={opened.key} {...parts} thing={opened} />}
    {openedDirectory !== undefined && <DirectoryDialog opened={openedDirectory} view={view} model={model} t={t} />}
    {refused !== undefined && <RefusedDialog refused={refused} model={model} t={t} />}
    {writing !== undefined && <ServerForm writing={writing} model={model} t={t} />}
    {areSourcesOpen && <SourcesDialog view={view} model={model} t={t} />}
    {removing !== undefined && <RemoveQuestion removing={removing} model={model} t={t} />}
    {said !== undefined && <SettingsSaid>{said}</SettingsSaid>}
  </>
}

/** What the page is given besides the slot's own. */
export type AgentMarketPageInjected = {
  readonly model: AgentMarketModel
  readonly isAdded: boolean
  readonly openPage: (pageId: string) => void
  /** What narrows the lists, kept while the user turns from one side of the page to the other. */
  readonly narrowed: { current: { sourceId: string; kind: string } }
  readonly hooks: { readonly view: HostObservable<AgentMarketView>; readonly language: HostObservable<string> }
}

/**
 * Draw one side of the page.
 * @param props - the model, its view, which side it is and the copy.
 * @returns the page.
 */
export function AgentMarketPage({ model, isAdded, openPage, narrowed, useView, useLanguage, t }:
PropsRuntime<'oa.settings.page'> & PropsLocale<'oaAgentMarket'> & InjectFace<AgentMarketPageInjected>) {
  const view = useView(state => state)
  const language = useLanguage(id => id)
  const parts: PartProps = { view, model, t, language }
  const [query, setQuery] = useState('')
  const [sourceId, setSourceId] = useState(narrowed.current.sourceId)
  const [kind, setKind] = useState(narrowed.current.kind as KindFilter)
  useEffect(() => { narrowed.current = { sourceId, kind } }, [narrowed, sourceId, kind])
  useEffect(() => {
    model.arrive()
    return model.leave
  }, [model])
  const narrowing = useMemo((): Narrowing => (
    { query, sourceId, kind, find: setQuery, pickSource: setSourceId, pickKind: setKind }
  ), [query, sourceId, kind])
  const page = { ...parts, openPage, narrowing }
  return <>
    {view.isOffline && <SettingsNotice title={t('offline')} text={t('offline.about')} />}
    <div className={css.page} inert={view.isOffline} data-offline={view.isOffline ? '' : undefined}>
      <Bar {...parts} isAdded={isAdded} openPage={openPage} />
      {isAdded ? <Added {...page} /> : <Market {...page} />}
    </div>
    <Overlays {...parts} />
  </>
}

/**
 * Say what the page of abilities will be for.
 * @param props - the copy.
 * @returns the words.
 */
export function AbilitiesPage({ t }: PropsRuntime<'oa.settings.page'> & PropsLocale<'oaAgentMarket'>) {
  return <SettingsNothing icon="lucide/sliders-horizontal" title={t('abilities.none')}><p>{t('abilities.none.about')}</p></SettingsNothing>
}
