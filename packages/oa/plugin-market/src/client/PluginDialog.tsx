/** A plugin opened over the page: what it is, its switch, its versions, and what can be done with it. */
import { useCallback, useRef, useState, type ReactNode } from 'react'
import { Menu, useModalLayer, type MenuEntry } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { SettingsButton, SettingsTextButton } from '@openatelier/settings/client/parts'
import { Icon } from '@openatelier/ui-brand/client/icons'
import { pluginColorStyle, PluginTile } from '@openatelier/ui-brand/client/plugin-icons'
import type { PackageRefusal, PluginJob } from '../types.ts'
import { conditionOf, isBusy, progressWords, type Condition } from './condition.ts'
import type { OpenedPackage } from './market-model.ts'
import { fileSize, shortDate } from './numbers.ts'
import type { PartProps } from './part-props.ts'
import { ItemButton, ItemSwitch, ItemTextButton } from './ItemButtons.tsx'
import { PluginMeta, SourceButtons } from './PluginMeta.tsx'
import type { ShownPlugin, ShownRelease } from './shown-plugin.ts'
import css from './Plugins.module.css'

const TILE = 72

interface DialogProps extends PartProps {
  readonly plugin: ShownPlugin
  /** The package that was looked into, when the plugin is not installed from a list. */
  readonly found?: OpenedPackage
  readonly hasPage: (pageId: string) => boolean
  readonly openPage: (pageId: string) => void
}

/** A box over the settings with the keyboard to itself. */
export function DialogFrame({ label, plugin, className, onClose, closeLabel, children }: {
  readonly label: string
  readonly plugin?: ShownPlugin
  readonly className: string | undefined
  readonly onClose: () => void
  readonly closeLabel: string
  readonly children: ReactNode
}) {
  const box = useRef<HTMLDivElement>(null)
  useModalLayer(box, true, onClose)
  return <div className={css.layer}>
    <div className={css.shade} aria-hidden="true" onClick={onClose} />
    <div ref={box} className={className} role="dialog" aria-modal="true" aria-label={label} style={plugin === undefined ? undefined : pluginColorStyle(plugin.icon)}>
      <button type="button" className={css.close} aria-label={closeLabel} onClick={onClose}><Icon name="lucide/x" size={16} /></button>
      {children}
    </div>
  </div>
}

/** Something to know before anything else: why it cannot be done, or what installing it means. */
function Note({ tone, title, text, code }: Condition & { readonly title?: string | undefined; readonly code?: string | undefined }) {
  return <div className={css.note} data-tone={tone} role={tone === 'bad' ? 'alert' : undefined}>
    {title !== undefined && <b>{title}</b>}
    <p>{text}</p>
    {code !== undefined && code !== '' && <code>{code}</code>}
  </div>
}

function refusalNote(refusal: PackageRefusal, version: string, t: PartProps['t']): Parameters<typeof Note>[0] {
  switch (refusal.kind) {
    case 'not-plugin': return { tone: 'bad', title: t('refusal.notPlugin'), text: t('refusal.notPlugin.about') }
    case 'impostor': return { tone: 'bad', title: t('refusal.impostor'), text: t('refusal.impostor.about') }
    case 'installed': return { tone: 'bad', title: t('refusal.installed'), text: t('refusal.installed.about') }
    case 'older': return { tone: 'bad', title: t('refusal.older', { installed: refusal.installed, version }), text: t('refusal.older.about') }
    case 'incompatible': return {
      tone: 'bad', title: t('refusal.incompatible'),
      text: refusal.needsApp === undefined ? t('refusal.incompatible.about') : t('needsApp', { version: refusal.needsApp }),
    }
  }
}

