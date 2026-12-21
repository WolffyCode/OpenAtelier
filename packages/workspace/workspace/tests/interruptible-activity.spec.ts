import { afterEach, describe, expect, it, vi } from 'vitest'
import { InterruptibleActivityRegistry } from '../src/interruptible-activity.ts'
import type { Activity, ActivitySource, ShutdownReason, StopResult } from '../src/types.ts'

interface SourceDouble extends ActivitySource {
  readonly calls: string[]
}

/** A source whose answers the test chooses; every call is recorded in order on `calls` and the shared `log`. */
function source(name: string, log: string[], answers: {
  inspect?: () => Promise<Activity>
  freeze?: (signal: AbortSignal) => Promise<void>
  thaw?: () => void
  stop?: (reason: ShutdownReason, deadlineMs: number) => Promise<StopResult>
} = {}): SourceDouble {
  const calls: string[] = []
  const record = (call: string): void => { calls.push(call); log.push(`${name}:${call}`) }
  return {
    calls,
    inspect: () => { record('inspect'); return answers.inspect?.() ?? Promise.resolve('idle') },
    freeze: (signal) => { record('freeze'); return answers.freeze?.(signal) ?? Promise.resolve() },
    thaw: () => { record('thaw'); answers.thaw?.() },
    stop: (reason, deadlineMs) => { record(`stop:${reason}`); return answers.stop?.(reason, deadlineMs) ?? Promise.resolve({ kind: 'stopped' }) },
  }
}

const never = <T>(): Promise<T> => new Promise<T>(() => {})
const live = (): AbortSignal => new AbortController().signal

afterEach(() => { vi.useRealTimers() })

