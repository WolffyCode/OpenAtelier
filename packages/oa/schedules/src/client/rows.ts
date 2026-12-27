/** Schedule summaries, run logs and heartbeats from a single host. */
import type { AgentSnapshotPayload, BackendCalls } from '@openatelier/backend-contract'
import type { scheduleLocales } from './locales.ts'

import type { Schedule } from './state.ts'

type Logs = Awaited<ReturnType<BackendCalls['schedule.logs']>>
type Copy = typeof scheduleLocales.en
interface RowContext {
  now: number
  locale: string
  labels: Copy
  agents: ReadonlyMap<string, Pick<AgentSnapshotPayload, 'title' | 'provider' | 'archivedAt'>>
  phase: 'loading' | 'stale' | 'ready'
  logs?: ReadonlyMap<string, Pick<Logs, 'runs' | 'error'>>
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

function targetOf(schedule: Schedule, context: RowContext, logs?: Pick<Logs, 'runs' | 'error'>) {
  const { labels, agents, projects, phase } = context
  const { target, status, maxRuns } = schedule
  if (target.type === 'new-agent') {
    const { cwd, provider } = target.config
    const label = projects.get(cwd) ?? cwd.replace(/^\/(?:Users|home)\/[^/]+/, '~')
    return { label, provider, reason: null }
  }
  const agent = agents.get(target.agentId)
  const title = agent?.title?.trim() || labels['schedule.untitledAgent']
  const label = agent ? title : labels['schedule.unavailable']
  const provider = agent?.provider ?? null
  if (phase === 'ready') {
    if (!agent) return { label, provider, reason: labels['schedule.missing'] }
    if (agent.archivedAt) {
      return { label, provider, reason: labels['schedule.archived'].replace('{title}', () => title) }
    }
  }
  // Archiving completes the heartbeat permanently, even when the conversation is later restored.
  if (status === 'completed') {
    const ended = logs && !logs.error ? logs.runs.filter(run => run.status !== 'running').length : undefined
    if (maxRuns === null || (ended !== undefined && ended < maxRuns)) {
      return { label, provider, reason: labels['schedule.stopped'] }
    }
  }
  return { label, provider, reason: null }
}

function stateOf(schedule: Schedule, now: number, reason: string | null) {
  const expiry = timestamp(schedule.expiresAt)
  if (expiry !== null && expiry <= now) return 'expired'
  if (reason) return 'targetGone'
  if (schedule.status === 'completed') return 'finished'
  return schedule.status
}

function runActions(status: Schedule['status']) {
  if (status === 'paused') return ['runNow', 'resume'] as const
  if (status === 'active') return ['runNow', 'pause'] as const
  return [] as const
}

/**
 * @param schedule - One entry from the host's schedule list.
 * @param context - That host's directory including archived agents, project names and local display preferences.
 * @param logs - Run history for this entry, ordered by start time. A timestamp alone cannot establish success.
 * @returns List actions, target and local dates. A log failure is independent of the last run's error.
 */
export function scheduleRow(schedule: Schedule, context: RowContext, logs = context.logs?.get(schedule.id)) {
  const { reason, ...target } = targetOf(schedule, context, logs)
  const state = stateOf(schedule, context.now, reason)
  const runnable = state === 'active' || state === 'paused'
  const { labels } = context
  const controls = runnable ? runActions(schedule.status) : []
  const open = runnable && schedule.target.type === 'agent' ? ['open'] as const : []
  let destination: string
  if (schedule.target.type === 'agent') {
    destination = labels['schedule.sendTo'].replace('{title}', () => target.label)
  } else {
    const type = schedule.target.config.isolation === 'worktree' ? labels['schedule.worktree'] : labels['schedule.newAgent']
    destination = `${target.label} · ${type}`
  }
  const clock = new Intl.DateTimeFormat(context.locale, { dateStyle: 'medium', timeStyle: 'short' })
  const local = (time: number | null) => time === null ? null : clock.format(time)
  const nextRunAt = state === 'active' ? local(activeRunTime(schedule)) : null
  const latest = logs?.error ? undefined : logs?.runs.at(-1)
  const unknownEnd = state === 'finished' && schedule.target.type === 'agent' && schedule.maxRuns !== null && !!logs?.error
  const result = latest?.status ?? (schedule.lastRunAt || logs?.error ? 'unknown' : 'never')
  let statusText = state === 'active' ? nextRunAt : labels[`schedule.${state}`]
  if (unknownEnd) statusText = labels['schedule.ended']
  return {
    id: schedule.id,
    kind: schedule.target.type === 'agent' ? 'heartbeat' : 'schedule',
    title: titleOf(schedule, context.labels),
    target, state, reason: state === 'targetGone' ? reason : null, bucket: runnable ? 'runnable' : 'ended',
    actions: ['edit', ...controls, ...open, 'delete'] as const,
    statusText,
    destination: state === 'targetGone' ? reason : destination,
    cadence: cadenceText(schedule.cadence, context),
    createdAt: local(timestamp(schedule.createdAt)),
    expiresAt: local(timestamp(schedule.expiresAt)),
    nextRunAt,
    lastRunAt: local(timestamp(latest?.endedAt ?? latest?.startedAt ?? schedule.lastRunAt)),
    result, runError: latest?.error ?? null, logError: logs?.error ?? null,
  }
}

/**
 * @param schedules - The complete schedule list for a host.
 * @param context - Directory, run histories and display preferences for that host.
 * @returns Newest first in each group. Only the first group counts toward the active badge.
 */
export function scheduleGroups(schedules: readonly Schedule[], context: RowContext) {
  const rows = schedules.toSorted((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
    .map(schedule => scheduleRow(schedule, context))
  return (['runnable', 'ended'] as const).map(bucket => ({
    bucket, label: context.labels[`schedule.${bucket}`], rows: rows.filter(row => row.bucket === bucket),
  }))
}

/**
 * @param schedules - Schedules of the current host only.
 * @param agentId - Existing conversation on that host.
 * @param context - Conversation directory and the local clock for the current host.
 * @returns Active and paused rows for the pill, and permanently stopped heartbeats separately.
 */
export function agentHeartbeats(schedules: readonly Schedule[], agentId: string, context: RowContext) {
  const items = schedules.filter(({ target }) => target.type === 'agent' && target.agentId === agentId)
  items.sort((left, right) => {
    const a = activeRunTime(left) ?? Infinity
    const b = activeRunTime(right) ?? Infinity
    if (a !== b) return a - b
    return left.createdAt.localeCompare(right.createdAt)
  })
  const rows = []
  const stopped = []
  for (const item of items) {
    const row = scheduleRow(item, context)
    if (row.state === 'targetGone') stopped.push(row)
    if (row.bucket !== 'runnable') continue
    rows.push({ ...row, actions: runActions(item.status) })
  }
  const paused = rows.length > 0 && rows.every(row => row.state === 'paused')
  const nextRunAt = rows[0]?.nextRunAt ?? null
  const count = context.labels['schedule.heartbeats'].replace('{count}', String(rows.length))
  const when = paused ? context.labels['schedule.paused'] : nextRunAt
  const pill = rows.length ? [count, when].filter(Boolean).join(' · ') : null
  return { rows, stopped, paused, nextRunAt, pill }
}
