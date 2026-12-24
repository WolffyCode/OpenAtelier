/** The page a provider is filled in on, and the line at its foot that saves it. @module */
import { useCallback, useEffect, useState, type InputHTMLAttributes, type ReactNode } from 'react'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import { SettingsButton, SettingsChips, SettingsHeading, SettingsTextButton } from '@openatelier/settings/client/parts'
import { Icon } from '@openatelier/ui-brand/client/icons'
import { DEEPSEEK_OWN, isSecretName, waysOf } from '../rules.ts'
import type { Protocol, ProviderField, ProviderVariable, ProviderWay } from '../types.ts'
import { Questions } from './CliPage.tsx'
import { PROTOCOLS, type ProviderForm, withRow, withWay } from './form.ts'
import { Framed, type PageInjected, type PageProps } from './HomePage.tsx'
import { ModelTable } from './ModelTable.tsx'
import { accountOf, type ModelsModel, type ShownCli } from './models-model.ts'
import type { Words } from './part-props.ts'
import css from './Models.module.css'

const ADDRESS_EXAMPLES = { claude: 'https://…/anthropic', codex: 'https://…/v1', deepseek: 'https://…/v1' } as const
const COMMAND_EXAMPLES = { claude: '/usr/local/bin/claude-work', codex: '/usr/local/bin/codex-work', deepseek: '' } as const
const DIRECTORY_EXAMPLES = { claude: '~/.claude-work', codex: '~/.codex-work', deepseek: '' } as const
const PROTOCOL_CHIPS = (Object.keys(PROTOCOLS) as Protocol[]).map(id => ({ value: id, label: PROTOCOLS[id] }))
const VARIABLE_EXAMPLE = 'NAME'
const WAY_ICONS = { address: 'lucide/link', command: 'lucide/terminal' } as const

interface FormProps {
  readonly form: ProviderForm
  readonly model: ModelsModel
  readonly t: Words
}

/** A part of the draft that is one line of text. */
type TextField = 'name' | 'note' | 'address' | 'command' | 'directory' | 'newKey'

interface FieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'className' | 'onChange' | 'form'> {
  readonly model: ModelsModel
  readonly field: TextField
  readonly label: string
  readonly note?: string | undefined
  readonly error: string | undefined
  readonly isWide?: boolean
  readonly isCode?: boolean
  readonly help?: string
  /** Stands within the field, at its end. */
  readonly end?: ReactNode
}

function Field({ model, field, label, note, error, isWide = false, isCode = false, help, end, ...input }: FieldProps) {
  return <div className={css.field} role="group" aria-label={label} data-wide={isWide ? '' : undefined}>
    <span>{label}{note !== undefined && <small>{note}</small>}</span>
    <span className={css.cell} data-bad={error === undefined ? undefined : ''}>
      <input type="text" autoComplete="off" spellCheck={false} aria-label={label} aria-invalid={error !== undefined} data-code={isCode ? '' : undefined} {...input}
        onChange={(event) => { model.fill({ [field]: event.target.value }) }} />{end}
    </span>
    {error !== undefined ? <p role="alert">{error}</p> : help !== undefined && <p>{help}</p>}
  </div>
}

function errorOf({ issues }: ProviderForm, field: ProviderField, t: Words): string | undefined {
  const issue = issues.find(entry => entry.field === field)
  return issue === undefined ? undefined : t(`issue.${field}.${issue.fault}` as 'issue.name.missing')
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
  return <Field model={model} field="newKey" label={t('key')} type={isShown ? 'text' : 'password'} isCode={isShown} value={newKey} error={errorOf(form, 'key', t)}
    placeholder={t(key.isStored ? 'key.replace' : 'key.paste')}
    end={<SettingsTextButton onClick={turnShown}>{t(isShown ? 'key.hide' : 'key.show')}</SettingsTextButton>} />
}

function AddressFields({ form, model, t }: FormProps) {
  const { kind, providerId, draft: { address, protocol } } = form
  const pick = useCallback((picked: Protocol): void => { model.fill({ protocol: picked }) }, [model])
  return <>
    <Field model={model} field="address" label={t('address')} isCode value={address} placeholder={ADDRESS_EXAMPLES[kind]}
      error={errorOf(form, 'address', t)} />
    <KeyField form={form} model={model} t={t} />
    {kind === 'deepseek' && providerId !== DEEPSEEK_OWN && <div className={css.field} data-wide="" role="group" aria-label={t('protocol')}>
      <span>{t('protocol')}</span>
      <SettingsChips label={t('protocol')} shown={protocol ?? 'openai-completions'} chips={PROTOCOL_CHIPS} onPick={pick} />
    </div>}
  </>
}

interface VariableProps extends FormProps {
  readonly variable: ProviderVariable
  readonly index: number
  readonly isBad: boolean
}

