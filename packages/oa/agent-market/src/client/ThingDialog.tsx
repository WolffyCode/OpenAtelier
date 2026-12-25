/** A thing opened over the page: what it is and runs, which agents can use it, where it is from, and what can be done. */
import { useCallback, useState, type ReactNode, type SyntheticEvent } from 'react'
import type { McpNeed, PluginAllowance, PluginContents, PluginRun } from '@openatelier/agent-contracts/extensions'
import { SettingsButton, SettingsDialog, SettingsItemButton, SettingsLink, SettingsTextButton } from '@openatelier/settings/client/parts'
import { CliMark } from '@openatelier/ui-brand/client/icons'
import { jobWords, namesOf, stateOf } from './condition.ts'
import { useHandler } from './fields.tsx'
import type { OpenedDirectory, RefusedDirectory } from './market-model.ts'
import type { PartProps } from './part-props.ts'
import { reachOf, type Reach, type ReadReach } from './reach.ts'
import { isOutOfReach, JobButton, whereFrom } from './ThingCard.tsx'
import { colorStyle, ThingIcon } from './ThingIcon.tsx'
import { isBusy, jobOf, type Thing } from './things.ts'
import css from './AgentMarket.module.css'

/** So many names of a part are written out. */
const NAMED = 5
const CLI_MARK = 18

type Words = PartProps['t']

/** Something to know before anything else. */
function Note({ tone, title, text, code }: {
  readonly tone: 'bad' | 'warn'
  readonly title: string
  readonly text?: string | undefined
  readonly code?: string | undefined
}) {
  return <div className={css.note} data-tone={tone} role={tone === 'bad' ? 'alert' : undefined}>
    <b>{title}</b>{text !== undefined && <p>{text}</p>}{code !== undefined && <code>{code}</code>}
  </div>
}

function partLines({ skills, commands, agents, hooks, mcpServers, other }: PluginContents, t: Words): string[] {
  const named = [
    ['skills', skills.map(({ name }) => name)], ['commands', commands.map(({ name }) => `/${name}`)], ['agents', agents.map(({ name }) => name)],
    ['hooks', [...new Set(hooks.map(({ event }) => event))]], ['mcp-servers', mcpServers.map(({ name }) => name)],
  ] as const
  const lines = named.filter(([, names]) => names.length > 0).map(([part, names]) => (
    t('inside.part', { part: t(`part.${part}`), count: names.length, names: names.slice(0, NAMED).join(t('separator')) + (names.length > NAMED ? '…' : '') })
  ))
  return [...lines, ...other.map(part => t(`part.${part}`))]
}

/** What is run or reached as one line, with what it is run for. */
function runLine({ kind, name, command }: PluginRun): string {
  return kind === 'hook' ? `${name}: ${command}` : command
}

const isAddress = (run: PluginRun): boolean => /^https?:\/\//u.test(run.command)

/** What a thing runs, reaches and allows once an agent uses it. */
function Effects({ runs, allows, lines, isNew = false, t }: {
  readonly runs: readonly PluginRun[]
  readonly allows: readonly PluginAllowance[]
  readonly lines: readonly string[]
  readonly isNew?: boolean
  readonly t: Words
}) {
  const heading = (): string => {
    if (isNew) return t('runs.new')
    return t(runs.length > 0 && runs.every(isAddress) ? 'runs.reaches' : 'runs')
  }
  const handed = runs.flatMap(run => (run.takes ?? []).filter(({ isSecret }) => isSecret).map(({ name }) => t('runs.handed', { name, to: run.name })))
  return <section className={css.block}>
    <h4>{heading()}</h4>
    {runs.length === 0 && <p>{t('runs.none')}</p>}
    {runs.map((run, index) => <code key={index}>{runLine(run)}{run.variables?.map(({ name, value }) => `\n${name}=${value}`)}</code>)}
    {[...new Set(handed)].map(line => <p key={line} data-tone="warn">{line}</p>)}
    {allows.map(({ name, tools }) => <p key={name} data-tone="warn">{t('runs.allows', { name, tools })}</p>)}
    {lines.length > 0 && <><h4 data-second="">{t('inside')}</h4>{lines.map(line => <p key={line} data-plain="">{line}</p>)}</>}
  </section>
}

