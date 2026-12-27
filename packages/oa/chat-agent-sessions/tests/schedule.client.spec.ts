/** Host schedule data, editing rules and background work without mounting a conversation. */
import { describe, expect, it } from 'vitest'
import { backgroundWork, subagentRows } from '../src/client/schedule/background.ts'
import { prepareHeartbeat, prepareSchedule } from '../src/client/schedule/form.ts'
import { scheduleLocales } from '../src/client/schedule/locales.ts'
import { agentHeartbeats, scheduleGroups, scheduleRow, type Schedule } from '../src/client/schedule/rows.ts'

const start = '2026-02-01T23:15:00Z'
const next = '2026-02-02T00:15:00Z'
const now = Date.parse(start)
const locale = 'zh-CN'
const labels = scheduleLocales.zh
const config = { cwd: '/project', provider: 'mock', model: 'small' }
const schedule = {
  id: 'schedule', name: null, prompt: '\n  First line\nSecond line', createdAt: start, updatedAt: start,
  cadence: { type: 'cron', expression: '15 * * * *', timezone: 'America/New_York' },
  target: { type: 'new-agent', config }, status: 'active', nextRunAt: next,
  lastRunAt: null, pausedAt: null, expiresAt: null, maxRuns: null,
} as const satisfies Schedule
const heartbeat = { ...schedule, id: 'heartbeat', target: { type: 'agent', agentId: 'chat' } } as const
const directory = {
  now, locale, labels, projects: new Map([[config.cwd, 'Project']]), phase: 'ready' as const,
  agents: new Map([['chat', { title: 'Chat', provider: 'mock' }]]),
}
const localNext = new Date(next).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' })

