/** What stands around every page of agent roles and presets. */
import type { ReactNode } from 'react'
import { SettingsFailure, SettingsNotice, SettingsQuestion, SettingsSaid, SettingsSpinner } from '@openatelier/settings/client/parts'
import { Icon } from '@openatelier/ui-brand/client/icons'
import type { PartProps, Places, Words } from './part-props.ts'
import type { RolesView } from './roles-model.ts'
import css from './Roles.module.css'

/** Say that no agent is given a role yet. Every page says it once, by this. */
export function NotConnected({ t }: { readonly t: Words }) {
  return <p className={css.notConnected}><Icon name="lucide/info" size={14} />{t('notConnected')}</p>
}

interface FramedProps extends PartProps { readonly places: Places }

function Questions({ view: { question }, model, places, t }: FramedProps) {
  if (question === undefined) return null
  if (question.kind === 'leave') {
    return <SettingsQuestion title={t('leave.title')} cancelLabel={t('leave.stay')} other={{ label: t('leave.go'), run: model.leave, isLosing: true }}
      confirmLabel={t('leave.save')} onCancel={model.dismiss} onConfirm={model.saveAndLeave}>
      <p>{t('leave.about')}</p>
    </SettingsQuestion>
  }
  const used = places.get(question.role.id) ?? []
  return <SettingsQuestion isDanger title={t('remove.title', { name: question.role.name })} cancelLabel={t('cancel')} confirmLabel={t('remove')}
    onCancel={model.dismiss} onConfirm={model.remove}>
    <p>{t('remove.about')}</p>
    {used.length > 0 && <p>{t('remove.used', { places: used.join(t('separator')) })}</p>}
  </SettingsQuestion>
}

/**
 * Wrap a page: what is said when the Host is away or something was not done, over what it shows.
 * @param props - what there is to say, and the page; none while what it shows is not known.
 * @returns the page.
 */
export function Frame({ view: { isOffline, failure, said }, t, children }: {
  readonly view: Pick<RolesView, 'isOffline' | 'failure' | 'said'>
  readonly t: Words
  readonly children: ReactNode
}) {
  return <>
    {isOffline && <SettingsNotice title={t('offline')} text={t('offline.about')} />}
    {failure !== undefined && <SettingsFailure text={t('failed', { reason: failure.text })} retryLabel={t('retry')} onRetry={failure.retry} />}
    <div className={css.page} inert={isOffline} data-offline={isOffline ? '' : undefined}>{children ?? <SettingsSpinner />}</div>
    {said !== undefined && <SettingsSaid>{said}</SettingsSaid>}
  </>
}

/**
 * Wrap a page of agent roles, with the questions these ask.
 * @param props - the parts, where the roles are set, and the page.
 * @returns the page.
 */
export function Framed({ children, ...parts }: FramedProps & { readonly children: ReactNode }) {
  return <>
    <Frame view={parts.view} t={parts.t}>{parts.view.roles === undefined ? undefined : children}</Frame>
    <Questions {...parts} />
  </>
}
