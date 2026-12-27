/** Background work and child approval states. */
import { describe, expect, it } from 'vitest'
import { backgroundWork, subagentRows } from '../src/client/schedule/background.ts'
import { backgroundLocales } from '../src/client/schedule/locales.ts'

const labels = backgroundLocales.zh
const start = '2026-02-01T23:15:00Z'
const next = '2026-02-02T00:15:00Z'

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
