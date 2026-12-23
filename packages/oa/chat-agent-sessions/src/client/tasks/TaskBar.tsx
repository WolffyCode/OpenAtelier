/** In place of the composer of a subagent's conversation, which nobody can write to: how it stands, and the way back. */
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { Button, StateDot } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ComposerChainProps } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { HostObservable, InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { durationWords } from '../dock/duration.ts'
import { CUT_SHORT, type PillFacts, type PillTask } from '../dock/pills.ts'
import { Failure, useAction } from '../extensions/action.tsx'
import { taskOfSession } from './tasks.ts'
import css from './TaskBar.module.css'

/** The conversation a subagent works for, and the subagent in it. */
export interface TaskOwner {
  readonly owner: SessionId
  readonly taskId: string
}

/** What the plugin gives the bar. */
export interface TaskBarInjected {
  readonly pillsOf: (session: SessionId) => HostObservable<PillFacts>
  /** Bring the conversation the subagent works for to the user. */
  readonly back: (owner: SessionId) => Promise<void>
}

/** Props of the bar. */
export type TaskBarProps = PropsRuntime<'conversation.composer'> & { readonly matched: TaskOwner } & InjectFace<TaskBarInjected> & PropsLocale<'oaPills'>

/**
 * Tell a subagent's conversation nobody can write to from the others.
 * @param owner - the conversation and what DSH knows of it.
 * @returns whose subagent it is, or null for a conversation with a composer.
 */
export function selectTask({ sessionId, session }: ComposerChainProps): TaskOwner | null {
  const task = sessionId === undefined ? undefined : taskOfSession(sessionId)
  if (task !== undefined) return task
  const address = session?.subagent?.address
  if (address === undefined || address.mode === 'continuable') return null
  return { owner: address.parentSessionId, taskId: address.childSessionId }
}

const DOTS = { running: 'ongoing', completed: 'done', failed: 'error', stopped: 'idle', 'output-limit': 'idle', 'blocked': 'idle' } as const
const WORDS = { running: 'task.running', completed: 'task.done', failed: 'task.failed', stopped: 'task.stopped', ...CUT_SHORT } as const

function timeOf({ startedAt, endedAt }: PillTask, now: number): number | undefined {
  return startedAt === undefined ? undefined : (endedAt ?? now) - startedAt
}

/**
 * Draw the bar.
 * @param props - whose subagent it is and what can be done with it.
 * @returns the bar.
 */
export function TaskBar({ matched, pillsOf, back, t }: TaskBarProps) {
  const { owner, taskId } = matched
  const { subscribe, read } = useMemo(() => {
    const pills = pillsOf(owner)
    return { subscribe: (listener: () => void) => pills.subscribe(listener), read: () => pills.getSnapshot() }
  }, [pillsOf, owner])
  const task = useSyncExternalStore(subscribe, read, read).tasks.find(({ id }) => id === taskId)
  const isRunning = task?.status === 'running'
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (!isRunning) return
    const timer = setInterval(() => { setNow(Date.now()) }, 1000)
    return () => { clearInterval(timer) }
  }, [isRunning])
  const { run, isBusy, failure } = useAction()
  const stop = task?.stop
  const end = useCallback(() => { if (stop !== undefined) run(stop) }, [run, stop])
  const leave = useCallback(() => { run(() => back(owner)) }, [run, back, owner])
  // How long an ended one took is only said where its agent tells when it ended.
  const time = task === undefined || !isRunning && task.endedAt === undefined ? undefined : timeOf(task, now)
  return <div className={css.bar} data-oa-task-bar="">
    <span className={css.kind}>{t('task.readOnly')}</span>
    {task !== undefined && <span className={css.state} data-state={task.status}>
      <StateDot state={DOTS[task.status]} />{t(WORDS[task.status])}
    </span>}
    {time !== undefined && <span>{durationWords(time, t)}</span>}
    {stop !== undefined && <Button size="sm" variant="outline" disabled={isBusy} onClick={end}>{t('task.stop')}</Button>}
    <Button size="sm" variant="outline" onClick={leave}>{t('task.back')}</Button>
    <Failure text={failure} />
  </div>
}