function VariableRow({ form, model, t, variable: { name, value, isStored }, index, isBad }: VariableProps) {
  const { variables } = form.draft
  const patch = (change: Partial<ProviderVariable>): void => {
    model.fill({ variables: variables.map((variable, at) => (at === index ? { ...variable, ...change } : variable)) })
  }
  const remove = useCallback((): void => { model.fill({ variables: variables.toSpliced(index, 1) }) }, [model, variables, index])
  return <div className={css.variable}>
    <span className={css.cell} data-bad={isBad ? '' : undefined}>
      <input type="text" data-code="" aria-label={t('variable.name')} placeholder={VARIABLE_EXAMPLE} value={name} spellCheck={false} autoComplete="off"
        onChange={(event) => { patch({ name: event.target.value }) }} />
    </span>
    <span className={css.cell}>
      <input type={isSecretName(name) && !isStored ? 'password' : 'text'} data-code="" aria-label={t('variable.value')}
        placeholder={t('variable.value')} value={value} spellCheck={false} autoComplete="off"
        onChange={(event) => { patch({ value: isStored ? event.target.value.replace(value, '') : event.target.value, isStored: false }) }} />
    </span>
    <span className={css.remove}><SettingsTextButton aria-label={t('remove.one', { name })} onClick={remove}>{t('remove')}</SettingsTextButton></span>
  </div>
}

function Variables({ form, model, t }: FormProps) {
  const { variables } = form.draft
  const issue = form.issues.find(({ field }) => field === 'variables')
  const add = useCallback((): void => { model.fill({ variables: [...variables, { name: '', value: '', isStored: false }] }) }, [model, variables])
  return <div className={css.field} data-wide="" role="group" aria-label={t('variables')}>
    <span>{t('variables')}<small>{t('optional')}</small></span>
    {variables.map((variable, index) => <VariableRow key={index} form={form} model={model} t={t} variable={variable} index={index}
      isBad={issue?.index === index} />)}
    {issue !== undefined && <p role="alert">{t(`issue.variables.${issue.fault}` as 'issue.variables.malformed')}</p>}
    <SettingsTextButton onClick={add}><Icon name="lucide/plus" size={14} />{t('variable.add')}</SettingsTextButton>
  </div>
}

function CommandFields({ form, model, t }: FormProps) {
  const { kind, draft: { command, directory } } = form
  return <>
    <Field model={model} field="command" isWide isCode label={t('command')} value={command} placeholder={COMMAND_EXAMPLES[kind]}
      help={t('command.about')} error={errorOf(form, 'command', t)} />
    <Field model={model} field="directory" isWide isCode label={t('directory')} value={directory} placeholder={DIRECTORY_EXAMPLES[kind]}
      help={t('directory.about')} error={errorOf(form, 'directory', t)} />
    <Variables form={form} model={model} t={t} />
  </>
}

function Ways({ cli, form, model, t }: FormProps & { readonly cli: ShownCli }) {
  const ways = waysOf(form.kind)
  if (form.providerId !== undefined || ways.length < 2) return null
  const pick = (way: ProviderWay): void => { model.fill(withWay(form, way, accountOf(cli))) }
  return <div className={css.ways} role="radiogroup" aria-label={t('provider.add')}>
    {ways.map(way => <button key={way} type="button" role="radio" aria-checked={form.draft.way === way} onClick={() => { pick(way) }}>
      <Icon name={WAY_ICONS[way]} size={20} />
      <span><b>{t(`way.${way}`, { name: cli.settings.name })}</b><small>{t(`way.${way}.about`)}</small></span>
    </button>)}
  </div>
}

function Fields({ cli, form, model, t }: FormProps & { readonly cli: ShownCli }) {
  const { way, name, note } = form.draft
  const addModel = useCallback((): void => { model.fill({ rows: withRow(form) }) }, [model, form])
  const isOwn = way === 'own'
  const modelsIssue = form.issues.find(({ field }) => field === 'models')
  return <>
    <Ways cli={cli} form={form} model={model} t={t} />
    {isOwn && <p className={css.hint}>{t('own.hint', { name: cli.settings.name })}</p>}
    {!isOwn && <div className={css.fields}>
      {!form.isFixed && <>
        <Field model={model} field="name" label={t('name')} value={name} placeholder={t('name.example')} error={errorOf(form, 'name', t)} />
        <Field model={model} field="note" label={t('note')} note={t('optional')} value={note} placeholder={t('note.about')} error={undefined} />
      </>}
      {way === 'address' && <AddressFields form={form} model={model} t={t} />}
      {way === 'command' && <CommandFields form={form} model={model} t={t} />}
    </div>}
    {form.kind === 'codex' && way === 'address' && <p className={css.below}>{t('address.responses')}</p>}
    <SettingsHeading title={t('models')} note={t(isOwn ? 'models.about.own' : 'models.about')} isNoteUnder>
      <SettingsButton icon="lucide/plus" onClick={addModel}>{t('model.add')}</SettingsButton>
    </SettingsHeading>
    <ModelTable form={form} model={model} t={t} />
    {modelsIssue !== undefined && <p className={css.below} data-tone="bad" role="alert">{t('issue.models.missing')}</p>}
  </>
}

/**
 * Draw a provider to be filled in.
 * @param props - the view, the model, and which provider it is; none for a new one.
 * @returns the page.
 */
export function ProviderPage(
  { useView, model, t, cliId, providerId }: PageProps & { readonly cliId: string; readonly providerId: string | undefined },
) {
  const view = useView(state => state)
  const cli = view.clis?.find(({ settings }) => settings.id === cliId)
  const isKnown = cli !== undefined
  useEffect(() => { if (isKnown) model.begin(cliId, providerId) }, [model, cliId, providerId, isKnown])
  useEffect(() => model.end, [model])
  const { form } = view
  const isMine = form?.cliId === cliId && form.providerId === providerId
  return <>
    <Framed view={view} t={t}>{cli !== undefined && isMine && <Fields cli={cli} form={form} model={model} t={t} />}</Framed>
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
