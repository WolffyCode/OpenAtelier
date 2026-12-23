/** At the end of a turn: what it used, as far as its agent tells. */
import { TurnUsageView, type ChatKey } from '@deepseek-ai/dsh-client-ui-chat/client'
import type { HostObservable, InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { TurnUsage as Usage } from '@openatelier/agent-contracts/public'

/** What the plugin gives the pill. */
export interface TurnUsageInjected {
  readonly hooks: {
    /** What turns used, by the reply that closed each. */
    readonly usages: HostObservable<ReadonlyMap<string, Usage>>
  }
}

/** Props of the pill. */
export type TurnUsageProps = PropsRuntime<'conversation.chat.turn-usage'> & InjectFace<TurnUsageInjected> & PropsLocale<'chat'>

/**
 * Draw the pill with the figures the agent gives. It gives no whole, so none is named.
 * @param props - the reply that closed the turn, and what turns used.
 * @returns the pill, or nothing for a turn its agent tells nothing of.
 */
export function TurnUsage({ messageId, useUsages, t }: TurnUsageProps) {
  const usage = useUsages(usages => usages.get(messageId))
  if (usage === undefined) return null
  const { model, input, output, cacheHit } = usage
  const row = (key: ChatKey, value: string | undefined) => value === undefined ? [] : [{ name: t(key), value }]
  const count = (figure: string) => t('message.turnUsage.count', { count: figure })
  const title = t('message.turnUsage.title')
  return <TurnUsageView label={title} title={title} rows={[
    ...row('message.turnUsage.model', model), ...row('message.turnUsage.cacheHit', cacheHit),
    ...row('message.turnUsage.input', count(input)), ...row('message.turnUsage.output', count(output)),
  ]} />
}
