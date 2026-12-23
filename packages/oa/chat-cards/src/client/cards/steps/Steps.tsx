/** An identified series of steps with recorded command output. */
import type { AgentSessionsService } from '@openatelier/chat-agent-sessions/client/service'
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import type { ChatCard, ChatCardProps, FenceReading } from '../../../contract.ts'
import { fieldsOf, lineOf, listOf, wordOf } from '../../model/fields.ts'
import { readJson } from '../../model/json.ts'
import { CardButton, CardFrame, CardHead, OnceButton, Rows, type RowItem } from '../../view/parts/index.ts'
import css from './steps.module.css'

const states = { done: 'passed', running: 'running', blocked: 'failed', stopped: 'skipped', waiting: 'waiting' } as const
interface Step {
  name: string
  status: keyof typeof states
  reason: string | undefined
  call: string | undefined
  task: string | undefined
  action: string | undefined
}
interface Steps { id: string; steps: Step[] }
const id = '@openatelier/chat-cards/steps'

/** Parse a complete progress update. @param body - JSON. @param growing - stream state. @returns the current list. */
export function readSteps(body: string, growing: boolean): FenceReading<Steps> | undefined {
  const raw = fieldsOf(readJson(body, growing))
  const key = lineOf(raw.id)
  const steps: Step[] = []
  for (const input of listOf(raw.steps).slice(0,128)) {
    const item = fieldsOf(input)
    const name = lineOf(item.name)
    const status = wordOf(item.status, ['done','running','blocked','stopped','waiting'] as const)
    if (!name || !status) {
      if (!growing) return undefined
      break
    }
    steps.push({ name, status, reason: lineOf(item.reason), call: lineOf(item.callId),
      task: lineOf(item.taskId), action: lineOf(item.action) })
  }
  return key && steps.length ? { kind: 'card', data: { id:key, steps } } : undefined
}

type Props = ChatCardProps<Steps,'oaSteps'>

function Body({ step, output, actions, t, restart }: Pick<Props,'actions'|'t'> & {
  step: Step
  output: string | undefined
  restart: (step: Step) => Promise<boolean>
}) {
  const again = useCallback(() => restart(step), [restart,step])
  const ask = useCallback(() => actions.send(t('ask',{ reason:step.reason ?? step.name })), [actions,t,step])
  return <div className={css.detail}>
    {step.reason && <p>{step.reason}</p>}
    {output && <pre>{output.split('\n').slice(-6).join('\n')}</pre>}
    {step.status !== 'running' && <OnceButton label={step.action ?? t('again')} sentLabel={t('asked')} onSend={again} />}
    {step.status === 'blocked' && <OnceButton label={t('help')} sentLabel={t('asked')} onSend={ask} />}
  </div>
}

function View({ data, actions, t, isLatest, activity, sessions, sessionId, isWriting }: Props & { sessions: AgentSessionsService }) {
  const subscribe = useCallback((notify: () => void) => sessions.states.subscribe(notify),[sessions])
  const snapshot = useCallback(() => sessions.states.getSnapshot().get(sessionId),[sessions,sessionId])
  const session = useSyncExternalStore(subscribe,snapshot)
  const [stopped, markStopped] = useState<string>()
  const currentTask = (taskId: string | undefined) => session?.tasks?.find(task =>
    task.id === taskId && task.kind === 'command' && task.status === 'running')
  const task = currentTask(data.steps.find(step => step.status === 'running')?.task)
  const stop = useCallback(async () => {
    if (!task || !await sessions.stopCommand(sessionId,task.id)) return false
    markStopped(task.id)
    return actions.send(t('halt'))
  }, [task, sessions, sessionId, actions, t])
  const [expanded, show] = useState(false)
  const [all, expand] = useState(false)
  const [reset, resume] = useState<number>()
  const [now, update] = useState(Date.now)
  const restart = useCallback(async (step: Step) => {
    const ok = await actions.send(t('restart',{ name:step.name }))
    if (ok) resume(data.steps.indexOf(step))
    return ok
  },[actions,t,data])
  const steps = data.steps.map((step,i) => {
    if (reset !== undefined && i > reset) return { ...step, status:'waiting' as const }
    const record = step.call && activity?.get(step.call)
    if (step.status === 'running' && stopped && step.task === stopped) return { ...step, status:'stopped' as const }
    if (step.status === 'running' && !isWriting && (!record || record.end !== undefined) && !currentTask(step.task) && !session?.turn) return { ...step, status:'stopped' as const }
    return step
  })
  const busy = steps.some(step => step.status === 'running')
  useEffect(() => {
    if (!busy || !isLatest) return
    const tick = setInterval(() => { update(Date.now()) },1000)
    return () => { clearInterval(tick) }
  },[busy,isLatest])
  const toggle = useCallback(() => { show(current => !current) },[])
  if (!isLatest) return <p>{t('updated')}</p>
  const current = steps.findIndex(s => s.status !== 'done')
  const step = steps[current]
  const count = steps.filter(s => s.status === 'done').length
  const skip = !all && current > 8 ? current : 0
  const items: RowItem[] = steps.slice(skip).map((entry,i) => {
    const record = entry.call ? activity?.get(entry.call) : undefined
    const start = record?.start ?? currentTask(entry.task)?.startedAt
    const side = start !== undefined ? t('seconds',{ n: Math.max(0, Math.round(((record?.end ?? now) - start) / 1000)) }) : undefined
    const open = entry.status !== 'waiting' && (!!record?.output || !!entry.reason || entry.status === 'blocked')
    return { id:String(i+skip), state:states[entry.status], name:entry.name, side, isOpen:i+skip === current,
      body:open ? <Body step={entry} t={t} actions={actions} restart={restart} output={record?.output} /> : undefined }
  })
  let title = step ? t(step.status, { name:step.name }) : t('done',{ n:count })
  if (stopped && stopped === step?.task) title = t('halted')
  const toggleLabel = expanded ? t('less') : t('more')
  const canStop = task?.actions.includes('stop-task') && step?.task === task.id && !stopped
  return <CardFrame cardId={id}>
    <CardHead title={title} state={step ? states[step.status] : 'passed'}
      facts={[{ text:t('count',{ n:count, total:steps.length }) }]} parts={steps.map(s => ({ state:states[s.status], count:1 }))}
      actions={<>
        {!step && <CardButton label={toggleLabel} onPress={toggle} />}
        {canStop && <OnceButton label={t('stop')} sentLabel={t('halted')} onSend={stop} />}
      </>} />
    {skip > 0 && <button type="button" className={css.earlier} onClick={() => { expand(true) }}>{t('earlier',{ n:skip })}</button>}
    {(!!step || expanded) && <Rows items={items} isLinked />}
  </CardFrame>
}

/** Step updates. @param sessions - live commands. @returns the list registration. */
export function stepsCard(sessions: AgentSessionsService): ChatCard<Steps,'oaSteps'> {
  return {
    id, locale:'oaSteps', keyOf:data => data.id, fromFence:{ language:'oa-steps', read:readSteps },
    View:props => <View {...props} sessions={sessions} />,
  }
}
