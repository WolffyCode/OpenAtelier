/** The page of what was used: everything on it follows the bar at its top. @module */
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import {
  SettingsButton, SettingsFailure, SettingsItemButton, SettingsLinked, SettingsNothing, SettingsNotice, SettingsSpinner, SettingsTextButton,
} from '@openatelier/settings/client/parts'
import type { UsageQuery } from '../types.ts'
import { Chart } from './Chart.tsx'
import { DayPicture } from './DayPicture.tsx'
import { isFiltered } from './filter.ts'
import { FilterBar } from './FilterBar.tsx'
import { Missing } from './Missing.tsx'
import { Names } from './names.ts'
import type { PageProps, PartProps } from './part-props.ts'
import { Totals } from './Totals.tsx'
import type { UsageModel, UsagePageName, UsageView } from './usage-model.ts'
import { CostlyTable, GroupTable } from './UsageTable.tsx'
import { type Words, Writing } from './words.ts'
import css from './Usage.module.css'

/**
 * Wrap a page: what is said while the Host is away or when something was not saved, over what it shows.
 * @param props - the view and the page.
 * @returns the page.
 */
export function Framed({ view: { isOffline, failure }, t, children }: {
  readonly view: UsageView
  readonly t: Words
  readonly children: ReactNode
}) {
  return <SettingsLinked isOffline={isOffline} offlineTitle={t('offline')} offlineText={t('offline.about')}>
    <div className={css.page}>
      {children}
      {failure !== undefined && <SettingsFailure text={t('failed', { reason: failure.text })} retryLabel={t('retry')} onRetry={failure.retry} />}
    </div>
  </SettingsLinked>
}

/** What makes the numbers too low: earlier conversations still being read, or a CLI whose calls cannot be. */
function Notices({ report: { filling, gaps, today }, model, names, writing, t }: PartProps) {
  return <>
    {filling !== null && <SettingsNotice title={filling.reached === null ? t('filling') : t('filling.reached', { day: writing.day(filling.reached) })}
      text={t('filling.about')} percent={filling.total === 0 ? 0 : filling.done / filling.total * 100} />}
    {gaps.map(({ cli, kind, since }) => <SettingsNotice key={cli} text={t(`gap.${kind}`)}
      title={writing.spaced(t('gap', { cli: names.cli(cli), since: writing.moment(since, today) }))}>
      {kind === 'forbidden' && <SettingsItemButton isSoft id={cli} run={model.readAgain}>{t('gap.retry')}</SettingsItemButton>}
    </SettingsNotice>)}
  </>
}

/** Nothing fits: when it last did, and the ways back. */
function NothingFits({ report: { lastDay, from, to }, query, model, writing, t }: PartProps) {
  const isPicked = isFiltered(query.filter)
  const never = t(isPicked ? 'none.never' : 'none.other')
  const showAll = useCallback((): void => { model.pickRange('all') }, [model])
  return <div className={css.nothing}>
    <SettingsNothing icon="lucide/chart-column" title={t(isPicked ? 'none.picked' : 'none.range', { range: writing.range(query.range, from, to) })}>
      <p>{lastDay === null ? never : t('none.last', { day: writing.day(lastDay) })}</p>
      <div>
        {lastDay !== null && query.range !== 'all' && <SettingsButton onClick={showAll}>{t('none.all')}</SettingsButton>}
        {isPicked && <SettingsButton onClick={model.clear}>{t('none.clear')}</SettingsButton>}
      </div>
    </SettingsNothing>
  </div>
}

function Foot({ report: { since, countedAt }, writing, t, onAsk }: PartProps & { readonly onAsk: () => void }) {
  return <footer className={css.foot}>
    <span>{t('foot', { day: since === null ? '' : writing.day(since), time: writing.time(countedAt) })}</span>
    <SettingsTextButton onClick={onAsk}>{t('missing')}</SettingsTextButton>
  </footer>
}

function Numbers({ wanted, opened, ...props }: PartProps & Pick<UsageView, 'opened'> & { readonly wanted: UsageQuery }) {
  const { report } = props
  if (report.sums.calls === 0) return <><DayPicture {...props} /><NothingFits {...props} /></>
  return <>
    <Totals {...props} />
    <DayPicture {...props} />
    <Chart {...props} wanted={wanted} />
    <GroupTable key={report.by} {...props} />
    <CostlyTable {...props} opened={opened} />
  </>
}

/** Nothing was used at any time. */
function NothingYet(props: PartProps) {
  const { t } = props
  return <>
    <Notices {...props} />
    <div className={css.unused}><SettingsNothing icon="lucide/chart-column" title={t('none')}><p>{t('none.about')}</p></SettingsNothing></div>
    <DayPicture {...props} />
  </>
}

function Page({ wanted, opened, ...props }: PartProps & Pick<UsageView, 'opened'> & { readonly wanted: UsageQuery }) {
  const [isAsking, setAsking] = useState(false)
  const ask = useCallback((): void => { setAsking(true) }, [])
  const close = useCallback((): void => { setAsking(false) }, [])
  if (props.report.since === null) return <NothingYet {...props} />
  return <>
    <Notices {...props} />
    <FilterBar {...props} wanted={wanted} />
    <Numbers {...props} wanted={wanted} opened={opened} />
    <Foot {...props} onAsk={ask} />
    {isAsking && <Missing onClose={close} t={props.t} />}
  </>
}

/** Have what a page shows followed for as long as it is there. */
export function useFollowing(model: UsageModel, page: UsagePageName): void {
  useEffect(() => model.showPage(page), [model, page])
}

/**
 * Draw the page.
 * @param props - the view, the model and the copy.
 * @returns the page.
 */
export function UsagePage({ useView, model, nameProvider, t }: PageProps) {
  const view = useView(state => state)
  const { counted, query, opened, language } = view
  useFollowing(model, 'usage')
  const writing = useMemo(() => new Writing(t, language), [t, language])
  const names = useMemo(() => counted && new Names(counted.report.names, nameProvider, writing, t), [counted, nameProvider, writing, t])
  return <Framed view={view} t={t}>
    {counted === undefined || names === undefined ? <SettingsSpinner />
      : <Page {...counted} wanted={query} opened={opened} model={model} names={names} writing={writing} t={t} />}
  </Framed>
}
