/** The page of agent presets: which role a new conversation begins with, everywhere and in each directory. */
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import type { RoleId } from '@openatelier/agent-contracts/roles'
import { SettingsBar, SettingsButton, SettingsFinder } from '@openatelier/settings/client/parts'
import { CliGrid, Finder, useFinding } from './CliGrid.tsx'
import { DirectoryGrid } from './DirectoryGrid.tsx'
import { Frame, NotConnected } from './Framed.tsx'
import type { PresetPartProps, PresetsPageProps } from './part-props.ts'
import css from './Presets.module.css'
import { Profiles } from './Profiles.tsx'
import { RolePicker } from './RolePicker.tsx'
import type { CliSeats } from './seats.ts'

function Bar({ view, model, t, children }: PresetPartProps & { readonly children: ReactNode }) {
  return <SettingsBar shown={view.side} onPick={model.turnTo} tabs={[
    { id: 'everywhere', name: t('tab.everywhere') }, { id: 'directories', name: t('tab.directories'), count: view.directories.length },
  ]}>{children}</SettingsBar>
}

function DefaultRole({ view, model, t }: PresetPartProps) {
  const role = view.roles.roles?.find(({ isDefault }) => isDefault)
  const pick = useCallback((id: RoleId | undefined): void => { if (id !== undefined) model.setDefault(id) }, [model])
  if (role === undefined) return null
  return <div className={css.lead}><b>{t('defaultRole')}</b>
    <RolePicker view={view} model={model} t={t} heading={t('pick.default')} state={`${t('defaultRole')} ${role.name}`} role={role} look="default"
      onPick={pick} />
    <p>{t('defaultRole.about')}</p></div>
}

function Everywhere({ clis, ...parts }: PresetPartProps & { readonly clis: readonly CliSeats[] }) {
  const finding = useFinding(clis)
  return <>
    <Bar {...parts}>{clis.length > 0 && <Finder clis={clis} finding={finding} t={parts.t} />}</Bar>
    <DefaultRole {...parts} />
    <CliGrid {...parts} clis={clis} finding={finding} place={undefined} />
  </>
}

function Directories(parts: PresetPartProps) {
  const { view: { directories }, model, t } = parts
  const [query, setQuery] = useState('')
  useEffect(model.look, [model])
  return <>
    <Bar {...parts}><div className={css.finder}>
      {directories.length > 0 && <SettingsFinder label={t('directory.find')} query={query} onChange={setQuery} />}
      <SettingsButton icon="lucide/folder" onClick={model.addDirectory}>{t('directory.add')}</SettingsButton>
    </div></Bar>
    <div className={css.lead}><p>{t('directory.about')}</p></div>
    <DirectoryGrid {...parts} query={query} />
  </>
}

/**
 * Draw the presets.
 * @param props - the view and the model.
 * @returns the page.
 */
export function PresetsPage({ useView, model, profiles, t }: PresetsPageProps) {
  const [tab, turn] = useState('profiles')
  const view = useView(state => state)
  const parts: PresetPartProps = { view, model, t }
  const { clis, side } = view
  if (clis === undefined || view.roles.roles === undefined) return <Frame view={view.roles} t={t}>{undefined}</Frame>
  return <Frame view={view.roles} t={t}>
    <SettingsBar shown={tab} onPick={turn} tabs={[
      { id: 'profiles', name: t('preset.profiles') }, { id: 'roles', name: t('preset.roles') },
    ]}>{null}</SettingsBar>
    {tab === 'profiles' && <Profiles panel={profiles} t={t} />}
    {tab === 'roles' && <><NotConnected t={t} />
      {side === 'everywhere' ? <Everywhere {...parts} clis={clis} /> : <Directories {...parts} />}</>}
  </Frame>
}