describe('InterruptibleActivityRegistry', () => {
  it('reports idle and stopped without registrations', async () => {
    const registry = new InterruptibleActivityRegistry({ warn: () => {} })
    expect(await registry.inspect(live())).toBe('idle')
    await registry.freeze(live())
    registry.thaw()
    expect(await registry.stop('quit', performance.now() + 1_000, live())).toEqual({ kind: 'stopped' })
  })

  it.each([
    [['idle', 'idle'], 'idle'],
    [['idle', 'active'], 'active'],
    [['idle', 'unknown'], 'unknown'],
    [['unknown', 'active'], 'active'],
  ] as const)('merges %j as %s', async (answers, expected) => {
    const registry = new InterruptibleActivityRegistry({ warn: () => {} })
    for (const answer of answers) registry.register(source(answer, [], { inspect: () => Promise.resolve(answer) }))
    expect(await registry.inspect(live())).toBe(expected)
  })

  it('counts a failing inspection as unknown and logs it', async () => {
    const warn = vi.fn()
    const registry = new InterruptibleActivityRegistry({ warn })
    registry.register(source('broken', [], { inspect: () => Promise.reject(new Error('socket closed')) }))
    expect(await registry.inspect(live())).toBe('unknown')
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('socket closed'))
  })

  it('counts an inspection that does not answer before the signal aborts as unknown', async () => {
    const registry = new InterruptibleActivityRegistry({ warn: () => {} })
    registry.register(source('silent', [], { inspect: never }))
    const abort = new AbortController()
    const inspected = registry.inspect(abort.signal)
    abort.abort()
    expect(await inspected).toBe('unknown')
  })

  it('removes exactly the disposed registration', async () => {
    const registry = new InterruptibleActivityRegistry({ warn: () => {} })
    const shared = source('shared', [], { inspect: () => Promise.resolve('active') })
    const first = registry.register(shared)
    registry.register(shared)
    first()
    first()
    expect(await registry.inspect(live())).toBe('active')
    expect(shared.calls).toEqual(['inspect'])
  })

  it('freezes every source, reports a failed freeze, and thaws them all', async () => {
    const warn = vi.fn()
    const registry = new InterruptibleActivityRegistry({ warn })
    const log: string[] = []
    const healthy = source('healthy', log)
    registry.register(healthy)
    registry.register(source('stuck', log, { freeze: () => Promise.reject(new Error('writes still running')) }))
    await expect(registry.freeze(live())).rejects.toThrow('1 source(s) did not freeze')
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('writes still running'))
    expect(await registry.inspect(live())).toBe('unknown')
    registry.thaw()
    expect(log).toEqual(['healthy:freeze', 'stuck:freeze', 'healthy:inspect', 'healthy:thaw', 'stuck:thaw'])
    expect(await registry.inspect(live())).toBe('idle')
  })

  it('freezes a source registered during a frozen period and ends that period on thaw', async () => {
    const registry = new InterruptibleActivityRegistry({ warn: () => {} })
    await registry.freeze(live())
    let periodSignal: AbortSignal | undefined
    const late = source('late', [], { freeze: (signal) => { periodSignal = signal; return Promise.resolve() } })
    registry.register(late)
    expect(late.calls).toEqual(['freeze'])
    expect(periodSignal?.aborted).toBe(false)
    registry.thaw()
    expect(periodSignal?.aborted).toBe(true)
    expect(late.calls).toEqual(['freeze', 'thaw'])
    registry.thaw()
    expect(late.calls).toEqual(['freeze', 'thaw'])
  })

  it('logs a failing thaw and still thaws the other sources', async () => {
    const warn = vi.fn()
    const registry = new InterruptibleActivityRegistry({ warn })
    const log: string[] = []
    registry.register(source('first', log, { thaw: () => { throw new Error('already closed') } }))
    registry.register(source('second', log))
    await registry.freeze(live())
    expect(() =>{  registry.thaw() }).toThrow('thaw')
    expect(log).toEqual(['first:freeze', 'second:freeze', 'first:thaw', 'second:thaw'])
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('already closed'))
  })

  it('freezes, then stops consumers before their dependencies with one shared deadline', async () => {
    const registry = new InterruptibleActivityRegistry({ warn: () => {} })
    const log: string[] = []
    const deadlines: number[] = []
    const stop = (_reason: ShutdownReason, deadlineMs: number): Promise<StopResult> => { deadlines.push(deadlineMs); return Promise.resolve({ kind: 'stopped' }) }
    registry.register(source('runtime', log, { stop }))
    registry.register(source('provider', log, { stop }))
    const deadline = performance.now() + 5_000
    expect(await registry.stop('update', deadline, live())).toEqual({ kind: 'stopped' })
    expect(log).toEqual(['runtime:freeze', 'provider:freeze', 'provider:stop:update', 'runtime:stop:update'])
    expect(deadlines).toEqual([deadline, deadline])
  })

  it('returns the first pending result in stop order and still stops the remaining sources', async () => {
    const registry = new InterruptibleActivityRegistry({ warn: () => {} })
    const log: string[] = []
    registry.register(source('runtime', log, { stop: () => Promise.resolve({ kind: 'pending', reason: 'refresh' }) }))
    registry.register(source('provider', log, { stop: () => Promise.resolve({ kind: 'pending', reason: 'identity' }) }))
    expect(await registry.stop('quit', performance.now() + 1_000, live())).toEqual({ kind: 'pending', reason: 'identity' })
    expect(log.filter(call => call.includes(':stop:'))).toEqual(['provider:stop:quit', 'runtime:stop:quit'])
  })

  it('reports a failing stop as unconfirmed', async () => {
    const warn = vi.fn()
    const registry = new InterruptibleActivityRegistry({ warn })
    registry.register(source('broken', [], { stop: () => Promise.reject(new Error('daemon refused')) }))
    expect(await registry.stop('quit', performance.now() + 1_000, live())).toEqual({ kind: 'pending', reason: 'unconfirmed' })
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('daemon refused'))
  })

  it('abandons a stop at the deadline, moves on, and logs its late failure', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
    const warn = vi.fn()
    const registry = new InterruptibleActivityRegistry({ warn })
    const log: string[] = []
    registry.register(source('runtime', log))
    const late = Promise.withResolvers<StopResult>()
    registry.register(source('provider', log, { stop: () => late.promise }))
    const stopped = registry.stop('quit', performance.now() + 6_000, live())
    await vi.advanceTimersByTimeAsync(5_999)
    expect(log).not.toContain('runtime:stop:quit')
    await vi.advanceTimersByTimeAsync(1)
    expect(await stopped).toEqual({ kind: 'pending', reason: 'timeout' })
    expect(log).toContain('runtime:stop:quit')
    late.reject(new Error('worker kept running'))
    await vi.advanceTimersByTimeAsync(0)
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('stop failed after it was abandoned: Error: worker kept running'))
  })

  it('gives a source past the deadline no wait at all', async () => {
    const registry = new InterruptibleActivityRegistry({ warn: () => {} })
    registry.register(source('slow', [], { stop: never }))
    expect(await registry.stop('dispose', performance.now() - 1, live())).toEqual({ kind: 'pending', reason: 'timeout' })
  })
})