/** What stands over the switch and the version. */
function Notes({ plugin, found, view, t }: Pick<DialogProps, 'plugin' | 'found' | 'view' | 't'>) {
  const job = view.jobs.get(plugin.id)
  const version = plugin.releases[0]?.version ?? ''
  if (found?.refusal !== undefined) return <Note {...refusalNote(found.refusal, version, t)} />
  const condition = conditionOf(plugin, job, t)
  const isStranger = plugin.origin === 'personal' && plugin.installed === undefined && !isBusy(job)
  const scripts = found?.scripts.join('\n') ?? (job?.failure === 'scripts' ? job.detail : undefined)
  const broken = plugin.installed?.problem?.kind === 'broken' ? plugin.installed.problem.message : undefined
  return <>
    {condition !== undefined && <Note {...condition} code={broken ?? (job?.failure === 'scripts' ? undefined : job?.detail)} />}
    {isStranger && <Note tone="warn" title={t('stranger')} text={t('stranger.about')} />}
    {scripts !== undefined && scripts !== '' && <Note tone="warn" text={t('scripts')} code={scripts} />}
  </>
}

function versionTag(plugin: ShownPlugin, version: string, t: PartProps['t']): string | undefined {
  if (plugin.installed?.version === version) return t('version.inUse')
  if (plugin.releases[0]?.version !== version) return undefined
  return plugin.installed === undefined ? t('version.newest') : t('version.new')
}

/** Every version and the day it came out; picking one tells what it changed and installs nothing. */
function VersionPicker({ plugin, shown, onShow, t, language }: Pick<DialogProps, 'plugin' | 't' | 'language'> & {
  readonly shown: string
  readonly onShow: (version: string) => void
}) {
  const [isOpen, setOpen] = useState(false)
  const close = useCallback((): void => { setOpen(false) }, [])
  const pick = useCallback((version: string): void => {
    setOpen(false)
    onShow(version)
  }, [onShow])
  const entries: readonly MenuEntry[] = [
    { type: 'label', id: 'about', text: t('version.about') },
    ...plugin.releases.map(({ version, publishedAt }): MenuEntry => ({
      id: version, label: version, checked: version === shown,
      note: versionTag(plugin, version, t) ?? (publishedAt === undefined ? undefined : shortDate(publishedAt, language)),
    })),
  ]
  const tag = versionTag(plugin, shown, t)
  const field = <button type="button" className={css.version} aria-label={`${t('version')}: ${shown}`} aria-haspopup="menu" aria-expanded={isOpen}
    onClick={() => { setOpen(!isOpen) }}><b>{shown}</b>{tag !== undefined && <small>{tag}</small>}<Icon name="lucide/chevron-down" size={14} /></button>
  return <Menu open={isOpen} portal autoFocus minWidthFromAnchor anchor={field} className={css.versionAnchor} listClassName={css.versions}
    items={entries} onClose={close} onSelect={pick} />
}

function VersionNotes({ release, onHide, t, language }: Pick<DialogProps, 't' | 'language'> & { readonly release: ShownRelease; readonly onHide: () => void }) {
  return <section className={css.changes}>
    <header><b>{release.version}</b>{release.publishedAt !== undefined && <small>{shortDate(release.publishedAt, language)}</small>}
      <SettingsTextButton onClick={onHide}>{t('version.hide')}</SettingsTextButton></header>
    {release.notes.length === 0 ? <p>{t('version.noNotes')}</p> : <ul>{release.notes.map(note => <li key={note}>{note}</li>)}</ul>}
  </section>
}

/** The left block: whether it is on, that it is not installed, or how far its job is. */
function Running({ plugin, view, model, t }: Pick<DialogProps, 'plugin' | 'view' | 'model' | 't'>) {
  const { installed } = plugin
  const job = view.jobs.get(plugin.id)
  if (job !== undefined && isBusy(job)) return <div className={css.block}><small>{t('progress')}</small><JobProgress job={job} plugin={plugin} model={model} t={t} /></div>
  if (installed === undefined) return <div className={css.block}><small>{t('install')}</small><div><b>{t('notInstalled')}</b></div></div>
  const isStopped = installed.problem !== undefined && installed.problem.kind !== 'restart'
  const isOn = installed.isEnabled && !isStopped
  return <div className={css.block}><small>{t('enabled')}</small><div>
    <b>{t(isOn ? 'enabled.on' : 'enabled.off')}</b>
    <ItemSwitch id={plugin.id} turn={model.setEnabled} label={t('enabled')} isOn={isOn} isDisabled={isStopped} />
  </div></div>
}

