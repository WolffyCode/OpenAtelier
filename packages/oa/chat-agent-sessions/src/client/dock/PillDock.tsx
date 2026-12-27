/** Above the composer: a row of pills for the goal, the subagents, the background commands and the to-do list. */
import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState, type ComponentType, type KeyboardEvent, type ReactNode } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import { errorMessage } from '@deepseek-ai/dsh-error'
import { IconGoalOutlineRegular, useDismissOnOutsidePointer, type AgentMarkProps } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { HostObservable, InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionStatus } from '@deepseek-ai/dsh-client-ui-session-status/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { TodoItem } from '@deepseek-ai/dsh-tool-todo/client'
import { GoalPanel, ScriptPanel, SubagentPanel, TodoPanel, type PillWords } from './PillPanels.tsx'
import { LoadedChangedFile, type ChangesDiff } from '@deepseek-ai/dsh-client-ui-deliverables/client'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'
import { ForkButton, type ForkInjected } from '../history/ForkAction.tsx'
import type { SessionState, WorkspaceFile } from '@openatelier/agent-contracts/public'
import type { GoalPhase, PillFacts, PillKey, PillTask } from './pills.ts'
import css from './PillDock.module.css'

/** What the plugin gives the pills of one conversation. */
export interface PillDockInjected {
  readonly hooks: {
    readonly entries: ForkInjected['hooks']['entries']
    readonly states: HostObservable<ReadonlyMap<SessionId, SessionState>>
    readonly pills: HostObservable<PillFacts>
    /** The pill open in each conversation. */
    readonly open: HostObservable<ReadonlyMap<SessionId, PillKey>>
    readonly status: HostObservable<ReadonlyMap<SessionId, SessionStatus>>
  }
  readonly fork: ForkInjected['fork']
  readonly forkWords: TranslateNS<'oaAgentSessions'>
  readonly fileWords: TranslateNS<'deliverables'>
  readonly openResource: (url: string) => void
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

function Totals({ additions, deletions }: { readonly additions: number; readonly deletions: number }) {
  return <><span className={css.added}>+{additions}</span><span className={css.removed}>−{deletions}</span></>
}

function comparisonOf(file: WorkspaceFile): ChangesDiff {
  const name = { path: file.path, display: file.path }
  if (file.status === 'binary') return { ...name, kind: 'binary' }
  if (file.status === 'too_large') return { ...name, kind: 'oversized' }
  return { ...name, kind: 'text', before: file.before, after: file.after, coarse: false,
    hunks: file.hunks.map(hunk => ({ ...hunk, lines: [...hunk.lines] })) }
}

type FileActions = Pick<PillDockInjected, 'sessionId' | 'openResource' | 'fileWords'>

/** Bootstrap only until a collapsed row has been laid out with the current shell font. */
const INITIAL_FILE_HEIGHT = 66
const FILE_GAP_PX = 6
const FILE_OVERSCAN = 3

const WorkspaceRow = memo(function WorkspaceRow({ file, expanded, toggle, sessionId, openResource, fileWords }: FileActions & {
  file: WorkspaceFile
  expanded: boolean
  toggle: (path: string) => void
}) {
  return <LoadedChangedFile t={fileWords} openResource={openResource} sessionId={sessionId} toggle={toggle}
    expanded={expanded} comparison={comparisonOf(file)} cwd={file.cwd} added={file.additions} deleted={file.deletions} />
})

function WorkspaceFiles({ files, ...actions }: FileActions & { files: readonly WorkspaceFile[] }) {
  const scroller = useRef<HTMLDivElement>(null)
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set())
  const toggle = useCallback((path: string) => {
    setExpanded((before) => {
      const next = new Set(before)
      if (!next.delete(path)) next.add(path)
      return next
    })
  }, [])
  const getItemKey = useCallback((index: number) => files[index]?.path ?? index, [files])
  const collapsed = useRef(INITIAL_FILE_HEIGHT)
  const list = useVirtualizer({
    count: files.length, getItemKey, getScrollElement: () => scroller.current,
    estimateSize: () => collapsed.current, gap: FILE_GAP_PX, overscan: FILE_OVERSCAN,
  })
  // Use a rendered row so changes to --oa-shell-font-delta, padding and borders are all included.
  const visible = list.getVirtualItems()
  const sample = visible.find(item => !expanded.has(String(item.key)))?.index
  useLayoutEffect(() => {
    const root = scroller.current
    if (sample === undefined || !root) return
    const row = root.querySelector<HTMLElement>('[data-index="' + String(sample) + '"]')
    if (!row) return
    const measure = () => {
      const height = row.offsetHeight
      if (!height || height === collapsed.current) return
      collapsed.current = height
      list.measure()
      for (const item of root.querySelectorAll<HTMLElement>('[data-index]')) list.measureElement(item)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(row)
    return () => { observer.disconnect() }
  }, [list, sample])
  return <div ref={scroller} className={css.files} data-workspace-files="">
    <div className={css.fileList} style={{ height: list.getTotalSize() }}>
      {visible.map((row) => {
        const file = files[row.index]
        if (!file) return null
        return <div key={row.key} data-index={row.index} ref={list.measureElement} className={css.fileRow}
          style={{ transform: `translateY(${String(row.start)}px)` }}>
          <WorkspaceRow {...actions} file={file} expanded={expanded.has(file.path)} toggle={toggle} />
        </div>
      })}
    </div>
  </div>
}

function WorkspacePanel({ workspace, t, ...actions }: {
  readonly workspace: NonNullable<PillFacts['workspace']>
  readonly t: PillWords
} & FileActions) {
  const [result, setResult] = useState<{ failed: boolean; files?: readonly WorkspaceFile[] }>()
  useEffect(() => {
    const reader = new AbortController()
    workspace.files(reader.signal).then((files) => {
      if (!reader.signal.aborted) setResult({ failed: false, files })
    }).catch(() => {
      if (!reader.signal.aborted) setResult(previous => ({ ...previous, failed: true }))
    })
    return () => { reader.abort() }
  }, [workspace])
  if (!result) return <div className={css.output}>{t('workspace.loading')}</div>
  if (!result.files) return <div className={css.output} role="alert">{t('workspace.failed')}</div>
  return <div className={css.workspace}>
    <div><strong>{t('workspace.title')}</strong>{result.failed && <span className={css.refresh} role="alert">{t('workspace.refresh')}</span>}</div>
    <WorkspaceFiles files={result.files} {...actions} />
  </div>
}

/** A failed stop belongs to the command, even while the panel is closed or its live row is gone. */
function useScripts(session: SessionId, tasks: readonly PillTask[]): PillTask[] {
  const [errors, setErrors] = useState<readonly { session: SessionId; id: string; title: string; detail: string; text: string }[]>([])
  const scripts: PillTask[] = []
  const clear = (id: string) => { setErrors(all => all.filter(item => item.session !== session || item.id !== id)) }
  const failures = errors.filter(item => item.session === session)
  for (const task of tasks) {
    if (task.kind !== 'command') continue
    const { id, title, detail, stop } = task
    const failure = failures.find(item => item.id === id)
    scripts.push({
      ...task,
      ...failure && { stopFailure: failure.text, ...task.status !== 'running' && { dismissFailure: () => { clear(id) } } },
      ...stop && { stop: async () => {
        try { await stop(); clear(id) } catch (error) {
          const text = errorMessage(error)
          setErrors(all => [...all.filter(item => item.session !== session || item.id !== id), { session, id, title, detail, text }])
        }
      } },
    })
  }
  for (const { id, title, detail, text } of failures) {
    if (!scripts.some(item => item.id === id)) scripts.push({
      id, title, detail, kind: 'command', status: 'stopped', stopFailure: text, dismissFailure: () => { clear(id) },
    })
  }
  return scripts
}

/**
 * Draw a pill for each thing the conversation has, and the panel of the one that is open.
 * @param props - the conversation's facts and what can be done with them.
 * @returns the row, or nothing.
 */
export function PillDock({
  useEntries, useStates, fork, forkWords,
  sessionId, openResource, fileWords, input, usePills, useOpen, useStatus, useProjection, Mark, setOpen, editGoal, t,
}: PillDockProps) {
  const { tasks, goal, putAwayEnded, workspace } = usePills(facts => facts)
  const isAsked = useStatus(statuses => statuses.get(sessionId)?.pendingInteraction !== undefined)
  const todos = useProjection('todos') ?? NO_TODOS
  const agents = tasks.filter(task => task.kind === 'subagent')
  const scripts = useScripts(sessionId, tasks)
  const has: Readonly<Record<PillKey, boolean>> = {
    workspace: workspace !== undefined, goal: goal !== undefined,
    agents: agents.length > 0, scripts: scripts.length > 0, todos: todos.length > 0,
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
  const allowed = useEntries(entries => entries.get(sessionId)?.actions.includes('fork'))
  const running = useStates(states => states.get(sessionId)?.turn != null)
  const showFork = allowed && running
  if (!showFork && !Object.values(has).includes(true)) return null

  const pill = (key: PillKey, children: ReactNode) => has[key] && <button type="button" className={`${css.pill} ${key === 'goal' ? css.goalPill : ''}`}
    data-oa-pill={key} aria-expanded={open === key} onClick={() => { setOpen(sessionId, open === key ? undefined : key) }}>
    {children}
  </button>
  const done = todos.filter(todo => todo.status === 'completed').length
  return <div ref={row} className={css.row} data-oa-pills="" onKeyDown={leave}>
    {showFork && <ForkButton sessionId={sessionId} fork={fork} t={forkWords} />}
    {open !== undefined && <div className={`${css.panel} ${open === 'goal' ? css.goalPanel : ''}`} data-oa-pill-panel={open}>
      {open === 'goal' && goal !== undefined
        && <GoalPanel goal={goal} now={now} isAsked={isAsked} hasDraft={input.phase !== 'plain' || input.draft.trim() !== ''} edit={edit} t={t} />}
      {open === 'agents' && <SubagentPanel sessionId={sessionId} Mark={Mark} tasks={agents} putAwayEnded={putAwayEnded} close={close} t={t} />}
      {open === 'workspace' && workspace && <WorkspacePanel key={sessionId} workspace={workspace} t={t}
        sessionId={sessionId} openResource={openResource} fileWords={fileWords} />}
      {open === 'scripts' && <ScriptPanel tasks={scripts} now={now} t={t} />}
      {open === 'todos' && <TodoPanel todos={todos} t={t} />}
    </div>}
    {goal !== undefined && pill('goal', <>
      <span className={`${css.segment} ${css.goalText}`}><IconGoalOutlineRegular size={14} /><em>{goal.text}</em></span>
      {goal.phase !== 'active' && <Segment mark={goal.phase === 'blocked' && 'failed'}>{t(GOAL_STANDS[goal.phase])}</Segment>}
    </>)}
    {workspace && pill('workspace', <span className={css.segment} title={t('workspace.title')}>
      <Totals additions={workspace.additions} deletions={workspace.deletions} />
    </span>)}
    {pill('agents', <TaskSegments tasks={agents} words={{ running: 'agents.running', all: 'agents.all' }} t={t} />)}
    {pill('scripts', <TaskSegments tasks={scripts} words={{ running: 'scripts.running', all: 'scripts.all' }} t={t} />)}
    {pill('todos', <Segment mark={todos.some(todo => todo.status === 'in_progress') && 'running'}>
      {t('todos', { done, total: todos.length })}
    </Segment>)}
  </div>
}
