/** The about page: what this is, whether there is a newer version, and what it is made of. */
import { useEffect } from 'react'
import type { HostObservable, InjectFace, PropsLocale, PropsRuntime, TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@openatelier/settings/client/contract'
import { SettingsButton, SettingsGroup, SettingsLink, SettingsRow, SettingsValue } from '@openatelier/settings/client/parts'
import { Icon } from '@openatelier/ui-brand/client/icons'
import iconAlpha from './assets/icon-alpha.svg'
import iconBeta from './assets/icon-beta.svg'
import iconDev from './assets/icon-dev.svg'
import iconRelease from './assets/icon-release.svg'
import type { Channel } from './channel.ts'
import type { Interruptions } from '@openatelier/settings-host/client/restart'
import { PRODUCT } from './product.ts'
import { RestartQuestion } from './RestartQuestion.tsx'
import { UpdateRow } from './UpdateRow.tsx'
import type { UpdateModel, UpdateView } from './update-model.ts'
import type { CheckFailure, UpdateState } from './update-state.ts'
import css from './AboutPage.module.css'

const ICONS: Readonly<Record<Channel, string>> = { alpha: iconAlpha, beta: iconBeta, dev: iconDev, release: iconRelease }
const CHECK_FAILED = { network: 'checkFailed.network', settings: 'checkFailed.settings', other: 'checkFailed' } as const satisfies Record<CheckFailure, string>

interface PartProps {
  readonly state: UpdateState
  readonly model: UpdateModel
  readonly t: TranslateNS<'oaAbout'>
}

/** What one line says, after the version: that there is nothing to do, or that the check did not work. */
function UpdateLine({ state, model, t }: PartProps) {
  switch (state.kind) {
    case 'web': return <SettingsValue>{t('web')}</SettingsValue>
    case 'own-build': return <SettingsValue>{t('ownBuild')}</SettingsValue>
    case 'checking': return <><span className={css.spinner} aria-hidden="true" /><SettingsValue>{t('checking')}</SettingsValue></>
    case 'current': return <div className={css.line}>
      <span className={css.good}><Icon name="lucide/check" size={15} /></span>
      <SettingsValue>{t('current')}</SettingsValue>
      <SettingsButton onClick={model.check}>{t('check')}</SettingsButton>
    </div>
    case 'check-failed': return <div className={css.line}>
      <span className={css.warn}><Icon name="lucide/triangle-alert" size={15} /></span>
      <SettingsValue>{t(CHECK_FAILED[state.why])}</SettingsValue>
      <SettingsButton onClick={state.why === 'settings' ? model.repair : model.check}>{t('checkAgain')}</SettingsButton>
    </div>
    default: return null
  }
}

type PageProps = PropsRuntime<'oa.settings.page'> & PropsLocale<'oaAbout'> & InjectFace<{
  model: UpdateModel
  /** Which of the applications this is; undefined for a build that does not say. */
  channel: Channel | undefined
  /** The version of this build. */
  version: string
  openWorks: () => void
  hooks: { view: HostObservable<UpdateView>; interruptions: HostObservable<Interruptions> }
}>

/** Draw the page.
 * @param props - the updates, what a restart would stop, this build and the copy.
 * @returns the page.
 */
export function AboutPage({ model, channel, version, openWorks, useView, useInterruptions, t }: PageProps) {
  const { state, question } = useView(view => view)
  const interruptions = useInterruptions(names => names)
  useEffect(() => { model.open() }, [model])
  const parts = { state, model, t }
  return <>
    <SettingsGroup marks={{ 'data-oa-update': state.kind }}>
      <SettingsRow name="OpenAtelier" columns="wide"
        description={channel === undefined ? version : `${version} · ${t(`channel.${channel}`)}`}
        picture={<img className={css.icon} src={ICONS[channel ?? 'release']} alt="" />}>
        <UpdateLine {...parts} />
      </SettingsRow>
      <UpdateRow {...parts} />
    </SettingsGroup>
    <SettingsGroup>
      <SettingsRow name={t('source')} columns="wide"><SettingsLink href={PRODUCT.repository}>{PRODUCT.repository.replace('https://', '')}</SettingsLink></SettingsRow>
      <SettingsRow name={t('base')} columns="wide"><SettingsValue>{PRODUCT.base}</SettingsValue></SettingsRow>
      <SettingsRow name={t('license')}><SettingsValue>{PRODUCT.license}</SettingsValue></SettingsRow>
      <SettingsRow name={t('works')} onOpen={openWorks} />
    </SettingsGroup>
    {question !== undefined && <RestartQuestion question={question} interruptions={interruptions} model={model} t={t} />}
  </>
}
