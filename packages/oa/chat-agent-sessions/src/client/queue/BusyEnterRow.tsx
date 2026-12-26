/** The settings row for what Enter does with a message while an agent works. */
import { useCallback } from 'react'
import type { HostObservable, InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { WhenBusy } from '@openatelier/agent-contracts/public'
import { SettingsGroup, SettingsRow, SettingsSelect } from '@openatelier/settings/client/parts'

/** What the plugin gives the row. */
export interface BusyEnterRowInjected {
  readonly hooks: { readonly busyEnter: HostObservable<WhenBusy>; readonly modEnter: HostObservable<boolean> }
  readonly requireModifier: (required: boolean) => void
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
export function BusyEnterRow({ useBusyEnter, useModEnter, requireModifier, pick, t }: BusyEnterRowProps) {
  const picked = useBusyEnter(behavior => behavior)
  const required = useModEnter(value => value)
  const sendWith = useCallback((value: string) => { requireModifier(value === 'mod-enter') }, [requireModifier])
  const shortcut = t('sendShortcut.title')
  const name = t('busyEnter.title')
  const about = t(picked === 'queue' ? 'busyEnter.aboutQueue' : 'busyEnter.about')
  const restore = picked === 'steer' ? undefined : { label: t('busyEnter.restore'), run: () => { pick('steer') } }
  return <SettingsGroup title={t('busyEnter.group')}>
    <SettingsRow name={shortcut} description={t(required ? 'sendShortcut.enterBreak' : 'sendShortcut.shiftBreak')} anchor="sendShortcut"
      restore={required ? { label: t('sendShortcut.restore'), run: () => { requireModifier(false) } } : undefined}>
      <SettingsSelect label={shortcut} value={required ? 'mod-enter' : 'enter'} onPick={sendWith}
        options={[{ value: 'enter', label: t('sendShortcut.enter') }, { value: 'mod-enter', label: t('sendShortcut.mod') }]} />
    </SettingsRow>
    <SettingsRow name={name} description={required ? t(`busyEnter.${picked}About`) : about} anchor={BUSY_ENTER_ANCHOR} restore={restore}>
      <SettingsSelect label={name} value={picked} onPick={pick}
        options={BEHAVIORS.map(value => ({ value, label: t(`busyEnter.${value}`), note: t(`busyEnter.${value}About`) }))} />
    </SettingsRow>
  </SettingsGroup>
}
