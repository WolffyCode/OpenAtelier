import { EventEmitter } from 'node:events'
import { installDesktopShutdown, receiveDesktopSecret } from '../../desktop-host/src/authentication.ts'
import { Context } from '@deepseek-ai/cordis'
import { type JobId, JobRegistry } from '@deepseek-ai/dsh-jobs'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { JobStatus, JobView } from '@deepseek-ai/dsh-jobs'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { Readable } from 'node:stream'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { InterruptibleActivityRegistry } from '@deepseek-ai/dsh-workspace/interruptible-activity'
import type { ActivitySource, StopResult } from '@deepseek-ai/dsh-workspace'
import {
  acknowledgesShutdown, installDesktopUpdateTaskControl, stopDesktopInterruptibleWork, type DesktopUpdateTaskControl,
} from '../../desktop-host/src/update-tasks.ts'

type AgentState = { id: SessionId; status: 'idle' | 'running'; inbox: { nextTurn: object[]; nextStep: object[] } }

let ctx: Context
let control: DesktopUpdateTaskControl
let inspect: DesktopUpdateTaskControl['request']
let activities: InterruptibleActivityRegistry
const agents: AgentState[] = []
const jobs = new Map<SessionId | undefined, JobStatus[]>()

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

beforeEach(() => {
  agents.length = 0
  jobs.clear()
  ctx = new Context()
  // Narrow service doubles exercise the inspector against a real Cordis event lifecycle.
  ctx.provide('agents', { list: () => agents } as unknown as Context['agents'])
  new RosterOnlyJobRegistry(ctx)
  activities = new InterruptibleActivityRegistry({ warn: () => {} })
  ctx.provide('workspaceRegistry', { activities } as never)
  control = installDesktopUpdateTaskControl(ctx)
  inspect = action => control.request(action)
})

afterEach(async () => { vi.useRealTimers(); await ctx.fiber.dispose() })

function idleAgent(): AgentState { return { id: brandString<SessionId>('update-task-owner'), status: 'idle', inbox: { nextTurn: [], nextStep: [] } } }

function request(next: () => Promise<void>) {
  const incoming = Readable.from([]) as IncomingMessage
  const response = { writeHead: vi.fn(), end: vi.fn() }
  return { response, done: ctx.waterfall('connection/request', incoming, response as unknown as ServerResponse, next) }
}

