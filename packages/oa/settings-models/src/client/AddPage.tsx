/** The page a CLI is added on: the ones that can be, the ones that are there, and the ones that are not supported yet. @module */
import { Fragment, useCallback, useState, type ReactNode } from 'react'
import type { LocalizedText } from '@deepseek-ai/dsh-package-manifest'
import { SettingsButton, SettingsHeading, SettingsSearch, SettingsTextButton } from '@openatelier/settings/client/parts'
import { Icon } from '@openatelier/ui-brand/client/icons'
import { RECLAUDE, waysOf } from '../rules.ts'
import type { CliSettings } from '../types.ts'
import { CLI_CATALOG, type CatalogCli } from './cli-catalog.ts'
import { Framed, type PageProps } from './HomePage.tsx'
import { CATALOG_MARKS } from './cli-marks.ts'
import { CliTile, nameColor, Tile } from './looks.tsx'
import type { ModelsModel, ShownCli } from './models-model.ts'
import type { Words } from './part-props.ts'
import { Questions } from './Questions.tsx'
import { CliActions } from './standing.tsx'
import css from './Models.module.css'

interface EntryProps {
  readonly cli: CliSettings
  readonly model: ModelsModel
  readonly t: Words
}

function aboutOf({ id, kind }: CliSettings) {
  if (id === RECLAUDE) return 'add.about.organizations'
  return kind === 'deepseek' ? 'add.about.bundled' : 'add.about.installed'
}

function Addable({ cli, model, t }: EntryProps) {
  const add = useCallback((): void => { model.addCli(cli.id) }, [model, cli.id])
  return <li className={css.entry} data-cli={cli.id}>
    <CliTile cli={cli} size={40} />
    <div><b title={cli.name}>{cli.name}</b><small>{t(aboutOf(cli))}</small></div>
    <SettingsButton isSoft aria-label={t('add.one', { name: cli.name })} onClick={add}>{t('provider.addNow')}</SettingsButton>
  </li>
}

function Added({ cli, model, t }: EntryProps) {
  const isOff = cli.standing === 'off'
  return <li className={css.entry} data-cli={cli.id} data-off={isOff ? '' : undefined}>
    <CliTile cli={cli} size={40} />
    <div><b title={cli.name}>{cli.name}</b><small>{t(isOff ? 'standing.off' : 'add.shipped')}</small></div>
    <CliActions cli={cli} model={model} t={t} />
  </li>
}

/** Its mark, or its first letter where nobody drew one. */
function CatalogTile({ cli: { id, name } }: { readonly cli: CatalogCli }) {
  const outlines = CATALOG_MARKS[id]
  return <Tile color={nameColor(name)} size={34}>
    {mark => outlines === undefined ? name[0]?.toUpperCase() : <svg viewBox="0 0 24 24" width={mark} height={mark} fill="currentColor" fillRule="evenodd" aria-hidden="true">
      {outlines.map(outline => <path key={outline} d={outline} />)}
    </svg>}
  </Tile>
}

function Unsupported({ cli, about, t }: { readonly cli: CatalogCli; readonly about: string; readonly t: Words }) {
  const { name } = cli
  return <li className={css.entry} data-unsupported="">
    <CatalogTile cli={cli} />
    <div><b title={name}>{name}</b><small title={about}>{about}</small></div>
    <span>{t('add.unsupported')}</span>
  </li>
}

function CommandLink({ cli: { id, name }, model }: Pick<EntryProps, 'cli' | 'model'>) {
  const open = useCallback((): void => { model.addByCommand(id) }, [model, id])
  return <SettingsTextButton onClick={open}>{name}</SettingsTextButton>
}

/** Where to go for another account of a CLI: that is a provider of it, not a CLI. */
function AnotherAccount({ clis, removed, model, t }: Pick<EntryProps, 'model' | 't'> & {
  readonly clis: readonly ShownCli[]
  readonly removed: readonly CliSettings[]
}) {
  const takesCommand = (cli: CliSettings): boolean => waysOf(cli).includes('command')
  const there = clis.map(({ settings }) => settings).filter(takesCommand)
  const names = [...there, ...removed.filter(takesCommand)].map(({ name }) => name).join(t('or'))
  if (there.length === 0) return <p className={css.hint}>{t('add.account.removed', { names })}</p>
  const [before, after] = t('add.account', { names, links: '\n' }).split('\n')
  return <p className={css.hint}>{before}{there.map((cli, index) => <Fragment key={cli.id}>
    {index > 0 && t('and')}<CommandLink cli={cli} model={model} />
  </Fragment>)}{after}</p>
}

interface ListedProps {
  readonly title: string
  readonly about?: string
  readonly count: number
  readonly t: Words
  readonly children: ReactNode
}

function Listed({ title, about, count, t, children }: ListedProps) {
  if (count === 0) return null
  return <section>
    <SettingsHeading title={title} note={t('add.count', { count })} />
    {about !== undefined && <p className={css.hint}>{about}</p>}
    <ul className={css.entries}>{children}</ul>
  </section>
}

/**
 * Draw the CLIs there are.
 * @param props - the view, the model, and how a text in several languages is read.
 * @returns the page.
 */
export function AddPage({ useView, model, t, textOf }: PageProps & { readonly textOf: (text: LocalizedText) => string }) {
  const view = useView(state => state)
  const [query, setQuery] = useState('')
  const wanted = query.trim().toLowerCase()
  const isFound = (...words: readonly string[]): boolean => words.some(word => word.toLowerCase().includes(wanted))
  const { clis = [], removed } = view
  const addable = removed.filter(({ name }) => isFound(name))
  const added = clis.filter(({ settings: { name } }) => isFound(name))
  const unsupported = CLI_CATALOG.map(cli => ({ cli, about: textOf(cli.about) }))
    .filter(({ cli, about }) => isFound(cli.name, cli.id, about))
  const isNothing = addable.length + added.length + unsupported.length === 0
  return <>
    <Framed view={view} t={t}>
      <div className={css.find}><SettingsSearch label={t('home.find')} value={query} onChange={setQuery} /></div>
      <AnotherAccount clis={clis} removed={removed} model={model} t={t} />
      <Listed title={t('add.addable')} count={addable.length} t={t}>
        {addable.map(cli => <Addable key={cli.id} cli={cli} model={model} t={t} />)}
      </Listed>
      <Listed title={t('add.added')} count={added.length} t={t}>
        {added.map(({ settings }) => <Added key={settings.id} cli={settings} model={model} t={t} />)}
      </Listed>
      <Listed title={t('add.unsupported')} about={t('add.unsupported.about')} count={unsupported.length} t={t}>
        {unsupported.map(({ cli, about }) => <Unsupported key={cli.id} cli={cli} about={about} t={t} />)}
      </Listed>
      {isNothing && <div className={css.empty}><Icon name="lucide/search" size={18} /><b>{t('add.nothing', { query })}</b><p>{t('add.nothing.about')}</p></div>}
    </Framed>
    <Questions view={view} model={model} t={t} />
  </>
}