function JobProgress({ job, plugin, model, t }: Pick<DialogProps, 'plugin' | 'model' | 't'> & { readonly job: PluginJob }) {
  const isMeasured = job.phase === 'downloading'
  return <div className={css.progress}>
    <span role="status">{progressWords(job, t)}</span>
    {job.canCancel && <ItemTextButton id={plugin.id} run={model.cancel}>{t('cancel')}</ItemTextButton>}
    <i data-unknown={isMeasured ? undefined : ''}><u style={{ width: `${String(job.percent ?? 0)}%` }} /></i>
  </div>
}

/** The main button: at most one thing to do now. */
function MainAction({ plugin, found, view, model, t, isDesktop }: DialogProps) {
  const { id, installed, offered } = plugin
  const job = view.jobs.get(id)
  const isOutOfReach = view.list.state === 'none' || view.list.state === 'kept'
  if (isBusy(job) || found?.refusal !== undefined) return null
  if (job?.failure === 'scripts') return <ItemButton isPrimary id={id} run={model.agreeToScripts}>{t('scripts.agree')}</ItemButton>
  if (job !== undefined) return <ItemButton isPrimary id={id} run={model.retry}>{t(job.kind === 'remove' ? 'retry.remove' : 'retry')}</ItemButton>
  if (found !== undefined) return <SettingsButton isPrimary onClick={model.installOpened}>{t('install')}</SettingsButton>
  if (installed?.update !== undefined) {
    return <ItemButton isSoft id={id} run={model.install} disabled={isOutOfReach}>{t('update.to', { version: installed.update })}</ItemButton>
  }
  if (installed?.problem?.kind === 'broken') return <ItemButton isPrimary id={id} run={model.startAgain}>{t('retry')}</ItemButton>
  if (installed !== undefined || plugin.origin === undefined) return null
  if (plugin.isDesktopOnly && !isDesktop) return <span className={css.done} data-quiet="">{t('desktopOnly')}</span>
  if (offered === undefined) return <SettingsButton onClick={model.openAppUpdate}>{t('needsApp.go')}</SettingsButton>
  return <ItemButton isPrimary id={id} run={model.install} disabled={isOutOfReach}>{t('install')}</ItemButton>
}

function Lines({ title, lines }: { readonly title: string; readonly lines: readonly string[] | undefined }) {
  if (lines === undefined || lines.length === 0) return null
  return <section><h4>{title}</h4><ul>{lines.map(line => <li key={line}>{line}</li>)}</ul></section>
}

