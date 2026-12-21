/** Above the composer: a message whose delivery is unclear, or one that did not arrive and waits to be taken back. */
import { useCallback, useEffect, useState } from 'react'
import { Button, StateDot } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { HostObservable, InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { Delivery } from '../directory/deliveries.ts'
import css from './DeliveryDock.module.css'

/** What the plugin gives the dock of one conversation. */
export interface DeliveryDockInjected {
  readonly hooks: { readonly deliveries: HostObservable<ReadonlyMap<SessionId, Delivery>> }
  readonly sessionId: SessionId
  /** Clear a draft that arrived after all, or return text that did not to an empty composer. */
  readonly refreshComposer: () => void
  /** Add the text that did not arrive to the draft. */
  readonly putBack: () => void
  readonly resend: () => Promise<void>
}

/** Props of the dock entry. */
export type DeliveryDockProps = PropsRuntime<'conversation.input.dock'> & InjectFace<DeliveryDockInjected> & PropsLocale<'oaAgentSessions'>

/**
 * Draw what has to be said about the last message, if anything.
 * @param props - the composer's state, the conversation's deliveries and what can be done about them.
 * @returns the strip, or nothing.
 */
export function DeliveryDock({ input, sessionId, useDeliveries, refreshComposer, putBack, resend, t }: DeliveryDockProps) {
  const delivery = useDeliveries(deliveries => deliveries.get(sessionId))
  const [isBusy, setBusy] = useState(false)
  const isWriting = input.phase === 'plain'
  const { unsettled, lost, arrived } = delivery ?? {}
  const draft = input.draft.trim()
  const hasOtherDraft = draft !== '' && draft !== lost?.trim()
  useEffect(() => {
    if (isWriting && (arrived !== undefined || lost !== undefined && !hasOtherDraft)) refreshComposer()
  }, [isWriting, hasOtherDraft, arrived, lost, refreshComposer])

  const again = useCallback(() => {
    setBusy(true)
    void resend().finally(() => { setBusy(false) })
  }, [resend])

  if (lost !== undefined && hasOtherDraft) return (
    <Strip text={t('delivery.lost')} detail={lost} action={t('delivery.putBack')} isBusy={!isWriting} onAct={putBack} />
  )
  if (unsettled?.isUnclear !== true) return null
  const { text } = unsettled
  return (
    <Strip
      text={t(text === undefined ? 'delivery.elsewhere' : 'delivery.unclear')} detail={text}
      hint={text === undefined ? undefined : t('error.unknownResult')}
      action={t(text === undefined ? 'delivery.check' : 'delivery.resend')} isBusy={isBusy || !isWriting} onAct={again}
    />
  )
}

interface StripProps {
  readonly text: string
  /** The message it is about. */
  readonly detail: string | undefined
  readonly action: string
  /** What pointing at the action says. */
  readonly hint?: string | undefined
  readonly isBusy: boolean
  readonly onAct: () => void
}

function Strip({ text, detail, action, hint, isBusy, onAct }: StripProps) {
  return (
    <div className={css.strip} role="status" data-agent-delivery="">
      <StateDot state="warning" />
      <div className={css.words}>
        <div>{text}</div>
        {detail !== undefined && <div className={css.detail} title={detail}>{detail}</div>}
      </div>
      <Button variant="outline" title={hint} disabled={isBusy} onClick={onAct}>{action}</Button>
    </div>
  )
}
