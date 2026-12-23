/** The line of the conversation where the agent started a subagent, which leads to what the subagent does. */
import { useCallback, type ReactNode } from 'react'
import { AgentMark } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { HostObservable, InjectFace, PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import { ToolRow, type ToolCallViewProps, type ToolRowState } from '@deepseek-ai/dsh-client-ui-tool/client'
import { isCutShort, type CutShort, type PillFacts, type PillTask } from '../dock/pills.ts'
import { Failure, useAction } from '../extensions/action.tsx'
import { TASK_CALL } from '../transcript/tool-call.ts'

/** The calls that start a subagent: an agent of the directory's, and DSH's own two. */
export const SUBAGENT_CALLS = [TASK_CALL, 'subagent', 'subagent_fork'] as const

/** What the plugin gives the line. */
export interface TaskCallInjected {
  readonly hooks: { readonly pills: HostObservable<PillFacts> }
  /** A link to a Session still works after it leaves this task list. */
  readonly showChild: (id: string) => Promise<void>
  /** Says that a subagent failed, and why. */
  readonly failed: (title: string, reason: string) => string
  /** Says what cut a subagent short. */
  readonly cutShort: (status: CutShort) => string
}

/** Props of the line. */
export type TaskCallProps = ToolCallViewProps & InjectFace<TaskCallInjected> & PropsLocale<'conversation'>

const MARK_PX = 14

const TASK_STATES: Readonly<Record<PillTask['status'], ToolRowState>> = {
  running: 'running', completed: 'ok', failed: 'error', stopped: 'stopped', 'output-limit': 'stopped', 'blocked': 'stopped',
}

function callState({ phase, block }: Pick<TaskCallProps, 'phase' | 'block'>): ToolRowState {
  if (phase === 'preparing') return 'preparing'
  if (!('kind' in block)) return 'running'
  if (block.error?.code === 'interrupted') return 'stopped'
  return block.isError ? 'error' : 'ok'
}

function firstLine(text: string): string {
  return text.trimStart().split(/\r?\n/u, 1)[0] ?? ''
}

/** Finds the subagent a call started: the call of a directory's agent tells its id, the result of DSH's the name it goes by. */
function startedBy(block: TaskCallProps['block']): (task: PillTask) => boolean {
  const taskId = block.args.text('taskId')
  if (taskId !== undefined) return ({ id }) => id === taskId
  const meta = 'kind' in block ? block.meta : undefined
  const started: unknown = typeof meta === 'object' && meta !== null ? Reflect.get(meta, 'name') : undefined
  return ({ name }) => name !== undefined && name === started
}

/** What cut the subagent short, or the call before there was one. */
function cutOf(state: ToolRowState, task: PillTask | undefined): CutShort | undefined {
  if (state !== 'stopped') return undefined
  return task !== undefined && isCutShort(task.status) ? task.status : 'stopped'
}

/**
 * Draw the call as any other step. Pressing it opens the subagent beside, or what came back once it can no longer be opened.
 * @param props - the call, the conversation's subagents, and copy.
 * @returns the line.
 */
export function TaskCall({
  sessionId, toolName, phase, block, usePills, showChild, failed, cutShort, useDisclosure, inspect, t,
}: TaskCallProps): ReactNode {
  const task = usePills(facts => facts.tasks.find(startedBy(block)))
  const child = block.args.text('childSessionId')
  const view = task?.view ?? (child ? () => showChild(child) : undefined)
  const { run, failure } = useAction()
  // A line that leads elsewhere has nothing to unfold. The subagent may be listed only after the line is drawn, so the same
  // hooks run before and after.
  const useRow = useCallback((): ReturnType<typeof useDisclosure> => {
    const own = useDisclosure()
    return view === undefined ? own : { expanded: false, setExpanded: () => {}, toggle: () => { run(view) } }
  }, [useDisclosure, run, view])
  const described = firstLine(block.args.text('description') ?? '')
  const title = described === '' ? firstLine(block.args.text('prompt') ?? '') || (block.args.text('name') ?? '') : described
  const said = 'kind' in block ? block.content.flatMap(part => part.type === 'text' ? [part.text] : []).join('\n') : ''
  const called = callState({ phase, block })
  // Stopping the main conversation ends the call and not always the subagent: Codex lets its own go on.
  const state = task === undefined || called === 'error' ? called : TASK_STATES[task.status]
  const cut = cutOf(state, task)
  const reason = called === 'error' ? firstLine(said) : ''
  return <div data-oa-task-call="">
    <ToolRow t={t} variant="others" toolName={toolName} state={state} icon={<AgentMark sessionId={sessionId} size={MARK_PX} />}
      title={t(toolName === 'subagent_fork' ? 'tool.title.subagentFork' : 'tool.title.subagent')} summary={cut === undefined ? title : `${title} · ${cutShort(cut)}`}
      errorSummary={state === 'error' ? failed(title, reason) : null}
      // Without words of its own where it leads elsewhere, or a find would count what the line never shows.
      output={view === undefined ? said || null : ''} useDisclosure={useRow}
      inspect={view === undefined ? inspect : undefined} />
    <Failure text={failure} />
  </div>
}
