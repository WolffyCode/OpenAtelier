/** Conversation preferences contributed together to the chat settings page. */
import type { HostObservable, InjectFace } from '@deepseek-ai/dsh-client-ui-slots/client'
import { SettingsGroup, SettingsRow, SettingsSwitch } from '@openatelier/settings/client/parts'
import { BusyEnterRow, type BusyEnterRowInjected, type BusyEnterRowProps } from './queue/BusyEnterRow.tsx'

/** Settings search target for the reasoning switch. */
export const REASONING_ANCHOR = 'autoExpandReasoning'

/** Settings supplied by the conversation plugin. */
export interface ConversationSettingsInjected extends BusyEnterRowInjected {
  readonly hooks: BusyEnterRowInjected['hooks'] & { readonly expandReasoning: HostObservable<boolean> }
  readonly setReasoning: (open: boolean) => void
}

/**
 * @param props - Host preferences and the chat settings page.
 * @returns Separate groups for sending messages and reading reasoning.
 */
export function ConversationSettings(props: BusyEnterRowProps & InjectFace<ConversationSettingsInjected>) {
  const { t, useExpandReasoning, setReasoning } = props
  const open = useExpandReasoning(value => value)
  const name = t('reasoning.title')
  const restore = open ? { label: t('reasoning.restore'), run: () => { setReasoning(false) } } : undefined
  return <>
    <BusyEnterRow {...props} />
    <SettingsGroup title={t('reasoning.group')}>
      <SettingsRow name={name} description={t('reasoning.about')} anchor={REASONING_ANCHOR} restore={restore}>
        <SettingsSwitch label={name} isOn={open} onChange={setReasoning} />
      </SettingsRow>
    </SettingsGroup>
  </>
}
