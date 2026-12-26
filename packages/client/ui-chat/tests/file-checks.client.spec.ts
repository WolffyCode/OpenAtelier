import { expect, it, vi } from 'vitest'
import { fileChecks } from '../src/client/file-checks.ts'

it('checks fifty occurrences once across renders, expires the answer and separates directories', async () => {
  vi.useFakeTimers()
  const controller = new AbortController()
  try {
    let root = '/one'
    const stat = vi.fn(async () => true)
    const check = fileChecks(() => root, stat, controller.signal)
    for (let render = 0; render < 4; render++) {
      expect((await Promise.all(Array.from({ length: 50 }, () => check('src/auth.ts')))).every(Boolean)).toBe(true)
    }
    expect(stat).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(30_001)
    await check('src/auth.ts')
    root = '/two'
    await check('src/auth.ts')
    expect(stat).toHaveBeenCalledTimes(3)
  } finally {
    controller.abort()
    vi.useRealTimers()
  }
})

it('limits concurrent calls and drops queued work when the Session closes', async () => {
  const controller = new AbortController()
  const done = Promise.withResolvers<boolean>()
  const stat = vi.fn(() => done.promise)
  const check = fileChecks(() => '/one', stat, controller.signal)
  const answers = Array.from({ length: 20 }, (_, i) => check(String(i)))
  expect(stat).toHaveBeenCalledTimes(4)
  controller.abort()
  done.resolve(false)
  expect(await Promise.all(answers)).toEqual(Array(20).fill(false))
  expect(stat).toHaveBeenCalledTimes(4)
})
