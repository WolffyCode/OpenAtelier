/** The page a provider is filled in on, and the line at its foot that saves it. @module */
import { useCallback, useEffect, useState } from 'react'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import { SettingsButton, SettingsChips, SettingsHeading, SettingsSpinner, SettingsTextButton } from '@openatelier/settings/client/parts'
import { Icon } from '@openatelier/ui-brand/client/icons'
import { DEEPSEEK_OWN, waysOf } from '../rules.ts'
import type { LaunchCheck, Protocol, ProviderField, ProviderVariable, ProviderWay } from '../types.ts'
import { ConfigFile } from './ConfigFile.tsx'
import { Field, type FieldProps } from './Field.tsx'
import { PROTOCOLS, type ProviderForm, tooWideModels, foundDirectory, withRow, withWay } from './form.ts'
import { Framed, type PageInjected, type PageProps } from './HomePage.tsx'
import { ModelMenu } from './ModelMenu.tsx'
import { ModelTable } from './ModelTable.tsx'
import { type ModelsModel, reportedBy, type ShownCli } from './models-model.ts'
import type { PartProps, Words } from './part-props.ts'
import { isLocalName, PRESETS } from './presets.ts'
import { Questions } from './Questions.tsx'
import { Variables } from './Variables.tsx'
import css from './Models.module.css'

const ADDRESS_EXAMPLES = { claude: 'https://…/anthropic', codex: 'https://…/v1', deepseek: 'https://…/v1' } as const
const COMMAND_EXAMPLES = { claude: '/usr/local/bin/claude-work', codex: '/usr/local/bin/codex-work', deepseek: '' } as const
const DIRECTORY_EXAMPLES = { claude: '~/.claude-work', codex: '~/.codex-work', deepseek: '' } as const
const PROTOCOL_CHIPS = (Object.keys(PROTOCOLS) as Protocol[]).map(id => ({ value: id, label: PROTOCOLS[id] }))
const NO_PRESET = 'none'
const NONE_TAKEN: ReadonlySet<string> = new Set()
const WAY_ICONS = { address: 'lucide/link', command: 'lucide/terminal' } as const
const ORGANIZATION_EXAMPLE = '0000'

interface FormProps {
  readonly form: ProviderForm
  readonly model: ModelsModel
  readonly t: Words
}

/** A part of the draft that is one line of text. */
type TextField = 'name' | 'note' | 'address' | 'command' | 'directory' | 'newKey'

function DraftField({ model, field, ...props }: Omit<FieldProps, 'onChange'> & { readonly model: ModelsModel; readonly field: TextField }) {
  const fill = useCallback((value: string): void => { model.fill({ [field]: value }) }, [model, field])
  return <Field {...props} onChange={fill} />
}

function errorOf({ issues, draft }: ProviderForm, field: ProviderField, t: Words): string | undefined {
  const issue = issues.find(entry => entry.field === field)
  // The folder of an organization goes by another name.
  const told = field === 'directory' && draft.way === 'organization' ? 'path' : field
  return issue === undefined ? undefined : t(`issue.${told}.${issue.fault}` as 'issue.name.missing')
}

/** A stored key is only shown by its ends; what is typed in its place is hidden until the user looks at it. */
function KeyField({ form, model, t }: FormProps) {
  const [isShown, setShown] = useState(false)
  const { key, draft: { newKey, isKeyCleared } } = form
  const change = useCallback((): void => { model.fill({ newKey: '', isKeyCleared: false }) }, [model])
  const clear = useCallback((): void => { model.fill({ isKeyCleared: true }) }, [model])
  const turnShown = useCallback((): void => { setShown(before => !before) }, [])
  if (newKey === undefined) {
    const isNeeded = form.providerId === DEEPSEEK_OWN && isKeyCleared
    return <div className={css.field} role="group" aria-label={t('key')}>
      <span>{t('key')}</span>
      <span className={css.cell} data-read="">
        <code data-cleared={isKeyCleared ? '' : undefined}>{isKeyCleared ? t('key.cleared') : key.preview ?? t('key.stored')}</code>
        <SettingsTextButton onClick={change}>{t('key.change')}</SettingsTextButton>
        {!isKeyCleared && <SettingsTextButton onClick={clear}>{t('key.clear')}</SettingsTextButton>}
      </span>
      {isNeeded && <p data-tone="warn">{t('key.search')}</p>}
    </div>
  }
  return <DraftField model={model} field="newKey" label={t('key')} type={isShown ? 'text' : 'password'} isCode={isShown} value={newKey} error={errorOf(form, 'key', t)}
    placeholder={t(key.isStored ? 'key.replace' : 'key.paste')}
    end={<SettingsTextButton onClick={turnShown}>{t(isShown ? 'key.hide' : 'key.show')}</SettingsTextButton>} />
}