describe('Desktop Host update task protection', () => {
  it.each(['running', 'nextTurn', 'nextStep'] as const)('counts %s agent work without stopping it', async (kind) => {
    const agent = idleAgent()
    if (kind === 'running') agent.status = 'running'
    else agent.inbox[kind].push({ queued: true })
    agents.push(agent)
    expect(await inspect('inspect')).toBe(true)
    agent.status = 'idle'
    agent.inbox.nextTurn.length = 0
    agent.inbox.nextStep.length = 0
    expect(await inspect('inspect')).toBe(false)
  })

  it.each(['running', 'stopping'] as const)('counts global and agent-owned %s jobs', async (status) => {
    const agent = idleAgent()
    agents.push(agent)
    for (const owner of [undefined, agent.id]) {
      jobs.set(owner, [status])
      expect(await inspect('inspect')).toBe(true)
      jobs.set(owner, ['completed'])
      expect(await inspect('inspect')).toBe(false)
    }
  })

  it('does not warn for reads but drains admitted requests before completing the lock', async () => {
    const entered = Promise.withResolvers<undefined>()
    const finish = Promise.withResolvers<undefined>()
    const next = vi.fn(async () => { entered.resolve(undefined); await finish.promise })
    const pending = request(next)
    try {
      await entered.promise
      expect(await inspect('inspect')).toBe(false)
      let drained = false
      const locking = inspect('lock').then((active) => { drained = true; return active })
      const refused = request(next)
      await refused.done
      expect(refused.response.writeHead).toHaveBeenCalledWith(503)
      expect(refused.response.end).toHaveBeenCalledOnce()
      expect(next).toHaveBeenCalledOnce()
      expect(drained).toBe(false)
      finish.resolve(undefined)
      expect(await locking).toBe(false)
      expect(await inspect('unlock')).toBe(false)
      const admitted = vi.fn(async () => {})
      await request(admitted).done
      expect(admitted).toHaveBeenCalledOnce()
    } finally {
      finish.resolve(undefined)
      await pending.done
    }
    expect(await inspect('inspect')).toBe(false)
  })

  it('detects task creation by an admitted write before handing off the lock', async () => {
    const entered = Promise.withResolvers<undefined>()
    const finish = Promise.withResolvers<undefined>()
    const pending = request(async () => {
      entered.resolve(undefined)
      await finish.promise
      const agent = idleAgent()
      agent.inbox.nextTurn.push({ queued: true })
      agents.push(agent)
    })
    try {
      await entered.promise
      expect(await inspect('inspect')).toBe(false)
      const locking = inspect('lock')
      finish.resolve(undefined)
      expect(await locking).toBe(true)
    } finally { finish.resolve(undefined); await pending.done }
  })

  it.each(['unlock', 'dispose'] as const)('rejects a draining lock invalidated by %s', async (action) => {
    const entered = Promise.withResolvers<undefined>()
    const finish = Promise.withResolvers<undefined>()
    const pending = request(async () => { entered.resolve(undefined); await finish.promise })
    try {
      await entered.promise
      const locking = inspect('lock')
      const rejected = expect(locking).rejects.toThrow(action === 'unlock' ? 'lock was superseded' : 'Host is stopping')
      if (action === 'unlock') await inspect('unlock')
      else await ctx.fiber.dispose()
      finish.resolve(undefined)
      await rejected
    } finally { finish.resolve(undefined); await pending.done }
  })

  it('releases request accounting when the bridge rejects', async () => {
    await expect(request(async () => { throw new Error('disconnected') }).done).rejects.toThrow('disconnected')
    expect(await inspect('inspect')).toBe(false)
  })

  it('removes admission on disposal and refuses further inspection', async () => {
    expect(await inspect('lock')).toBe(false)
    await ctx.fiber.dispose()
    const next = vi.fn(async () => {})
    await request(next).done
    expect(next).toHaveBeenCalledOnce()
    await expect(inspect('inspect')).rejects.toThrow('Host is stopping')
  })

  it('does not classify unavailable task services as idle', async () => {
    const empty = new Context()
    try {
      const unavailable = installDesktopUpdateTaskControl(empty)
      await expect(unavailable.request('lock')).rejects.toThrow('task services are unavailable')
    } finally { await empty.fiber.dispose() }
  })
})

/** A source recording the calls the update control makes; `activity` and `freeze` are chosen per test. */
function activitySource(calls: string[], options: { activity?: 'idle' | 'active' | 'unknown'; freeze?: () => Promise<void>; stop?: StopResult } = {}): ActivitySource {
  return {
    inspect: () => { calls.push('inspect'); return Promise.resolve(options.activity ?? 'idle') },
    freeze: () => { calls.push('freeze'); return options.freeze?.() ?? Promise.resolve() },
    thaw: () => { calls.push('thaw') },
    stop: (reason) => { calls.push(`stop:${reason}`); return Promise.resolve(options.stop ?? { kind: 'stopped' }) },
  }
}

