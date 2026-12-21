/** The line of the conversation where the agent started a subagent, which leads to what the subagent does. */
import { useCallback, type ReactNode } from 'react'
import { Button, StateDot } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ToolCallViewProps } from '@deepseek-ai/dsh-client-ui-tool/client'
import { Failure, useAction } from '../extensions/action.tsx'
import css from './TaskCall.module.css'
import { DOTS, type TaskActions, type TaskDockInjected } from './TaskDock.tsx'

/** What the plugin gives the line. */
export interface TaskCallInjected {
  readonly hooks: Pick<TaskDockInjected['hooks'], 'states'>
  readonly view: TaskActions['view']
}

/** Props of the line. */
export type TaskCallProps = ToolCallViewProps & InjectFace<TaskCallInjected> & PropsLocale<'oaAgentSessions'>

function outcomeOf({ phase, block }: Pick<TaskCallProps, 'phase' | 'block'>): 'ongoing' | 'done' | 'error' {
  if (phase !== 'result' || !('kind' in block)) return 'ongoing'
  return block.isError ? 'error' : 'done'
}

/**
 * Draw the call: who does what, what came back, and the way to the subagent while it can be looked at.
 * @param props - the call, the conversation's tasks and how one is shown.
 * @returns the line.
 */
export function TaskCall({ sessionId, phase, block, useStates, view, t }: TaskCallProps): ReactNode {
  const agent = block.args.text('name') ?? ''
  const description = block.args.text('description') ?? ''
  const taskId = block.args.text('taskId')
  const task = useStates(states => states.get(sessionId)?.tasks?.find(({ id }) => id === taskId))
  const { run, isBusy, failure } = useAction()
  const look = useCallback(() => { if (task !== undefined) run(() => view(sessionId, task)) }, [run, view, sessionId, task])
  const said = 'kind' in block ? block.content.flatMap(part => part.type === 'text' ? [part.text] : []).join('\n') : ''
  return <div className={css.call} data-oa-task-call="">
    <div className={css.line}>
      <StateDot state={task === undefined ? outcomeOf({ phase, block }) : DOTS[task.status]} />
      <span className={css.title} title={description}>{t('task.subagent')}{agent !== '' && ` ${agent}`} · {description}</span>
      {task?.actions.includes('follow-task') === true
        && <Button size="sm" variant="outline" disabled={isBusy} onClick={look}>{t('task.view')}</Button>}
    </div>
    {said !== '' && <details className={css.said}><summary>{t('task.said')}</summary><div>{said}</div></details>}
    <Failure text={failure} />
  </div>
}
