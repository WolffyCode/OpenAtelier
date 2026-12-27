/** Named launch settings. The Host keeps the creation-only fields. */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { ConfigChange, ConfigOption, LaunchProfile, ProfileBook, ProfileFields, ProfileRequest } from '@openatelier/agent-contracts/public'
import type { ProfileEditor, ProfilePanel } from '@openatelier/chat-agent-sessions/client/service'
import { SettingsButton, SettingsFailure, SettingsGroup, SettingsQuestion, SettingsRow, SettingsSelect, SettingsSpinner, SettingsSwitch, SettingsTextButton } from '@openatelier/settings/client/parts'
import { Icon, iconNamed } from '@openatelier/ui-brand/client/icons'
import type { Words } from './part-props.ts'
import css from './Presets.module.css'

const icons = ['search', 'code', 'terminal', 'file-text', 'globe', 'bot', 'settings']
const colors = ['blue', 'green', 'amber', 'red', 'purple', 'gray']
const empty: ProfileFields = { name: '', provider: '', icon: 'search', color: 'blue' }

type Props = { panel: ProfilePanel; t: Words }
type Form = { kind: 'create'; fields: ProfileFields } | { kind: 'edit' | 'copy'; fields: ProfileFields; ref: LaunchProfile }

function start(editor: ProfileEditor, book: ProfileBook): Form | undefined {
  if (editor.kind === 'create') return { ...editor, fields: { ...empty, ...editor.fields } }
  const ref = book.profiles.find(entry => entry.id === editor.id)
  return ref && { kind: 'edit', ref, fields: ref }
}

function Control({ panel, option, value, change }: {
  panel: ProfilePanel
  option: ConfigOption
  value: string | boolean | undefined
  change: (change: ConfigChange) => void
}) {
  const words = panel.switchWords(option)
  const label = words?.label ?? option.name
  const pick = useCallback((next: string | boolean) => { change({ configId: option.id, value: next }) }, [change, option.id])
  return <SettingsRow name={label} description={words?.detail ?? option.description} marks={{ 'data-profile-control': option.id }}>
    {option.type === 'boolean' && <SettingsSwitch label={label} isOn={typeof value === 'boolean' ? value : option.currentValue} onChange={pick} />}
    {option.type === 'select' && <SettingsSelect label={label} value={typeof value === 'string' ? value : option.currentValue} onPick={pick}
      options={option.options.map(item => ({ label: words?.values.get(item.value) ?? item.name, value: item.value }))} />}
  </SettingsRow>
}

