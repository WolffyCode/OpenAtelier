/** Schedule summaries, run logs and heartbeats from a single host. */
import type { AgentSnapshotPayload, BackendCalls } from '@openatelier/backend-contract'
import type { scheduleLocales } from './locales.ts'

/** A list entry has no run history until the logs are fetched. */
export type Schedule = Awaited<ReturnType<BackendCalls['schedule.list']>>['schedules'][number]
type Logs = Awaited<ReturnType<BackendCalls['schedule.logs']>>
type Copy = typeof scheduleLocales.en
interface RowContext {
  now: number
  locale: string
  labels: Copy
  agents: ReadonlyMap<string, Pick<AgentSnapshotPayload, 'title' | 'provider'>>
  agentsLoaded: boolean
  projects: ReadonlyMap<string, string>
}

function timestamp(value: string | null): number | null {
  if (!value) return null
  const time = Date.parse(value)
  return Number.isFinite(time) ? time : null
}

function activeRunTime(schedule: Schedule): number | null {
  if (schedule.status !== 'active') return null
  return timestamp(schedule.nextRunAt)
}

function titleOf({ name, target, prompt }: Schedule, labels: Copy): string {
  const title = name?.trim()
  if (title) return title
  if (target.type === 'new-agent' && target.config.title?.trim()) return target.config.title.trim()
  const firstLine = prompt.split('\n').find(line => line.trim())
  if (firstLine) return firstLine.trim()
  return target.type === 'agent' ? labels['schedule.heartbeat'] : labels['schedule.untitled']
}

type Display = Pick<RowContext, 'labels' | 'locale'>
const minuteMs = 60_000
const hourMs = 60 * minuteMs
const dayMs = 24 * hourMs

function cadenceText(cadence: Schedule['cadence'], { labels, locale }: Display): string {
  if (cadence.type === 'every') {
    const duration = cadence.everyMs
    const units = [['day', dayMs], ['hour', hourMs]] as const
    const [unit, size] = units.find(([, value]) => duration % value === 0) ?? ['minute', minuteMs]
    const count = Math.max(1, Math.round(duration / size))
    const interval = new Intl.NumberFormat(locale, { style: 'unit', unit, unitDisplay: 'long' }).format(count)
    return labels['schedule.every'].replace('{interval}', interval)
  }
  const expression = cadence.expression.trim()
  if (expression === '* * * * *') return labels['schedule.minute']
  // A different zone can change the weekday or move across a daylight-saving boundary.
  // Keep the expression instead of projecting a fixed local hour from just one occurrence.
  if ((cadence.timezone ?? 'UTC') !== Intl.DateTimeFormat().resolvedOptions().timeZone) return expression
  const [minute, hour, day, month, weekday] = expression.split(/\s+/)
  if (!minute || !hour || day !== '*' || month !== '*' || !/^\d+$/.test(minute)) return expression
  if (hour === '*' && weekday === '*') {
    if (Number(minute) === 0) return labels['schedule.hour']
    return `${labels['schedule.hour']} :${minute.padStart(2, '0')}`
  }
  if (!/^\d+$/.test(hour) || !weekday) return expression
  const time = `${hour.padStart(2, '0')}:${minute.padStart(2, '0')}`
  if (weekday === '*') return `${labels['schedule.day']} ${time}`
  if (weekday === '1-5') return `${labels['schedule.weekdays']} ${time}`
  if (weekday === '0,6' || weekday === '6,0') return `${labels['schedule.weekends']} ${time}`
  if (/^[0-6]$/.test(weekday)) {
    const dayOfWeek = new Date()
    dayOfWeek.setDate(dayOfWeek.getDate() - dayOfWeek.getDay() + Number(weekday))
    return `${dayOfWeek.toLocaleDateString(locale, { weekday: 'long' })} ${time}`
  }
  return expression
}

