/** The page of one directory: what is set in it alone, and what its repository brings along. */
import { useCallback, useEffect, useState } from 'react'
import { SettingsButton, SettingsHeading, SettingsQuestion } from '@openatelier/settings/client/parts'
import { Icon, type IconName } from '@openatelier/ui-brand/client/icons'
import { PluginTile } from '@openatelier/ui-brand/client/plugin-icons'
import type { RepositoryItem } from '../types.ts'
import { CliGrid, Finder, useFinding } from './CliGrid.tsx'
import { Frame, NotConnected } from './Framed.tsx'
import type { PresetPartProps, PresetsPageProps, Words } from './part-props.ts'
import css from './Presets.module.css'
import { type DirectoryView, isChanged, isWaiting } from './presets-model.ts'

const TILE = 30
const PICTURES: Readonly<Record<RepositoryItem['kind'], IconName>> = { skill: 'lucide/file-text', mcp: 'lucide/plug', agent: 'lucide/user' }

function isAddress(command: string): boolean {
  return /^https?:/u.test(command)
}

function AboutItem({ item, t }: { readonly item: RepositoryItem; readonly t: Words }) {
  const { kind, description, run } = item
  if (run !== undefined && isWaiting(item)) {
    return <p data-warning="">{t(isAddress(run.command) ? 'repository.first.address' : 'repository.first')}</p>
  }
  if (run !== undefined) return <p title={run.command}><code>{run.command}</code></p>
  if (kind === 'agent') return <p>{[description, t('repository.agent')].filter(words => words !== '').join(' · ')}</p>
  return <p title={description}>{description}</p>
}

interface ItemProps extends Pick<PresetPartProps, 'model' | 't'> {
  readonly item: RepositoryItem
  readonly path: string
  readonly onLook: () => void
}

/** What can be done about something the repository brings. An agent of its own is only told of. */
function ItemAction({ item, path, onLook, model, t }: ItemProps) {
  const { id, kind, isLeftOut } = item
  if (kind === 'agent') return null
  if (isLeftOut) return <button type="button" onClick={() => { model.leaveOut(path, id, false) }}>{t('repository.use')}</button>
  if (isWaiting(item)) return <button type="button" data-main="" onClick={onLook}>{t('repository.look')}</button>
  return <button type="button" onClick={() => { model.leaveOut(path, id, true) }}>{t('repository.leave')}</button>
}

function RepositoryRow(props: ItemProps) {
  const { item, t } = props
  const { id, kind, name, isLeftOut } = item
  return <li data-out={isLeftOut ? '' : undefined} data-oa-repository-item={id}>
    <PluginTile icon={{ glyph: PICTURES[kind], color: 'graphite' }} size={TILE} />
    <div>
      <h5><b title={name}>{name}</b><small>{t(`repository.kind.${kind}`)}</small>{isLeftOut && <small data-main="">{t('repository.out')}</small>}</h5>
      <AboutItem item={item} t={t} />
    </div>
    <ItemAction {...props} />
  </li>
}

/** Say what the servers of the repository run or reach, and ask whether they may. */
function Agreement({ directory: { path, name, items }, onClose, model, t }: Pick<PresetPartProps, 'model' | 't'> & {
  readonly directory: DirectoryView
  readonly onClose: () => void
}) {
  const servers = items.filter(isWaiting)
  const agree = useCallback((): void => {
    onClose()
    model.agree(path, items.filter(isWaiting))
  }, [onClose, model, path, items])
  return <SettingsQuestion title={t('agree.title', { directory: name, count: servers.length })} cancelLabel={t('agree.no')}
    confirmLabel={t('agree.yes')} onCancel={onClose} onConfirm={agree}>
    <p>{t('agree.about')}</p>
    <ul className={css.commands}>{servers.map(({ id, run }) => <li key={id}><code>{run?.command}</code></li>)}</ul>
    <p className={css.warning}><Icon name="lucide/triangle-alert" size={15} />{t('agree.warn')}</p>
  </SettingsQuestion>
}

function Repository({ directory, model, t }: Pick<PresetPartProps, 'model' | 't'> & { readonly directory: DirectoryView }) {
  const [isLooking, setLooking] = useState(false)
  const look = useCallback((): void => { setLooking(true) }, [])
  const close = useCallback((): void => { setLooking(false) }, [])
  const { path, items } = directory
  if (items.length === 0) return null
  return <section className={css.repository}>
    <SettingsHeading title={t('repository')} note={t('repository.about')} isNoteUnder />
    <ul>{items.map(item => <RepositoryRow key={item.id} item={item} path={path} model={model} t={t} onLook={look} />)}</ul>
    {isLooking && <Agreement directory={directory} model={model} t={t} onClose={close} />}
  </section>
}

function Directory({ directory, ...parts }: PresetPartProps & { readonly directory: DirectoryView }) {
  const { model, t } = parts
  const { clis, shownPath, path } = directory
  const finding = useFinding(clis)
  useEffect(model.look, [model])
  const followAgain = useCallback((): void => { model.followAgain(directory) }, [model, directory])
  return <>
    <NotConnected t={t} />
    <div className={css.where}>
      <div><code title={path}>{shownPath}</code><p>{t('here.about')}</p></div>
      {isChanged(directory) && <SettingsButton onClick={followAgain}>{t('here.followAll')}</SettingsButton>}
    </div>
    {clis.length > 0 && <div className={css.top}><Finder clis={clis} finding={finding} t={t} /></div>}
    <CliGrid {...parts} clis={clis} finding={finding} place={directory} />
    <Repository directory={directory} model={model} t={t} />
  </>
}

/**
 * Draw the directory.
 * @param props - the view, the model and which directory it is.
 * @returns the page.
 */
export function DirectoryPage({ useView, model, t, path }: PresetsPageProps & { readonly path: string }) {
  const view = useView(state => state)
  const directory = view.directories.find(known => known.path === path)
  return <Frame view={view.roles} t={t}>
    {directory === undefined || view.roles.roles === undefined ? undefined
      : <Directory view={view} model={model} t={t} directory={directory} />}
  </Frame>
}
