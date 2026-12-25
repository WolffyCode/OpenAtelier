/** What stands around every page of agent roles. */
import type { ReactNode } from 'react'
import { SettingsFailure, SettingsNotice, SettingsQuestion, SettingsSaid, SettingsSpinner } from '@openatelier/settings/client/parts'
import { Icon } from '@openatelier/ui-brand/client/icons'
import type { PartProps, Words } from './part-props.ts'
import css from './Roles.module.css'

/** Say that no agent is given a role yet. Every page says it once, by this. */
export function NotConnected({ t }: { readonly t: Words }) {
  return <p className={css.notConnected}><Icon name="lucide/info" size={14} />{t('notConnected')}</p>
}

function Questions({ view: { question }, model, t }: PartProps) {
  if (question === undefined) return null
  if (question.kind === 'leave') {
    return <SettingsQuestion title={t('leave.title')} cancelLabel={t('leave.stay')} other={{ label: t('leave.go'), run: model.leave, isLosing: true }}
      confirmLabel={t('leave.save')} onCancel={model.dismiss} onConfirm={model.saveAndLeave}>
      <p>{t('leave.about')}</p>
    </SettingsQuestion>
  }
  return <SettingsQuestion isDanger title={t('remove.title', { name: question.role.name })} cancelLabel={t('cancel')} confirmLabel={t('remove')}
    onCancel={model.dismiss} onConfirm={model.remove}>
    <p>{t('remove.about')}</p>
  </SettingsQuestion>
}

/**
 * Wrap a page: what is said when the Host is away or something was not done, over what it shows, and the questions.
 * @param props - the parts and the page.
 * @returns the page.
 */
export function Framed({ children, ...parts }: PartProps & { readonly children: ReactNode }) {
  const { view: { roles, isOffline, failure, said }, t } = parts
  return <>
    {isOffline && <SettingsNotice title={t('offline')} text={t('offline.about')} />}
    {failure !== undefined && <SettingsFailure text={t('failed', { reason: failure.text })} retryLabel={t('retry')} onRetry={failure.retry} />}
    <div className={css.page} inert={isOffline} data-offline={isOffline ? '' : undefined}>
      {roles === undefined ? <SettingsSpinner /> : children}
    </div>
    <Questions {...parts} />
    {said !== undefined && <SettingsSaid>{said}</SettingsSaid>}
  </>
}