function Editor({ panel, book, form, t, busy, save, cancel, cwd }: Props & {
  book: ProfileBook
  cwd: string | undefined
  form: Form
  busy: boolean
  save: (request: ProfileRequest) => void
  cancel: () => void
}) {
  const [fields, set] = useState(form.fields)
  const { provider, model, icon, color, modeId, thinkingOptionId } = fields
  const agents = useSyncExternalStore(listener => panel.agents.subscribe(listener), () => panel.agents.getSnapshot())
  const accounts = agents.flatMap(agent => agent.suppliers.flatMap((supplier) => {
    if (!supplier.providerId || agent.removed || agent.unlisted || agent.availability !== 'ready' || supplier.problem
      || supplier.status !== 'ready' || supplier.unlisted) return []
    const label = panel.providerName(agent, supplier)
    return [{ agent, supplier, label, value: supplier.providerId }]
  }))
  const account = accounts.find(item => item.value === provider)
  const models = account?.supplier.models ?? []
  const chosen = models.find(item => item.id === model)
  const agentId = account?.agent.id
  const supplierId = account?.supplier.id
  const [controls, show] = useState<readonly ConfigOption[]>([])
  const [problem, report] = useState<string>()
  useEffect(() => {
    let active = true
    report(undefined)
    show([])
    if (agentId && supplierId && model) {
      void panel.controls(agentId, supplierId, model, cwd).then((options) => {
        if (active) show(options)
      }, (error: unknown) => {
        if (active) report(error instanceof Error ? error.message : t('preset.invalid'))
      })
    }
    return () => { active = false }
  }, [agentId, supplierId, model, panel, cwd, t])
  const change = useCallback((next: ConfigChange) => {
    set(current => ({
      ...current, featureValues: [...(current.featureValues ?? []).filter(item => item.configId !== next.configId), next],
    }))
  }, [])
  const modes = account?.agent.modes ?? []
  const strengths = chosen?.strengths ?? []
  const invalid = !account || !chosen || !!modeId && !modes.some(item => item.id === modeId)
    || !!thinkingOptionId && !strengths.some(item => item.id === thinkingOptionId)
  const issue = panel.issue(book, provider, agents)
  const why = issue?.kind === 'missing' ? t('preset.missing') : t('preset.invalid')
  const unavailable = issue && 'reason' in issue ? issue.reason : why
  const titles = { create: t('preset.make'), edit: t('preset.edit'), copy: t('preset.copy') }
  const optional = { label: t('default'), value: '' }
  const labelOf = (entry: { label: string; id: string }) => ({ label: entry.label, value: entry.id })
  const pickIcon = useCallback((event: React.MouseEvent<HTMLButtonElement>) => {
    const selected = event.currentTarget.value
    set(current => ({ ...current, icon: selected }))
  }, [])
  const pickProvider = useCallback((value: string) => {
    set(current => ({ name: current.name, provider: value, ...(current.notes && { notes: current.notes }),
      ...(current.icon && { icon: current.icon }), ...(current.color && { color: current.color }) }))
  }, [])
  const pickModel = useCallback((value: string) => {
    set(({ thinkingOptionId: _, featureValues: _controls, ...rest }) => ({ ...rest, model: value }))
  }, [])
  const pickMode = useCallback((value: string) => { set(current => ({ ...current, modeId: value })) }, [])
  const pickStrength = useCallback((value: string) => { set(current => ({ ...current, thinkingOptionId: value })) }, [])
  const submit = useCallback(() => {
    if (form.kind === 'create') save({ kind: 'create', fields })
    else save({ kind: form.kind, fields, ref: form.ref })
  }, [save, form, fields])
  return <>
    <SettingsGroup title={titles[form.kind]} marks={{ 'data-profile-form': form.kind }}>
      <SettingsRow name={t('name')} columns="wide"><input className={css.profileName} aria-label={t('name')} value={fields.name} placeholder={t('name.example')}
        onChange={(event) => { set({ ...fields, name: event.target.value }) }} /></SettingsRow>
      <SettingsRow name={t('preset.icon')} columns="own"><div className={css.profileActions}>
        {icons.map(key => <SettingsButton key={key} aria-label={key} aria-pressed={icon === key} icon={iconNamed(`lucide/${key}`)}
          value={key} onClick={pickIcon} />)}
      </div></SettingsRow>
      <SettingsRow name={t('preset.color')} columns="own"><div className={css.profileActions}>
        {colors.map(key => <button type="button" key={key} aria-label={key} data-profile-color={key} aria-pressed={color === key}
          className={css.swatch} onClick={() => { set({ ...fields, color: key }) }} />)}
      </div></SettingsRow>
      <SettingsRow name={t('preset.provider')} columns="wide" note={provider && !account ? { tone: 'warn', text: unavailable } : undefined}>
        <SettingsSelect label={t('preset.provider')} value={provider} options={accounts} shownLabel={account?.label ?? t('preset.pickProvider')}
          onPick={pickProvider} />
      </SettingsRow>
      <SettingsRow name={t('preset.model')} columns="wide" note={account && model && invalid ? { tone: 'warn', text: t('preset.invalid') } : undefined}>
        <SettingsSelect label={t('preset.model')} value={model ?? ''} options={models.map(labelOf)} isDisabled={!account}
          shownLabel={chosen?.label ?? t('preset.pickModel')} onPick={pickModel} />
      </SettingsRow>
      <SettingsRow name={t('preset.mode')} columns="wide">
        <SettingsSelect label={t('preset.mode')} value={modeId ?? ''} isDisabled={!modes.length}
          options={[optional, ...modes.map(mode => ({ value: mode.id, label: panel.modeWords(mode).label }))]}
          onPick={pickMode} />
      </SettingsRow>
      <SettingsRow name={t('preset.strength')} columns="wide">
        <SettingsSelect label={t('preset.strength')} value={thinkingOptionId ?? ''} isDisabled={!strengths.length}
          options={[optional, ...strengths.map(labelOf)]} onPick={pickStrength} />
      </SettingsRow>
      {controls.map(option => <Control key={option.id} panel={panel} option={option} change={change}
        value={fields.featureValues?.find(item => item.configId === option.id)?.value} />)}
      {problem && <SettingsRow name={problem} />}
      <SettingsRow name={t('preset.notes')} columns="wide">
        <textarea className={css.profileNotes} aria-label={t('preset.notes')} value={fields.notes ?? ''} rows={2}
          onChange={(event) => { set({ ...fields, notes: event.target.value }) }} />
      </SettingsRow>
    </SettingsGroup>
    <footer className={css.profileActions}>
      <SettingsButton disabled={busy} onClick={cancel}>{t('cancel')}</SettingsButton>
      <SettingsButton isPrimary disabled={busy || invalid || !fields.name.trim()} onClick={submit}>{form.kind === 'copy' ? t('preset.saveCopy') : t('save')}</SettingsButton>
    </footer>
  </>
}

/** @param props The shared profile actions and localized copy.
 * @returns The configuration side of the presets page.
 */
