/** The page of one CLI: how it does, and its providers. @module */
import { useCallback, useRef, type MouseEvent } from 'react'
import { SettingsButton, SettingsHeading, SettingsSwitch, SettingsTextButton } from '@openatelier/settings/client/parts'
import { Icon } from '@openatelier/ui-brand/client/icons'
import { RECLAUDE, wordsOf } from '../rules.ts'
import type { ProviderModel, ProviderSettings } from '../types.ts'
import { Framed, type PageProps } from './HomePage.tsx'
import { cliColor, CliTile, colorStyle, ProviderTile } from './looks.tsx'
import { accountOf, type ShownCli } from './models-model.ts'
import type { PartProps } from './part-props.ts'
import { Questions } from './Questions.tsx'
import { CliActions, nameOf, standingOf, StandingLine, Strengths } from './standing.tsx'
import { ORDER_ID, type OrderHandle, useOrdering } from './use-ordering.ts'
import css from './Models.module.css'

const SHOWN_MODELS = 3
/** Where each CLI says how it is installed. */
const INSTALL_PAGES: Readonly<Record<string, string>> = {
  claude: 'https://code.claude.com/docs/en/setup', codex: 'https://developers.openai.com/codex/cli',
}

type CliProps = Pick<PartProps, 'model' | 't' | 'signIn'> & { readonly cli: ShownCli }

/** What is wrong with a provider, and what can be done about it. */
interface Trouble {
  readonly word: 'noKey' | 'signedOut' | 'commandFailed' | 'otherDirectory' | 'misconfigured' | 'organizationUnknown' | 'organizationRevoked' | 'commandOutdated'
  readonly isBad: boolean
  /** The line that signs in, where that is what is missing. */
  readonly signIn?: string
}

function troubleOf({ settings, agent }: ShownCli, { id, key, way, address }: ProviderSettings): Trouble | undefined {
  const entry = agent?.suppliers.find(supplier => supplier.id === id)
  const isLocal = address.startsWith('http://')
  if (entry?.problem === 'misconfigured') return { word: 'misconfigured', isBad: true }
  if (way === 'address' && !key.isStored && !isLocal) return { word: 'noKey', isBad: false }
  if (settings.kind === 'deepseek') return undefined
  switch (entry?.problem) {
    case 'signed-out': return { word: 'signedOut', isBad: false, ...entry.signIn === undefined ? {} : { signIn: entry.signIn } }
    case 'command-failed': return { word: 'commandFailed', isBad: true }
    case 'directory-mismatch': return { word: 'otherDirectory', isBad: true }
    case 'organization-unknown': return { word: 'organizationUnknown', isBad: true }
    case 'organization-revoked': return { word: 'organizationRevoked', isBad: true }
    case 'command-outdated': return { word: 'commandOutdated', isBad: true }
    default: return undefined
  }
}

/** What stands under a provider's name: where it goes to, or what starts it. */
function wayWords({ way, address, command, directory, organization = '' }: ProviderSettings, t: PartProps['t']): string {
  if (way === 'own') return t('own.about')
  if (way === 'organization') return t('organization.of', { code: organization })
  if (way === 'address') return URL.canParse(address) ? new URL(address).host : address
  const lastOf = (path: string): string => path.split('/').findLast(part => part !== '') ?? path
  return [lastOf(wordsOf(command)?.[0] ?? command), lastOf(directory)].join(' · ')
}

/** What more there is to know of it, told while the pointer rests on that line. */
function titleOf({ way, command, directory }: ProviderSettings, about: string): string {
  if (way === 'organization') return directory
  return way === 'command' ? `${command}\n${directory}` : about
}

/** The models offered; the own account's come from the CLI while nobody picked any. */
function modelsOf(cli: ShownCli, { way, models }: ProviderSettings): readonly ProviderModel[] {
  if (way !== 'own' || models.length > 0 && models.every(({ name }) => name !== '')) return models
  const reported = accountOf(cli)?.models ?? []
  return reported.map(({ id, label, strengths, defaultStrengthId }) => ({
    id, name: label, strengths: strengths.map(level => level.id),
    ...defaultStrengthId === undefined ? {} : { defaultStrength: defaultStrengthId },
  }))
}

interface ProviderCardProps extends CliProps {
  readonly provider: ProviderSettings
  readonly handle: OrderHandle
  readonly isDragged: boolean
}