const CHECK_WORDS = {
  'no-such-host': 'check.noSuchHost', 'timed-out': 'check.timedOut', 'unreachable': 'check.unreachable', 'malformed': 'issue.address.malformed',
} as const

/** What the address answered. Only the address was asked, which is said with it. */
function CheckLine({ form: { check, draft: { address } }, t }: Pick<FormProps, 'form' | 't'>) {
  if (check === undefined) return null
  const host = URL.canParse(address) ? new URL(address).host : address
  if (check === 'asking') return <p className={css.asked} role="status"><SettingsSpinner />{t('check.asking', { host })}</p>
  if (check.kind === 'reached') {
    return <p className={css.asked} data-tone="good" role="status"><Icon name="lucide/check" size={14} />{t('check.reached', { count: check.milliseconds })}</p>
  }
  return <p className={css.asked} data-tone="bad" role="status"><Icon name="lucide/x" size={14} />{t(CHECK_WORDS[check.kind], { host })}</p>
}

/** The endpoints many use. */
function Presets({ form, model, t }: FormProps) {
  const presets = PRESETS[form.kind]
  const pick = useCallback((id: string): void => { model.pickPreset(presets.find(preset => preset.id === id)) }, [model, presets])
  if (form.providerId !== undefined || form.draft.way !== 'address') return null
  const named = presets.map(({ id, name }) => ({ value: id, label: isLocalName(id) ? t(`preset.${id}`) : name }))
  return <>
    <p className={css.hint}>{t('presets.about')}</p>
    <SettingsChips label={t('presets')} shown={form.presetId ?? NO_PRESET} chips={[{ value: NO_PRESET, label: t('presets.none') }, ...named]} onPick={pick} />
  </>
}

/** What came of asking the endpoint for its models. */
function ListingLine({ form: { listing }, t }: Pick<FormProps, 'form' | 't'>) {
  if (listing === undefined) return null
  if (listing === 'asking') return <p className={css.asked} role="status"><SettingsSpinner />{t('listing.asking')}</p>
  const count = listing.ids.length
  if (count === 0) return <p className={css.asked} data-tone="warn" role="status">{t('listing.none')}</p>
  return <p className={css.asked} role="status"><b data-tone="good"><Icon name="lucide/check" size={14} /></b>{t('listing.got', { count })}</p>
}

const NAMED_TOO_WIDE = 2

function TooWide({ form, t }: Pick<FormProps, 'form' | 't'>) {
  const names = tooWideModels(form)
  if (names.length === 0) return null
  const who = names.length > NAMED_TOO_WIDE ? t('tooWide.many', { count: names.length }) : t('tooWide.named', { names: names.join(', ') })
  return <p className={css.caution} role="note"><Icon name="lucide/triangle-alert" size={15} /><span>{who} {t('tooWide.why')}</span></p>
}

/** The model for the ones Claude Code names itself. */
function Fallback({ form, model, t }: FormProps) {
  const { way, rows, fallbackModel } = form.draft
  const pick = useCallback((id: string): void => { model.fill({ fallbackModel: id }) }, [model])
  if (form.kind !== 'claude' || way !== 'address') return null
  const ids = rows.flatMap(({ id }) => (id.trim() === '' ? [] : [id.trim()]))
  const [first] = ids
  return <section className={css.fallback}>
    <div><h4>{t('fallback')}</h4><p>{t('fallback.about')}</p></div>
    <span className={css.cell} data-menu="">
      <input type="text" data-code="" aria-label={t('fallback')} value={fallbackModel} spellCheck={false} autoComplete="off"
        placeholder={first === undefined ? t('fallback.empty') : t('fallback.default', { model: first })}
        onChange={(event) => { model.fill({ fallbackModel: event.target.value }) }} />
      <ModelMenu label={t('fallback.pick')} ids={ids} picked={fallbackModel} taken={NONE_TAKEN} onPick={pick} t={t} />
    </span>
  </section>
}

