/** MCP servers every new conversation gets besides the agent's own. */
import { useCallback, useState, type ChangeEvent } from 'react'
import { Button, Checkbox, Input, SettingsGroup, Switch } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { McpServerEntry, McpServerInput } from '@openatelier/agent-contracts/extensions'
import { ConfirmRemoval, Failure, useAction, useDialog } from './action.tsx'
import css from './Extensions.module.css'
import type { Words } from './ExtensionsSection.tsx'
import type { ExtensionActions } from './store.ts'

type Kind = McpServerInput['transport']['type']
const kinds: readonly Kind[] = ['stdio', 'http', 'sse']

/** A server as the form holds it: every field, whichever its kind uses. */
interface Draft {
  readonly id?: McpServerInput['id']
  readonly name: string
  readonly enabled: boolean
  readonly type: Kind
  readonly command: string
  /** One argument per line, so one with spaces needs no quotes. */
  readonly args: string
  readonly url: string
  readonly variables: readonly Variable[]
}

interface Variable { readonly name: string; readonly value: string; readonly secret: boolean; readonly isSaved: boolean }

const blank: Draft = { name: '', enabled: true, type: 'stdio', command: '', args: '', url: '', variables: [] }

function draftOf({ id, name, enabled, transport }: McpServerEntry): Draft {
  const variables = transport.variables.map(variable => ({
    name: variable.name, secret: variable.secret, value: variable.secret ? '' : variable.value, isSaved: variable.secret,
  }))
  const reached = transport.type === 'stdio' ? { command: transport.command, args: transport.args.join('\n') } : { url: transport.url }
  return { ...blank, id, name, enabled, type: transport.type, variables, ...reached }
}

/**
 * Read the form as what the Host stores.
 * @param draft - the form.
 * @returns the server; a secret left empty keeps the one saved.
 */
export function inputOf({ id, name, enabled, type, command, args, url, variables }: Draft): McpServerInput {
  const named = variables.filter(variable => variable.name.trim() !== '').map(variable => ({
    name: variable.name.trim(), secret: variable.secret,
    ...variable.secret && variable.isSaved && variable.value === '' ? {} : { value: variable.value },
  }))
  return {
    ...id === undefined ? {} : { id }, name: name.trim(), enabled,
    transport: type === 'stdio'
      ? { type, command: command.trim(), args: args.split('\n').filter(line => line !== ''), variables: named }
      : { type, url: url.trim(), variables: named },
  }
}

/**
 * Draw the servers and the form for one.
 * @param props - the servers and what can be done.
 * @returns the group.
 */
export function McpServers({ servers, actions, t }: {
  servers: readonly McpServerEntry[]
  actions: ExtensionActions
  t: Words
}) {
  const [draft, setDraft] = useState<Draft>()
  const begin = useCallback(() => { setDraft(blank) }, [])
  const edit = useCallback((server: McpServerEntry) => { setDraft(draftOf(server)) }, [])
  const close = useCallback(() => { setDraft(undefined) }, [])
  return <SettingsGroup title={t('mcp.title')} cardClassName={css.group}>
    <p className={css.intro}>{t('mcp.intro')}</p>
    {servers.length === 0 && draft === undefined && <p className={css.empty}>{t('mcp.none')}</p>}
    <ul className={css.list}>
      {servers.map(server => <ServerRow key={server.id} server={server} actions={actions} t={t} onEdit={edit} />)}
    </ul>
    {draft === undefined
      ? <div className={css.actions}><Button size="sm" variant="outline" onClick={begin}>{t('mcp.add')}</Button></div>
      : <ServerForm key={draft.id ?? ''} first={draft} actions={actions} t={t} onClose={close} />}
  </SettingsGroup>
}

function ServerRow({ server, actions, onEdit, t }: {
  server: McpServerEntry
  actions: ExtensionActions
  onEdit: (server: McpServerEntry) => void
  t: Words
}) {
  const removal = useDialog()
  const { run, isBusy, failure } = useAction()
  const { id, name, transport, enabled } = server
  const edit = useCallback(() => { onEdit(server) }, [onEdit, server])
  const enable = useCallback((next: boolean) => {
    run(() => actions.saveServer({ ...inputOf(draftOf(server)), enabled: next }))
  }, [run, actions, server])
  const remove = useCallback(() => { run(() => actions.removeServer(id)) }, [run, actions, id])
  return <li className={css.row} data-oa-mcp-server={name}>
    <div className={css.line}>
      <div className={css.grow}>
        <div className={css.name}>{name}</div>
        <code className={css.path}>{transport.type === 'stdio' ? [transport.command, ...transport.args].join(' ') : transport.url}</code>
      </div>
      <Button size="sm" onClick={edit}>{t('edit')}</Button>
      <Button size="sm" disabled={isBusy} onClick={removal.open}>{t('remove')}</Button>
      <Switch checked={enabled} disabled={isBusy} label={t('enable', { name })} onChange={enable} />
    </div>
    {!enabled && <p className={css.empty}>{t('off')}</p>}
    <Failure text={failure} />
    <ConfirmRemoval dialog={removal} title={t('mcp.removeTitle', { name })} words={{ cancel: t('cancel'), remove: t('remove') }} remove={remove} />
  </li>
}