function reachWords(reach: Reach, t: Words): string {
  const partsOf = (parts: readonly Parameters<typeof partName>[0][]): string => parts.map(partName).join(t('separator'))
  const partName = (part: 'skills' | 'commands' | 'agents' | 'hooks' | 'mcp-servers' | 'lsp-servers' | 'output-styles' | 'programs'): string => t(`part.${part}`)
  switch (reach.kind) {
    case 'whole': return t('reach.whole')
    case 'any-part': return t('reach.anyPart')
    case 'if-any': return t('reach.ifAny', { parts: partsOf(reach.takes) })
    case 'without': return t('reach.without', { parts: partsOf(reach.lost) })
    case 'nothing': return t('reach.nothing', { parts: partsOf(reach.lost) })
    case 'other-transport': return t('reach.otherTransport')
    case 'not-connected': return t('reach.notConnected')
  }
}

/** Which agents can use it. */
function Reached({ thing, read, view, t }: Pick<PartProps, 'view' | 't'> & { readonly thing: Thing; readonly read?: ReadReach }) {
  return <section className={css.block} data-reach="">
    <small>{t('reach')}</small>
    {view.agents.map((agent) => {
      const reach = reachOf(agent, thing, read ?? thing.added?.reach)
      return <div key={agent.id} data-unusable={reach.kind === 'nothing' || reach.kind === 'not-connected' || reach.kind === 'other-transport' ? '' : undefined}>
        <CliMark cliId={agent.icon} size={CLI_MARK} /><b>{agent.label}</b><span>{reachWords(reach, t)}</span>
      </div>
    })}
  </section>
}

function Facts({ facts }: { readonly facts: readonly (readonly [string, ReactNode] | undefined)[] }) {
  return <dl className={css.facts}>
    {facts.filter(fact => fact !== undefined).map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}
  </dl>
}

/** Where something is, or goes, on the Host. */
function Place({ path, model, t }: Pick<PartProps, 'model' | 't'> & { readonly path: string }) {
  const copy = useCallback((): void => { void model.copyPath(path) }, [model, path])
  return <><code>{path}</code><SettingsTextButton aria-label={t('path.copy.about')} onClick={copy}>{t('path.copy')}</SettingsTextButton></>
}

/** One value a server needs. A secret one is dotted until the user wants to see it. */
function Need({ need: { name, isSecret, description }, value, onWrite, t }: {
  readonly need: McpNeed
  readonly value: string
  readonly onWrite: (name: string, value: string) => void
  readonly t: Words
}) {
  const [isShown, setShown] = useState(!isSecret)
  const turn = useCallback((): void => { setShown(before => !before) }, [])
  return <div className={css.need}>
    <label>
      <b>{name}</b>{description !== undefined && <small>{description}</small>}
      <input type={isShown ? 'text' : 'password'} autoComplete="off" spellCheck={false} value={value}
        onChange={(event) => { onWrite(name, event.target.value) }} />
    </label>
    {isSecret && <SettingsTextButton onClick={turn}>{t(isShown ? 'hide' : 'show')}</SettingsTextButton>}
  </div>
}

/** The head of the box. */
function Head({ title, detail, children }: { readonly title: string; readonly detail: string; readonly children: ReactNode }) {
  return <header className={css.head}>{children}<div><h3 title={title}>{title}</h3><p>{detail}</p></div></header>
}

/** What stands over what it runs. */
function Notes({ thing, view, t }: Pick<PartProps, 'view' | 't'> & { readonly thing: Thing }) {
  const { added } = thing
  const job = jobOf(thing, view.jobs)
  const state = stateOf(thing, t)
  return <>
    {job?.phase === 'failed' && <Note tone="bad" title={jobWords(job, t)} code={job.detail} />}
    {added === undefined && <Note tone="warn" title={t('stranger')} text={t('stranger.about')} />}
    {state !== undefined && <Note tone={state.tone === 'bad' ? 'bad' : 'warn'} title={state.text}
      code={added?.status === 'invalid' ? added.problem : undefined} />}
  </>
}

/** What it does, as far as that is known. */
function Inside({ thing, t }: { readonly thing: Thing; readonly t: Words }) {
  const { added, item, kind } = thing
  if (added?.news?.newer !== undefined) return <Effects {...added.news.newer} lines={[]} isNew t={t} />
  if (added !== undefined) {
    if (added.status !== 'ready') return null
    const lines = added.contents === undefined ? [] : partLines(added.contents, t)
    return <Effects runs={added.runs} allows={added.allows} lines={lines} t={t} />
  }
  if (kind === 'mcp' && item?.server !== undefined) {
    const { type, target } = item.server
    return <Effects runs={[{ kind: type === 'stdio' ? 'command' : 'mcp-server', name: thing.title, command: target }]} allows={[]} lines={[]} t={t} />
  }
  return <section className={css.block}><h4>{t('inside.unknown')}</h4>
    <p>{t(kind === 'skill' ? 'inside.unknown.skill' : 'inside.unknown.about')}</p></section>
}

