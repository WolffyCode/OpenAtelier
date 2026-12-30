// Adapted from OpenAtelier 2.0 plugin-market PluginCards (MIT, see NOTICE).
import { useState, type ReactNode } from 'react'
import { pluginIcon, type PluginRecord } from '@openatelier/contracts-plugin'
import { Icon, SettingsButton, SettingsSwitch } from '@openatelier/frontend-ui-react'
import { verbs } from '../model/index.ts'
import { category, description } from '../model/selection.ts'
import { t } from './locales.ts'
import { blocked, problem, type PluginControls } from './parts.ts'
import { PluginMeta, SourceLink } from './PluginMeta.tsx'
import { pluginColorStyle, PluginTile } from './PluginTile.tsx'
import css from './Plugins.module.css'

type ItemProps = { plugin: PluginRecord; controls: PluginControls }
type CardProps = ItemProps & { open(id: string): void }

/** The name opens the entire card. The footer controls stand above that button. */
function Card({ plugin, open, className, isDimmed, before, children }: CardProps & {
  className: string | undefined
  isDimmed?: boolean
  before?: ReactNode
  children(title: ReactNode): ReactNode
}) {
  const { id, name } = plugin.manifest
  const title = <button type="button" className={css.open} title={name} onClick={() => open(id)}>{name}</button>
  return <article className={`${css.card} ${className ?? ''}`} style={pluginColorStyle(pluginIcon(plugin.manifest))}
    data-oa-plugin-card={id} data-state={plugin.state} data-dimmed={isDimmed ? '' : undefined}>
    {before}
    {children(title)}
  </article>
}

function About({ plugin, controls }: ItemProps) {
  const error = problem(controls, plugin)
  if (error) return <p className={css.about} data-tone="bad" title={error}>{error}</p>
  return <p className={css.about}>{description(plugin)}</p>
}

function Kind({ plugin }: { plugin: PluginRecord }) {
  if (plugin.kind === 'official') return <small className={css.kind}><Icon name="lucide/lock" size={12} />{t('kind.system.readOnly')}</small>
  const { author } = plugin.manifest
  return <small className={css.kind}>{author ? t('kind.user.by', { author }) : t('kind.user')}</small>
}

export function EnableSwitch({ plugin, controls, label }: ItemProps & { label: string }) {
  return <SettingsSwitch isOn={plugin.enabled} isDisabled={blocked(controls)} label={label}
    onChange={(on, event) => controls.submit(event.nativeEvent, plugin, { job: on ? 'enable' : 'disable' })} />
}

export function Retry({ plugin, controls }: ItemProps) {
  return <SettingsButton isSoft disabled={blocked(controls)} onClick={(event) => {
    if (plugin.enabled && controls.failed(plugin.manifest.id)) controls.retry(plugin.manifest.id)
    else controls.submit(event.nativeEvent, plugin, { job: 'enable' })
  }}>{t('retry')}</SettingsButton>
}

export function InstalledCard(props: CardProps) {
  const { plugin, controls } = props
  const { manifest } = plugin
  const { pending } = controls.model
  const error = problem(controls, plugin)
  return <Card {...props} className={css.installed} isDimmed={!plugin.enabled || !!error}>
    {title => <>
      <PluginTile icon={pluginIcon(manifest)} size={56} />
      <h4>{title}</h4>
      <Kind plugin={plugin} />
      <About plugin={plugin} controls={controls} />
      {plugin.kind === 'user' && <footer className={css.bottom}>
        <span>{pending?.id === manifest.id ? '正在' + verbs[pending.job] + '…' : manifest.version}</span>
        {error && <Retry plugin={plugin} controls={controls} />}
        <span className={css.end}><EnableSwitch plugin={plugin} controls={controls} label={manifest.name} /></span>
      </footer>}
    </>}
  </Card>
}

function Cover({ plugin }: { plugin: PluginRecord }) {
  const [loaded, setLoaded] = useState(false)
  const [gone, setGone] = useState(false)
  const { manifest, preview } = plugin
  const group = category(plugin)
  return <div className={css.cover}>
    {preview && !gone
      ? <img src={preview} alt="" loading="lazy" width={380} height={200} data-loaded={loaded ? '' : undefined}
        onLoad={() => setLoaded(true)} onError={() => setGone(true)} />
      : <Icon name={pluginIcon(manifest).glyph} size={24} />}
    {group && <span className={css.badge}>{t(`category.${group}`)}</span>}
  </div>
}

function MarketAction({ plugin, controls, open }: CardProps) {
  if (plugin.kind === 'official') return <span className={css.done} data-quiet=""><Icon name="lucide/lock" size={12} />{t('installed.readOnly')}</span>
  if (plugin.state !== 'available') return <span className={css.done}><Icon name="lucide/check" size={14} />{t('installed')}</span>
  if (!plugin.digest) return null
  return <SettingsButton isSoft onClick={() => open(plugin.manifest.id)} disabled={blocked(controls)}>{t('install')}</SettingsButton>
}

export function MarketCard(props: CardProps) {
  const { plugin, controls } = props
  return <Card {...props} className={css.offered} before={<Cover key={plugin.preview} plugin={plugin} />}>
    {title => <>
      <PluginTile icon={pluginIcon(plugin.manifest)} size={48} className={css.overlapping} />
      <div className={css.text}>
        <h4>{title}</h4>
        <About plugin={plugin} controls={controls} />
        <PluginMeta plugin={plugin} />
        <div className={css.actions}>
          <span className={css.main}><MarketAction {...props} /></span>
          <SourceLink plugin={plugin} />
        </div>
      </div>
    </>}
  </Card>
}
