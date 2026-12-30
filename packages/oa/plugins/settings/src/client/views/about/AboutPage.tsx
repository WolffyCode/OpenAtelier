/** The about page: what this is, where it comes from, what it is made of, and the way to stop it. */
import { useEffect, useCallback, useState, useSyncExternalStore } from 'react'
import type { UpdateState } from '@openatelier/contracts-backend'
import { SettingsButton, SettingsGroup, SettingsLink, SettingsRow, SettingsValue } from '@openatelier/frontend-ui-react'
import { aboutRows } from '../../../manifest.ts'
import type { ReloadHost } from '../repair.ts'
import type { SoftwareUpdate } from '../../model/update.ts'
import { shownVersion } from '../../model/version.ts'
import { askToQuit, type QuitHost } from '../quit.ts'
import { channelIcons, plainIcon } from './drawings.ts'
import type { UpdateModel } from '../../model/desktop-update/update-model.ts'
import { UpdateLine } from './UpdateLine.tsx'
import { UpdateRow } from './UpdateRow.tsx'
import { RestartQuestion } from './RestartQuestion.tsx'
import css from './AboutPage.module.css'

const REPOSITORY = 'https://github.com/WolffyCode/OpenAtelier'
const LICENSE = 'MIT'

export interface AboutHost extends QuitHost, ReloadHost { readonly update: SoftwareUpdate; readonly updates: UpdateModel }

/** A packaged application wears the icon of its channel. The drawing is a constant of this program. */
function AppIcon({ state }: { readonly state: UpdateState | undefined }) {
  const drawing = state?.current.source === 'package' ? channelIcons[state.channel] : plainIcon
  return <div className={css.icon} aria-hidden="true" dangerouslySetInnerHTML={{ __html: drawing }} />
}

export function AboutPage({ host, openWorks }: { readonly host: AboutHost; readonly openWorks: () => void }) {
  const { update, updates } = host
  const view = useSyncExternalStore(updates.subscribe, updates.getSnapshot)
  useEffect(() => { updates.open(); return updates.dismiss }, [updates])
  const subscribe = useCallback((changed: () => void) => update.subscribe(changed), [update])
  const state = useSyncExternalStore(subscribe, () => update.getSnapshot())
  const version = useSyncExternalStore(subscribe, () => shownVersion(update.getSnapshot(), update.isUnavailable))
  const [isQuitting, setQuitting] = useState(false)
  async function quit() {
    setQuitting(true)
    await askToQuit(host)
    setQuitting(false)
  }
  return <>
    <SettingsGroup marks={{ 'data-oa-update': view.state.kind }}>
      <SettingsRow name="OpenAtelier" columns="wide" anchor={aboutRows.version} description={<span data-oa-version="">{version}</span>}
        picture={<AppIcon state={state} />}>
        <UpdateLine state={view.state} model={updates} />
      </SettingsRow>
      <UpdateRow state={view.state} model={updates} reload={host.reload} />
    </SettingsGroup>
    <SettingsGroup>
      <SettingsRow name="源码" columns="wide" anchor={aboutRows.source}>
        <SettingsLink href={REPOSITORY}>{REPOSITORY.replace('https://', '')}</SettingsLink>
      </SettingsRow>
      <SettingsRow name="许可" anchor={aboutRows.license}><SettingsValue>{LICENSE}</SettingsValue></SettingsRow>
      <SettingsRow name="用到的开源软件" anchor={aboutRows.works} onOpen={openWorks} />
    </SettingsGroup>
    <SettingsGroup>
      <SettingsRow name="退出 OpenAtelier" description="只关网页不算退出，后台照跑" anchor={aboutRows.quit}>
        <SettingsButton disabled={isQuitting} onClick={() => { void quit() }}>退出…</SettingsButton>
      </SettingsRow>
    </SettingsGroup>
    {view.question !== undefined && <RestartQuestion version={view.question} model={updates} />}
  </>
}