/** An address without what everyone knows: GitHub, and the commit, which stands under the version. */
function shortAddress(page: string): string {
  return page.replace(/^https:\/\/(?:github\.com\/)?/u, '').replace(/\/(?:tree|blob)\/[\da-f]{40}(?=\/|$)/u, '')
}

function versionWords({ version, added }: Thing, t: Words): string | undefined {
  const next = added?.news?.version
  if (next === undefined) return version === '' ? undefined : version
  return next === version ? t('version.same', { version }) : t('version.change', { version, next })
}

/**
 * Draw an open thing.
 * @param props - the thing and the page's parts.
 * @returns the box over the settings.
 */
export function ThingDialog({ thing, view, model, t }: PartProps & { readonly thing: Thing }) {
  const { added, item, author, page, title, description } = thing
  const job = jobOf(thing, view.jobs)
  const isWorking = isBusy(job)
  const isAway = isOutOfReach(thing, view)
  const needs = added?.missing ?? []
  const [values, setValues] = useState<Readonly<Record<string, string>>>({})
  const write = useCallback((name: string, value: string): void => { setValues(before => ({ ...before, [name]: value })) }, [])
  const isFilled = needs.every(({ name }) => (values[name] ?? '').trim() !== '')
  const fill = useHandler((event: SyntheticEvent): void => {
    event.preventDefault()
    if (isFilled && added !== undefined) void model.fill(added.id, Object.fromEntries(needs.map(({ name }) => [name, values[name] ?? ''])))
  })
  const lookAgain = useHandler((): void => { model.lookAgain(thing) })
  const agree = useHandler((): void => { model.agree(thing) })
  const about = thing.sourceId === undefined && added?.server !== undefined ? t(`transport.${added.server.transport.type}`) : description
  const optional = item?.needs?.filter(({ isRequired }) => !isRequired) ?? []
  const required = item?.needs?.filter(({ isRequired }) => isRequired) ?? []
  const main = (): ReactNode => {
    if (job !== undefined) return <JobButton thing={thing} view={view} model={model} t={t} />
    if (added === undefined) return <SettingsButton isPrimary disabled={isAway} onClick={model.addOpened}>{t('add')}</SettingsButton>
    if (needs.length > 0) return <SettingsButton isPrimary disabled={!isFilled} onClick={fill}>{t('fill.save')}</SettingsButton>
    if (added.status === 'missing' && thing.sourceId !== undefined) {
      return <SettingsItemButton isPrimary id={added.id} run={model.update}>{t('fetchAgain')}</SettingsItemButton>
    }
    if (added.hasNewContent || added.status === 'missing') return <SettingsButton isPrimary onClick={lookAgain}>{t('lookAgain')}</SettingsButton>
    if (added.news?.version === undefined) return null
    return <SettingsButton isPrimary disabled={isAway} onClick={agree}>{t('update')}</SettingsButton>
  }
  const server = added?.server
  const place = added?.keptIn ?? view.places?.[thing.kind]
  const placeName = t(added === undefined ? 'fact.goesTo' : 'fact.keptIn')
  return <SettingsDialog label={title} className={css.box} style={colorStyle(thing)} closeLabel={t('close')} onClose={model.close}>
    <Head title={title} detail={`${t(`kind.${thing.kind}`)} · ${whereFrom(thing, view, t)}`}><ThingIcon thing={thing} pictureOf={model.picture} /></Head>
    <div className={css.body}>
      {about !== '' && <p className={css.lead}>{about}</p>}
      <Notes thing={thing} view={view} t={t} />
      <Inside thing={thing} t={t} />
      {needs.length > 0 && <form className={css.block} onSubmit={fill}>
        {needs.map(need => <Need key={need.name} need={need} value={values[need.name] ?? ''} onWrite={write} t={t} />)}
        <button type="submit" hidden />
      </form>}
      {added === undefined && required.length > 0 && <section className={css.block}><p data-plain="">{t('needs.later', { names: namesOf(required) })}</p></section>}
      {added === undefined && optional.length > 0 && <section className={css.block}><p data-plain="">{t('needs.optional', { names: namesOf(optional) })}</p></section>}
      <Reached thing={thing} view={view} t={t} />
      <Facts facts={[
        [t('fact.from'), added?.path === undefined ? whereFrom(thing, view, t) : <code key="path">{added.path}</code>],
        page === undefined ? undefined : [t('fact.page'), <code key="page"><SettingsLink href={page}>{shortAddress(page)}</SettingsLink></code>],
        author === undefined ? undefined : [t('fact.author'), <span key="author">{author}<small>{t('fact.author.unchecked')}</small></span>],
        versionWords(thing, t) === undefined ? undefined : [t('fact.version'), <code key="version">{versionWords(thing, t)}</code>],
        place === undefined ? undefined : [placeName, <Place key="place" path={place} model={model} t={t} />],
      ]} />
    </div>
    <footer className={css.foot}>
      <div className={css.start}>
        {isWorking && <span role="status">{jobWords(job, t)}</span>}
        {added !== undefined && !isWorking && <button type="button" className={css.danger} onClick={() => { model.askRemove(added.id) }}>
          {t('remove.ask')}</button>}
        {server !== undefined && !isWorking && <button type="button" onClick={() => { model.write(server) }}>{t('edit.ask')}</button>}
      </div>
      <SettingsButton onClick={model.close}>{t(added === undefined && !isWorking ? 'cancel' : 'close')}</SettingsButton>
      {main()}
    </footer>
  </SettingsDialog>
}