describe('schedules and heartbeats', () => {
  it('uses the name or first prompt line and displays host timestamps on the local clock', () => {
    expect(scheduleRow(schedule, directory)).toMatchObject({
      title: 'First line', target: { label: 'Project', provider: 'mock' }, result: 'never',
      actions: ['edit', 'runNow', 'pause', 'delete'], nextRunAt: localNext,
    })
    const target = { ...schedule.target, config: { ...config, title: 'Preset' } }
    expect(scheduleRow({ ...schedule, target }, directory).title).toBe('First line')
    expect(scheduleRow({ ...schedule, target, name: ' Daily ' }, directory).title).toBe('Daily')
    expect(scheduleRow({ ...schedule, nextRunAt: null }, directory).nextRunAt).toBeNull()
    expect(scheduleRow({ ...schedule, status: 'paused' }, directory)).toMatchObject({
      state: 'paused', nextRunAt: null, actions: ['edit', 'runNow', 'resume', 'delete'],
    })
    expect(scheduleRow({ ...schedule, status: 'completed' }, directory)).toMatchObject({
      state: 'finished', nextRunAt: null, actions: ['edit', 'delete'],
    })
  })

  it('describes local calendar times without changing a rolling interval or a foreign-zone rule', () => {
    const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone
    const expression = '0 9 * * 1-5'
    const cadence = { type: 'cron' as const, expression, timezone }
    expect(scheduleRow({ ...schedule, cadence }, directory).cadence).toBe('周一至周五 09:00')
    const foreign = timezone === 'UTC' ? 'Asia/Shanghai' : 'UTC'
    expect(scheduleRow({ ...schedule, cadence: { ...cadence, timezone: foreign } }, directory).cadence).toBe(expression)
    const interval = { type: 'every' as const, everyMs: 5_400_000 }
    expect(scheduleRow({ ...schedule, cadence: interval }, directory).cadence).toContain('90')
  })

  it('only reports missing targets after the directory loads, with expiry taking precedence', () => {
    const missing = { ...directory, agents: new Map() }
    expect(scheduleRow(heartbeat, { ...missing, phase: 'loading' })).toMatchObject({
      state: 'active', target: { label: labels['schedule.unavailable'] },
    })
    expect(scheduleRow({ ...heartbeat, status: 'completed' }, missing)).toMatchObject({
      state: 'targetGone', bucket: 'ended', reason: '要发到的那段没了', nextRunAt: null,
    })
    expect(scheduleRow({ ...heartbeat, expiresAt: start }, missing).state).toBe('expired')
    expect(scheduleRow({ ...heartbeat, expiresAt: 'invalid' }, directory).state).toBe('active')
  })

  it('keeps an archived heartbeat stopped even after restoring the conversation', () => {
    const archived = { ...directory, agents: new Map([['chat', { title: 'Chat', provider: 'mock', archivedAt: start }]]) }
    const paused = { ...heartbeat, status: 'paused' as const }
    expect(scheduleRow(paused, archived)).toMatchObject({
      state: 'targetGone', reason: '要发到的「Chat」归档了', actions: ['edit', 'delete'],
    })
    expect(scheduleRow(paused, { ...archived, phase: 'stale' }).state).toBe('paused')
    const stopped = { ...heartbeat, status: 'completed' as const }
    const expired = { ...heartbeat, expiresAt: start }
    expect(scheduleRow(expired, archived)).toMatchObject({ state: 'expired', reason: null })
    const result = agentHeartbeats([stopped, expired], 'chat', directory)
    expect(result.rows).toEqual([])
    expect(result.stopped).toMatchObject([{
      state: 'targetGone', reason: '那段对话归档过，心跳当时就停了', actions: ['edit', 'delete'],
    }])
  })

  it('counts both successes and failures toward the limit, not a running invocation', () => {
    const limited = { ...heartbeat, status: 'completed' as const, maxRuns: 2 }
    const run = {
      id: 'one', status: 'failed', scheduledFor: start, startedAt: start, endedAt: start,
      output: null, error: 'busy', agentId: 'chat',
    } as const
    const logs = { error: null, runs: [run, { ...run, id: 'two', status: 'running' as const, endedAt: null }] }
    expect(scheduleRow(limited, directory, logs).state).toBe('targetGone')
    expect(scheduleRow(limited, directory, { error: null, runs: [run, { ...run, id: 'two', status: 'succeeded' }] }).state)
      .toBe('finished')
  })

  it('keeps heartbeat controls on the matching conversation and sorts known active times first', () => {
    expect(scheduleRow(heartbeat, directory)).toMatchObject({
      kind: 'heartbeat', target: { label: 'Chat' }, actions: ['edit', 'runNow', 'pause', 'open', 'delete'],
    })
    const paused = { ...heartbeat, id: 'paused', status: 'paused' } as const
    const result = agentHeartbeats([
      paused, schedule, { ...heartbeat, status: 'completed' },
      { ...heartbeat, target: { type: 'agent', agentId: 'another' } },
      { ...heartbeat, id: 'unknown', nextRunAt: null, createdAt: next }, heartbeat,
    ], 'chat', directory)
    expect(result).toMatchObject({
      rows: [
        { id: 'heartbeat', actions: ['runNow', 'pause'], nextRunAt: localNext },
        { id: 'paused', actions: ['runNow', 'resume'], nextRunAt: null },
        { id: 'unknown', actions: ['runNow', 'pause'], nextRunAt: null },
      ],
      paused: false, nextRunAt: localNext,
    })
    expect(agentHeartbeats([paused], 'chat', directory)).toMatchObject({ paused: true, nextRunAt: null, pill: '1 个心跳 · 已暂停' })
  })

  it('groups paused schedules with active schedules and labels the three ended states', () => {
    const groups = scheduleGroups([
      { ...heartbeat, status: 'paused' }, { ...schedule, createdAt: next }, { ...heartbeat, status: 'completed' },
      { ...schedule, expiresAt: start }, { ...schedule, status: 'completed' },
    ], directory)
    expect(groups.map(group => group.label)).toEqual(['生效中', '已结束'])
    expect(groups[0]?.rows.map(row => row.destination)).toEqual(['Project · 新开对话', '发到「Chat」'])
    expect(groups[1]?.rows.map(row => row.statusText)).toEqual(['不会再发', '过期了', '跑完了'])
    expect(agentHeartbeats([], 'chat', directory).pill).toBeNull()
  })

  it('distinguishes a log error, an unknown result and the latest actual run', () => {
    const ran = { ...schedule, lastRunAt: start }
    const run = {
      id: 'one', status: 'succeeded', scheduledFor: start, startedAt: start, endedAt: start,
      output: null, error: null, agentId: 'chat',
    } as const
    expect(scheduleRow(ran, directory).result).toBe('unknown')
    expect(scheduleRow(ran, directory, { runs: [run], error: null }).result).toBe('succeeded')
    expect(scheduleRow(ran, directory, { runs: [run], error: 'offline' })).toMatchObject({
      result: 'unknown', logError: 'offline', runError: null,
    })
    expect(scheduleRow(ran, directory, { error: null, runs: [
      run, { ...run, id: 'two', status: 'failed', error: 'busy', startedAt: next, endedAt: next },
    ] })).toMatchObject({ result: 'failed', runError: 'busy', lastRunAt: localNext })
    expect(scheduleRow(ran, directory, { error: null, runs: [
      { ...run, status: 'running', endedAt: null },
    ] }).result).toBe('running')
  })
})