describe('Desktop update admission with interruptible work', () => {
  it('counts registered work that is active or cannot confirm idleness', async () => {
    agents.push(idleAgent())
    expect(await inspect('inspect')).toBe(false)
    const dispose = activities.register(activitySource([], { activity: 'unknown' }))
    expect(await inspect('inspect')).toBe(true)
    dispose()
    activities.register(activitySource([], { activity: 'active' }))
    expect(await inspect('inspect')).toBe(true)
  })

  it('freezes registered work under the lock, rechecks it, and thaws it on unlock', async () => {
    const calls: string[] = []
    activities.register(activitySource(calls))
    expect(control.locked).toBe(false)
    expect(await inspect('lock')).toBe(false)
    expect(control.locked).toBe(true)
    expect(calls).toEqual(['freeze', 'inspect'])
    expect(await inspect('unlock')).toBe(false)
    expect(control.locked).toBe(false)
    expect(calls).toEqual(['freeze', 'inspect', 'thaw'])
  })

  it('rejects the lock when registered work cannot freeze', async () => {
    activities.register(activitySource([], { freeze: () => Promise.reject(new Error('write still running')) }))
    await expect(inspect('lock')).rejects.toThrow('did not freeze')
  })

  it('stops registered work with the shutdown reason and reports what remains', async () => {
    const calls: string[] = []
    activities.register(activitySource(calls, { stop: { kind: 'pending', reason: 'refresh' } }))
    expect(await stopDesktopInterruptibleWork(ctx, 'update', performance.now() + 1_000)).toEqual({ kind: 'pending', reason: 'refresh' })
    expect(calls).toEqual(['freeze', 'stop:update'])
  })

  it('reports stopped when the composition has no workspace registry', async () => {
    const empty = new Context()
    try {
      expect(await stopDesktopInterruptibleWork(empty, 'quit', performance.now() + 1_000)).toEqual({ kind: 'stopped' })
    } finally { await empty.fiber.dispose() }
  })

  it.each([
    ['quit', { kind: 'stopped' }, true],
    ['quit', { kind: 'pending', reason: 'timeout' }, true],
    ['dispose', { kind: 'pending', reason: 'unconfirmed' }, true],
    ['update', { kind: 'stopped' }, true],
    ['update', { kind: 'pending', reason: 'refresh' }, false],
  ] as const)('acknowledges a %s shutdown with %j: %s', (reason, result, expected) => {
    expect(acknowledgesShutdown(reason, result)).toBe(expected)
  })
})

describe('Desktop admission across parent IPC and activity changes', () => {
  it.each([
    ['lock', 'pending', 'update', false],
    ['lock', 'timeout', 'update', false],
    ['lock', 'clean', 'update', true],
    ['lock', 'none', 'update', true],
    ['inspect', 'pending', 'quit', true],
    ['unlock', 'pending', 'quit', true],
    ['disconnect', 'pending', 'dispose', true],
  ] as const)('routes %s with %s work through the credential listener first', async (action, outcome, expected, ack) => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
    const channel = Object.assign(new EventEmitter(), { connected: true })
    const authentication = receiveDesktopSecret(channel)
    channel.emit('message', { type: 'desktop-auth', secret: Buffer.alloc(32).toString('base64url') })
    await authentication.secret
    const calls: string[] = []
    const completions: string[] = []
    const stopped = Promise.withResolvers<undefined>()
    installDesktopShutdown(channel, authentication.signal, {
      get locked() { return control.locked },
      stop(reason) {
        calls.push(reason)
        void stopDesktopInterruptibleWork(ctx, reason, performance.now() + 8_000).then((result) => {
          if (acknowledgesShutdown(reason, result)) completions.push('shutdown-complete')
          stopped.resolve(undefined)
        }, stopped.reject)
      },
    })
    if (outcome !== 'none') {
      activities.register({
        ...activitySource([]),
        stop(reason) {
          calls.push(reason)
          if (outcome === 'timeout') return new Promise(() => {})
          if (outcome === 'clean') return Promise.resolve({ kind: 'stopped' })
          return Promise.resolve({ kind: 'pending', reason: 'unconfirmed' })
        },
      })
    }
    for (const other of [null, {}, 'unrelated', { type: 'update-tasks' }]) channel.emit('message', other)
    expect(await inspect('inspect')).toBe(false)
    if (action === 'lock' || action === 'unlock') await inspect('lock')
    if (action === 'unlock') await inspect('unlock')
    if (action === 'disconnect') channel.emit('disconnect')
    else channel.emit('message', { type: 'shutdown' })
    await vi.advanceTimersByTimeAsync(8_000)
    await stopped.promise
    expect(calls).toEqual(outcome === 'none' ? [expected] : [expected, expected])
    expect(completions).toEqual(ack ? ['shutdown-complete'] : [])
  })

  it.each(['active', 'unknown'] as const)('vetoes %s work even after a busy initial inspection', async (activity) => {
    const calls: string[] = []
    activities.register(activitySource(calls, { activity }))
    expect(await inspect('inspect')).toBe(true)
    expect(calls).toEqual(['inspect'])
    jobs.set(undefined, ['running'])
    await expect(inspect('lock')).rejects.toThrow(activity)
    await inspect('unlock')
    expect(calls).toEqual(['inspect', 'freeze', 'inspect', 'thaw'])
  })

  it.each(['register', 'unlock', 'dispose'] as const)('invalidates an idle recheck on %s', async (action) => {
    const entered = Promise.withResolvers<AbortSignal>()
    const reply = Promise.withResolvers<'idle'>()
    activities.register({
      ...activitySource([]),
      inspect(signal) { entered.resolve(signal); return reply.promise },
    })
    const locking = inspect('lock')
    const inspection = await entered.promise
    const rejected = expect(locking).rejects.toThrow()
    if (action === 'register') activities.register(activitySource([], { activity: 'active' }))
    if (action === 'unlock') {
      const unlocking = inspect('unlock')
      expect(inspection.aborted).toBe(true)
      reply.resolve('idle')
      await unlocking
      await inspect('lock')
    }
    if (action === 'dispose') await ctx.fiber.dispose()
    reply.resolve('idle')
    await rejected
    if (action === 'unlock') expect(control.locked).toBe(true)
  })

  it('retries a failed thaw without losing the admission lock', async () => {
    const thaw = vi.fn().mockImplementationOnce(() => { throw new Error('not ready') })
    activities.register({ ...activitySource([]), thaw })
    await inspect('lock')
    await expect(inspect('unlock')).rejects.toThrow('thaw')
    expect(control.locked).toBe(true)
    await inspect('unlock')
    expect(control.locked).toBe(false)
    expect(thaw).toHaveBeenCalledTimes(2)
  })

  it('bounds a silent freeze and allows the next lock after recovery', async () => {
    vi.useFakeTimers()
    const signals: AbortSignal[] = []
    const remove = activities.register({
      ...activitySource([]),
      freeze(signal) { signals.push(signal); return new Promise(() => {}) },
    })
    const failed = expect(inspect('lock')).rejects.toThrow()
    await vi.advanceTimersByTimeAsync(10_000)
    expect(signals[0]?.aborted).toBe(true)
    await failed
    await inspect('unlock')
    remove()
    expect(await inspect('lock')).toBe(false)
  })
})

