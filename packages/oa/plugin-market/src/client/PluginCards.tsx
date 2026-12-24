/** The two cards of a plugin: as something installed, and as something the market has. */
import { useState, type ReactNode } from 'react'
import {
  SettingsButton, SettingsItemButton, SettingsItemSwitch, SettingsProgressLine, SettingsSpinner,
} from '@openatelier/settings/client/parts'
import { Icon } from '@openatelier/ui-brand/client/icons'
import { pluginColorStyle, PluginTile } from '@openatelier/ui-brand/client/plugin-icons'
import type { PluginJob } from '../types.ts'
import { conditionOf, isBusy, progressWords } from './condition.ts'
import type { PartProps } from './part-props.ts'
import { PluginMeta, SourceButtons } from './PluginMeta.tsx'
import { isInTrouble } from './selection.ts'
import type { ShownPlugin } from './shown-plugin.ts'
import css from './Plugins.module.css'

interface CardProps extends PartProps {
  readonly plugin: ShownPlugin
}

const TILE_INSTALLED = 56
const TILE_MARKET = 48
/** Drawn at its own size and enlarged by the stylesheet, lines included. */
const COVER_GLYPH = 24

/** The line at the bottom edge of a card that shows how far a job is. */
function ProgressLine({ job }: { readonly job: PluginJob }) {
  if (!isBusy(job) || job.phase === 'queued') return null
  const { phase, percent = 0 } = job
  return <SettingsProgressLine percent={phase === 'downloading' ? percent : undefined} />
}

/** The card itself: its name opens the plugin, and so does a press anywhere no other button is. */
function Card({ plugin, view, model, className, isDimmed = false, before, children }: CardProps & {
  readonly className: string | undefined
  readonly isDimmed?: boolean
  readonly before?: ReactNode
  readonly children: (title: ReactNode) => ReactNode
}) {
  const job = view.jobs.get(plugin.id)
  const title = <button type="button" className={css.open} title={plugin.title} onClick={() => { model.open(plugin.id) }}>{plugin.title}</button>
  return <article className={`${css.card} ${className ?? ''}`} style={pluginColorStyle(plugin.icon)} data-oa-plugin={plugin.id}
    data-trouble={isInTrouble(plugin, job) ? '' : undefined} data-dimmed={isDimmed ? '' : undefined}>
    {before}
    {children(title)}
    {job !== undefined && <ProgressLine job={job} />}
  </article>
}

/** The description, or how the plugin is doing when there is something to say about that. */
function About({ plugin, view, t }: Pick<CardProps, 'plugin' | 'view' | 't'>) {
  const condition = conditionOf(plugin, view.jobs.get(plugin.id), t)
  if (condition === undefined) return <p className={css.about}>{plugin.about}</p>
  return <p className={css.about} data-tone={condition.tone} title={condition.text}>{condition.text}</p>
}

/** The button for a job that waits, runs or failed; undefined when nothing is going on. */
function JobButton({ plugin, view, model, t }: Pick<CardProps, 'plugin' | 'view' | 'model' | 't'>) {
  const job = view.jobs.get(plugin.id)
  if (job === undefined) return null
  if (job.phase !== 'failed') {
    return job.canCancel
      ? <SettingsItemButton id={plugin.id} run={model.cancel}>{t('cancel')}</SettingsItemButton>
      : <SettingsSpinner />
  }
  // Agreeing to commands takes seeing them, which the open plugin shows.
  const run = job.failure === 'scripts' ? model.open : model.retry
  return <SettingsItemButton isSoft id={plugin.id} run={run}>{t(job.kind === 'remove' ? 'retry.remove' : 'retry')}</SettingsItemButton>
}

/** Whose plugin it is, under its name. */
function Kind({ plugin, t }: Pick<CardProps, 'plugin' | 't'>) {
  const { origin, author } = plugin
  if (origin === undefined) return <small className={css.kind}><Icon name="lucide/lock" size={12} />{t('kind.system.readOnly')}</small>
  if (origin === 'folder') return <small className={css.kind}><Icon name="lucide/folder" size={12} />{t('kind.folder')}</small>
  const isNamed = origin === 'personal' && author !== undefined
  return <small className={css.kind}>{isNamed ? t('kind.user.by', { author }) : t('kind.user')}</small>
}

/**
 * Draw an installed plugin: what it is, and at the bottom its version, a newer one and its switch.
 * @param props - the plugin and the page's parts.
 * @returns the card.
 */
