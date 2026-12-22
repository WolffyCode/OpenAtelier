/** The lock on a conversation while its directory changes: when it begins, how it ends, and that it always ends. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { DIRECTORY_CHANGE_MS, DirectoryChange } from '../src/client/directory-change.ts'

const session = brandString<SessionId>('shown')

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

function setup() {
  const unlock = vi.fn()
  const lock = vi.fn<() => (() => void) | undefined>(() => unlock)
  const change = new DirectoryChange({ lock, words: { busy: () => 'busy', changing: () => 'changing', tooLong: () => 'too long' } })
  return { unlock, lock, change }
}

it.each(['made', 'refused'])('locks the conversation from the first part of a change to the last, %s', async (outcome) => {
  const { lock, unlock, change } = setup()
  const [registered, picked] = [Promise.withResolvers<undefined>(), Promise.withResolvers<undefined>()]
  // The project is picked just before the promise of making it is through.
  const making = change.register(session, registered.promise)
  let pick = Promise.resolve()
  change.handOver(() => { pick = change.run(session, () => picked.promise) })
  registered.resolve(undefined)
  await making
  expect(lock).toHaveBeenCalledExactlyOnceWith(session)
  expect(unlock).not.toHaveBeenCalled()
  if (outcome === 'made') {
    picked.resolve(undefined)
    await pick
  } else {
    picked.reject(new Error('the mode was lost'))
    await expect(pick).rejects.toThrow('the mode was lost')
  }
  expect(unlock).toHaveBeenCalledOnce()
  expect(vi.getTimerCount()).toBe(0)
})

it('does not begin while something of the conversation is under way', async () => {
  const { lock, change } = setup()
  lock.mockReturnValueOnce(undefined)
  const part = vi.fn(() => Promise.resolve())
  await expect(change.run(session, part)).rejects.toThrow('busy')
  expect(part).not.toHaveBeenCalled()
  await change.run(session, part)
  expect(part).toHaveBeenCalledOnce()
})

it('gives up when nothing answers, unlocks, and lets another directory be chosen', async () => {
  const { lock, unlock, change } = setup()
  const never = new Promise<void>(() => {})
  let given: AbortSignal | undefined
  const stuck = change.run(session, (signal) => {
    given = signal
    return never
  })
  const told = expect(stuck).rejects.toThrow('too long')
  await vi.advanceTimersByTimeAsync(DIRECTORY_CHANGE_MS - 1)
  expect(unlock).not.toHaveBeenCalled()
  expect(given?.aborted).toBe(false)
  await vi.advanceTimersByTimeAsync(1)
  await told
  expect(given?.aborted).toBe(true)
  expect(unlock).toHaveBeenCalledOnce()
  await change.run(session, () => Promise.resolve())
  expect(lock).toHaveBeenCalledTimes(2)
  expect(unlock).toHaveBeenCalledTimes(2)
})

it('refuses another directory while one is changed to, whether it was picked or given', async () => {
  const { lock, unlock, change } = setup()
  const [registered, picked] = [Promise.withResolvers<undefined>(), Promise.withResolvers<undefined>()]
  const other = vi.fn(() => Promise.resolve())
  const refused = async () => {
    await expect(change.run(session, other)).rejects.toThrow('changing')
    await expect(change.register(session, Promise.resolve())).rejects.toThrow('changing')
  }
  const making = change.register(session, registered.promise)
  // The project of the directory given is still being made: a pick now is of another one.
  await refused()
  let pick = Promise.resolve()
  change.handOver(() => { pick = change.run(session, () => picked.promise) })
  await refused()
  let late = Promise.resolve()
  change.handOver(() => { late = change.run(session, other) })
  await expect(late).rejects.toThrow('changing')
  registered.resolve(undefined)
  picked.resolve(undefined)
  await Promise.all([making, pick])
  expect(other).not.toHaveBeenCalled()
  expect(lock).toHaveBeenCalledOnce()
  expect(unlock).toHaveBeenCalledOnce()
})
