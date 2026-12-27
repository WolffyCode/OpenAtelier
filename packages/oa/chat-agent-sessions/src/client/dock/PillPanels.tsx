/** What opens above a pill: the goal, the subagents, the background commands, the to-do list. */
import { useCallback, useEffect, useState, type ComponentType, type MouseEvent, type ReactNode } from 'react'
import {
  IconCloseOutlineRegular, IconArchiveOutlineRegular, IconCheckOutlineRegular, IconEditOutlineRegular, IconPauseOutlineRegular,
  IconPlayOutlineRegular,
  IconStopFillRegular, IconTerminalOutlineRegular, IconTrashOutlineRegular, Tooltip, type AgentMarkProps,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { TodoItem } from '@deepseek-ai/dsh-tool-todo/client'
import { Icon } from '@openatelier/ui-brand/client/icons'
import { DetachConfirmation } from '../DetachConfirmation.tsx'
import { Failure, useAction } from '../action.tsx'
import { durationWords } from './duration.ts'
import type { OaPillsKey } from './locales.ts'
import { CUT_SHORT, goalTime, isCutShort, type GoalPhase, type PillFacts, type PillGoal, type PillTask } from './pills.ts'
import css from './PillDock.module.css'

/** Copy of the pills. */
export type PillWords = TranslateNS<'oaPills'>

const ICON_PX = 14

/** A small button that says what it does when it is pointed at. */
function IconButton({ label, alwaysVisible, isDisabled = false, hint, onPress, children }: {
  readonly label: string
  readonly alwaysVisible?: boolean
  readonly isDisabled?: boolean
  /** Why it cannot be pressed. */
  readonly hint?: string | undefined
  readonly onPress: () => void
  readonly children: ReactNode
}) {
  const press = useCallback((event: MouseEvent): void => {
    event.stopPropagation()
    if (!isDisabled) onPress()
  }, [isDisabled, onPress])
  return <Tooltip portal label={hint ?? label} side="top">
    <button type="button" className={css.iconButton} data-on-hover={!alwaysVisible || undefined}
      aria-label={label} aria-disabled={isDisabled || undefined} onClick={press}>{children}</button>
  </Tooltip>
}

const GOAL_TITLES: Readonly<Record<GoalPhase, OaPillsKey>> = {
  active: 'goal.title.active', resting: 'goal.title.resting', paused: 'goal.title.paused', blocked: 'goal.title.blocked',
}

/** Why the goal cannot be paused, resumed or ended now. */
function heldBy(isAsked: boolean, isTurnInWay: boolean, t: PillWords): string | undefined {
  if (isAsked) return t('goal.answerFirst')
  return isTurnInWay ? t('goal.stopFirst') : undefined
}

/**
 * The goal in full, how it stands and what can be done with it.
 * @param props - the goal, the time, whether an answer is waited for, and whether the composer holds a text that editing would replace.
 * @returns the content of the panel.
 */
export function GoalPanel({ goal, now, isAsked, hasDraft, edit, t }: {
  readonly goal: PillGoal
  readonly now: number
  /** The agent waits for an answer of the user's. */
  readonly isAsked: boolean
  readonly hasDraft: boolean
  readonly edit: (draft: string) => void
  readonly t: PillWords
}) {
  const { run, isBusy, failure } = useAction()
  const { text, phase, reason, draft, pause, resume, clear } = goal
  const used = goalTime(goal, now)
  const toggle = phase === 'active' ? pause : resume
  const held = heldBy(isAsked, goal.isTurnInWay === true, t)
  const isHeld = isBusy || held !== undefined
  const change = useCallback(() => { edit(draft) }, [edit, draft])
  const end = useCallback(() => { run(clear) }, [run, clear])
  const turn = useCallback(() => { if (toggle !== undefined) run(toggle) }, [run, toggle])
  return <div className={css.goal}>
    <div className={css.goalHead}>
      <b>{t(GOAL_TITLES[phase])}</b>
      {used !== undefined && <span className={css.goalUsed}>{t('goal.used', { time: durationWords(used, t) })}</span>}
      <span className={css.goalActions}>
        <IconButton label={t('goal.edit')} isDisabled={hasDraft} hint={hasDraft ? t('goal.hasDraft') : undefined} onPress={change}>
          <IconEditOutlineRegular size={ICON_PX} />
        </IconButton>
        <IconButton label={t('goal.clear')} isDisabled={isHeld} hint={held} onPress={end}><IconTrashOutlineRegular size={ICON_PX} /></IconButton>
        {toggle !== undefined && <IconButton label={t(phase === 'active' ? 'goal.pause' : 'goal.resume')} isDisabled={isHeld} hint={held} onPress={turn}>
          {phase === 'active' ? <IconPauseOutlineRegular size={ICON_PX} /> : <IconPlayOutlineRegular size={ICON_PX} />}
        </IconButton>}
      </span>
    </div>
    <p>{text}</p>
    {reason !== undefined && <dl><dt>{t('goal.reason')}</dt><dd>{reason}</dd></dl>}
    <Failure text={failure} />
  </div>
}

/** One subagent or command: its icon with the state, two lines, and what can be done with it while it is pointed at. */
function TaskRow({ task, icon, detail, onPress, t }: {
  readonly task: PillTask
  readonly icon: ReactNode
  readonly detail: ReactNode
  readonly onPress?: (() => void) | undefined
  readonly t: PillWords
}) {
  const { run, isBusy, failure } = useAction()
  const { title, status, stop, putAway, detach } = task
  const [asking, ask] = useState(false)
  const separate = useCallback(() => { ask(true) }, [])
  const cancel = useCallback(() => { ask(false) }, [])
  const confirm = useCallback(() => {
    if (detach === undefined) return
    run(async () => {
      await detach()
      ask(false)
      onPress?.()
    })
  }, [detach, onPress, run])
  const end = useCallback(() => { if (stop !== undefined) run(stop) }, [run, stop])
  const clear = useCallback(() => { if (putAway !== undefined) run(putAway) }, [run, putAway])
  const words = <>
    <span className={css.icon} data-state={status}>{icon}</span>
    <span className={css.lines}>
      <span className={css.name}>{title}</span>
      {detail !== '' && <span className={css.detail}>{detail}</span>}
    </span>
  </>
  const main = onPress === undefined
    ? <div className={css.taskMain} title={title}>{words}</div>
    : <button type="button" className={css.taskMain} title={title} onClick={onPress}>{words}</button>
  return <li data-oa-task={task.kind}>
    {asking ? <DetachConfirmation styles={css} prompt={t('detach.ask', { name: title })} action={t('detach.confirm')}
      impact={t('detach.keep')} cancel={t('operation.cancel')} busy={isBusy} onConfirm={confirm} onCancel={cancel} />
      : <div className={css.taskRow}>
        {main}
        {detach !== undefined && <IconButton label={t('detach.confirm')} isDisabled={isBusy} onPress={separate}>
          <Icon name="unlink" size={ICON_PX} />
        </IconButton>}
        {stop !== undefined && <IconButton label={t('stop')} isDisabled={isBusy} onPress={end}><IconStopFillRegular size={ICON_PX} /></IconButton>}
        {task.dismissFailure && <IconButton alwaysVisible label={t('putAway')} onPress={task.dismissFailure}><IconCloseOutlineRegular size={ICON_PX} /></IconButton>}
        {putAway !== undefined && <IconButton label={t('putAway')} isDisabled={isBusy} onPress={clear}>
          <IconArchiveOutlineRegular size={ICON_PX} />
        </IconButton>}
      </div>}
    <Failure text={task.stopFailure ?? failure} />
  </li>
}

/** How a subagent ended, where that is more than that it did, before what is known of it. */
function detailOf({ status, detail }: PillTask, t: PillWords): ReactNode {
  const after = detail === '' ? '' : ` · ${detail}`
  if (status === 'failed') return <em>{t('agents.failed')}{after}</em>
  return isCutShort(status) ? `${t(CUT_SHORT[status])}${after}` : detail
}

/**
 * The subagents, each of which leads to its own conversation.
 * @param props - the subagents, how those that ended are put away, their conversation, what draws the CLI of one,
 * and how the panel is closed once one was opened.
 * @returns the content of the panel.
 */
export function SubagentPanel({ tasks, putAwayEnded, sessionId, Mark, close, t }: {
  readonly tasks: readonly PillTask[]
  readonly putAwayEnded: PillFacts['putAwayEnded']
  readonly sessionId: SessionId
  readonly Mark: ComponentType<AgentMarkProps>
  readonly close: () => void
  readonly t: PillWords
}) {
  const { run, isBusy, failure } = useAction()
  const hasEnded = tasks.some(({ putAway }) => putAway !== undefined)
  const clear = useCallback(() => {
    run(async () => {
      const left = await putAwayEnded?.() ?? []
      const names = left.map(({ title, reason }) => t('agents.leftOne', { title, reason })).join(t('agents.sep'))
      if (left.length > 0) throw /* plain-error: Said to the user under the button. */ new Error(t('agents.notCleared', { names }))
    })
  }, [run, putAwayEnded, t])
  const look = (view: () => Promise<void>) => () => {
    run(async () => {
      await view()
      close()
    })
  }
  return <>
    {hasEnded && <>
      <button type="button" className={css.wide} disabled={isBusy} onClick={clear}><IconArchiveOutlineRegular size={ICON_PX} />{t('agents.clear')}</button>
      <hr />
    </>}
    <ul>{tasks.map(task => <TaskRow key={task.id} task={task} icon={<Mark sessionId={task.session ?? sessionId} size={ICON_PX} />}
      detail={detailOf(task, t)}
      onPress={task.view === undefined ? undefined : look(task.view)} t={t} />)}</ul>
    <Failure text={failure} />
  </>
}

function ScriptRow({ task, now, t }: { readonly task: PillTask; readonly now: number; readonly t: PillWords }) {
  const { watchOutput, output, detail, startedAt, status } = task
  const [isOpen, setOpen] = useState(false)
  const [watch] = useState(() => watchOutput)
  useEffect(() => isOpen ? watch?.() : undefined, [isOpen, watch])
  const time = status === 'running' && startedAt !== undefined ? durationWords(now - startedAt, t) : ''
  const toggle = useCallback(() => { setOpen(open => !open) }, [])
  return <>
    <TaskRow task={task} icon={<IconTerminalOutlineRegular size={ICON_PX} />} t={t} onPress={watchOutput === undefined ? undefined : toggle}
      detail={<>{detail !== '' && <code>{detail}</code>}{detail !== '' && time !== '' && ' · '}{time}</>} />
    {isOpen && output !== undefined && output !== '' && <li className={css.output}><span>{t('scripts.output')}</span><pre>{output}</pre></li>}
  </>
}

/**
 * The background commands, with the output of one whose agent shows it.
 * @param props - the commands and the time.
 * @returns the content of the panel.
 */
export function ScriptPanel({ tasks, now, t }: { readonly tasks: readonly PillTask[]; readonly now: number; readonly t: PillWords }) {
  return <ul>{tasks.map(task => <ScriptRow key={task.id} task={task} now={now} t={t} />)}</ul>
}

/**
 * The to-do list, with what is done crossed out.
 * @param props - the list.
 * @returns the content of the panel.
 */
export function TodoPanel({ todos, t }: { readonly todos: readonly TodoItem[]; readonly t: PillWords }) {
  return <ul className={css.todos}>{todos.map(({ content, status }, index) => <li key={`${String(index)} ${content}`} data-status={status}>
    <span className={css.todoMark} role="img" aria-label={t(`todo.${status}`)}>
      {status === 'completed' && <IconCheckOutlineRegular size={ICON_PX} />}
      {status !== 'completed' && <i className={status === 'in_progress' ? css.mark : css.circle} data-state="running" />}
    </span>
    <span className={css.todoText}>{content}</span>
  </li>)}</ul>
}