const provider = {
  provider: 'mock', status: 'ready' as const, enabled: true,
  models: [{ id: 'small', provider: 'mock', label: 'Small' }],
}
const context = { now, providers: [provider], projectSelected: true }
const draft = { config, name: ' Daily ', prompt: ' Check ', maxRuns: '' }

describe('schedule form', () => {
  it('only creates new conversations and defaults to hourly in the device time zone', () => {
    expect(prepareSchedule(draft, context)).toEqual({
      method: 'create', args: {
        name: 'Daily', prompt: 'Check', cadence: { type: 'cron', expression: '0 * * * *', timezone: Intl.DateTimeFormat().resolvedOptions().timeZone },
        target: { type: 'new-agent', config: { ...config, title: 'Daily' } },
      },
    })
  })

  it('leaves untouched cadence and expiry out, and distinguishes clearing from omission on edit', () => {
    const edit = { ...draft, config: { ...config, model: '', archiveOnFinish: false }, name: '' }
    const interval = { ...schedule, cadence: { type: 'every' as const, everyMs: 5_400_000 } }
    expect(prepareSchedule(edit, { ...context, projectSelected: false }, interval)).toEqual({
      method: 'update', args: {
        id: schedule.id, name: null, prompt: 'Check', maxRuns: null,
        newAgentConfig: { ...config, archiveOnFinish: false, model: null, modeId: null, thinkingOptionId: null },
      },
    })
    const expression = '*/10 8-17/2 * 1,6 1-5'
    expect(prepareSchedule({ ...edit, expression, expiresAt: null, maxRuns: '3' }, context, schedule)).toMatchObject({
      args: { cadence: { ...schedule.cadence, expression }, expiresAt: null, maxRuns: 3 },
    })
  })

  it('edits only the cadence of an existing heartbeat and retains the original cron zone', () => {
    expect(prepareHeartbeat(heartbeat)).toEqual({ error: 'schedule.cronRequired' })
    const expression = '0 9 * * 1'
    expect(prepareHeartbeat(heartbeat, expression)).toEqual({
      method: 'update', args: { id: heartbeat.id, cadence: { ...heartbeat.cadence, expression } },
    })
  })

  it.each(['', '0 0 * *', '60 * * * *', '0 24 * * *', '0 * 0 * *', '0 * * 13 *', '0 * * * 7',
    '*/0 * * * *', '5/10 * * * *', '*/01 * * * *', '*/1/2 * * * *', '1, * * * *', '0 5-3 * * *',
  ])('rejects invalid cron %s for schedules and heartbeats', (expression) => {
    const rejection = prepareSchedule({ ...draft, expression }, context)
    expect('error' in rejection && rejection.error).toMatch(/^schedule\.cron/)
    expect(prepareHeartbeat(heartbeat, expression)).toEqual(rejection)
  })

  it('checks the expiration instant rather than treating an earlier recurring hour as a past deadline', () => {
    expect(prepareSchedule({ ...draft, expiresAt: start }, context)).toEqual({ error: 'schedule.pastExpiry' })
    expect(prepareSchedule({ ...draft, expiresAt: 'invalid' }, context, schedule)).toEqual({ error: 'schedule.invalidExpiry' })
    expect(prepareSchedule({ ...draft, expression: '0 1 * * *', expiresAt: next }, context)).toMatchObject({
      args: { expiresAt: new Date(next).toISOString() },
    })
  })

  it('blocks incomplete projects and missing choices, but accepts the provider default', () => {
    expect(prepareSchedule(draft, { ...context, projectSelected: false })).toEqual({ error: 'schedule.projectRequired' })
    expect(prepareSchedule({ ...draft, prompt: ' ' }, context)).toEqual({ error: 'schedule.promptRequired' })
    expect(prepareSchedule(draft, { ...context, providers: [] }, schedule)).toEqual({ error: 'schedule.providerGone' })
    const loading = { ...provider, models: [], status: 'loading' as const }
    expect(prepareSchedule(draft, { ...context, providers: [loading] })).toEqual({ error: 'schedule.modelsLoading' })
    const empty = { ...context, providers: [{ ...provider, models: [] }] }
    expect(prepareSchedule(draft, empty)).toEqual({ error: 'schedule.modelGone' })
    expect(prepareSchedule({ ...draft, config: { ...config, model: '' } }, empty)).toHaveProperty('method', 'create')
  })
})

