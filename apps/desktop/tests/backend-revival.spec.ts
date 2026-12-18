import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  DesktopBackendRevival, REVIVAL_DELAY_MS, REVIVAL_LIMIT, REVIVAL_WINDOW_MS, type BackendRevivalOperations,
} from '../src/backend-revival.ts'

const START = new Date(2026, 11, 18, 10, 0).getTime()

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(START)
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

function revival(isStopping = () => false) {
  const operations = {
    restart: vi.fn<BackendRevivalOperations['restart']>(() => Promise.resolve()),
    record: vi.fn<BackendRevivalOperations['record']>(),
    isStopping: vi.fn(isStopping),
  }
  return { operations, revival: new DesktopBackendRevival(operations) }
}

const exit = (message: string) => ({ phase: 'error', message, failure: new Error(message) }) as const

describe('an exit', () => {
  it('is written to the report and the backend starts again a second later', async () => {
    const { operations, revival: subject } = revival()
    subject.follow({ phase: 'ready' })
    subject.follow(exit('dsh desktop host stopped'))
    expect(operations.record).toHaveBeenCalledWith(expect.objectContaining({ message: 'dsh desktop host stopped' }))
    await vi.advanceTimersByTimeAsync(REVIVAL_DELAY_MS - 1)
    expect(operations.restart).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(operations.restart).toHaveBeenCalledOnce()
  })

  it('is only written down while the application stops the backend itself', async () => {
    const { operations, revival: subject } = revival(() => true)
    subject.follow(exit('stopped while quitting'))
    await vi.advanceTimersByTimeAsync(REVIVAL_DELAY_MS)
    expect(operations.record).toHaveBeenCalledOnce()
    expect(operations.restart).not.toHaveBeenCalled()
  })

  it('names a start that fails in the log; its own error state is the next exit', async () => {
    const { operations, revival: subject } = revival()
    operations.restart.mockRejectedValueOnce(new Error('child exited before ready'))
    subject.follow(exit('first'))
    await vi.advanceTimersByTimeAsync(REVIVAL_DELAY_MS)
    expect(console.warn).toHaveBeenCalledWith('dsh desktop: starting the backend again failed', expect.any(Error))
  })
})

describe('exiting too often', () => {
  it(`leaves the backend down at the ${String(REVIVAL_LIMIT)}rd exit within two minutes`, async () => {
    const { operations, revival: subject } = revival()
    for (let index = 0; index < REVIVAL_LIMIT; index++) {
      subject.follow(exit(`exit ${String(index + 1)}`))
      await vi.advanceTimersByTimeAsync(REVIVAL_DELAY_MS)
      subject.follow({ phase: 'starting' })
    }
    expect(operations.restart).toHaveBeenCalledTimes(REVIVAL_LIMIT - 1)
    expect(operations.record).toHaveBeenCalledTimes(REVIVAL_LIMIT)
    await vi.advanceTimersByTimeAsync(REVIVAL_WINDOW_MS)
    expect(operations.restart).toHaveBeenCalledTimes(REVIVAL_LIMIT - 1)
    expect(console.error).toHaveBeenCalledWith('dsh desktop: the backend exited 3 times in 120 seconds; not starting it again')
  })

  it('counts only the exits of the last two minutes', async () => {
    const { operations, revival: subject } = revival()
    subject.follow(exit('first'))
    await vi.advanceTimersByTimeAsync(REVIVAL_DELAY_MS)
    subject.follow({ phase: 'ready' })
    await vi.advanceTimersByTimeAsync(REVIVAL_WINDOW_MS)
    subject.follow(exit('second, after the first left the span'))
    await vi.advanceTimersByTimeAsync(REVIVAL_DELAY_MS)
    subject.follow(exit('third'))
    await vi.advanceTimersByTimeAsync(REVIVAL_DELAY_MS)
    expect(operations.restart).toHaveBeenCalledTimes(3)
  })
})

describe('waiting for the backend', () => {
  it('answers at once while it is ready, and at its next readiness otherwise', async () => {
    const { revival: subject } = revival()
    let isAnswered = false
    void subject.whenReady().then(() => { isAnswered = true })
    await vi.advanceTimersByTimeAsync(0)
    expect(isAnswered).toBe(false)
    subject.follow({ phase: 'ready' })
    await vi.advanceTimersByTimeAsync(0)
    expect(isAnswered).toBe(true)
    await expect(subject.whenReady()).resolves.toBeUndefined()
  })

  it('does not start the backend after it is disposed', async () => {
    const { operations, revival: subject } = revival()
    subject.follow(exit('exit before quitting'))
    subject.dispose()
    await vi.advanceTimersByTimeAsync(REVIVAL_DELAY_MS)
    expect(operations.restart).not.toHaveBeenCalled()
  })
})