/** What it adds and can do, where it is from and its size; folded away each time the plugin is opened. */
function Details({ plugin, t, language }: Pick<DialogProps, 'plugin' | 't' | 'language'>) {
  const [isOpen, setOpen] = useState(false)
  const { adds, abilities, listName, origin, offered, category } = plugin
  const where = (): string => {
    if (origin === undefined) return t('from.app')
    return listName ?? t(origin === 'folder' ? 'from.folder' : 'from.file')
  }
  const facts = [
    ...listName === undefined && origin !== undefined ? [[t('category'), t(`category.${category}`)]] : [],
    [t('from'), where()],
    ...offered === undefined ? [] : [[t('size'), fileSize(offered.size, language)]],
  ]
  return <>
    <button type="button" className={css.fold} aria-expanded={isOpen} onClick={() => { setOpen(!isOpen) }}>
      <Icon name="lucide/chevron-right" size={14} />{t('details')}
    </button>
    {isOpen && <div className={css.details}>
      <Lines title={t('adds')} lines={adds} />
      <Lines title={t('abilities')} lines={abilities} />
      <dl data-wide={adds.length > 0 && abilities !== undefined && abilities.length > 0 ? '' : undefined}>{facts.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>
    </div>}
  </>
}

function kindWords({ origin }: ShownPlugin, t: PartProps['t']): readonly [string, string] {
  if (origin === undefined) return [t('kind.system'), t('kind.system.about')]
  return [t('kind.user'), t(`origin.${origin}`)]
}

/**
 * Draw an open plugin.
 * @param props - the plugin, the package it was found in, and the page's parts.
 * @returns the box over the settings.
 */
export function PluginDialog(props: DialogProps) {
  const { plugin, found, model, t, language, hasPage, openPage } = props
  const { installed, releases, origin, page } = plugin
  const [readVersion, setReadVersion] = useState<string>()
  const hideNotes = useCallback((): void => { setReadVersion(undefined) }, [])
  const [kind, about] = kindWords(plugin, t)
  const isSystem = origin === undefined
  const hasMeta = plugin.listName !== undefined || isSystem
  const inUse = installed?.version ?? releases[0]?.version ?? ''
  const read = releases.find(({ version }) => version === readVersion)
  const hasHistory = plugin.listName !== undefined && releases.length > 0
  const canRemove = installed !== undefined && !isBusy(props.view.jobs.get(plugin.id))
  const isPageThere = page !== undefined && hasPage(page) && (isSystem || installed?.isEnabled === true && installed.problem === undefined)
  return <DialogFrame label={plugin.title} plugin={plugin} className={css.plugin} closeLabel={t('close')} onClose={model.close}>
    <header className={css.hero}>
      <PluginTile icon={plugin.icon} size={TILE} />
      <h3 title={plugin.title}>{plugin.title}</h3>
      <div className={css.whose}><b data-system={isSystem ? '' : undefined}>{isSystem && <Icon name="lucide/lock" size={12} />}{kind}</b><span>{about}</span></div>
      {plugin.about !== '' && <p>{plugin.about}</p>}
      {hasMeta && <PluginMeta plugin={plugin} t={t} language={language} showsCategory={!isSystem} />}
    </header>
    <div className={css.rest}>
      <Notes {...props} />
      <div className={css.blocks} data-single={isSystem || found?.refusal !== undefined ? '' : undefined}>
        {!isSystem && found?.refusal === undefined && <Running {...props} />}
        {found?.refusal === undefined && <div className={css.block}><small>{t('version')}</small>
          {hasHistory && <VersionPicker plugin={plugin} shown={readVersion ?? inUse} onShow={setReadVersion} t={t} language={language} />}
          {!hasHistory && <div><span>{isSystem ? t('version.withApp') : inUse}</span></div>}
        </div>}
      </div>
      {read !== undefined && <VersionNotes release={read} t={t} language={language} onHide={hideNotes} />}
      <div className={css.row} data-new={installed === undefined ? '' : undefined}>
        <MainAction {...props} />
        <SourceButtons plugin={plugin} model={model} t={t} />
        {canRemove && <button type="button" className={css.quiet} data-danger="" onClick={() => { model.askRemove(plugin.id) }}>
          {t(origin === 'folder' ? 'detach.ask' : 'remove.ask')}</button>}
        {isPageThere && <button type="button" className={css.quiet} onClick={() => { openPage(page) }}>{t('openSettings')}</button>}
      </div>
      <Details plugin={plugin} t={t} language={language} />
    </div>
  </DialogFrame>
}

/**
 * Say that what was chosen is no plugin.
 * @param props - the reason and the page's parts.
 * @returns the box over the settings.
 */
export function NoPluginDialog({ model, t }: Pick<PartProps, 'model' | 't'>) {
  const { title, text } = refusalNote({ kind: 'not-plugin' }, '', t)
  return <DialogFrame label={title ?? ''} className={css.lists} closeLabel={t('close')} onClose={model.close}>
    <h3>{title}</h3><p>{text}</p>
  </DialogFrame>
}
