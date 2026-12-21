/** Agent plugins: what was added, and what a package would bring and run before it is. */
import { useCallback, useState, type ChangeEvent } from 'react'
import { Button, Input, SettingsGroup, Switch, Tag } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PluginContents, PluginEntry, PluginPart, PluginPreview, PluginReach, PluginRun } from '@openatelier/agent-contracts/extensions'
import type { AgentEntry } from '@openatelier/agent-contracts/public'
import { ConfirmRemoval, Failure, useAction, useDialog } from './action.tsx'
import css from './Extensions.module.css'
import type { Words } from './ExtensionsSection.tsx'
import type { ExtensionActions } from './store.ts'

interface PluginsProps {
  readonly plugins: readonly PluginEntry[]
  readonly agents: readonly AgentEntry[]
  readonly actions: ExtensionActions
  readonly pickDirectory: (() => Promise<string | null>) | undefined
  readonly t: Words
}

/**
 * Draw the plugins and the way to add one.
 * @param props - the plugins, the agents that take them and what can be done.
 * @returns the group.
 */
export function Plugins({ plugins, agents, actions, pickDirectory, t }: PluginsProps) {
  const [path, setPath] = useState('')
  const [preview, setPreview] = useState<PluginPreview>()
  const { run, isBusy, failure } = useAction()
  const inspect = useCallback((directory: string) => {
    run(async () => { setPreview(await actions.inspect(directory)) })
  }, [run, actions])
  const edit = useCallback((event: ChangeEvent<HTMLInputElement>) => { setPath(event.target.value) }, [])
  const pick = useCallback(() => {
    run(async () => {
      const directory = await pickDirectory?.() ?? null
      if (directory === null) return
      setPath(directory)
      setPreview(await actions.inspect(directory))
    })
  }, [run, actions, pickDirectory])
  const forget = useCallback(() => { setPreview(undefined) }, [])
  const add = useCallback(async (added: PluginPreview) => {
    await actions.add(added)
    setPreview(undefined)
    setPath('')
  }, [actions])
  return <SettingsGroup title={t('plugins.title')} cardClassName={css.group}>
    <p className={css.intro}>{t('plugins.intro')}</p>
    <form className={css.line} onSubmit={(event) => { event.preventDefault(); inspect(path.trim()) }}>
      <Input className={css.grow as string} value={path} placeholder={t('plugins.path')} aria-label={t('plugins.path')} onChange={edit} />
      {pickDirectory !== undefined && <Button size="sm" variant="outline" disabled={isBusy} onClick={pick}>{t('plugins.pick')}</Button>}
      <Button size="sm" variant="primary" type="submit" disabled={isBusy || path.trim() === ''}>{t('plugins.look')}</Button>
    </form>
    <Failure text={failure} />
    {preview !== undefined && <Preview preview={preview} agents={agents} t={t} onCancel={forget} onAdd={add} />}
    {plugins.length === 0 ? <p className={css.empty}>{t('plugins.none')}</p> : <ul className={css.list}>
      {plugins.map(plugin => <PluginRow key={plugin.id} plugin={plugin} agents={agents} actions={actions} t={t} inspect={inspect} />)}
    </ul>}
  </SettingsGroup>
}

function Preview({ preview, agents, onAdd, onCancel, t }: {
  preview: PluginPreview
  agents: readonly AgentEntry[]
  onAdd: (preview: PluginPreview) => Promise<void>
  onCancel: () => void
  t: Words
}) {
  const { run, isBusy, failure } = useAction()
  const add = useCallback(() => { run(() => onAdd(preview)) }, [run, onAdd, preview])
  return <div className={css.preview} data-oa-plugin-preview="">
    <div className={css.name}>{preview.name}{preview.version !== undefined && <span className={css.faint}>{preview.version}</span>}</div>
    {preview.description !== '' && <p className={css.intro}>{preview.description}</p>}
    <Contents plugin={preview} agents={agents} t={t} />
    <Failure text={failure} />
    <div className={css.actions}>
      <Button size="sm" variant="outline" disabled={isBusy} onClick={onCancel}>{t('cancel')}</Button>
      <Button size="sm" variant="primary" disabled={isBusy} onClick={add}>{t('plugins.add')}</Button>
    </div>
  </div>
}

function PluginRow({ plugin, agents, actions, inspect, t }: {
  plugin: PluginEntry
  agents: readonly AgentEntry[]
  actions: ExtensionActions
  inspect: (path: string) => void
  t: Words
}) {
  const removal = useDialog()
  const { run, isBusy, failure } = useAction()
  const { id, name, version, description, status, enabled, path } = plugin
  const review = useCallback(() => { inspect(path) }, [inspect, path])
  const enable = useCallback((next: boolean) => { run(() => actions.setPluginEnabled(id, next)) }, [run, actions, id])
  const remove = useCallback(() => { run(() => actions.removePlugin(id)) }, [run, actions, id])
  return <li className={css.row} data-oa-plugin={name}>
    <div className={css.line}>
      <div className={css.grow}>
        <div className={css.name}>
          {name}{version !== undefined && <span className={css.faint}>{version}</span>}
          {plugin.hasUpdate === true && <Tag tone="neutral">{t('plugins.hasUpdate')}</Tag>}
          {status !== 'ready' && <Tag tone="warning">{t(`plugins.status.${status}`)}</Tag>}
        </div>
        {description !== '' && <p className={css.intro}>{description}</p>}
      </div>
      {(plugin.hasUpdate === true || status === 'missing') && <Button size="sm" variant="outline" onClick={review}>{t(status === 'missing' ? 'plugins.look' : 'plugins.review')}</Button>}
      <Switch checked={enabled} disabled={isBusy} label={t('enable', { name })} onChange={enable} />
    </div>
    {!enabled && <p className={css.empty}>{t('off')}</p>}
    <Failure text={plugin.problem} />
    <Failure text={failure} />
    <details className={css.details}>
      <summary>{t('details')}</summary>
      <code className={css.path}>{path}</code>
      <Contents plugin={plugin} agents={agents} t={t} />
      <div className={css.actions}>
        <Button size="sm" variant="outline" disabled={isBusy} onClick={removal.open}>{t('remove')}</Button>
      </div>
    </details>
    <ConfirmRemoval dialog={removal} title={t('plugins.removeTitle', { name })} detail={t('plugins.removeDetail')}
      words={{ cancel: t('cancel'), remove: t('remove') }} remove={remove} />
  </li>
}

