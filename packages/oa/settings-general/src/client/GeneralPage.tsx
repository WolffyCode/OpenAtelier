/** The General page of the settings: the language, and what goes on while nobody is at the computer or the window. */
import { useEffect } from 'react'
import type { HostObservable, InjectFace, PropsLocale, PropsRuntime, TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@openatelier/settings/client/contract'
import {
  SettingsButton, SettingsFailure, SettingsGroup, SettingsNotice, SettingsRow, SettingsSelect, SettingsSwitch, SettingsValue,
  type SettingsRestore,
} from '@openatelier/settings/client/parts'
import type { DesktopBackgroundState } from '../types.ts'
import { FOLLOW_SYSTEM, type GeneralModel, type GeneralView } from './general-model.ts'
import css from './GeneralPage.module.css'

interface PartProps {
  readonly view: GeneralView
  readonly model: GeneralModel
  readonly t: TranslateNS<'oaGeneral'>
}

function restoreTo(t: PartProps['t'], value: string, run: () => void): SettingsRestore {
  return { label: t('restore', { value }), run }
}

function LanguageRow({ view, model, t }: PartProps) {
  const system = t('language.system')
  const languages = view.languages.map(({ id, label }, index) => ({ value: id, label, startsGroup: index === 0 }))
  const isPicked = view.language !== FOLLOW_SYSTEM
  return <SettingsRow name={t('language')} restore={isPicked ? restoreTo(t, system, model.followSystem) : undefined}
    marks={{ 'data-oa-general': 'language' }}>
    <SettingsSelect label={t('language')} value={view.language} onPick={model.pickLanguage}
      options={[{ value: FOLLOW_SYSTEM, label: system, note: view.systemLanguage }, ...languages]} />
  </SettingsRow>
}

function KeepAwakeRow({ view, model, t }: PartProps) {
  const { keepAwake, isDesktop } = view
  const name = t('keepAwake')
  const marks = { 'data-oa-general': 'keepAwake' }
  if (keepAwake === 'unavailable') {
    return <SettingsRow name={name} description={t('keepAwake.unavailable')} marks={marks}>
      <SettingsValue>{t('unavailable')}</SettingsValue>
    </SettingsRow>
  }
  const isOn = keepAwake === 'on'
  return <SettingsRow name={name} description={t(isDesktop ? 'keepAwake.about' : 'keepAwake.aboutHost')} marks={marks}
    restore={isOn ? restoreTo(t, t('off'), model.restoreKeepAwake) : undefined}>
    <SettingsSwitch label={name} isOn={isOn} isDisabled={keepAwake === 'unknown'} onChange={model.setKeepAwake} />
  </SettingsRow>
}

function OpenAtLoginRow({ background, model, t }: Omit<PartProps, 'view'> & { readonly background: DesktopBackgroundState | undefined }) {
  const name = t('openAtLogin')
  const marks = { 'data-oa-general': 'openAtLogin' }
  if (background?.openAtLogin === 'unavailable') {
    return <SettingsRow name={name} description={t('openAtLogin.unavailable')} marks={marks}>
      <SettingsValue>{t('unavailable')}</SettingsValue>
    </SettingsRow>
  }
  if (background?.openAtLogin === 'needs-approval') {
    return <SettingsRow name={name} description={t('openAtLogin.needsApproval')} marks={marks}>
      <SettingsButton onClick={model.openLoginItems}>{t('openAtLogin.allow')}</SettingsButton>
    </SettingsRow>
  }
  const isOn = background?.openAtLogin === 'on'
  const about = background?.keepsRunning === false ? 'openAtLogin.window' : 'openAtLogin.noWindow'
  return <SettingsRow name={name} description={t(about)} marks={marks}
    restore={isOn ? restoreTo(t, t('off'), model.restoreOpenAtLogin) : undefined}>
    <SettingsSwitch label={name} isOn={isOn} isDisabled={background === undefined} onChange={model.setOpenAtLogin} />
  </SettingsRow>
}

function KeepsRunningRow({ background, model, t }: Omit<PartProps, 'view'> & { readonly background: DesktopBackgroundState | undefined }) {
  const name = t('keepsRunning')
  const isOff = background?.keepsRunning === false
  return <SettingsRow name={name} description={t(isOff ? 'keepsRunning.quits' : 'keepsRunning.hides')}
    marks={{ 'data-oa-general': 'keepsRunning' }}
    restore={isOff ? restoreTo(t, t('on'), model.restoreKeepsRunning) : undefined}>
    <SettingsSwitch label={name} isOn={!isOff} isDisabled={background === undefined} onChange={model.setKeepsRunning} />
  </SettingsRow>
}

function DesktopOnlyRow({ name, t }: { readonly name: string; readonly t: PartProps['t'] }) {
  return <SettingsRow name={name}><SettingsValue>{t('desktopOnly')}</SettingsValue></SettingsRow>
}

type PageProps = PropsRuntime<'oa.settings.page'> & PropsLocale<'oaGeneral'> & InjectFace<{
  model: GeneralModel
  hooks: { view: HostObservable<GeneralView> }
}>

/** Draw the page.
 * @param props - the model, its view and the copy.
 * @returns the page.
 */
export function GeneralPage({ model, useView, t }: PageProps) {
  const view = useView(state => state)
  const { background, isDesktop, isOffline } = view
  useEffect(() => model.leave, [model])
  return <>
    {isOffline && <SettingsNotice title={t('offline')} text={t('offline.about')} />}
    <div className={css.rows} inert={isOffline} data-offline={isOffline ? '' : undefined}>
      <SettingsGroup><LanguageRow view={view} model={model} t={t} /></SettingsGroup>
      <SettingsGroup>
        <KeepAwakeRow view={view} model={model} t={t} />
        {isDesktop
          ? <>
            <OpenAtLoginRow background={background} model={model} t={t} />
            <KeepsRunningRow background={background} model={model} t={t} />
          </>
          : <>
            <DesktopOnlyRow name={t('openAtLogin')} t={t} />
            <DesktopOnlyRow name={t('keepsRunning')} t={t} />
          </>}
      </SettingsGroup>
      {view.hasFailed && <SettingsFailure text={t('failed')} retryLabel={t('failed.retry')} onRetry={model.retry} />}
    </div>
  </>
}