function AddressFields({ form, model, t }: FormProps) {
  const { kind, providerId, draft: { address, protocol } } = form
  const pick = useCallback((picked: Protocol): void => { model.fill({ protocol: picked }) }, [model])
  const check = useCallback((): void => { void model.checkAddress() }, [model])
  return <>
    <DraftField model={model} field="address" label={t('address')} isCode value={address} placeholder={ADDRESS_EXAMPLES[kind]}
      error={errorOf(form, 'address', t)} under={<CheckLine form={form} t={t} />}
      over={<SettingsTextButton disabled={form.check === 'asking'} onClick={check}>{t('check')}</SettingsTextButton>} />
    <KeyField form={form} model={model} t={t} />
    {kind === 'deepseek' && providerId !== DEEPSEEK_OWN && <div className={css.field} data-wide="" role="group" aria-label={t('protocol')}>
      <span>{t('protocol')}</span>
      <SettingsChips label={t('protocol')} shown={protocol ?? 'openai-completions'} chips={PROTOCOL_CHIPS} onPick={pick} />
    </div>}
  </>
}

type Launched = Exclude<LaunchCheck['kind'], 'refused'>
const LAUNCH_TONES: Readonly<Record<Launched, 'good' | 'warn' | 'bad'>> = {
  'runs': 'good', 'signed-out': 'warn', 'not-found': 'bad', 'elsewhere': 'bad', 'silent': 'bad',
  'unknown': 'bad', 'revoked': 'bad', 'outdated': 'bad',
}
const LAUNCH_ICONS = { good: 'lucide/check', warn: 'lucide/triangle-alert', bad: 'lucide/x' } as const
/** What reclaude says of an organization it cannot be started on, or does not say where it is. */
const PLACE_WORDS = { unknown: 'path.unknown', revoked: 'path.revoked', outdated: 'path.outdated', unsure: 'path.unsure' } as const
/** The same is told of a command and of an organization in words of their own. */
const LAUNCH_WORDS = {
  command: { ...PLACE_WORDS, 'runs': 'launch.runs', 'signed-out': 'launch.signedOut', 'not-found': 'launch.notFound', 'elsewhere': 'launch.elsewhere', 'silent': 'launch.silent' },
  organization: {
    ...PLACE_WORDS, 'runs': 'launch.org.runs', 'signed-out': 'launch.org.signedOut', 'not-found': 'launch.org.notFound', 'elsewhere': 'launch.org.elsewhere', 'silent': 'launch.silent',
  },
} as const

interface LaunchProps extends FormProps {
  readonly cli: ShownCli
  readonly signIn: PartProps['signIn']
}

/** What the command said of itself. No message was sent. */
function LaunchLine({ cli, form: { launch, draft: { way } }, signIn, t }: Omit<LaunchProps, 'model'>) {
  const line = typeof launch === 'object' && launch.kind === 'signed-out' ? launch.signIn : undefined
  const goAndSignIn = useCallback((): void => { if (line !== undefined) signIn(line) }, [signIn, line])
  if (launch === undefined) return null
  if (launch === 'asking') return <p className={css.asked} role="status"><SettingsSpinner />{t('launch.asking')}</p>
  const tone = LAUNCH_TONES[launch.kind]
  const words = LAUNCH_WORDS[way === 'organization' ? 'organization' : 'command'][launch.kind]
  const version = launch.kind === 'runs' ? launch.version : ''
  return <p className={css.asked} data-tone={tone} role="status">
    <Icon name={LAUNCH_ICONS[tone]} size={14} /><span>{t(words, { name: cli.settings.name, version })}</span>
    {line !== undefined && <SettingsTextButton onClick={goAndSignIn}>{t('mend.signIn')}</SettingsTextButton>}
  </p>
}

