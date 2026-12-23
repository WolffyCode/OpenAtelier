// @vitest-environment jsdom
/** The pills of a conversation DSH runs itself: its subagents, its background jobs and its goal. */
import { expect, it, vi } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { dshPills } from '../src/client/dock/dsh-pills.ts'

const session = brandString<SessionId>('parent')

function setup() {
  const jobs = createSnapshotStore<object>({ rows: {}, observed: {} })
  const list = createSnapshotStore<object>({ projectionsBySession: {}, byId: {} })
  const status = createSnapshotStore<ReadonlyMap<string, { running: boolean }>>(new Map())
  const goal = createSnapshotStore<object | null | undefined>(undefined)
  const activation = createSnapshotStore<object>({})
  const unwatch = vi.fn()
  const calls = {
    kill: vi.fn(() => Promise.resolve({ ok: true })), observe: vi.fn(() => () => {}), openSession: vi.fn(),
    pause: vi.fn(() => Promise.resolve({ ok: true })), resume: vi.fn(() => Promise.resolve({ ok: false, error: { message: 'All rounds are used' } })),
    clear: vi.fn(() => Promise.resolve({ ok: true })),
  }
  const resets = new Set<() => void>()
  const ctx = {
    on: (_event: 'connection/reset', reset: () => void) => {
      resets.add(reset)
      return () => { resets.delete(reset) }
    },
    jobs: { state: jobs, watchRows: () => unwatch, kill: calls.kill, observe: calls.observe },
    sessions: { list }, uiSession: { sessionStatus: status }, uiWorkspace: { openSession: calls.openSession },
    uiGoal: { controlsOf: () => ({ goal, activation, pause: calls.pause, resume: calls.resume, clear: calls.clear }) },
  }
  const pills = dshPills(ctx as never as Context, session)
  return { pills, jobs, list, status, goal, activation, unwatch, calls, reconnect: () => { for (const reset of resets) reset() } }
}

it('lists the subagents with their model and use, and opens the one that is asked for', async () => {
  const { pills, list, status, calls } = setup()
  const changed = vi.fn()
  pills.subscribe(changed)
  list.set({
    projectionsBySession: { parent: { values: { subagentCatalog: [
      { id: 'child', createdAt: 5, mode: 'one-shot', label: 'Look around', name: 'scout' }, { id: 'far', createdAt: 6, mode: 'external', label: '', name: 'far-one' },
    ] } } },
    byId: { child: { running: false, projectionValues: {
      modelSelection: { lastUsed: { model: 'deepseek-v4', reasoningEffort: 'high' }, next: null },
      tokenUsage: { uncachedInputTokens: 40_000, outputTokens: 1_200, cacheReadTokens: 0, cacheWriteTokens: 0 },
    } } },
  })
  status.set(new Map([['child', { running: true }]]))
  expect(changed).toHaveBeenCalled()
  const { tasks: [child, far] } = pills.getSnapshot()
  expect(child).toMatchObject({ kind: 'subagent', name: 'scout', title: 'Look around', detail: 'scout · deepseek-v4 · high · 41.2K', status: 'running' })
  expect(far).toMatchObject({ title: 'far-one', detail: '', status: 'completed' })
  expect(far?.view).toBeUndefined()
  await child?.view?.()
  expect(calls.openSession.mock.calls).toEqual([[{ parentSessionId: 'parent', childSessionId: 'child', mode: 'one-shot' }]])
  expect(pills.getSnapshot()).toBe(pills.getSnapshot())
})

