/** Running Turn clock isolated from the transcript's render cycle. */
import { memo, useEffect, useState } from 'react'
import { AgentMark, TextShimmer } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ChatViewSlotProps } from '../contract/slots.ts'
import { formatRunDuration, LIVE_RUN_CLOCK_INTERVAL_MS } from './message-chrome.ts'
import a11yCss from './accessibility.module.css'
import css from './ChatView.module.css'

/** Size of the agent's mark before the words, in px. */
const MARK_PX = 14

/** Say that the Turn stands still until the user answers what is asked above the composer. */
export const WaitingStatus = memo(function WaitingStatus({ sessionId, kind, t }: {
  readonly sessionId: string
  readonly kind: string
  readonly t: ChatViewSlotProps['t']
}) {
  return (
    <div className={css.running} data-chat-running data-chat-waiting role="status">
      <span className={css.runningContent}>
        <span className={css.runningIcon} aria-hidden="true"><AgentMark sessionId={sessionId} size={MARK_PX} /></span>
        <span className={css.waitingDot} aria-hidden="true" />
        <span className={css.waitingText}>{t(kind === 'question' ? 'chat.waitingAnswer' : 'chat.waitingDecision')}</span>
      </span>
    </div>
  )
})

interface RunningStatusProps {
  /** The conversation whose agent is at work. */
  readonly sessionId: string
  readonly startTime: number | undefined
  /** Freeze the shown duration while the Client cannot observe the Session. */
  readonly paused: boolean
  /** Keep the slot without showing or announcing the status: the Session stopped before its Turn closed. */
  readonly holding?: boolean
  readonly t: ChatViewSlotProps['t']
}

/**
 * Show live elapsed time after the current Turn's content without announcing ticks.
 * @param props - Current Turn start time, pause state, and localized copy.
 * @returns the blue running indicator; mount while the Session is running, or holding its slot hidden until the
 * Turn's actions row replaces it.
 */
export const RunningStatus = memo(function RunningStatus({ sessionId, startTime, paused, holding = false, t }: RunningStatusProps) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (startTime === undefined || paused || holding) return
    setNow(Date.now())
    const timer = setInterval(() => { setNow(Date.now()) }, LIVE_RUN_CLOCK_INTERVAL_MS)
    return () => { clearInterval(timer) }
  }, [startTime, paused, holding])
  const label = startTime === undefined ? t('chat.working') : t('chat.workingFor', {
    duration: formatRunDuration(Math.max(1000, now - startTime), t).map(part => part.text).join(''),
  })
  return (
    <div className={css.running} data-chat-running data-holding={holding ? '' : undefined} aria-hidden={holding || undefined}>
      {holding ? null : (
        <span className={a11yCss.visuallyHidden} role="status" aria-live="polite" aria-atomic="true">{t('chat.working')}</span>
      )}
      <span className={css.runningDivider} aria-hidden="true" />
      <span className={css.runningContent}>
        <span className={css.runningIcon} aria-hidden="true"><AgentMark sessionId={sessionId} size={MARK_PX} /></span>
        <TextShimmer active={!holding} className={css.runningText}>{label}</TextShimmer>
      </span>
    </div>
  )
})