function ProviderCard({ cli, provider, model, t, signIn, handle, isDragged }: ProviderCardProps) {
  const { settings } = cli
  const { id, way, note, isOn, isFixed } = provider
  const name = nameOf(provider, t)
  const isDefault = settings.defaultProviderId === id
  const trouble = troubleOf(cli, provider)
  const models = modelsOf(cli, provider)
  const shown = models.slice(0, trouble === undefined ? SHOWN_MODELS : SHOWN_MODELS - 1)
  const edit = useCallback((): void => { model.showProvider(settings.id, id) }, [model, settings.id, id])
  const turn = useCallback((next: boolean): void => { model.turn(settings.id, id, next) }, [model, settings.id, id])
  const about = wayWords(provider, t)
  const line = trouble?.signIn
  const mend = useCallback((): void => {
    if (line === undefined) edit()
    else signIn(line)
  }, [edit, signIn, line])
  const choose = useCallback((): void => { model.setDefault(settings.id, isDefault ? undefined : id) }, [model, settings.id, id, isDefault])
  const copy = useCallback((): void => { model.copy(settings.id, id) }, [model, settings.id, id])
  const remove = useCallback((): void => { model.askRemove(settings.id, id) }, [model, settings.id, id])
  // The whole card opens the provider; what stands on it does its own.
  const openFromCard = (event: MouseEvent<HTMLElement>): void => {
    if (event.target instanceof Element && event.target.closest('button, [role="button"]') === null) edit()
  }
  return <li className={css.provider} data-provider={id} data-off={isOn ? undefined : ''} data-default={isDefault ? '' : undefined}
    data-dragged={isDragged ? '' : undefined} {...{ [ORDER_ID]: id }} onClick={openFromCard}>
    <header>
      <span className={css.grip} role="button" tabIndex={0} aria-label={t('order', { name })} title={t('order.about')} {...handle}>
        <ProviderTile cli={settings} provider={provider} />
      </span>
      <div>
        <h4 title={name}><span>{name}</span>{isDefault && <b className={css.badge}>{t('default')}</b>}</h4>
        <p title={titleOf(provider, about)}>
          {way === 'command' && <b className={css.way}>{t('way.command.badge')}</b>}
          <span data-code={way === 'command' ? '' : undefined}>{about}{note !== '' && ` · ${note}`}</span>
        </p>
      </div>
      <SettingsSwitch label={t('provider.listed', { name })} isOn={isOn} onChange={turn} />
    </header>
    <div className={css.models}>
      {trouble !== undefined && <p data-tone={trouble.isBad ? 'bad' : 'warn'}>{t(`trouble.${trouble.word}`)}</p>}
      {shown.map(entry => <div key={entry.id}>
        <span title={entry.name || entry.id}>{entry.name || entry.id}</span>
        <Strengths kind={settings.kind} model={entry} />
        <em>{entry.contextWindow}</em>
      </div>)}
      {models.length > SHOWN_MODELS && trouble === undefined && <small>{t('provider.more', { count: models.length - SHOWN_MODELS })}</small>}
      {models.length === 0 && trouble === undefined && <small>{t('provider.noModels')}</small>}
    </div>
    <footer>
      {trouble !== undefined && <SettingsTextButton onClick={mend}>{t(trouble.signIn === undefined ? `mend.${trouble.word}` : 'mend.signIn')}</SettingsTextButton>}
      {trouble === undefined && !isOn && <span>{t('provider.unlisted')}</span>}
      {trouble === undefined && isOn && <SettingsTextButton isQuiet={isDefault} onClick={choose}>
        {t(isDefault ? 'default.unset' : 'default.set')}
      </SettingsTextButton>}
      <i />
      <SettingsTextButton isQuiet onClick={edit}>{t('edit')}</SettingsTextButton>
      {!isFixed && <SettingsTextButton isQuiet onClick={copy}>{t('copy')}</SettingsTextButton>}
      {!isFixed && <span className={css.remove}><SettingsTextButton onClick={remove}>{t('remove')}</SettingsTextButton></span>}
    </footer>
  </li>
}

