/** The card of a thing: in the market, and among what was added. */
import type { ReactNode } from 'react'
import type { AgentEntry } from '@openatelier/agent-contracts/public'
import { SettingsItemButton, SettingsProgressLine, SettingsSpinner } from '@openatelier/settings/client/parts'
import { CliMark, Icon } from '@openatelier/ui-brand/client/icons'
import { conditionOf } from './condition.ts'
import type { PartProps } from './part-props.ts'
import { isOfUse, reachOf } from './reach.ts'
import { colorStyle, ThingIcon } from './ThingIcon.tsx'
import { isBusy, jobOf, type Thing } from './things.ts'
import css from './AgentMarket.module.css'

const CLI_MARK = 14

interface CardProps extends PartProps {
  readonly thing: Thing
  /** The source is said over the cards. */
  readonly isSourceKnown?: boolean
}

/** @param thing - a thing. @param view - the page. @param t - the copy. @returns where it is from. */
export function whereFrom({ kind, sourceId, added }: Thing, { sources }: PartProps['view'], t: PartProps['t']): string {
  if (sourceId === undefined) return t(kind === 'mcp' ? 'from.hand' : 'from.directory')
  return sources.find(source => source.id === sourceId)?.name ?? t(added === undefined ? 'from.market' : 'from.removed')
}

/** Whether nothing can be fetched from where the thing is. */
export function isOutOfReach({ sourceId }: Thing, { sources }: PartProps['view']): boolean {
  return sources.find(source => source.id === sourceId)?.failure === 'network'
}

/** The agents that can use a thing, as their marks. */
function AgentMarks({ agents, about }: { readonly agents: readonly AgentEntry[]; readonly about: string }) {
  return <span className={css.marks}>
    {agents.map(({ id, label, icon }) => <i key={id} title={`${about} ${label}`} aria-label={label} role="img"><CliMark cliId={icon} size={CLI_MARK} /></i>)}
  </span>
}

function Card({ thing, isSourceKnown = false, view, model, t, foot }: CardProps & { readonly foot: ReactNode }) {
  // What a plugin has inside is known once it is here.
  const isKnown = thing.kind !== 'plugin' || thing.added !== undefined
  const users = isKnown ? view.agents.filter(agent => isOfUse(reachOf(agent, thing))) : []
  const job = jobOf(thing, view.jobs)
  const condition = conditionOf(thing, job, t)
  return <article className={css.card} style={colorStyle(thing)} data-oa-market-thing={thing.key} data-kind={thing.kind}>
    <header>
      <ThingIcon thing={thing} pictureOf={model.picture} />
      <div>
        <h4><button type="button" className={css.open} title={thing.title} onClick={() => { model.open(thing.key) }}>{thing.title}</button></h4>
        <p>{t(`kind.${thing.kind}`)}{!isSourceKnown && <><i aria-hidden="true">·</i><span>{whereFrom(thing, view, t)}</span></>}</p>
      </div>
      {users.length > 0 && <AgentMarks agents={users} about={t('usableBy')} />}
    </header>
    <p className={css.about} data-tone={condition?.tone} title={condition?.text ?? thing.description} role={condition === undefined ? undefined : 'status'}>
      {condition?.text ?? thing.description}
    </p>
    <footer>{foot}</footer>
    {isBusy(job) && job.phase !== 'queued' && <SettingsProgressLine percent={job.phase === 'downloading' ? job.percent : undefined} />}
  </article>
}

/** The button for a job that waits, runs or failed; nothing while there is none. */
export function JobButton({ thing, view, model, t }: Omit<CardProps, 'language'>) {
  const job = jobOf(thing, view.jobs)
  if (job === undefined) return null
  if (job.phase === 'failed') return <SettingsItemButton isSoft id={job.id} run={model.retry}>{t('retry')}</SettingsItemButton>
  return job.canCancel ? <SettingsItemButton id={job.id} run={model.cancel}>{t('cancel')}</SettingsItemButton> : <SettingsSpinner />
}

/**
 * Draw a thing of the market.
 * @param props - the thing and the page's parts.
 * @returns the card.
 */
export function MarketCard(props: CardProps) {
  const { thing, view, model, t } = props
  const action = (): ReactNode => {
    if (jobOf(thing, view.jobs) !== undefined) return <JobButton {...props} />
    if (thing.added !== undefined) return <span className={css.done}><Icon name="lucide/check" size={14} />{t('added')}</span>
    return <SettingsItemButton isSoft id={thing.key} run={model.open} disabled={isOutOfReach(thing, view)} aria-label={t('add.one', { name: thing.title })}>
      {t('add')}</SettingsItemButton>
  }
  return <Card {...props} foot={action()} />
}

/** The one thing to do about something that was added, besides removing it. */
function Next({ thing, view, model, t }: Omit<CardProps, 'language'>) {
  const { added, key } = thing
  if (jobOf(thing, view.jobs) !== undefined) return <JobButton thing={thing} view={view} model={model} t={t} />
  if (added === undefined) return null
  const open = (label: string): ReactNode => <SettingsItemButton isSoft id={key} run={model.open}>{label}</SettingsItemButton>
  if (added.missing.length > 0) return open(t('fill'))
  if (added.status === 'missing' && thing.sourceId !== undefined) return <SettingsItemButton isSoft id={added.id} run={model.update}>{t('fetchAgain')}</SettingsItemButton>
  if (added.hasNewContent) return open(t('lookAgain'))
  if (added.news?.newer !== undefined) return open(t('look'))
  if (added.news?.version === undefined) return null
  return <SettingsItemButton isSoft id={added.id} run={model.update} disabled={isOutOfReach(thing, view)}>{t('update')}</SettingsItemButton>
}

/**
 * Draw something that was added.
 * @param props - the thing and the page's parts.
 * @returns the card.
 */
export function AddedCard(props: CardProps) {
  const { thing, view, model, t } = props
  const job = jobOf(thing, view.jobs)
  return <Card {...props} foot={<>
    {!isBusy(job) && <SettingsItemButton id={thing.added?.id ?? ''} run={model.askRemove} aria-label={t('remove.one', { name: thing.title })}>
      {t('remove')}</SettingsItemButton>}
    <Next {...props} />
  </>} />
}
