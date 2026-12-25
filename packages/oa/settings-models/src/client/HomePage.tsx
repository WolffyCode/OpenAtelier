/** The first page: one card for each CLI. @module */
import { useCallback, useState, type ReactNode } from 'react'
import type { HostObservable, InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import {
  SettingsButton, SettingsDone, SettingsFailure, SettingsNotice, SettingsSaid, SettingsSearch, SettingsSpinner, SettingsTextButton,
} from '@openatelier/settings/client/parts'
import type { CliSettings } from '../types.ts'
import { cliColor, CliTile, colorStyle } from './looks.tsx'
import type { ModelsModel, ModelsView, ShownCli } from './models-model.ts'
import type { PartProps, Words } from './part-props.ts'
import { nameOf, StandingLine } from './standing.tsx'
import css from './Models.module.css'

/** What a page is given besides its slot's props. */
export interface PageInjected {
  readonly model: ModelsModel
  readonly signIn: (line: string) => void
  readonly hooks: { readonly view: HostObservable<ModelsView> }
}

/** The props of a page of these settings. */
export type PageProps = PropsRuntime<'oa.settings.page'> & PropsLocale<'oaModels'> & InjectFace<PageInjected>

/** What a new conversation on a CLI starts with, in three lines. */
function StartLines({ cli: { settings: { providers, defaultProviderId } }, t }: { readonly cli: ShownCli; readonly t: Words }) {
  if (providers.length === 0) return <span className={css.start}>
    <small>{t('home.starts')}</small><span>{t('home.noOrganization')}</span><em>{t('home.noOrganization.about')}</em>
  </span>
  const chosen = providers.find(({ id }) => id === defaultProviderId)
  const [model] = chosen?.models ?? []
  const detail = model === undefined ? t('home.count', { count: providers.length }) : [model.name || model.id, model.defaultStrength].filter(Boolean).join(' · ')
  return <span className={css.start}>
    <small>{t('home.starts')}</small>
    <span>{chosen === undefined ? t('home.last') : nameOf(chosen, t)}</span>
    <em>{detail}</em>
  </span>
}

function CliCard({ cli, model, t }: { readonly cli: ShownCli } & Pick<PartProps, 'model' | 't'>) {
  const { settings } = cli
  const open = useCallback((): void => { model.showCli(settings.id) }, [model, settings.id])
  return <li className={css.cliCard} style={colorStyle(cliColor(settings))} data-cli={settings.id} data-off={settings.standing === 'off' ? '' : undefined}>
    <CliTile cli={settings} />
    <button type="button" title={settings.name} onClick={open}>{settings.name}</button>
    <StandingLine cli={cli} t={t} />
    <StartLines cli={cli} t={t} />
  </li>
}

/**
 * Wrap a page: what is said when the Host is away or something was not saved, over what it shows.
 * @param props - the view and the page.
 * @returns the page.
 */
export function Framed({ view, t, children }: Pick<PartProps, 'view' | 't'> & { readonly children: ReactNode }) {
  const { isOffline, failure, clis, done } = view
  return <>
    {isOffline && <SettingsNotice title={t('offline')} text={t('offline.about')} />}
    {failure !== undefined && <SettingsFailure text={t('failed', { reason: failure.text })} retryLabel={t('retry')} onRetry={failure.retry} />}
    <div className={css.page} inert={isOffline} data-offline={isOffline ? '' : undefined}>
      {clis === undefined ? <SettingsSpinner /> : children}
    </div>
    {done !== undefined && <SettingsDone>{t(done.key, done.values)}</SettingsDone>}
  </>
}

function FirstCli({ cli, model, t }: { readonly cli: CliSettings } & Pick<PartProps, 'model' | 't'>) {
  const add = useCallback((): void => { model.addCli(cli.id) }, [model, cli.id])
  return <li><button type="button" className={css.firstCli} style={colorStyle(cliColor(cli))} data-cli={cli.id} onClick={add}>
    <CliTile cli={cli} /><b>{cli.name}</b><span>{t('provider.addNow')}</span>
  </button></li>
}

/** There is no CLI: the ones that can be added, right here. */
function NoClis({ view: { removed }, model, t }: Pick<PartProps, 'view' | 'model' | 't'>) {
  return <div className={css.empty}>
    <b>{t('home.empty')}</b><p>{t('home.empty.about')}</p>
    <ul>{removed.map(cli => <FirstCli key={cli.id} cli={cli} model={model} t={t} />)}</ul>
    <SettingsTextButton onClick={model.showAdd}>{t('home.all')}</SettingsTextButton>
  </div>
}

/**
 * Draw the CLIs.
 * @param props - the view and the model.
 * @returns the page.
 */
export function HomePage({ useView, model, t }: PageProps) {
  const view = useView(state => state)
  const [query, setQuery] = useState('')
  const wanted = query.trim().toLowerCase()
  const clis = (view.clis ?? []).filter(({ settings }) => settings.name.toLowerCase().includes(wanted))
  if (view.clis?.length === 0) return <Framed view={view} t={t}><NoClis view={view} model={model} t={t} /></Framed>
  return <Framed view={view} t={t}>
    <div className={css.top}>
      <SettingsSearch label={t('home.find')} value={query} onChange={setQuery} /><i />
      <SettingsButton icon="lucide/plus" onClick={model.showAdd}>{t('add')}</SettingsButton>
    </div>
    <ul className={css.clis}>{clis.map(cli => <CliCard key={cli.settings.id} cli={cli} model={model} t={t} />)}</ul>
    {clis.length === 0 && <SettingsSaid>{t('home.nothing')}</SettingsSaid>}
  </Framed>
}
