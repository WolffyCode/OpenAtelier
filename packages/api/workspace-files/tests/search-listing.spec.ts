/** Listings are kept for a moment, and one that nobody waits for any more ends. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { KeptListings, type FileListing } from '../src/search-listing.ts'

const FILTERS = { cwd: '/work', excludedPaths: [], includeHidden: true, respectGitignore: true }
const LISTING: FileListing = { files: ['a.ts'], directories: [], isIncomplete: false }
const until = () => new AbortController().signal

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

it('lists once for a while, and once for each choice of files', async () => {
  const listings = new KeptListings()
  const make = vi.fn(() => Promise.resolve(LISTING))
  expect(await listings.get(FILTERS, make, until())).toBe(LISTING)
  expect(await listings.get({ ...FILTERS }, make, until())).toBe(LISTING)
  expect(make).toHaveBeenCalledOnce()
  await listings.get({ ...FILTERS, includeHidden: false }, make, until())
  expect(make).toHaveBeenCalledTimes(2)
  await vi.advanceTimersByTimeAsync(5000)
  await listings.get(FILTERS, make, until())
  expect(make).toHaveBeenCalledTimes(3)
})

it('ends a listing a moment after the last caller gave up, and not while another waits', async () => {
  const listings = new KeptListings()
  const under: AbortSignal[] = []
  const make = vi.fn((signal: AbortSignal) => {
    under.push(signal)
    return new Promise<FileListing>(() => {})
  })
  const [first, second] = [new AbortController(), new AbortController()]
  const both = [listings.get(FILTERS, make, first.signal), listings.get(FILTERS, make, second.signal)].map(each => each.catch(String))
  first.abort('typed on')
  await vi.advanceTimersByTimeAsync(2000)
  expect(under[0]?.aborted).toBe(false)
  second.abort('closed')
  expect(await Promise.all(both)).toEqual(['typed on', 'closed'])
  await vi.advanceTimersByTimeAsync(1000)
  expect(under[0]?.aborted).toBe(true)
})

it('lists a directory anew once its files were changed, and ends what nobody can come for again', async () => {
  const listings = new KeptListings()
  const make = vi.fn(() => Promise.resolve(LISTING))
  await listings.get(FILTERS, make, until())
  await listings.get({ ...FILTERS, cwd: '/other' }, make, until())
  listings.forget('/work')
  await listings.get(FILTERS, make, until())
  await listings.get({ ...FILTERS, cwd: '/other' }, make, until())
  expect(make).toHaveBeenCalledTimes(3)
  let under: AbortSignal | undefined
  const leaving = new AbortController()
  const waiting = listings.get({ ...FILTERS, includeHidden: false }, (signal) => {
    under = signal
    return new Promise(() => {})
  }, leaving.signal).catch(String)
  listings.forget('/work')
  expect(under?.aborted).toBe(false)
  leaving.abort('closed')
  expect(await waiting).toBe('closed')
  expect(under?.aborted).toBe(true)
})

it('does not keep a listing that failed', async () => {
  const listings = new KeptListings()
  const make = vi.fn(() => Promise.reject(new Error('no such directory')))
  await expect(listings.get(FILTERS, make, until())).rejects.toThrow('no such directory')
  await expect(listings.get(FILTERS, make, until())).rejects.toThrow('no such directory')
  expect(make).toHaveBeenCalledTimes(2)
})

it('stops what is under way when it is disposed', async () => {
  const listings = new KeptListings()
  let under: AbortSignal | undefined
  const waiting = listings.get(FILTERS, (signal) => {
    under = signal
    return new Promise((_, reject) => { signal.addEventListener('abort', () => { reject(new Error('stopped')) }) })
  }, until())
  const settled = waiting.catch(String)
  listings.dispose()
  expect(under?.aborted).toBe(true)
  expect(await settled).toContain('stopped')
})
