/** What is asked before it is done: removing a provider or a CLI, and leaving what was not saved. @module */
import { SettingsQuestion, SettingsSpinner } from '@openatelier/settings/client/parts'
import { RECLAUDE } from '../rules.ts'
import type { CliSettings, ProviderWay } from '../types.ts'
import type { ModelsView, Question, ShownCli } from './models-model.ts'
import type { PartProps, Words } from './part-props.ts'
import { nameOf } from './standing.tsx'
import css from './Models.module.css'

type AskedProps = Pick<PartProps, 'view' | 'model' | 't'>
type Removal = Extract<Question, { readonly kind: 'removeCli' }>

const NAMED_PROVIDERS = 5
/** What removing a provider leaves alone hangs on what it runs on. */
const REMOVALS = {
  own: 'remove.about', address: 'remove.about', command: 'remove.about.command', organization: 'remove.about.organization',
} as const satisfies Readonly<Record<ProviderWay, string>>

function namesOf(providers: CliSettings['providers'], t: Words): string {
  const names = providers.slice(0, NAMED_PROVIDERS).map(provider => nameOf(provider, t)).join(t('and'))
  return providers.length > NAMED_PROVIDERS ? t('removeCli.more', { names, count: providers.length }) : names
}

function deletedBy({ settings: { providers, place } }: ShownCli, t: Words): string[] {
  const withKeys = providers.filter(({ key }) => key.isStored)
  const isPlaceSet = place !== undefined && [place.command, place.proxy, place.directory, place.variables].some(({ length }) => length > 0)
  return [
    ...providers.length === 0 ? [] : [t('removeCli.providers', { names: namesOf(providers, t) })],
    ...withKeys.length === 0 ? [] : [t('removeCli.keys', { names: namesOf(withKeys, t) })],
    ...isPlaceSet ? [t('removeCli.place')] : [],
  ]
}

function affectedBy({ settings }: ShownCli, { running, conversations, tasks }: NonNullable<Removal['effects']>, clis: ModelsView['clis'], t: Words): string[] {
  const next = clis?.find(({ settings: { id, standing } }) => id !== settings.id && standing === undefined)
  const goesOnWith = next === undefined ? t('removeCli.last') : t('removeCli.next', { name: next.settings.name })
  return [
    ...running === 0 ? [] : [t('removeCli.running', { count: running })],
    ...conversations === 0 ? [] : [t('removeCli.conversations', { count: conversations })],
    ...tasks === 0 ? [] : [t('removeCli.tasks', { count: tasks })],
    ...settings.standing === 'off' ? [] : [goesOnWith],
  ]
}

function keptBy({ settings: { id, name, kind } }: ShownCli, clis: ModelsView['clis'], t: Words): string[] {
  if (id === RECLAUDE) return [t('removeCli.kept'), t('removeCli.installed.organizations', { name })]
  if (kind !== 'deepseek') return [t('removeCli.kept'), t('removeCli.installed', { name })]
  const hasOthers = clis?.some(({ settings }) => settings.id !== id) ?? false
  return [t('removeCli.kept'), ...hasOthers ? [t('removeCli.others')] : []]
}

function Listed({ title, tone, lines }: { readonly title: string; readonly tone?: 'bad' | 'warn'; readonly lines: readonly string[] }) {
  if (lines.length === 0) return null
  return <section data-tone={tone}><h3>{title}</h3><ul>{lines.map(line => <li key={line}>{line}</li>)}</ul></section>
}

function CliRemoval({ question: { cliId, effects }, view: { clis }, model, t }: AskedProps & { readonly question: Removal }) {
  const cli = clis?.find(({ settings }) => settings.id === cliId)
  if (cli === undefined) return null
  const { name, standing } = cli.settings
  return <SettingsQuestion holds="lists" title={t('removeCli.title', { name })} isDanger cancelLabel={t('cancel')} confirmLabel={t('remove')}
    other={standing === 'off' ? undefined : { label: t('removeCli.onlyOff'), run: model.onlyTurnOff }} onCancel={model.dismiss} onConfirm={model.confirm}>
    <div className={css.removal}>
      <Listed title={t('removeCli.deleted')} tone="bad" lines={deletedBy(cli, t)} />
      {effects === undefined ? <SettingsSpinner /> : <Listed title={t('removeCli.affected')} tone="warn" lines={affectedBy(cli, effects, clis, t)} />}
      <Listed title={t('removeCli.untouched')} lines={keptBy(cli, clis, t)} />
    </div>
  </SettingsQuestion>
}

function wordsOf(question: Exclude<Question, Removal>, t: Words) {
  if (question.kind === 'leave') return { title: t('leave.title'), about: t('leave.about'), stay: t('leave.stay'), go: t('leave.go') }
  const { name, way } = question.provider
  return {
    title: t('remove.title', { name }), about: t(REMOVALS[way]), stay: t('cancel'), go: t('remove'),
  }
}

/**
 * Draw what is being asked.
 * @param props - the view, the model and the copy.
 * @returns the question; nothing while there is none.
 */
export function Questions({ view, model, t }: AskedProps) {
  const { question } = view
  if (question === undefined) return null
  if (question.kind === 'removeCli') return <CliRemoval question={question} view={view} model={model} t={t} />
  const { title, about, stay, go } = wordsOf(question, t)
  return <SettingsQuestion title={title} isDanger cancelLabel={stay} confirmLabel={go}
    onCancel={model.dismiss} onConfirm={model.confirm}><p>{about}</p></SettingsQuestion>
}