/** Where reclaude has the organization, as far as that is not simply filled in. */
function PlaceLine({ form, model, t }: FormProps) {
  const { located, draft: { directory } } = form
  const found = foundDirectory(form)
  if (located === 'asking') return <p className={css.asked} role="status"><SettingsSpinner />{t('path.finding')}</p>
  if (located !== undefined && located.kind !== 'found') {
    return <p className={css.asked} data-tone="warn" role="status"><Icon name="lucide/triangle-alert" size={14} /><span>{t(PLACE_WORDS[located.kind])}</span></p>
  }
  if (found === undefined || directory.trim() === found) return <p>{t('path.about')}</p>
  return <p className={css.asked} data-tone="warn" role="status">
    <Icon name="lucide/triangle-alert" size={14} /><span>{t('path.differs', { path: found })}</span>
    <SettingsTextButton onClick={model.resetDirectory}>{t('path.reset')}</SettingsTextButton>
  </p>
}

/** One organization: its code, and the folder that goes with it until the user names another. */
function OrganizationFields(props: LaunchProps) {
  const { form, model, t } = props
  const { name, note, organization, directory } = form.draft
  const fill = useCallback((code: string): void => { model.fillOrganization(code) }, [model])
  const check = useCallback((): void => { void model.checkLaunch() }, [model])
  return <>
    <Field isCode autoFocus label={t('organization')} value={organization} placeholder={t('example', { text: ORGANIZATION_EXAMPLE })}
      error={errorOf(form, 'organization', t)} onChange={fill} />
    <DraftField model={model} field="name" label={t('name')} note={t('optional')} value={name} placeholder={t('organization.unnamed')} error={undefined} />
    <DraftField model={model} field="directory" isWide isCode label={t('path')} value={directory} placeholder={t('path.usual')} error={errorOf(form, 'directory', t)}
      over={<SettingsTextButton disabled={form.launch === 'asking'} onClick={check}>{t('launch.org.check')}</SettingsTextButton>}
      under={<LaunchLine {...props} />}
      foot={form.launch === undefined && <PlaceLine form={form} model={model} t={t} />} />
    <DraftField model={model} field="note" isWide label={t('note')} note={t('optional')} value={note} placeholder={t('note.about')} error={undefined} />
  </>
}

function CommandFields(props: LaunchProps) {
  const { form, model, t } = props
  const { kind, draft: { command, directory } } = form
  const check = useCallback((): void => { void model.checkLaunch() }, [model])
  const fillVariables = useCallback((variables: readonly ProviderVariable[]): void => { model.fill({ variables }) }, [model])
  return <>
    <DraftField model={model} field="command" isWide isCode label={t('command')} value={command} placeholder={COMMAND_EXAMPLES[kind]}
      over={<SettingsTextButton disabled={form.launch === 'asking'} onClick={check}>{t('launch.check')}</SettingsTextButton>}
      under={form.launch === undefined ? <p>{t('command.about')}</p> : <LaunchLine {...props} />} error={errorOf(form, 'command', t)} />
    <DraftField model={model} field="directory" isWide isCode label={t('directory')} value={directory} placeholder={DIRECTORY_EXAMPLES[kind]}
      help={t('directory.about')} error={errorOf(form, 'directory', t)} />
    <Variables isOptional variables={form.draft.variables} issues={form.issues} t={t} onChange={fillVariables} />
  </>
}

function Ways({ cli, form, model, t }: FormProps & { readonly cli: ShownCli }) {
  const ways = waysOf(cli.settings).filter(way => way !== 'organization')
  if (form.providerId !== undefined || ways.length < 2) return null
  const pick = (way: ProviderWay): void => { model.fill(withWay(form, way, reportedBy(cli))) }
  return <div className={css.ways} role="radiogroup" aria-label={t('provider.add')}>
    {ways.map(way => <button key={way} type="button" role="radio" aria-checked={form.draft.way === way} onClick={() => { pick(way) }}>
      <Icon name={WAY_ICONS[way]} size={20} />
      <span><b>{t(`way.${way}`, { name: cli.settings.name })}</b><small>{t(`way.${way}.about`)}</small></span>
    </button>)}
  </div>
}

