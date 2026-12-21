/** Above the composer: the subagents and background commands of the conversation, and in place of it for a subagent's own. */
import { useCallback } from 'react'
import { Button, IconChevronDownOutlineRegular, StateDot } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { HostObservable, InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { SessionState, Task } from '@openatelier/agent-contracts/public'
import { Failure, useAction } from '../extensions/action.tsx'
import type { OpenedTask } from './tasks.ts'
import css from './TaskDock.module.css'

/** What the user can do with a task. */
export interface TaskActions {
  readonly view: (session: SessionId, task: Task) => Promise<void>
  readonly stop: (session: SessionId, id: Task['id']) => Promise<void>
  readonly putAway: (session: SessionId, id: Task['id']) => Promise<void>
}

/** What the plugin gives the strip of one conversation. */
export interface TaskDockInjected {
  readonly hooks: {
    readonly states: HostObservable<ReadonlyMap<SessionId, SessionState>>
    readonly unfolded: HostObservable<ReadonlySet<SessionId>>
  }
  readonly sessionId: SessionId
  readonly actions: TaskActions
  readonly fold: (session: SessionId, isUnfolded: boolean) => void
}

/** Props of the strip. */
export type TaskDockProps = PropsRuntime<'conversation.input.dock'> & InjectFace<TaskDockInjected> & PropsLocale<'oaAgentSessions'>
type Words = TaskDockProps['t']

/** How a task's state is drawn. */
export const DOTS = { running: 'ongoing', completed: 'done', failed: 'error', stopped: 'idle' } as const

/**
 * Draw the tasks as one line that unfolds to a row for each.
 * @param props - the conversation's state and what can be done with a task.
 * @returns the strip, or nothing without tasks.
 */
export function TaskDock({ sessionId, useStates, useUnfolded, actions, fold, t }: TaskDockProps) {
  const tasks = useStates(states => states.get(sessionId)?.tasks) ?? []
  const isUnfolded = useUnfolded(unfolded => unfolded.has(sessionId))
  if (tasks.length === 0) return null
  const running = tasks.filter(task => task.status === 'running').length
  const settled = tasks.length - running
  const summary = [
    ...running === 0 ? [] : [t('tasks.running', { count: String(running) })], ...settled === 0 ? [] : [t('tasks.settled', { count: String(settled) })],
  ].join(' · ')
  return <div className={css.strip} data-oa-tasks="">
    <button type="button" className={css.summary} aria-expanded={isUnfolded} onClick={() => { fold(sessionId, !isUnfolded) }}>
      <StateDot state={running > 0 ? 'ongoing' : 'done'} />
      <span className={css.title}>{summary}</span>
      <IconChevronDownOutlineRegular size={14} />
    </button>
    {isUnfolded && <ul className={css.list}>
      {tasks.map(task => <TaskRow key={task.id} sessionId={sessionId} task={task} actions={actions} t={t} />)}
    </ul>}
  </div>
}

function TaskRow({ sessionId, task, actions, t }: {
  sessionId: SessionId
  task: Task
  actions: TaskActions
  t: Words
}) {
  const { run, isBusy, failure } = useAction()
  const { view, stop, putAway } = actions
  const look = useCallback(() => { run(() => view(sessionId, task)) }, [run, view, sessionId, task])
  const end = useCallback(() => { run(() => stop(sessionId, task.id)) }, [run, stop, sessionId, task.id])
  const clear = useCallback(() => { run(() => putAway(sessionId, task.id)) }, [run, putAway, sessionId, task.id])
  const kind = task.kind === 'command' ? t('task.command') : task.agentName
  const can = (action: Task['actions'][number]): boolean => task.actions.includes(action)
  return <li className={css.row} data-oa-task={task.kind}>
    <StateDot state={DOTS[task.status]} />
    <span className={css.title} title={task.title}>
      {task.title}{kind !== '' && <span className={css.kind}>{kind}</span>}
    </span>
    {can('follow-task') && <Button size="sm" disabled={isBusy} onClick={look}>{t('task.view')}</Button>}
    {can('stop-task') && <Button size="sm" disabled={isBusy} onClick={end}>{t('task.stop')}</Button>}
    {can('archive-task') && <Button size="sm" disabled={isBusy} onClick={clear}>{t('task.putAway')}</Button>}
    <Failure text={failure} />
  </li>
}

/** What the plugin gives the bar below a subagent's conversation. */
export interface TaskBarInjected {
  readonly hooks: {
    readonly opened: HostObservable<ReadonlyMap<SessionId, OpenedTask>>
    readonly states: TaskDockInjected['hooks']['states']
  }
  readonly stop: TaskActions['stop']
}

/** Props of the bar. */
export type TaskBarProps = PropsRuntime<'conversation.composer'> & InjectFace<TaskBarInjected> & PropsLocale<'oaAgentSessions'>

/**
 * Stand in for the composer of a subagent's conversation, which nobody can write to.
 * @param props - the subagent and what can be done with it.
 * @returns the bar.
 */
export function TaskBar({ sessionId, useOpened, useStates, stop, t }: TaskBarProps) {
  const task = useOpened(opened => opened.get(sessionId))
  const canStop = useStates((states) => {
    const listed = task === undefined ? undefined : states.get(task.owner)?.tasks?.find(candidate => candidate.id === task.taskId)
    return listed?.actions.includes('stop-task') === true
  })
  const { run, isBusy, failure } = useAction()
  const end = useCallback(() => { if (task !== undefined) run(() => stop(task.owner, task.taskId)) }, [run, stop, task])
  return <div className={css.bar} data-oa-task-bar="">
    <span className={css.title}>{t('task.readOnly')}</span>
    {canStop && <Button size="sm" variant="outline" disabled={isBusy} onClick={end}>{t('task.stop')}</Button>}
    <Failure text={failure} />
  </div>
}