it('rejects a new registration during stop', async () => {
  const registry = new InterruptibleActivityRegistry({ warn: vi.fn() })
  registry.register(source('registering', [], {
    stop: () => {
      registry.register(source('late', []))
      return Promise.resolve({ kind: 'stopped' })
    },
  }))
  expect(await registry.stop('update', performance.now() + 1_000, live())).toMatchObject({ kind: 'pending' })
})

it('recovers a removed source even if its freeze completes after unlock', async () => {
  const registry = new InterruptibleActivityRegistry({ warn: vi.fn() })
  const release = Promise.withResolvers<undefined>()
  let frozen = false
  const remove = registry.register(source('removed', [], {
    async freeze() { frozen = true; await release.promise; frozen = true },
    thaw() { frozen = false },
  }))
  const freezing = registry.freeze(live())
  remove()
  registry.thaw()
  expect(frozen).toBe(false)
  release.resolve(undefined)
  await expect(freezing).rejects.toThrow()
  expect(frozen).toBe(false)
})

it('observes synchronous cancellation inside a source', async () => {
  const registry = new InterruptibleActivityRegistry({ warn: vi.fn() })
  const controller = new AbortController()
  registry.register(source('cancel', [], { inspect: () => { controller.abort(); return never() } }))
  expect(await registry.inspect(controller.signal)).toBe('unknown')
})

it.each(['expired', 'freeze', 'stop'] as const)('refuses late confirmation after %s', async (phase) => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
  const registry = new InterruptibleActivityRegistry({ warn: vi.fn() })
  const observed: AbortSignal[] = []
  registry.register({
    ...source('blocking', []),
    async freeze(signal) {
      observed.push(signal)
      if (phase === 'freeze') vi.advanceTimersByTime(100)
    },
    async stop(_reason, _deadline, signal) {
      observed.push(signal)
      if (phase === 'stop') vi.advanceTimersByTime(100)
      return { kind: 'stopped' }
    },
  })
  const deadline = performance.now() + (phase === 'expired' ? -1 : 50)
  expect(await registry.stop('update', deadline, live())).toEqual({ kind: 'pending', reason: 'timeout' })
  expect(observed.every(signal => signal.aborted)).toBe(true)
})

it('refuses an outdated freeze when another source registers', async () => {
  const registry = new InterruptibleActivityRegistry({ warn: vi.fn() })
  registry.register(source('first', []))
  const freezing = registry.freeze(live())
  registry.register(source('late', []))
  await expect(freezing).rejects.toThrow('superseded')
  registry.thaw()
})

it('does not admit work while a failed thaw needs recovery', async () => {
  const registry = new InterruptibleActivityRegistry({ warn: vi.fn() })
  const thaw = vi.fn().mockImplementationOnce(() => { throw new Error('retry') })
  registry.register(source('retry', [], { thaw }))
  await registry.freeze(live())
  expect(() => { registry.thaw() }).toThrow('thaw')
  expect(await registry.inspect(live())).toBe('unknown')
  await expect(registry.freeze(live())).rejects.toThrow('retry thaw')
  registry.thaw()
  registry.thaw()
  expect(thaw).toHaveBeenCalledTimes(2)
})

it('keeps a newer freeze when an old source finishes late', async () => {
  const registry = new InterruptibleActivityRegistry({ warn: vi.fn() })
  const release = Promise.withResolvers<undefined>()
  const thaw = vi.fn()
  const shared = source('shared', [], { freeze: () => release.promise, thaw })
  const remove = registry.register(shared)
  const previous = registry.freeze(live())
  remove()
  registry.thaw()
  registry.register(shared)
  const current = registry.freeze(live())
  release.resolve(undefined)
  await expect(previous).rejects.toThrow('did not freeze')
  await current
  expect(thaw).toHaveBeenCalledOnce()
  registry.thaw()
  expect(thaw).toHaveBeenCalledTimes(2)
})