/** What a directory holds, as a thing that is not there yet. */
function thingIn({ kind, preview, replaces }: OpenedDirectory): Thing {
  return replaces ?? { key: preview.path, kind, title: preview.name, description: preview.description, version: '', hasIcon: false }
}

/**
 * Draw what is in a directory the user chose, before it is copied.
 * @param props - the directory and the page's parts.
 * @returns the box over the settings.
 */
export function DirectoryDialog({ opened, view, model, t }: Omit<PartProps, 'language'> & { readonly opened: OpenedDirectory }) {
  const { kind, preview, replaces, failure } = opened
  const thing = thingIn(opened)
  const copy = useCallback((): void => { void model.copyOpened() }, [model])
  const { name, description, runs, allows = [], path } = preview
  const place = view.places?.[kind]
  return <SettingsDialog label={name} className={css.box} style={colorStyle(thing)} closeLabel={t('close')} onClose={model.close}>
    <Head title={name} detail={`${t(`kind.${kind}`)} · ${t('from.directory')}`}><ThingIcon thing={thing} pictureOf={model.picture} /></Head>
    <div className={css.body}>
      {description !== '' && <p className={css.lead}>{description}</p>}
      {failure !== undefined && <Note tone="bad" title={failure} />}
      <Note tone="warn" title={t(replaces === undefined ? 'copies' : 'copies.again')} text={t('copies.about')} />
      <Effects runs={runs} allows={allows} t={t} lines={opened.kind === 'plugin' ? partLines(opened.preview.contents, t) : []} />
      <Reached thing={thing} view={view} t={t} {...opened.kind === 'plugin' ? { read: opened.preview.reach } : {}} />
      <Facts facts={[
        [t('fact.from'), <code key="path">{path}</code>],
        place === undefined ? undefined : [t('fact.goesTo'), <Place key="place" path={place} model={model} t={t} />],
      ]} />
    </div>
    <footer className={css.foot}>
      <SettingsButton onClick={model.close}>{t('cancel')}</SettingsButton>
      <SettingsButton isPrimary onClick={copy}>{t(replaces === undefined ? 'copy' : 'replace')}</SettingsButton>
    </footer>
  </SettingsDialog>
}

/**
 * Say why a directory cannot be used.
 * @param props - the directory and the page's parts.
 * @returns the box over the settings.
 */
export function RefusedDialog({ refused: { kind, path, reason }, model, t }: Pick<PartProps, 'model' | 't'> & { readonly refused: RefusedDirectory }) {
  const title = t(kind === 'plugin' ? 'refused.plugin' : 'refused.skill')
  return <SettingsDialog label={title} className={css.box} closeLabel={t('close')} onClose={model.close}>
    <header className={css.head}><div><h3>{title}</h3><p title={path}>{path}</p></div></header>
    <div className={css.body}>{reason !== undefined && <Note tone="bad" title={t('refused.reason')} code={reason} />}</div>
    <footer className={css.foot}><SettingsButton isPrimary onClick={model.close}>{t('close')}</SettingsButton></footer>
  </SettingsDialog>
}