it('disposes a Host whose credential channel was already lost', () => {
  const stop = vi.fn()
  const channel = Object.assign(new EventEmitter(), { connected: true })
  installDesktopShutdown(channel, AbortSignal.abort(), { locked: true, stop })
  expect(stop).toHaveBeenCalledWith('dispose')
  expect(channel.listenerCount('message')).toBe(0)
})

it('refuses a second owner of the admission lock', async () => {
  await inspect('lock')
  await expect(inspect('lock')).rejects.toThrow('already locked')
  await inspect('unlock')
})

it('rejects a changed set even if a new idle source arrives during drain', async () => {
  const locking = inspect('lock')
  activities.register(activitySource([]))
  await expect(locking).rejects.toThrow('registrations changed')
  await inspect('unlock')
})

it('bounds each silent update inspection without freezing or stopping work', async () => {
  vi.useFakeTimers()
  const calls: string[] = []
  const signals: AbortSignal[] = []
  activities.register({
    ...activitySource(calls),
    inspect(signal) { signals.push(signal); return new Promise(() => {}) },
  })
  for (let round = 0; round < 2; round++) {
    const rejection = expect(inspect('inspect')).rejects.toThrow('timed out')
    await vi.advanceTimersByTimeAsync(10_000)
    await rejection
    expect(signals[round]?.aborted).toBe(true)
  }
  expect(calls).toEqual([])
})

it('reopens admission after the removed owner confirms destruction, never on removal alone', async () => {
  const remove = activities.register({ ...activitySource([]), thaw() { throw new Error('disposed') } })
  await inspect('lock')
  remove()
  await expect(inspect('unlock')).rejects.toThrow('thaw')
  await expect(inspect('lock')).rejects.toThrow('already locked')
  expect(control.locked).toBe(true)
  remove({ kind: 'stopped' })
  expect(control.locked).toBe(false)
  expect(await inspect('lock')).toBe(false)
  await inspect('unlock')
})
