/** Writing an MCP server by hand: its name, how it is reached and the values it is given. */
import { useState, type SyntheticEvent } from 'react'
import type { McpServerEntry } from '@openatelier/agent-contracts/extensions'
import { SettingsButton, SettingsDialog, SettingsTextButton } from '@openatelier/settings/client/parts'
import { Icon } from '@openatelier/ui-brand/client/icons'
import { ADDRESS_EXAMPLE, Field, FieldFrame, useHandler } from './fields.tsx'
import type { PartProps } from './part-props.ts'
import { colorStyle, ThingIcon } from './ThingIcon.tsx'
import type { Thing } from './things.ts'
import css from './AgentMarket.module.css'

type Transport = McpServerEntry['transport']['type']
const TRANSPORTS: readonly Transport[] = ['http', 'sse', 'stdio']
/** A command most servers are run with. */
const COMMAND_EXAMPLE = 'npx'
const NAME = /^[\w-]{1,64}$/u
/** Names agents or the application itself use. */
const TAKEN_NAME = /^(?:paseo|openatelier)$|^plugin_/u

interface Variable {
  readonly key: number
  readonly name: string
  readonly value: string
  readonly isSecret: boolean
  /** It is stored already, and stays when nothing is written. */
  readonly isKept: boolean
}

type Problem = 'noName' | 'badName' | 'ownName' | 'taken' | 'noCommand' | 'badAddress' | 'badVariable' | 'refused'

/** What is written so far. */
interface Draft {
  readonly name: string
  readonly type: Transport
  readonly command: string
  readonly args: string
  readonly url: string
  readonly variables: readonly Variable[]
}

function draftOf(server: McpServerEntry | undefined): Draft {
  const transport = server?.transport
  const isCommand = transport?.type === 'stdio'
  const given = (transport?.variables ?? []).map((variable, key): Variable => ({
    key, name: variable.name, value: variable.secret ? '' : variable.value, isSecret: variable.secret, isKept: variable.secret,
  }))
  const asked = (server?.needs ?? []).filter(({ name }) => !given.some(variable => variable.name === name))
  return {
    name: server?.name ?? '', type: transport?.type ?? 'http', command: isCommand ? transport.command : '', args: isCommand ? transport.args.join('\n') : '',
    url: transport === undefined || isCommand ? '' : transport.url,
    variables: [...given, ...asked.map(({ name, isSecret }, index): Variable => ({ key: given.length + index, name, value: '', isSecret, isKept: false }))],
  }
}

function problemOf({ name, type, command, url, variables }: Draft): Problem | undefined {
  if (name.trim() === '') return 'noName'
  if (!NAME.test(name.trim())) return 'badName'
  if (TAKEN_NAME.test(name.trim())) return 'ownName'
  if (type === 'stdio' && command.trim() === '') return 'noCommand'
  if (type !== 'stdio' && !(/^https?:\/\/./u.test(url.trim()) && URL.canParse(url.trim()))) return 'badAddress'
  const names = variables.filter(variable => variable.name.trim() !== '').map(variable => variable.name.trim())
  const isNameless = variables.some(variable => variable.name.trim() === '' && variable.value !== '')
  return isNameless || new Set(names).size !== names.length ? 'badVariable' : undefined
}

function transportOf({ type, command, args, url, variables }: Draft) {
  // One that was only suggested and got no value is left out.
  const given = variables.filter(({ name, value, isKept }) => name.trim() !== '' && (value !== '' || isKept)).map(({ name, value, isSecret, isKept }) => ({
    name: name.trim(), secret: isSecret, ...value === '' && isKept ? {} : { value },
  }))
  if (type !== 'stdio') return { type, url: url.trim(), variables: given }
  return { type, command: command.trim(), args: args.split('\n').map(line => line.trim()).filter(line => line !== ''), variables: given }
}

function Variables({ variables, isCommand, onChange, t }: {
  readonly variables: readonly Variable[]
  readonly isCommand: boolean
  readonly onChange: (variables: readonly Variable[]) => void
  readonly t: PartProps['t']
}) {
  const change = (key: number, more: Partial<Variable>): void => {
    onChange(variables.map(variable => (variable.key === key ? { ...variable, ...more } : variable)))
  }
  const add = useHandler((): void => {
    const key = Math.max(-1, ...variables.map(variable => variable.key)) + 1
    onChange([...variables, { key, name: '', value: '', isSecret: true, isKept: false }])
  })
  return <>
    {variables.map(({ key, name, value, isSecret, isKept }) => <div key={key} className={css.variable} data-oa-market-variable="">
      <input type="text" data-code="" aria-label={t('variable.name')} placeholder={t('variable.name')} value={name} spellCheck={false} autoComplete="off"
        onChange={(event) => { change(key, { name: event.target.value, isKept: false }) }} />
      <input type={isSecret ? 'password' : 'text'} data-code="" aria-label={t('variable.value')} value={value} spellCheck={false} autoComplete="off"
        placeholder={t(isKept ? 'variable.kept' : 'variable.value')} onChange={(event) => { change(key, { value: event.target.value }) }} />
      <label title={t('variable.secret.about')}><input type="checkbox" checked={isSecret} disabled={isKept}
        onChange={(event) => { change(key, { isSecret: event.target.checked }) }} />{t('variable.secret')}</label>
      <button type="button" aria-label={t('variable.remove')} title={t('variable.remove')}
        onClick={() => { onChange(variables.filter(variable => variable.key !== key)) }}><Icon name="lucide/x" size={14} /></button>
    </div>)}
    <div><SettingsTextButton onClick={add}>{`+ ${t(isCommand ? 'variable.add' : 'variable.addHeader')}`}</SettingsTextButton></div>
  </>
}