it('does not accept a late success before the timer can fire', async () => {
  const now = vi.spyOn(performance, 'now').mockReturnValue(0)
  try {
    const registry = new InterruptibleActivityRegistry({ warn: vi.fn() })
    registry.register(source('busy', [], { stop: async () => {
      now.mockReturnValue(101)
      return { kind: 'stopped' }
    } }))
    expect(await registry.stop('update', 100, live())).toEqual({ kind: 'pending', reason: 'timeout' })
  } finally { now.mockRestore() }
})

it('hands failed release to the removed owner once and never admits on a timeout', async () => {
  const warn = vi.fn()
  const registry = new InterruptibleActivityRegistry({ warn })
  const thaw = vi.fn(() => { throw new Error('closed') })
  const remove = registry.register(source('gone', [], { thaw }), 'daemon owner')
  await registry.freeze(live())
  remove()
  for (let attempt = 0; attempt < 3; attempt++) expect(() => { registry.thaw() }).toThrow('thaw')
  expect(thaw).toHaveBeenCalledOnce()
  expect(warn).toHaveBeenCalledWith(expect.stringMatching(/registration .*daemon owner/))
  remove({ kind: 'pending', reason: 'unconfirmed' })
  expect(await registry.inspect(live())).toBe('unknown')
  await expect(registry.freeze(live())).rejects.toThrow('retry thaw')
  expect(await registry.stop('quit', performance.now() + 1_000, live())).toEqual({ kind: 'stopped' })
})

it('accepts only a generation-specific release and ignores repeated confirmations', async () => {
  const registry = new InterruptibleActivityRegistry({ warn: vi.fn() })
  const shared = source('shared', [], { thaw: () => { throw new Error('gone') } })
  const previous = registry.register(shared)
  await registry.freeze(live())
  expect(() => { registry.thaw() }).toThrow()
  previous()
  previous()
  expect(await registry.inspect(live())).toBe('unknown')
  previous({ kind: 'stopped' })
  expect(await registry.inspect(live())).toBe('idle')
  const next = registry.register(shared)
  await registry.freeze(live())
  next()
  expect(() => { registry.thaw() }).toThrow()
  const version = registry.version
  previous({ kind: 'stopped' })
  expect(registry.version).toBe(version)
  expect(await registry.inspect(live())).toBe('unknown')
  next({ kind: 'stopped' })
  await registry.freeze(live())
  registry.thaw()
})

it('never revives the release debt of a stopped generation after late freeze', async () => {
  const registry = new InterruptibleActivityRegistry({ warn: vi.fn() })
  const pending = Promise.withResolvers<undefined>()
  const thaw = vi.fn(() => { throw new Error('destroyed') })
  const remove = registry.register(source('late', [], { freeze: () => pending.promise, thaw }))
  const freezing = registry.freeze(live())
  remove({ kind: 'stopped' })
  registry.thaw()
  pending.resolve(undefined)
  await expect(freezing).rejects.toThrow()
  expect(await registry.inspect(live())).toBe('idle')
  expect(thaw).not.toHaveBeenCalled()
})

it('withholds update acknowledgement while a removed owner is still releasing', async () => {
  const registry = new InterruptibleActivityRegistry({ warn: vi.fn() })
  const remove = registry.register(source('gone', [], { thaw: () => { throw new Error('closed') } }))
  await registry.freeze(live())
  remove()
  expect(() => { registry.thaw() }).toThrow()
  expect(await registry.stop('update', performance.now() + 1_000, live())).toEqual({ kind: 'pending', reason: 'unconfirmed' })
})

it('rechecks an existing freeze without freezing the source twice', async () => {
  const registry = new InterruptibleActivityRegistry({ warn: vi.fn() })
  const work = source('one', [])
  registry.register(work)
  await registry.freeze(live())
  await registry.freeze(live())
  registry.thaw()
  expect(work.calls).toEqual(['freeze', 'thaw'])
})