function targetOf(target: Schedule['target'], context: RowContext) {
  const { labels, agents, projects, agentsLoaded } = context
  if (target.type === 'new-agent') {
    const { cwd, provider } = target.config
    const label = projects.get(cwd) ?? cwd.replace(/^\/(?:Users|home)\/[^/]+/, '~')
    return { label, provider, gone: false }
  }
  const agent = agents.get(target.agentId)
  if (agent) {
    return { label: agent.title?.trim() || labels['schedule.untitledAgent'], provider: agent.provider, gone: false }
  }
  const label = agentsLoaded ? labels['schedule.targetGone'] : labels['schedule.unavailable']
  return { label, provider: null, gone: agentsLoaded }
}

function stateOf(schedule: Schedule, now: number, gone: boolean) {
  const expiry = timestamp(schedule.expiresAt)
  if (expiry !== null && expiry <= now) return 'expired'
  if (gone) return 'targetGone'
  if (schedule.status === 'completed') return 'finished'
  return schedule.status
}

function runActions(status: Schedule['status']) {
  if (status === 'paused') return ['resume', 'runNow'] as const
  if (status === 'active') return ['pause', 'runNow'] as const
  return [] as const
}

/**
 * @param schedule - One entry from the host's schedule list.
 * @param context - That host's directory including archived agents, project names and local display preferences.
 * @param logs - Run history for this entry, ordered by start time. A timestamp alone cannot establish success.
 * @returns List actions, target and local dates. A log failure is independent of the last run's error.
 */
export function scheduleRow(schedule: Schedule, context: RowContext, logs?: Pick<Logs, 'runs' | 'error'>) {
  const target = targetOf(schedule.target, context)
  const state = stateOf(schedule, context.now, target.gone)
  const runnable = state === 'active' || state === 'paused'
  const controls = runnable && schedule.target.type === 'new-agent' ? runActions(schedule.status) : []
  const clock = new Intl.DateTimeFormat(context.locale, { dateStyle: 'medium', timeStyle: 'short' })
  const local = (time: number | null) => time === null ? null : clock.format(time)
  const latest = logs?.error ? undefined : logs?.runs.at(-1)
  const result = latest?.status ?? (schedule.lastRunAt || logs?.error ? 'unknown' : 'never')
  return {
    id: schedule.id,
    kind: schedule.target.type === 'agent' ? 'heartbeat' : 'schedule',
    title: titleOf(schedule, context.labels),
    target, state, bucket: runnable ? 'runnable' : 'ended',
    actions: ['edit', ...controls, 'delete'] as const,
    cadence: cadenceText(schedule.cadence, context),
    createdAt: local(timestamp(schedule.createdAt)),
    expiresAt: local(timestamp(schedule.expiresAt)),
    nextRunAt: state === 'active' ? local(activeRunTime(schedule)) : null,
    lastRunAt: local(timestamp(latest?.endedAt ?? latest?.startedAt ?? schedule.lastRunAt)),
    result, runError: latest?.error ?? null, logError: logs?.error ?? null,
  }
}

/**
 * @param schedules - Schedules of the current host only.
 * @param agentId - Existing conversation on that host.
 * @param display - Localized schedule labels and language for the device clock.
 * @returns Heartbeats in next-run order, with their conversation-only actions and the earliest known run.
 */
export function agentHeartbeats(schedules: readonly Schedule[], agentId: string, display: Display) {
  const items = schedules.filter(({ target, status }) =>
    target.type === 'agent' && target.agentId === agentId && status !== 'completed')
  items.sort((left, right) => {
    const a = activeRunTime(left) ?? Infinity
    const b = activeRunTime(right) ?? Infinity
    if (a !== b) return a - b
    return left.createdAt.localeCompare(right.createdAt)
  })
  const clock = new Intl.DateTimeFormat(display.locale, { dateStyle: 'medium', timeStyle: 'short' })
  const rows = items.map((item) => {
    const next = activeRunTime(item)
    return {
      id: item.id, title: titleOf(item, display.labels), cadence: cadenceText(item.cadence, display),
      actions: runActions(item.status), nextRunAt: next === null ? null : clock.format(next),
    }
  })
  return { rows, paused: items.length > 0 && items.every(item => item.status === 'paused'), nextRunAt: rows[0]?.nextRunAt ?? null }
}