/**
 * Draw the form.
 * @param props - the server to change, or `new`, and the page's parts.
 * @returns the box over the settings.
 */
export function ServerForm({ writing, model, t }: Pick<PartProps, 'model' | 't'> & { readonly writing: McpServerEntry | 'new' }) {
  const server = writing === 'new' ? undefined : writing
  const [draft, setDraft] = useState(() => draftOf(server))
  const [problem, setProblem] = useState<Problem>()
  const [isSaving, setSaving] = useState(false)
  const change = (more: Partial<Draft>): void => {
    setDraft(before => ({ ...before, ...more }))
    setProblem(undefined)
  }
  const save = async (): Promise<void> => {
    const wrong = problemOf(draft)
    setProblem(wrong)
    if (wrong !== undefined || isSaving) return
    setSaving(true)
    const written = { name: draft.name.trim(), transport: transportOf(draft) }
    const refused = await model.save(server === undefined ? written : { ...written, id: server.id })
    setSaving(false)
    setProblem(refused)
  }
  const submit = useHandler((event: SyntheticEvent): void => {
    event.preventDefault()
    void save()
  })
  const writeName = useHandler((name: string): void => { change({ name }) })
  const writeCommand = useHandler((command: string): void => { change({ command }) })
  const writeAddress = useHandler((url: string): void => { change({ url }) })
  const writeVariables = useHandler((variables: readonly Variable[]): void => { change({ variables }) })
  const errorAt = (...problems: readonly Problem[]): string | undefined => (problem !== undefined && problems.includes(problem) ? t(`server.${problem}`) : undefined)
  const isCommand = draft.type === 'stdio'
  const title = t(server === undefined ? 'server.new' : 'server.edit')
  const looks: Thing = { key: '', kind: 'mcp', title, description: '', version: '', hasIcon: false }
  return <SettingsDialog label={title} className={`${css.box} ${css.narrow}`} style={colorStyle(looks)} closeLabel={t('close')} onClose={model.close}>
    <header className={css.head}><ThingIcon thing={looks} pictureOf={model.picture} /><div><h3>{title}</h3></div></header>
    <form className={css.form} onSubmit={submit} data-oa-market-server-form="">
      <Field label={t('server.name')} placeholder={t('server.name.example')} value={draft.name} data-modal-autofocus="" error={errorAt('noName', 'badName', 'ownName', 'taken')}
        onWrite={writeName} />
      <FieldFrame label={t('server.transport')}>
        <div className={css.segments} role="radiogroup" aria-label={t('server.transport')}>
          {TRANSPORTS.map(type => <button key={type} type="button" role="radio" aria-checked={type === draft.type} onClick={() => { change({ type }) }}>
            {t(`transport.${type}`)}</button>)}
        </div>
      </FieldFrame>
      {isCommand && <Field label={t('server.command')} placeholder={COMMAND_EXAMPLE} isCode value={draft.command} error={errorAt('noCommand')} onWrite={writeCommand} />}
      {isCommand && <FieldFrame label={t('server.arguments')} note={t('server.arguments.about')}>
        <textarea rows={3} data-code="" aria-label={t('server.arguments')} spellCheck={false} value={draft.args}
          onChange={(event) => { change({ args: event.target.value }) }} />
      </FieldFrame>}
      {!isCommand && <Field label={t('server.address')} placeholder={ADDRESS_EXAMPLE} isCode value={draft.url} error={errorAt('badAddress')} onWrite={writeAddress} />}
      <FieldFrame label={t(isCommand ? 'server.environment' : 'server.headers')} note={t('optional')} error={errorAt('badVariable', 'refused')}>
        <Variables variables={draft.variables} isCommand={isCommand} onChange={writeVariables} t={t} />
      </FieldFrame>
      <button type="submit" hidden />
    </form>
    <footer className={css.foot}>
      <SettingsButton onClick={model.close}>{t('cancel')}</SettingsButton>
      <SettingsButton isPrimary disabled={isSaving} onClick={submit}>{t(server === undefined ? 'add' : 'save')}</SettingsButton>
    </footer>
  </SettingsDialog>
}