export function Profiles({ panel, t }: Props) {
  const [intent] = useState(() => panel.take())
  const [book, setBook] = useState<ProfileBook>()
  const [form, edit] = useState<Form>()
  const [removing, remove] = useState<LaunchProfile>()
  const [busy, setBusy] = useState(false)
  const [error, fail] = useState<string>()
  const dragged = useRef<LaunchProfile | undefined>(undefined)
  useEffect(() => {
    let open = true
    void panel.access({ kind: 'list' }).then((result) => {
      if (!open) return
      setBook(result)
      if (intent) edit(start(intent, result))
    }, (reason: unknown) => { if (open) fail(reason instanceof Error ? reason.message : t('preset.invalid')) })
    return () => { open = false }
  }, [panel, intent, t])
  const run = useCallback((request: ProfileRequest) => {
    if (busy) return
    setBusy(true)
    remove(undefined)
    fail(undefined)
    void panel.access(request, intent?.cwd).then((result) => {
      edit(undefined)
      setBook(result)
    }, (reason: unknown) => { fail(reason instanceof Error ? reason.message : t('preset.invalid')) }).finally(() => { setBusy(false) })
  }, [busy, panel, t, intent])
  const agents = useSyncExternalStore(listener => panel.agents.subscribe(listener), () => panel.agents.getSnapshot())
  const rows = book ? panel.rows(book, agents) : []
  const retry = useCallback(() => { run({ kind: 'list' }) }, [run])
  const cancel = useCallback(() => { edit(undefined) }, [])
  const add = useCallback(() => { edit({ kind: 'create', fields: empty }) }, [])
  const dismiss = useCallback(() => { remove(undefined) }, [])
  const erase = useCallback(() => { if (removing) run({ kind: 'remove', ref: removing }) }, [run, removing])
  const action = useCallback((event: React.MouseEvent<HTMLButtonElement>) => {
    const ref = book?.profiles.find(item => item.id === event.currentTarget.value)
    if (!ref) return
    switch (event.currentTarget.name) {
      case 'edit': edit({ kind: 'edit', ref, fields: ref }); break
      case 'copy': edit({ kind: 'copy', ref, fields: { ...ref, name: `${ref.name} ${t('preset.suffix')}` } }); break
      case 'remove': remove(ref); break
    }
  }, [book, t])
  return <>
    {error && <SettingsFailure text={error} retryLabel={t('preset.retry')} onRetry={retry} />}
    {!book && !error && <SettingsSpinner />}
    {book && form && <Editor cwd={intent?.cwd} panel={panel} book={book} t={t} form={form} save={run} busy={busy} cancel={cancel} />}
    {book && !form && <>
      <div className={css.profileActions}><SettingsButton icon="lucide/plus" onClick={add}>{t('preset.add')}</SettingsButton></div>
      <SettingsGroup title={t('preset.profiles')} about={t('preset.help')} marks={{ 'data-profile-list': '' }}>
        {!rows.length && <SettingsRow name={t('preset.empty')} />}
        {rows.map(({ profile, choice, description, issue }, i) => {
          const move = (ref: LaunchProfile | undefined, target: LaunchProfile | undefined) => {
            if (ref && target && ref !== target) run({ kind: 'move', ref, target })
          }
          const picture = <div className={css.profileActions} data-profile-color={profile.color}
            onDragOver={(event) => { event.preventDefault() }}
            onDrop={() => { move(dragged.current, profile) }}>
            <button type="button" draggable aria-label={t('preset.order')} title={t('preset.order')}
              onDragStart={() => { dragged.current = profile }} onDragEnd={() => { dragged.current = undefined }} onKeyDown={(event) => {
                if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
                event.preventDefault()
                move(profile, rows[i + (event.key === 'ArrowUp' ? -1 : 1)]?.profile)
              }}><Icon name="lucide/grip-vertical" size={16} /></button>
            <Icon name={iconNamed(`lucide/${profile.icon ?? 'bot'}`)} size={20} />
          </div>
          const why = issue?.kind === 'missing' ? t('preset.missing') : t('preset.invalid')
          const message = issue && 'reason' in issue ? issue.reason : why
          return <SettingsRow key={profile.id} picture={picture} name={profile.name} description={description} columns="wide"
            note={choice ? undefined : { tone: 'warn', text: message }} marks={{ 'data-profile-row': profile.id }}>
            <div className={css.profileActions}>
              <SettingsTextButton disabled={busy} name="edit" value={profile.id} onClick={action}>{t('edit')}</SettingsTextButton>
              <SettingsTextButton disabled={busy} name="copy" value={profile.id} onClick={action}>{t('copy')}</SettingsTextButton>
              <SettingsTextButton disabled={busy} name="remove" value={profile.id} onClick={action}>{t('preset.delete')}</SettingsTextButton>
            </div>
          </SettingsRow>
        })}
      </SettingsGroup>
    </>}
    {removing && <SettingsQuestion isDanger title={t('preset.confirm', { name: removing.name })} cancelLabel={t('cancel')} confirmLabel={t('preset.delete')}
      onCancel={dismiss} onConfirm={erase}><p>{t('preset.deleted')}</p></SettingsQuestion>}
  </>
}