function Fields({ cli, form, model, t, signIn }: LaunchProps) {
  const { way, name, note } = form.draft
  const addModel = useCallback((): void => { model.fill({ rows: withRow(form) }) }, [model, form])
  const list = useCallback((): void => { void model.listModels() }, [model])
  const isOwn = way === 'own'
  const isOrganization = way === 'organization'
  const hasName = !form.isFixed && !isOrganization
  const modelsIssue = form.issues.find(({ field }) => field === 'models')
  return <>
    <Ways cli={cli} form={form} model={model} t={t} />
    <Presets form={form} model={model} t={t} />
    {isOwn && <p className={css.hint}>{t('own.hint', { name: cli.settings.name })}</p>}
    {!isOwn && <div className={css.fields}>
      {hasName && <>
        <DraftField model={model} field="name" label={t('name')} value={name} placeholder={t(way === 'command' ? 'name.example.command' : 'name.example')} error={errorOf(form, 'name', t)} />
        <DraftField model={model} field="note" label={t('note')} note={t('optional')} value={note} placeholder={t('note.about')} error={undefined} />
      </>}
      {way === 'address' && <AddressFields form={form} model={model} t={t} />}
      {way === 'command' && <CommandFields cli={cli} form={form} model={model} t={t} signIn={signIn} />}
      {isOrganization && <OrganizationFields cli={cli} form={form} model={model} t={t} signIn={signIn} />}
    </div>}
    {form.kind === 'codex' && way === 'address' && <p className={css.below}>{t('address.responses')}</p>}
    <SettingsHeading title={t('models')} note={t(isOwn ? 'models.about.own' : 'models.about')} isNoteUnder>
      {way === 'address' && <SettingsButton icon="lucide/download" disabled={form.listing === 'asking'} onClick={list}>
        {t(form.listing === undefined || form.listing === 'asking' ? 'listing.get' : 'listing.again')}
      </SettingsButton>}
      <SettingsButton icon="lucide/plus" onClick={addModel}>{t('model.add')}</SettingsButton>
    </SettingsHeading>
    <ListingLine form={form} t={t} />
    <ModelTable form={form} reported={reportedBy(cli).map(({ id }) => id)} model={model} t={t} />
    {modelsIssue !== undefined && <p className={css.below} data-tone="bad" role="alert">{t('issue.models.missing')}</p>}
    <TooWide form={form} t={t} />
    <Fallback form={form} model={model} t={t} />
    <ConfigFile form={form} model={model} t={t} />
  </>
}

/**
 * Draw a provider to be filled in.
 * @param props - the view, the model, and which provider it is; none for a new one.
 * @returns the page.
 */
export function ProviderPage(
  { useView, model, t, signIn, cliId, providerId }: PageProps & { readonly cliId: string; readonly providerId: string | undefined },
) {
  const view = useView(state => state)
  const cli = view.clis?.find(({ settings }) => settings.id === cliId)
  const isKnown = cli !== undefined
  useEffect(() => { if (isKnown) model.begin(cliId, providerId) }, [model, cliId, providerId, isKnown])
  useEffect(() => model.end, [model])
  const { form } = view
  const isMine = form?.cliId === cliId && form.providerId === providerId
  return <>
    <Framed view={view} t={t}>{cli !== undefined && isMine && <Fields cli={cli} form={form} model={model} t={t} signIn={signIn} />}</Framed>
    <Questions view={view} model={model} t={t} />
  </>
}

/**
 * Draw the foot of that page: removing the provider, leaving it as it was, and saving it.
 * @param props - the view and the model.
 * @returns the line; nothing while no provider is filled in.
 */
export function ProviderFoot({ useView, model, t }: PropsRuntime<'oa.settings.foot'> & PropsLocale<'oaModels'> & InjectFace<PageInjected>) {
  const { form, isOffline } = useView(state => state)
  const askedCli = form?.cliId
  const askedProvider = form?.providerId
  const remove = useCallback((): void => {
    if (askedCli !== undefined && askedProvider !== undefined) model.askRemove(askedCli, askedProvider)
  }, [model, askedCli, askedProvider])
  const save = useCallback((): void => { void model.save() }, [model])
  if (form === undefined) return null
  const { providerId, isFixed, isSaving, failure, issues } = form
  return <footer className={css.foot}>
    {failure !== undefined && <p role="alert">{t('failed', { reason: failure })}</p>}
    <i />
    {providerId !== undefined && !isFixed && <><SettingsButton data-remove="" onClick={remove}>{t('provider.remove')}</SettingsButton><hr /></>}
    <SettingsButton onClick={model.cancel}>{t('cancel')}</SettingsButton>
    <SettingsButton isPrimary disabled={isSaving || isOffline || issues.length > 0} onClick={save}>{t(providerId === undefined ? 'provider.addNow' : 'save')}</SettingsButton>
  </footer>
}