export function InstalledCard(props: CardProps) {
  const { plugin, view, model, t } = props
  const { installed } = plugin
  const job = view.jobs.get(plugin.id)
  const isStopped = installed?.problem !== undefined && installed.problem.kind !== 'restart'
  const canUpdate = installed?.update !== undefined && !view.isOffline
  return <Card {...props} className={css.installed} isDimmed={installed !== undefined && (!installed.isEnabled || isStopped)}>
    {title => <>
      <PluginTile icon={plugin.icon} size={TILE_INSTALLED} />
      <h4>{title}</h4>
      <Kind plugin={plugin} t={t} />
      <About plugin={plugin} view={view} t={t} />
      {installed !== undefined && <footer className={css.bottom}>
        <span>{job !== undefined && isBusy(job) ? progressWords(job, t) : installed.version}</span>
        {job === undefined && canUpdate && <SettingsItemButton isSoft id={plugin.id} run={model.install}>{t('update')}</SettingsItemButton>}
        {job === undefined && !canUpdate && installed.problem?.kind === 'broken'
          && <SettingsItemButton isSoft id={plugin.id} run={model.startAgain}>{t('retry')}</SettingsItemButton>}
        <JobButton plugin={plugin} view={view} model={model} t={t} />
        <span className={css.end}><SettingsItemSwitch id={plugin.id} turn={model.setEnabled} label={plugin.title}
          isOn={installed.isEnabled && !isStopped} isDisabled={isStopped || isBusy(job)} /></span>
      </footer>}
    </>}
  </Card>
}

/** The picture over a market card; a plugin without one shows its icon, large and faint. */
function Cover({ plugin, t }: Pick<CardProps, 'plugin' | 't'>) {
  const [isLoaded, setLoaded] = useState(false)
  const [isGone, setGone] = useState(false)
  const { preview, icon, category } = plugin
  const hasPicture = preview !== undefined && !isGone
  return <div className={css.cover}>
    {!hasPicture && <Icon name={icon.glyph} size={COVER_GLYPH} />}
    {hasPicture && <img src={preview} alt="" loading="lazy" width={380} height={200} data-loaded={isLoaded ? '' : undefined}
      onLoad={() => { setLoaded(true) }} onError={() => { setGone(true) }} />}
    <span className={css.badge}>{t(`category.${category}`)}</span>
  </div>
}

/** The one thing to do with a plugin of the market. */
function MarketAction({ plugin, view, model, t, isDesktop }: Omit<CardProps, 'language'>) {
  const { id, installed, origin, offered } = plugin
  const isOutOfReach = view.list.state === 'none' || view.list.state === 'kept'
  if (view.jobs.has(id)) return <JobButton plugin={plugin} view={view} model={model} t={t} />
  if (origin === undefined) return <span className={css.done} data-quiet=""><Icon name="lucide/lock" size={12} />{t('installed.readOnly')}</span>
  if (installed?.update !== undefined) {
    return <SettingsItemButton isSoft id={id} run={model.install} disabled={isOutOfReach} title={t('update.to', { version: installed.update })}>
      {t('update')}</SettingsItemButton>
  }
  if (installed !== undefined) return <span className={css.done}><Icon name="lucide/check" size={14} />{t('installed')}</span>
  if (plugin.isDesktopOnly && !isDesktop) return <span className={css.done} data-quiet="">{t('desktopOnly')}</span>
  if (offered === undefined) return <SettingsButton onClick={model.openAppUpdate}>{t('needsApp.go')}</SettingsButton>
  // What nobody checked is opened first, where that is said.
  const install = origin === 'official' ? model.install : model.open
  return <SettingsItemButton isSoft id={id} run={install} disabled={isOutOfReach}>{t('install')}</SettingsItemButton>
}

/**
 * Draw a plugin of the market: its picture, what it is, the facts about it and what can be done.
 * @param props - the plugin and the page's parts.
 * @returns the card.
 */
export function MarketCard(props: CardProps) {
  const { plugin, view, t, language, model } = props
  const job = view.jobs.get(plugin.id)
  const hasUpdate = plugin.installed?.update !== undefined
  return <Card {...props} className={css.offered} before={<Cover plugin={plugin} t={t} />}>
    {title => <>
      <PluginTile icon={plugin.icon} size={TILE_MARKET} className={css.overlapping} />
      <div className={css.text}>
        <h4>{title}
          {plugin.origin === 'personal' && <em>{t('origin.personal')}</em>}
          {hasUpdate && <em>{t('installed')}</em>}
        </h4>
        <About plugin={plugin} view={view} t={t} />
        {job !== undefined && isBusy(job)
          ? <div className={css.meta} role="status">{progressWords(job, t)}</div>
          : <PluginMeta plugin={plugin} t={t} language={language} />}
        <div className={css.actions}>
          <span className={css.main}><MarketAction {...props} /></span>
          <SourceButtons plugin={plugin} model={model} t={t} />
        </div>
      </div>
    </>}
  </Card>
}