type Change = (change: (draft: Draft) => Draft) => void

function ServerForm({ first, actions, onClose, t }: {
  first: Draft
  actions: ExtensionActions
  onClose: () => void
  t: Words
}) {
  const [draft, setDraft] = useState(first)
  const { run, isBusy, failure } = useAction()
  const addVariable = useCallback(() => {
    setDraft(({ variables, ...rest }) => ({ ...rest, variables: [...variables, { name: '', value: '', secret: true, isSaved: false }] }))
  }, [])
  const isCommand = draft.type === 'stdio'
  const isComplete = draft.name.trim() !== '' && (isCommand ? draft.command : draft.url).trim() !== ''
  const save = (): void => {
    run(async () => {
      await actions.saveServer(inputOf(draft))
      onClose()
    })
  }
  return <form className={css.preview} data-oa-mcp-form="" onSubmit={(event) => { event.preventDefault(); save() }}>
    <div className={css.line}>
      <Field field="name" value={draft.name} label={t('mcp.name')} change={setDraft} />
      <select className={css.select} value={draft.type} aria-label={t('mcp.type')}
        onChange={(event) => { const type = event.target.value as Kind; setDraft(current => ({ ...current, type })) }}>
        {kinds.map(kind => <option key={kind} value={kind}>{t(`mcp.type.${kind}`)}</option>)}
      </select>
    </div>
    {isCommand
      ? <>
        <Field field="command" value={draft.command} label={t('mcp.command')} change={setDraft} />
        <textarea className={css.area} rows={2} value={draft.args} placeholder={t('mcp.args')} aria-label={t('mcp.args')}
          onChange={(event) => { const args = event.target.value; setDraft(current => ({ ...current, args })) }} />
      </>
      : <Field field="url" value={draft.url} label={t('mcp.url')} change={setDraft} />}
    <div className={css.faint}>{t(isCommand ? 'mcp.environment' : 'mcp.headers')}</div>
    {draft.variables.map((variable, index) => <VariableRow key={index} variable={variable} index={index} change={setDraft} t={t} />)}
    <Failure text={failure} />
    <div className={css.actions}>
      <Button size="sm" className={css.first} onClick={addVariable}>{t('mcp.addVariable')}</Button>
      <Button size="sm" variant="outline" disabled={isBusy} onClick={onClose}>{t('cancel')}</Button>
      <Button size="sm" variant="primary" type="submit" disabled={isBusy || !isComplete}>{t('save')}</Button>
    </div>
  </form>
}

function Field({ field, value, label, change }: {
  field: 'name' | 'command' | 'url'
  value: string
  label: string
  change: Change
}) {
  const edit = useCallback((event: ChangeEvent<HTMLInputElement>) => {
    const text = event.target.value
    change(draft => ({ ...draft, [field]: text }))
  }, [change, field])
  return <Input className={css.grow as string} value={value} placeholder={label} aria-label={label} onChange={edit} />
}

function VariableRow({ variable, index, change, t }: {
  variable: Variable
  index: number
  change: Change
  t: Words
}) {
  const set = useCallback((changes: Partial<Variable>) => {
    change(({ variables, ...rest }) => (
      { ...rest, variables: variables.map((known, at) => at === index ? { ...known, ...changes } : known) }
    ))
  }, [change, index])
  const setName = useCallback((event: ChangeEvent<HTMLInputElement>) => { set({ name: event.target.value }) }, [set])
  const setValue = useCallback((event: ChangeEvent<HTMLInputElement>) => { set({ value: event.target.value }) }, [set])
  const setSecret = useCallback((secret: boolean) => { set({ secret }) }, [set])
  const remove = useCallback(() => {
    change(({ variables, ...rest }) => ({ ...rest, variables: variables.filter((_, at) => at !== index) }))
  }, [change, index])
  return <div className={css.line} data-oa-mcp-variable="">
    <Input className={css.grow as string} value={variable.name} placeholder={t('mcp.variable')} aria-label={t('mcp.variable')} onChange={setName} />
    <Input className={css.grow as string} value={variable.value} type={variable.secret ? 'password' : 'text'} autoComplete="off"
      placeholder={t(variable.isSaved ? 'mcp.saved' : 'mcp.value')} aria-label={t('mcp.value')} onChange={setValue} />
    <Checkbox checked={variable.secret} label={t('mcp.secret')} onChange={setSecret} />
    <Button size="sm" onClick={remove}>{t('remove')}</Button>
  </div>
}
