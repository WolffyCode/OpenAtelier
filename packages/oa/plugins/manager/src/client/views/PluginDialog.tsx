// Adapted from OpenAtelier 2.0 plugin-market PluginDialog (MIT, see NOTICE).
import { useCallback, useState } from 'react'
import { pluginIcon, type PluginRecord } from '@openatelier/contracts-plugin'
import {
  Icon, Menu, SettingsButton, SettingsDialog, SettingsTextButton, type MenuEntry,
} from '@openatelier/frontend-ui-react'
import { permissionLabel, verbs } from '../model/index.ts'
import { shortDate } from '../model/numbers.ts'
import { category, description } from '../model/selection.ts'
import { t } from './locales.ts'
import { blocked, problem, type PluginControls } from './parts.ts'
import { EnableSwitch, Retry } from './PluginCards.tsx'
import { PluginMeta, SourceLink } from './PluginMeta.tsx'
import { pluginColorStyle, PluginTile } from './PluginTile.tsx'
import { Preferences } from './Preferences.tsx'
import css from './Plugins.module.css'

type PluginProps = { plugin: PluginRecord; controls: PluginControls }
type Release = NonNullable<PluginRecord['releases']>[number]

function versionTag(plugin: PluginRecord, version: string) {
  if (plugin.state !== 'available' && plugin.manifest.version === version) return t('version.inUse')
  if (plugin.releases?.[0]?.version !== version) return
  return t(plugin.state === 'available' ? 'version.newest' : 'version.new')
}

/** Picking a version only opens its notes. Approval always refers to the inspected local package. */
function VersionPicker({ plugin, shown, onShow }: { plugin: PluginRecord; shown: string; onShow(version: string): void }) {
  const [isOpen, setOpen] = useState(false)
  const close = useCallback(() => setOpen(false), [])
  const pick = useCallback((version: string) => {
    setOpen(false)
    onShow(version)
  }, [onShow])
  const entries: MenuEntry[] = [{ type: 'label', id: 'about', text: t('version.about') }]
  for (const { version, publishedAt } of plugin.releases ?? []) {
    const note = versionTag(plugin, version) ?? (publishedAt && shortDate(publishedAt, 'zh-CN'))
    entries.push({ id: version, label: version, checked: version === shown, note })
  }
  const tag = versionTag(plugin, shown)
  const field = <button type="button" className={css.version} aria-label={`${t('version')}: ${shown}`} aria-haspopup="menu" aria-expanded={isOpen}
    onClick={() => setOpen(!isOpen)}><b>{shown}</b>{tag && <small>{tag}</small>}<Icon name="lucide/chevron-down" size={14} /></button>
  return <Menu open={isOpen} autoFocus minWidthFromAnchor anchor={field} className={css.versionAnchor} listClassName={css.versions}
    items={entries} onClose={close} onSelect={pick} />
}

function VersionNotes({ release, onHide }: { release: Release; onHide(): void }) {
  return <section className={css.changes}>
    <header><b>{release.version}</b>{release.publishedAt && <small>{shortDate(release.publishedAt, 'zh-CN')}</small>}
      <SettingsTextButton onClick={onHide}>{t('version.hide')}</SettingsTextButton></header>
    {release.notes.length === 0 ? <p>{t('version.noNotes')}</p> : <ul>{release.notes.map((note, i) => <li key={i}>{note}</li>)}</ul>}
  </section>
}

function Running({ plugin, controls }: PluginProps) {
  const { pending } = controls.model
  const available = plugin.state === 'available'
  const state = plugin.enabled ? t('enabled.on') : t('enabled.off')
  return <div className={css.block}><small>{t(available ? 'install' : 'enabled')}</small><div>
    {pending?.id === plugin.manifest.id
      ? <b role="status">正在{verbs[pending.job]}…</b>
      : <><b>{available ? t('notInstalled') : state}</b>
        {!available && <EnableSwitch plugin={plugin} controls={controls} label={t('enabled')} />}</>}
  </div></div>
}

function Lines({ title, lines }: { title: string; lines: string[] }) {
  if (!lines.length) return null
  return <section><h4>{title}</h4><ul>{lines.map(line => <li key={line}>{line}</li>)}</ul></section>
}