it('tells how a subagent ended and how long its turns took, and since when it runs again', () => {
  const { pills, list, status, reconnect } = setup()
  const stands = (subagentTiming: object | undefined, running = false) => {
    list.set({
      projectionsBySession: { parent: { values: { subagentCatalog: [{ id: 'child', createdAt: 5, mode: 'continuable', label: 'Look', name: 'scout' }] } } },
      byId: { child: { projectionValues: { subagentTiming } } },
    })
    status.set(new Map([['child', { running }]]))
    const [task] = pills.getSnapshot().tasks
    return [task?.status, task?.startedAt, task?.endedAt]
  }
  expect(stands({ settledMs: 40, lastTurnCompleted: false, lastTurnReason: 'error', lastTurnEndedAt: 100 })).toEqual(['failed', 60, 100])
  expect(stands({ settledMs: 40, lastTurnCompleted: false, lastTurnReason: 'max-tokens', lastTurnEndedAt: 100 })).toEqual(['output-limit', 60, 100])
  expect(stands({ settledMs: 40, lastTurnCompleted: false, lastTurnReason: 'blocked', lastTurnEndedAt: 100 })).toEqual(['blocked', 60, 100])
  expect(stands({ settledMs: 40, lastTurnCompleted: false, lastTurnReason: 'aborted', lastTurnEndedAt: 100 })).toEqual(['stopped', 60, 100])
  expect(stands({ settledMs: 40, lastTurnCompleted: false, lastTurnEndedAt: 100 })).toEqual(['stopped', 60, 100])
  expect(stands({ settledMs: 40, lastTurnCompleted: true, lastTurnEndedAt: 100 })).toEqual(['completed', 60, 100])
  expect(stands({ settledMs: 40, active: { since: 200, through: 210 } }, true)).toEqual(['running', 200, undefined])
  // It no longer runs, and what its turn came to is still on the way.
  const open = { settledMs: 40, active: { since: 200, through: 210 } }
  expect(stands(open)).toEqual(['running', 200, undefined])
  expect(stands({ settledMs: 50, lastTurnCompleted: true, lastTurnEndedAt: 210 })).toEqual(['completed', 160, 210])
  // The Host went down in the middle of a turn: seen by a window opened later, and by one that was there.
  expect(stands(open)).toEqual(['stopped', 200, 210])
  stands(open, true)
  const changed = vi.fn()
  const release = pills.subscribe(changed)
  reconnect()
  expect(changed).toHaveBeenCalledOnce()
  release()
  expect(stands(open)).toEqual(['stopped', 200, 210])
  // Nothing is known of its turns yet.
  expect([stands(undefined, true), stands(undefined)]).toEqual([['running', 5, undefined], ['completed', 5, undefined]])
})

it('lists the background jobs, stops one and hands out what it wrote', async () => {
  const { pills, jobs, calls, unwatch } = setup()
  const release = pills.subscribe(() => {})
  jobs.set({
    rows: { parent: [{ id: 'bash-1', label: 'pnpm dev', status: 'running', startedAt: 1, owner: 'parent' }, { id: 'bash-2', label: 'make', status: 'failed', startedAt: 2, detail: 'exit code: 3' }] },
    observed: { 'bash-1': { text: 'ready' } },
  })
  const { tasks: [dev, make] } = pills.getSnapshot()
  expect(dev).toMatchObject({ kind: 'command', title: 'pnpm dev', status: 'running', output: 'ready' })
  expect(make).toMatchObject({ detail: 'exit code: 3', status: 'failed' })
  expect(make?.stop).toBeUndefined()
  await dev?.stop?.()
  dev?.watchOutput?.()
  expect([calls.kill.mock.calls, calls.observe.mock.calls]).toEqual([[['parent', 'bash-1']], [['parent', 'bash-1']]])
  release()
  expect(unwatch).toHaveBeenCalledOnce()
})

it('tells how the goal stands, and what the Host refuses', async () => {
  const { pills, goal, activation } = setup()
  const of = (phase: string, more = {}) => ({ goal: { id: 'g', revision: 2, objective: 'all pass', phase, ...more } })
  expect(pills.getSnapshot().goal).toBeUndefined()
  goal.set(of('active'))
  expect(pills.getSnapshot().goal).toMatchObject({ text: 'all pass', phase: 'active', draft: '/goal edit all pass' })
  activation.set({ id: 'g', revision: 1, activation: 'disarmed' })
  expect(pills.getSnapshot().goal?.phase).toBe('active')
  activation.set({ id: 'g', revision: 2, activation: 'disarmed' })
  expect(pills.getSnapshot().goal?.phase).toBe('resting')
  await expect(pills.getSnapshot().goal?.resume?.()).rejects.toThrow('All rounds are used')
  goal.set(of('blocked', { blockedReason: { code: 'x', message: 'The file is missing' } }))
  expect(pills.getSnapshot().goal).toMatchObject({ phase: 'blocked', reason: 'The file is missing' })
  goal.set(of('complete'))
  expect(pills.getSnapshot().goal).toBeUndefined()
})