/** The line under a CLI something is wrong with, with what can be done about it. */
function CliNotice({ cli, model, t, signIn }: CliProps) {
  const { word } = standingOf(cli)
  const { icon = '' } = cli.settings
  const line = accountOf(cli)?.signIn
  const mend = useCallback((): void => { if (line !== undefined) signIn(line) }, [signIn, line])
  const showInstall = useCallback((): void => { window.open(INSTALL_PAGES[icon], '_blank', 'noreferrer') }, [icon])
  const { id } = cli.settings
  const showPlace = useCallback((): void => { model.showPlace(id) }, [model, id])
  const lookAgain = useCallback((): void => { void model.lookAgain(id) }, [model, id])
  if (word === 'off' || word === 'ready' || word === 'checking' || word === 'noKey' || word === 'noOrganization') return null
  return <div className={css.notice} role="status">
    <Icon name="lucide/triangle-alert" size={16} />
    <p>{t(`notice.${word}`)}</p>
    {word === 'signedOut' && line !== undefined && <SettingsButton isSoft onClick={mend}>{t('mend.signIn')}</SettingsButton>}
    {word === 'notInstalled' && INSTALL_PAGES[icon] !== undefined && <SettingsButton onClick={showInstall}>{t('install')}</SettingsButton>}
    {word === 'notInstalled' && <SettingsButton onClick={showPlace}>{t('place.elsewhere')}</SettingsButton>}
    {word !== 'signedOut' && <SettingsButton isSoft onClick={word === 'notInstalled' ? lookAgain : model.recheck}>{t(word === 'notInstalled' ? 'recheck' : 'retry')}</SettingsButton>}
  </div>
}

/** What stands where the next provider goes, while there is hardly any. */
function firstWords(isOrganized: boolean, count: number) {
  if (!isOrganized) return 'provider.addFirst'
  return count === 0 ? 'organization.addFirst' : 'organization.addAnother'
}

function CliDetail({ cli, model, t, signIn }: CliProps) {
  const { settings } = cli
  const { providers, defaultProviderId } = settings
  const list = useRef<HTMLUListElement>(null)
  const keep = useCallback((ids: readonly string[]): void => { model.order(settings.id, ids) }, [model, settings.id])
  const { ids, draggedId, handle } = useOrdering(list, providers.map(({ id }) => id), keep)
  const shown = ids.flatMap(id => providers.find(provider => provider.id === id) ?? [])
  const chosen = providers.find(({ id }) => id === defaultProviderId)
  const add = useCallback((): void => { model.showProvider(settings.id) }, [model, settings.id])
  const isOrganized = settings.id === RECLAUDE
  const starts = chosen === undefined ? t('providers.last') : t('providers.first', { name: nameOf(chosen, t) })
  const showPlace = useCallback((): void => { model.showPlace(settings.id) }, [model, settings.id])
  return <>
    <section className={css.cliHead} data-off={settings.standing === 'off' ? '' : undefined} style={colorStyle(cliColor(settings))}>
      <CliTile cli={settings} />
      <div><h3 title={settings.name}>{settings.name}</h3><StandingLine cli={cli} t={t} /></div>
      <CliActions isOnItsPage cli={settings} model={model} t={t} />
    </section>
    <CliNotice cli={cli} model={model} t={t} signIn={signIn} />
    <SettingsHeading title={t('providers')} note={providers.length === 0 ? undefined : starts}>
      <SettingsButton isSoft icon="lucide/plus" onClick={add}>{t('provider.add')}</SettingsButton>
    </SettingsHeading>
    <ul ref={list} className={css.providers}>
      {shown.map(provider => <ProviderCard key={provider.id} cli={cli} provider={provider} model={model} t={t} signIn={signIn}
        handle={handle(provider.id)} isDragged={draggedId === provider.id} />)}
      {providers.length < 2 && <li className={css.first}><button type="button" onClick={add}>{t(firstWords(isOrganized, providers.length))}</button></li>}
    </ul>
    {settings.place !== undefined && <button type="button" className={css.rare} onClick={showPlace}>{t('place.open', { name: settings.name })}</button>}
  </>
}

/**
 * Draw the page of a CLI.
 * @param props - the view, the model, and which CLI it is.
 * @returns the page.
 */
export function CliPage({ useView, model, t, signIn, cliId }: PageProps & { readonly cliId: string }) {
  const view = useView(state => state)
  const cli = view.clis?.find(({ settings }) => settings.id === cliId)
  return <>
    <Framed view={view} t={t}>{cli !== undefined && <CliDetail cli={cli} model={model} t={t} signIn={signIn} />}</Framed>
    <Questions view={view} model={model} t={t} />
  </>
}