describe('background work', () => {
  const shell = {
    id: 'cmd', kind: 'shell', startedAt: start, command: 'echo ok', description: null, canStop: true, stopToken: 'one',
  }
  const state = { items: [shell], status: 'ready' as const, stopSupported: true, stops: new Map<string, { item: typeof shell; status: 'pending' | 'failed' }>() }

  it('leaves heartbeats out and uses only the host’s stop capability and live token', () => {
    const items = [shell, { ...shell, kind: 'heartbeat', id: 'beat' },
      { ...shell, kind: 'monitor', id: 'watch', description: 'Watch', stopToken: 'two', canStop: false },
      { ...shell, kind: 'unknown', id: 'other', stopToken: '' }]
    expect(backgroundWork({ ...state, items }, labels)).toMatchObject({
      count: 3, rows: [
        { kind: 'shell', title: 'echo ok', command: null, canStop: true, item: shell },
        { kind: 'monitor', title: 'Watch', command: 'echo ok', canStop: false },
        { kind: 'other', canStop: false },
      ],
    })
    for (const patch of [{ status: 'stale' as const }, { stopSupported: false }, { stops: new Map([[shell.id, { item: shell, status: 'pending' as const }]]) }]) {
      expect(backgroundWork({ ...state, ...patch }, labels).rows[0]?.canStop).toBe(false)
    }
  })

  it('counts only running work before the list arrives and keeps retry reachable on failure', () => {
    const waiting = { ...state, items: null, summary: { count: 3, runningCount: 1 } }
    expect(backgroundWork({ ...waiting, status: 'loading' }, labels).count).toBe(1)
    expect(backgroundWork({ ...waiting, status: 'error' }, labels)).toMatchObject({ pill: '没读出后台任务', retry: '重试' })
  })

  it('retries with the newest stop token and only offers close after the item disappears', () => {
    const pending = new Map([[shell.id, { item: shell, status: 'pending' as const }]])
    expect(backgroundWork({ ...state, stops: pending }, labels).rows[0]).toMatchObject({ detail: '正在停…', canStop: false })
    const stops = new Map([[shell.id, { item: shell, status: 'failed' as const }]])
    const items = [{ ...shell, stopToken: 'new' }]
    expect(backgroundWork({ ...state, items, stops }, labels).rows[0]).toMatchObject({
      detail: '没法确认停了没有', action: '再停一次', item: items[0],
    })
    expect(backgroundWork({ ...state, items: [], stops }, labels).rows[0]).toMatchObject({
      detail: '已经不在跑了', action: '关闭', canStop: false,
    })
  })

  it('gives approval priority over running without inventing an approval for a CLI task', () => {
    const child = { id: 'one', title: 'Child', status: 'running' as const, createdAt: start, pendingPermissions: [] }
    const approval = { id: 'ask', provider: 'mock', name: 'Shell', kind: 'tool' as const }
    const task = {
      id: 'cli', parentAgentId: 'main', provider: 'mock', title: 'Task', description: 'Read',
      status: 'running' as const, createdAt: next, updatedAt: next, toolCallId: null,
    }
    const nested = { ...task, id: 'nested', parentSubagentId: task.id }
    const { rows, counts } = subagentRows([
      { ...child, id: 'error', status: 'error', lastError: 'failure: token=fixture123' },
      { ...child, pendingPermissions: [approval] },
      { ...child, id: 'two', pendingPermissions: [{ ...approval, kind: 'question' }] },
      { ...child, id: 'idle', status: 'idle', backgroundWork: { count: 1, runningCount: 0 } },
      { ...child, id: 'waiting', status: 'idle', waitingOn: 1 }, { ...child, archivedAt: start },
    ], [task, nested, { ...task, archivedAt: start }], labels)
    expect(rows.map(row => [row.kind, row.status])).toEqual([
      ['agent', 'needsInput'], ['agent', 'question'], ['agent', 'failed'], ['provider', 'running'], ['agent', 'waiting'], ['agent', 'waiting'],
    ])
    expect(rows[0]).toMatchObject({ action: '去批准' })
    expect(rows[1]).toMatchObject({ action: '去回答' })
    expect(rows[2]).toMatchObject({ error: 'failure: token=••••' })
    expect(counts.map(group => group.label)).toEqual(['等你批准', '等你回答', '失败', '在跑', '在等'])
    expect(subagentRows([child], [task, nested], labels, task.id).rows.map(row => row.id)).toEqual(['nested'])
    expect(subagentRows([], [{ ...task, status: 'completed' }], labels).total).toBe('1 个子 agent')
  })
})
