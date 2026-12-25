/** The page that says where a CLI is and what it needs to reach its service: four questions, closed until one matters. @module */
import { useCallback, useEffect, type ReactNode } from 'react'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import { SettingsButton, SettingsSwitch } from '@openatelier/settings/client/parts'
import { RECLAUDE } from '../rules.ts'
import type { ProviderVariable } from '../types.ts'
import { Questions } from './Questions.tsx'
import { Field } from './Field.tsx'
import { Framed, type PageInjected, type PageProps } from './HomePage.tsx'
import type { ModelsModel, ShownCli } from './models-model.ts'
import type { Words } from './part-props.ts'
import type { PlaceForm, PlaceRow } from './place-form.ts'
import { Variables } from './Variables.tsx'
import css from './Models.module.css'

const PROXY_EXAMPLE = 'http://127.0.0.1:7890'
const DIRECTORY_EXAMPLE = '~/.claude-work'

interface QuestionProps {
  readonly row: PlaceRow
  readonly title: string
  readonly about: ReactNode
  readonly form: PlaceForm
  readonly model: ModelsModel
  readonly children: ReactNode
}

function PlaceQuestion({ row, title, about, form, model, children }: QuestionProps) {
  const isOpen = form.open.has(row)
  const turn = useCallback((next: boolean): void => { model.openPlaceRow(row, next) }, [model, row])
  return <li data-place={row}>
    <header><div><h4>{title}</h4><p>{about}</p></div><SettingsSwitch label={title} isOn={isOpen} onChange={turn} /></header>
    {isOpen && <div>{children}</div>}
  </li>
}

interface TextProps extends Omit<QuestionProps, 'children' | 'row'> {
  readonly row: 'command' | 'proxy' | 'directory'
  readonly label: string
  readonly example: string
  readonly t: Words
}

function TextQuestion({ row, label, example, form, model, t, ...rest }: TextProps) {
  const fault = form.issues.find(({ field }) => field === row)?.fault
  const fill = useCallback((value: string): void => { model.fillPlace({ [row]: value }) }, [model, row])
  return <PlaceQuestion row={row} form={form} model={model} {...rest}>
    <Field isCode label={label} placeholder={example} value={form.draft[row]} autoFocus={form.opened === row} onChange={fill}
      error={fault === undefined ? undefined : t(`issue.${row}.${fault}` as 'issue.command.not-found')} />
  </PlaceQuestion>
}

/** A sentence with the path that was found in it, drawn as code. */
function FoundWords({ found, t }: { readonly found: string | undefined; readonly t: Words }) {
  if (found === undefined) return t('place.command.none')
  const [before, after] = t('place.command.found', { path: '\n' }).split('\n')
  return <>{before}<code>{found}</code>{after}</>
}

function Place({ cli: { settings }, form, model, t }: Pick<TextProps, 'form' | 'model' | 't'> & { readonly cli: ShownCli }) {
  const { id, name, kind, place } = settings
  const isOrganized = id === RECLAUDE
  const fillVariables = useCallback((variables: readonly ProviderVariable[]): void => { model.fillPlace({ variables }) }, [model])
  const given = { form, model, t }
  return <>
    <p className={css.hint}>{t(isOrganized ? 'place.about.organizations' : 'place.about', { name })}</p>
    <ul className={css.place}>
      <TextQuestion row="command" title={t('place.command')} about={<FoundWords found={place?.found} t={t} />} label={t('place.command.where')}
        example={`/usr/local/bin/${isOrganized ? RECLAUDE : kind}`} {...given} />
      <TextQuestion row="proxy" title={t('place.proxy')} about={t('place.proxy.about')}
        label={t('place.proxy.address')} example={PROXY_EXAMPLE} {...given} />
      {kind === 'claude' && !isOrganized && <TextQuestion row="directory" title={t('place.directory')} about={t('place.directory.about')}
        label={t('place.directory.where')} example={DIRECTORY_EXAMPLE} {...given} />}
      <PlaceQuestion row="variables" title={t('place.variables')} about={t('place.variables.about')} form={form} model={model}>
        <Variables variables={form.draft.variables} issues={form.issues} t={t} startsHere={form.opened === 'variables'} onChange={fillVariables} />
      </PlaceQuestion>
    </ul>
  </>
}

/**
 * Draw where a CLI is, to be filled in.
 * @param props - the view, the model, and which CLI it is.
 * @returns the page.
 */
export function PlacePage({ useView, model, t, cliId }: PageProps & { readonly cliId: string }) {
  const view = useView(state => state)
  const cli = view.clis?.find(({ settings }) => settings.id === cliId)
  const isKnown = cli !== undefined
  useEffect(() => { if (isKnown) model.beginPlace(cliId) }, [model, cliId, isKnown])
  useEffect(() => model.end, [model])
  const { place } = view
  return <>
    <Framed view={view} t={t}>{cli !== undefined && place?.cliId === cliId && <Place cli={cli} form={place} model={model} t={t} />}</Framed>
    <Questions view={view} model={model} t={t} />
  </>
}

/**
 * Draw the foot of that page: which version the CLI is, leaving it as it was, and saving it.
 * @param props - the view and the model.
 * @returns the line; nothing while nothing is filled in.
 */
export function PlaceFoot({ useView, model, t }: PropsRuntime<'oa.settings.foot'> & PropsLocale<'oaModels'> & InjectFace<PageInjected>) {
  const { place, clis, isOffline } = useView(state => state)
  const save = useCallback((): void => { void model.savePlace() }, [model])
  if (place === undefined) return null
  const version = clis?.find(({ settings }) => settings.id === place.cliId)?.agent?.version
  const { failure, issues, isSaving } = place
  return <footer className={css.foot}>
    {failure !== undefined && <p role="alert">{t('failed', { reason: failure })}</p>}
    {failure === undefined && version !== undefined && <small>{t('place.version', { version })}</small>}
    <i />
    <SettingsButton onClick={model.cancel}>{t('cancel')}</SettingsButton>
    <SettingsButton isPrimary disabled={isSaving || isOffline || issues.length > 0} onClick={save}>{t('save')}</SettingsButton>
  </footer>
}
