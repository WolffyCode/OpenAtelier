/** Above the composer: a row of pills for the goal, the subagents, the background commands and the to-do list. */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ComponentType, type KeyboardEvent, type ReactNode } from 'react'
import { IconGoalOutlineRegular, useDismissOnOutsidePointer, type AgentMarkProps } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { HostObservable, InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionStatus } from '@deepseek-ai/dsh-client-ui-session-status/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { TodoItem } from '@deepseek-ai/dsh-tool-todo/client'
import { GoalPanel, ScriptPanel, SubagentPanel, TodoPanel, type PillWords } from './PillPanels.tsx'
import type { GoalPhase, PillFacts, PillKey, PillTask } from './pills.ts'
import css from './PillDock.module.css'

/** What the plugin gives the pills of one conversation. */
export interface PillDockInjected {
  readonly hooks: {
    readonly pills: HostObservable<PillFacts>
    /** The pill open in each conversation. */
    readonly open: HostObservable<ReadonlyMap<SessionId, PillKey>>
    readonly status: HostObservable<ReadonlyMap<SessionId, SessionStatus>>
  }
  readonly sessionId: SessionId
  /** Draws the CLI a conversation runs on. */
  readonly Mark: ComponentType<AgentMarkProps>
  /** Open a pill of the conversation, or close the one that is. */
  readonly setOpen: (session: SessionId, key: PillKey | undefined) => void
  /** Put a goal into the composer to be changed there. */
  readonly editGoal: (draft: string) => void
}

/** Props of the row. */
export type PillDockProps = PropsRuntime<'conversation.input.dock'> & InjectFace<PillDockInjected> & PropsLocale<'oaPills'>

const NO_TODOS: readonly TodoItem[] = []
/** Between an open panel and the pills, and between it and the top of the conversation, in px. */
const PANEL_GAP = 12
/** Less room than this above the pills shows too little of a panel, in px. */
const LOWEST_PANEL = 96

const GOAL_STANDS: Readonly<Record<Exclude<GoalPhase, 'active'>, 'goal.resting' | 'goal.paused' | 'goal.blocked'>> = {
  resting: 'goal.resting', paused: 'goal.paused', blocked: 'goal.blocked',
}

function countOf(tasks: readonly PillTask[], status: PillTask['status']): number {
  return tasks.filter(task => task.status === status).length
}

/** A part of a pill, with the mark of a state before it. */
function Segment({ mark, children }: { readonly mark?: 'running' | 'failed' | false; readonly children: ReactNode }) {
  return <span className={css.segment}>
    {mark !== undefined && mark !== false && <i className={css.mark} data-state={mark} aria-hidden="true" />}
    {children}
  </span>
}

function TaskSegments({ tasks, words, t }: {
  readonly tasks: readonly PillTask[]
  readonly words: { readonly running: 'agents.running' | 'scripts.running'; readonly all: 'agents.all' | 'scripts.all' }
  readonly t: PillWords
}) {
  const running = countOf(tasks, 'running')
  const failed = countOf(tasks, 'failed')
  return <>
    {running > 0
      ? <Segment mark="running">{t(words.running, { count: running })}</Segment>
      : <Segment>{t(words.all, { count: tasks.length })}</Segment>}
    {failed > 0 && <Segment mark="failed">{t('failed', { count: failed })}</Segment>}
  </>
}

/** Keep the open panel over its own pill and inside the conversation; one too low for that has the panel cover the row and the composer. */
function usePlacement(isOpen: boolean) {
  const row = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const element = row.current
    const panel = element?.querySelector<HTMLElement>('[data-oa-pill-panel]')
    const pill = element?.querySelector<HTMLElement>('[data-oa-pill][aria-expanded=true]')
    if (!isOpen || !element || !panel || !pill) return
    panel.style.left = `${String(Math.max(0, Math.min(pill.offsetLeft, element.clientWidth - panel.offsetWidth)))}px`
    const view = element.closest('[data-conversation-scroll]')
    if (view === null) return
    const bounds = element.getBoundingClientRect()
    const around = view.getBoundingClientRect()
    const scale = bounds.height / element.offsetHeight || 1
    const above = (bounds.top - around.top) / scale
    const room = above - 2 * PANEL_GAP
    const isCovering = room < LOWEST_PANEL
    panel.style.top = isCovering ? `${String(PANEL_GAP - above)}px` : ''
    panel.style.bottom = isCovering ? 'auto' : ''
    panel.style.setProperty('--oa-pill-room', `${String(isCovering ? around.height / scale - 2 * PANEL_GAP : room)}px`)
  })
  return row
}

