import { Context } from '@deepseek-ai/cordis'
import { type JobId, JobRegistry } from '@deepseek-ai/dsh-jobs'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { JobStatus, JobView } from '@deepseek-ai/dsh-jobs'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { SessionActivity } from '@deepseek-ai/dsh-workspace'
import { InterruptibleActivityRegistry } from '@deepseek-ai/dsh-workspace/interruptible-activity'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { installDesktopQuitInspection } from '../src/quit-inspection.ts'

type AgentState = { id: SessionId; status: 'idle' | 'running'; session: { header: object }; inbox: { nextTurn: object[]; nextStep: object[] } }

let ctx: Context
let inspect: ReturnType<typeof installDesktopQuitInspection>
let activities: InterruptibleActivityRegistry
const agents: AgentState[] = []
const jobs = new Map<SessionId | undefined, JobStatus[]>()
/** Activity each provider family reports per session; the inspector must count only `schedule`. */
const activity = new Map<SessionId, SessionActivity[]>()

/** A registry whose only served member is the per-owner roster the inspector reads. */
class RosterOnlyJobRegistry extends JobRegistry {
  readonly events = { subscribe: () => () => {} }
  start(): never { throw new Error('unsupported') }
  list(caller?: SessionId): JobView[] {
    return (jobs.get(caller) ?? []).map((status, index) => ({
      id: brandString<JobId>(`bash-${index + 1}`),
      kind: 'bash',
      label: 'sleep 60',
      ...caller === undefined ? {} : { owner: caller },
      status,
      startedAt: 0,
      output: { total: 0, earliest: 0 },
    }))
  }
  get(): never { throw new Error('unsupported') }
  read(): never { throw new Error('unsupported') }
  readAt(): never { throw new Error('unsupported') }
  kill(): never { throw new Error('unsupported') }
  wait(): never { throw new Error('unsupported') }
  remove(): never { throw new Error('unsupported') }
  attachController(): () => void { return () => {} }
}

function agent(id: string, status: 'idle' | 'running' = 'idle'): AgentState {
  return { id: brandString<SessionId>(id), status, session: { header: {} }, inbox: { nextTurn: [], nextStep: [] } }
}

beforeEach(() => {
  agents.length = 0
  jobs.clear()
  activity.clear()
  ctx = new Context()
  // Narrow service doubles exercise the inspector against a real Cordis event lifecycle.
  ctx.provide('agents', { list: () => agents } as never)
  new RosterOnlyJobRegistry(ctx)
  activities = new InterruptibleActivityRegistry({ warn: () => {} })
  ctx.provide('workspaceRegistry', { activities } as never)
  ctx.on('workspace/session-activity', async ({ sessionId }, next) => [...activity.get(sessionId) ?? [], ...await next()])
  inspect = installDesktopQuitInspection(ctx)
})

afterEach(async () => { await ctx.fiber.dispose() })

describe('Desktop Host quit inspection', () => {
  it('reports neither active nor scheduled work for idle loaded sessions', async () => {
    agents.push(agent('quiet'))
    activity.set(brandString<SessionId>('quiet'), [{ kind: 'turn' }])
    expect(await inspect()).toMatchObject({ activeTasks: false, scheduledTasks: false })
  })

  it.each(['running', 'nextTurn', 'nextStep', 'job'] as const)('counts %s work with the same rule as the update restart check', async (kind) => {
    const owner = agent('busy')
    if (kind === 'running') owner.status = 'running'
    else if (kind === 'job') jobs.set(owner.id, ['stopping'])
    else owner.inbox[kind].push({ queued: true })
    agents.push(owner)
    expect(await inspect()).toMatchObject({ activeTasks: true, scheduledTasks: false })
  })

  it('counts an armed schedule family in any loaded session and stops at the first one', async () => {
    const asked: SessionId[] = []
    ctx.on('workspace/session-activity', async ({ sessionId }, next) => { asked.push(sessionId); return next() })
    agents.push(agent('first'), agent('second'), agent('third'))
    activity.set(brandString<SessionId>('second'), [{ kind: 'schedule', items: [{ id: 'reminder-1', label: 'stand-up' }] }])
    expect(await inspect()).toMatchObject({ activeTasks: false, scheduledTasks: true })
    expect(asked).toEqual([brandString<SessionId>('first'), brandString<SessionId>('second')])
  })

  it('reports both when a running session also holds a reminder', async () => {
    agents.push(agent('both', 'running'))
    activity.set(brandString<SessionId>('both'), [{ kind: 'job', items: [{ id: 'bash-1' }] }, { kind: 'schedule', items: [{ id: 'reminder-2' }] }])
    expect(await inspect()).toMatchObject({ activeTasks: true, scheduledTasks: true })
  })

  it.each(['active', 'unknown'] as const)('counts registered interruptible work reporting %s', async (answer) => {
    agents.push(agent('quiet'))
    activities.register({
      inspect: () => Promise.resolve(answer),
      freeze: () => Promise.resolve(),
      thaw: () => {},
      stop: () => Promise.resolve({ kind: 'stopped' }),
    })
    expect(await inspect()).toMatchObject({ activeTasks: true, scheduledTasks: false })
  })

  it('counts running conversations for the tray, and leaves the count out when nobody can tell', async () => {
    agents.push(agent('busy', 'running'), agent('quiet'))
    expect((await inspect()).runningChats).toBe(1)
    ctx.provide('oaPaseoRuntime' as never, { countWorking: () => Promise.reject(new Error('gone')) } as never)
    expect(await inspect()).toEqual({ activeTasks: true, scheduledTasks: false })
  })

  it('does not classify unavailable task services as idle', async () => {
    const empty = new Context()
    try {
      await expect(installDesktopQuitInspection(empty)()).rejects.toThrow('task services are unavailable')
    } finally { await empty.fiber.dispose() }
  })

  it('refuses inspection after disposal', async () => {
    expect(await inspect()).toMatchObject({ activeTasks: false, scheduledTasks: false })
    await ctx.fiber.dispose()
    await expect(inspect()).rejects.toThrow('Host is stopping')
  })
})

it('abandons each unanswered quit inspection before the shell deadline', async () => {
  vi.useFakeTimers()
  try {
    const signals: AbortSignal[] = []
    activities.register({
      inspect(signal) { signals.push(signal); return new Promise(() => {}) },
      freeze: async () => {},
      thaw() {},
      stop: async () => ({ kind: 'stopped' }),
    })
    for (let round = 0; round < 2; round++) {
      const answer = expect(inspect()).rejects.toThrow('timed out')
      await vi.advanceTimersByTimeAsync(2_000)
      expect(signals[round]?.aborted).toBe(true)
      await answer
    }
  } finally { vi.useRealTimers() }
})

it('reports reminder failures as an unavailable inspection', async () => {
  agents.push(agent('armed'))
  ctx.on('workspace/session-activity', () => Promise.reject(new Error('offline')))
  await expect(inspect()).rejects.toThrow('offline')
})
