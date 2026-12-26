/** The settings row for what Enter does with a message while an agent works. */
import type { HostObservable, InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { WhenBusy } from '@openatelier/agent-contracts/public'
import { SettingsGroup, SettingsRow, SettingsSelect } from '@openatelier/settings/client/parts'

/** What the plugin gives the row. */
export interface BusyEnterRowInjected {
  readonly hooks: { readonly busyEnter: HostObservable<WhenBusy> }
  readonly pick: (behavior: WhenBusy) => void
}

/** Props of the row. */
export type BusyEnterRowProps = PropsRuntime<'oa.settings.extra'> & InjectFace<BusyEnterRowInjected> & PropsLocale<'oaAgentSessions'>

const BEHAVIORS: readonly WhenBusy[] = ['steer', 'queue', 'interrupt']
/** Where the settings search leads to. */
export const BUSY_ENTER_ANCHOR = 'busyEnter'

/**
 * Draw the choice.
 * @param props - what holds now and how to change it.
 * @returns the card with the row.
 */
export function BusyEnterRow({ useBusyEnter, pick, t }: BusyEnterRowProps) {
  const picked = useBusyEnter(behavior => behavior)
  const name = t('busyEnter.title')
  const restore = picked === 'steer' ? undefined : { label: t('busyEnter.restore'), run: () => { pick('steer') } }
  return <SettingsGroup title={t('busyEnter.group')}>
    <SettingsRow name={name} description={t(picked === 'queue' ? 'busyEnter.aboutQueue' : 'busyEnter.about')} anchor={BUSY_ENTER_ANCHOR} restore={restore}>
      <SettingsSelect label={name} value={picked} onPick={pick}
        options={BEHAVIORS.map(value => ({ value, label: t(`busyEnter.${value}`), note: t(`busyEnter.${value}About`) }))} />
    </SettingsRow>
  </SettingsGroup>
}