/**
 * Draw a pill for each thing the conversation has, and the panel of the one that is open.
 * @param props - the conversation's facts and what can be done with them.
 * @returns the row, or nothing.
 */
export function PillDock({ sessionId, input, usePills, useOpen, useStatus, useProjection, Mark, setOpen, editGoal, t }: PillDockProps) {
  const { tasks, goal, putAwayEnded } = usePills(facts => facts)
  const isAsked = useStatus(statuses => statuses.get(sessionId)?.pendingInteraction !== undefined)
  const todos = useProjection('todos') ?? NO_TODOS
  const agents = tasks.filter(task => task.kind === 'subagent')
  const scripts = tasks.filter(task => task.kind === 'command')
  const has: Readonly<Record<PillKey, boolean>> = {
    goal: goal !== undefined, agents: agents.length > 0, scripts: scripts.length > 0, todos: todos.length > 0,
  }
  const asked = useOpen(open => open.get(sessionId))
  const open = asked !== undefined && has[asked] ? asked : undefined
  const row = usePlacement(open !== undefined)
  const close = useCallback(() => { setOpen(sessionId, undefined) }, [setOpen, sessionId])
  useDismissOnOutsidePointer(row, open !== undefined, close)
  const [now, setNow] = useState(Date.now)
  const isTimed = open === 'goal' && goal?.since !== undefined || open === 'scripts' && countOf(scripts, 'running') > 0
  useEffect(() => {
    if (!isTimed) return
    setNow(Date.now())
    const timer = setInterval(() => { setNow(Date.now()) }, 1000)
    return () => { clearInterval(timer) }
  }, [isTimed])
  const leave = useCallback((event: KeyboardEvent) => {
    if (event.key !== 'Escape' || open === undefined) return
    // The composer would stop the turn with the same key.
    event.stopPropagation()
    close()
  }, [open, close])
  const edit = useCallback((draft: string) => {
    close()
    editGoal(draft)
  }, [close, editGoal])
  if (!Object.values(has).includes(true)) return null

  const pill = (key: PillKey, children: ReactNode) => has[key] && <button type="button" className={`${css.pill} ${key === 'goal' ? css.goalPill : ''}`}
    data-oa-pill={key} aria-expanded={open === key} onClick={() => { setOpen(sessionId, open === key ? undefined : key) }}>
    {children}
  </button>
  const done = todos.filter(todo => todo.status === 'completed').length
  return <div ref={row} className={css.row} data-oa-pills="" onKeyDown={leave}>
    {open !== undefined && <div className={`${css.panel} ${open === 'goal' ? css.goalPanel : ''}`} data-oa-pill-panel={open}>
      {open === 'goal' && goal !== undefined
        && <GoalPanel goal={goal} now={now} isAsked={isAsked} hasDraft={input.phase !== 'plain' || input.draft.trim() !== ''} edit={edit} t={t} />}
      {open === 'agents' && <SubagentPanel sessionId={sessionId} Mark={Mark} tasks={agents} putAwayEnded={putAwayEnded} close={close} t={t} />}
      {open === 'scripts' && <ScriptPanel tasks={scripts} now={now} t={t} />}
      {open === 'todos' && <TodoPanel todos={todos} t={t} />}
    </div>}
    {goal !== undefined && pill('goal', <>
      <span className={`${css.segment} ${css.goalText}`}><IconGoalOutlineRegular size={14} /><em>{goal.text}</em></span>
      {goal.phase !== 'active' && <Segment mark={goal.phase === 'blocked' && 'failed'}>{t(GOAL_STANDS[goal.phase])}</Segment>}
    </>)}
    {pill('agents', <TaskSegments tasks={agents} words={{ running: 'agents.running', all: 'agents.all' }} t={t} />)}
    {pill('scripts', <TaskSegments tasks={scripts} words={{ running: 'scripts.running', all: 'scripts.all' }} t={t} />)}
    {pill('todos', <Segment mark={todos.some(todo => todo.status === 'in_progress') && 'running'}>
      {t('todos', { done, total: todos.length })}
    </Segment>)}
  </div>
}