/** Every part a package has, with the names in it. */
function partsOf({ skills, commands, agents, hooks, mcpServers, other }: PluginContents): { part: PluginPart; names: readonly string[] }[] {
  const named = (items: readonly { readonly name: string }[]) => items.map(item => item.name)
  const parts: { part: PluginPart; names: readonly string[] }[] = [
    { part: 'skills', names: named(skills) }, { part: 'commands', names: named(commands) }, { part: 'agents', names: named(agents) },
    { part: 'hooks', names: hooks.map(({ event, matcher }) => matcher === undefined ? event : `${event} (${matcher})`) },
    { part: 'mcp-servers', names: named(mcpServers) },
  ]
  return [...parts.filter(({ names }) => names.length > 0), ...other.map(part => ({ part, names: [] }))]
}

/** What a package brings, what of it each agent leaves out, and what runs on its own. */
function Contents({ plugin, agents, t }: {
  plugin: Pick<PluginEntry, 'contents' | 'reach' | 'runs' | 'allows'>
  agents: readonly AgentEntry[]
  t: Words
}) {
  const parts = partsOf(plugin.contents)
  return <>
    <dl className={css.facts}>
      {parts.map(({ part, names }) => <div key={part}><dt>{t(`part.${part}`)}</dt><dd>{names.join(', ')}</dd></div>)}
      {parts.length === 0 && <div><dt>{t('plugins.empty')}</dt></div>}
    </dl>
    {agents.flatMap(({ id, label }) => {
      const reach = plugin.reach.find(({ agentId }) => agentId === id)
      return reach === undefined ? [] : [<Reach key={id} reach={reach} name={label} t={t} />]
    })}
    {plugin.runs.length > 0 && <div className={css.runs} data-oa-plugin-runs="">
      <strong>{t('plugins.runs')}</strong>
      <ul>{plugin.runs.map(run => <RunRow key={`${run.kind} ${run.name} ${run.command}`} run={run} t={t} />)}</ul>
    </div>}
    {plugin.allows !== undefined && plugin.allows.length > 0 && <div className={css.runs} data-oa-plugin-allows="">
      <strong>{t('plugins.allows')}</strong>
      <ul>{plugin.allows.map(({ name, tools }) => <li key={`${name} ${tools}`}><span>{name}</span><code>{tools}</code></li>)}</ul>
    </div>}
    <p className={css.intro}>{t('plugins.environment')}</p>
  </>
}

/** One thing that runs, what it is given by name, and what of the agent's environment it is handed. */
function RunRow({ run: { kind, name, command, variables = [], takes = [] }, t }: { run: PluginRun; t: Words }) {
  const namesOf = (isSecret: boolean): string => takes.filter(taken => taken.isSecret === isSecret).map(taken => taken.name).join(', ')
  const secrets = namesOf(true)
  const others = namesOf(false)
  return <li>
    <span>{t(`run.${kind}`)} · {name}</span><code>{command}</code>
    {variables.map(variable => <code key={variable.name}>{variable.name}={variable.value}</code>)}
    {others !== '' && <span>{t('plugins.takes', { names: others })}</span>}
    {secrets !== '' && <strong className={css.secret}>{t('plugins.takesSecret', { names: secrets, command })}</strong>}
  </li>
}

function Reach({ reach: { parts }, name, t }: {
  reach: PluginReach
  name: string
  t: Words
}) {
  const isUsable = parts.some(({ support }) => support !== 'unsupported')
  const limits = parts.flatMap(({ part, support, reason, events = [] }) => {
    const said = (key: 'reach.unsupported' | 'reach.converted', what: string, why = '') => `${t(key, { what })}${why === '' ? '' : ` — ${why}`}`
    if (support === 'unsupported') return [said('reach.unsupported', t(`part.${part}`), reason)]
    const missing = events.filter(event => event.support !== 'native')
      .map(event => said(event.support === 'converted' ? 'reach.converted' : 'reach.unsupported', event.event, event.reason))
    return support === 'converted' ? [said('reach.converted', t(`part.${part}`), reason), ...missing] : missing
  })
  return <div className={css.reach}>
    <span className={css.reachName}>{name}</span>
    {limits.length === 0 && <span>{t('reach.all')}</span>}
    {!isUsable && <span>{t('reach.none')}</span>}
    {isUsable && limits.length > 0 && <ul>{limits.map(limit => <li key={limit}>{limit}</li>)}</ul>}
  </div>
}