function Details({ plugin }: { plugin: PluginRecord }) {
  const [isOpen, setOpen] = useState(false)
  const { manifest, digest, listName } = plugin
  const adds = [
    ...manifest.contributes.map(c => (c.label ?? c.id) + ' · ' + c.point),
    ...manifest.apis.map(api => api.summary + ' · ' + api.id + (api.command ? ' · oa ' + api.command.join(' ') : '')),
  ]
  const abilities = (plugin.grants ?? manifest.permissions).map(id => permissionLabel(id) + ' · ' + id)
  const group = category(plugin)
  const origin = plugin.kind === 'official' ? t('from.app') : listName
  return <>
    <button type="button" className={css.fold} aria-expanded={isOpen} onClick={() => setOpen(!isOpen)}>
      <Icon name="lucide/chevron-right" size={14} />{t('details')}
    </button>
    {isOpen && <div className={css.details}>
      <Lines title={t('adds')} lines={adds} />
      <Lines title={t('abilities')} lines={abilities} />
      <dl data-wide={adds.length && abilities.length ? '' : undefined}>
        {group && !listName && <div><dt>{t('category')}</dt><dd>{t(`category.${group}`)}</dd></div>}
        {origin && <div><dt>{t('from')}</dt><dd>{origin}</dd></div>}
        {!!manifest.requires?.length && <div><dt>依赖插件</dt><dd>{manifest.requires.join('、')}</dd></div>}
        <div><dt>标识</dt><dd><code>{manifest.id}</code></dd></div>
        {digest && <div><dt>SHA-256</dt><dd><code>{digest}</code></dd></div>}
      </dl>
    </div>}
  </>
}

export function PluginDialog({ plugin, controls, close, ask }: PluginProps & {
  close(): void
  ask(job: 'install' | 'uninstall'): void
}) {
  const { manifest, kind, state, digest, listName, releases } = plugin
  const [readVersion, setReadVersion] = useState<string>()
  const release = releases?.find(item => item.version === readVersion)
  const official = kind === 'official'
  const available = state === 'available'
  const settings = controls.settings(manifest.id)
  const error = problem(controls, plugin)
  const image = pluginIcon(manifest)
  const about = description(plugin)
  const hasHistory = !official && !!releases?.length
  const source = listName ?? (digest ? '本机' : undefined)
  return <SettingsDialog label={manifest.name} style={pluginColorStyle(image)} className={css.plugin} closeLabel={t('close')} onClose={close}>
    <header className={css.hero} data-oa-plugin-detail={manifest.id}>
      <PluginTile icon={image} size={72} />
      <h3 title={manifest.name}>{manifest.name}</h3>
      <div className={css.whose}><b data-system={official ? '' : undefined}>
        {official && <Icon name="lucide/lock" size={12} />}{t(official ? 'kind.system' : 'kind.user')}</b>
      <span>{official ? t('kind.system.about') : source}</span>
      </div>
      {about && <p>{about}</p>}
      <PluginMeta plugin={plugin} showsCategory={!official} />
    </header>
    <div className={css.rest}>
      {controls.model.error && <div className={css.note} role="alert"><p>{controls.model.error}</p></div>}
      {error && <div className={css.note}><p>{error}</p>
        {!official && !available && <Retry plugin={plugin} controls={controls} />}</div>}
      <div className={css.blocks} data-single={official ? '' : undefined}>
        {!official && <Running plugin={plugin} controls={controls} />}
        <div className={css.block}><small>{t('version')}</small>
          {hasHistory
            ? <VersionPicker plugin={plugin} shown={release?.version ?? manifest.version} onShow={setReadVersion} />
            : <div><span>{official ? t('version.withApp') : manifest.version}</span></div>}
        </div>
      </div>
      {release && <VersionNotes release={release} onHide={() => setReadVersion(undefined)} />}
      <div className={css.row} data-new={available ? '' : undefined}>
        {!official && available && digest && <SettingsButton isPrimary disabled={blocked(controls)}
          onClick={() => ask('install')}>{t('install')}</SettingsButton>}
        <SourceLink plugin={plugin} />
        {!official && !available && <button type="button" className={css.quiet} data-danger="" disabled={blocked(controls)}
          onClick={() => ask('uninstall')}>{t('remove.ask')}</button>}
        {settings && <button type="button" className={css.quiet} onClick={() => { close(); settings() }}>{t('openSettings')}</button>}
      </div>
      {!official && !available && <Preferences plugin={plugin} controls={controls} />}
      <Details plugin={plugin} />
    </div>
  </SettingsDialog>
}
