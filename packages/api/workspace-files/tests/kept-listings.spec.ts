/** Listings kept for searches: how long, when they are made anew, and what is searched meanwhile. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { PathExclusions } from '../src/excluded-paths.ts'
import { KeptListings, type ListingSource } from '../src/kept-listings.ts'
import type { ListedFiles } from '../src/listed-files.ts'
import type { ListingFilters } from '../src/search-listing.ts'

const FILTERS: ListingFilters = { cwd: '/work', excludedPaths: [], includeHidden: true, respectGitignore: true }
const TIMES = { keptMs: 30_000, relistGapMs: 5000, recheckMs: 60_000 }
const until = (): AbortSignal => new AbortController().signal

interface Listing {
  readonly filters: ListingFilters
  readonly files: ListedFiles
  readonly signal: AbortSignal
  readonly end: () => void
}

/** A directory in memory, whose listings end when told to. */
class Disk {
  readonly there = new Set(['a.ts'])
  /** How many files a listing takes. */
  most = Number.POSITIVE_INFINITY
  readonly under: Listing[] = []
  readonly report = vi.fn()
  isWatched = true
  changed: (path: string | undefined) => void = () => {}
  readonly source: ListingSource = {
    list: (filters, files, signal) => new Promise((resolve, reject) => {
      signal.addEventListener('abort', () => { reject(signal.reason as Error) })
      const end = (): void => {
        const excluded = new PathExclusions(filters.excludedPaths)
        const inside = [...this.there].filter(path => !excluded.excludesWithin(path))
        for (const path of inside.slice(0, this.most)) files.add(path)
        files.end({ isCut: inside.length > this.most, isPartial: false })
        resolve()
      }
      this.under.push({ filters, files, signal, end })
    }),
    watch: (_cwd, changed) => {
      if (!this.isWatched) return Promise.reject(new Error('cannot watch'))
      this.changed = changed
      return Promise.resolve(() => Promise.resolve())
    },
    kindOf: (_cwd, path) => Promise.resolve(this.there.has(path) ? 'file' : undefined),
    report: this.report,
  }

  /** End the listing under way. */
  async list(): Promise<void> {
    this.under.at(-1)?.end()
    await vi.advanceTimersByTimeAsync(0)
  }
}

let disk: Disk
let listings: KeptListings
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
  disk = new Disk()
  listings = new KeptListings(disk.source, TIMES)
})
afterEach(() => {
  listings.dispose()
  vi.useRealTimers()
})

it('is one for all who ask for the same, and stays for a while after the last', async () => {
  const [first, second] = [listings.hold(FILTERS), listings.hold({ ...FILTERS })]
  await disk.list()
  expect(second.files).toBe(first.files)
  first.release()
  second.release()
  await vi.advanceTimersByTimeAsync(TIMES.keptMs - 1)
  const later = listings.hold(FILTERS)
  expect(later.files).toBe(first.files)
  await vi.advanceTimersByTimeAsync(TIMES.keptMs)
  expect(listings.hold(FILTERS).files).toBe(first.files)
  expect(disk.under).toHaveLength(1)
})

it('ends at once when the last one gives it up before it is whole, and not while another waits', () => {
  const [first, second] = [listings.hold(FILTERS), listings.hold(FILTERS)]
  first.release()
  first.release()
  expect(disk.under[0]?.signal.aborted).toBe(false)
  second.release()
  expect(disk.under[0]?.signal.aborted).toBe(true)
})

it('goes when its time is over', async () => {
  const held = listings.hold(FILTERS)
  await disk.list()
  held.release()
  await vi.advanceTimersByTimeAsync(TIMES.keptMs)
  listings.hold(FILTERS)
  expect(disk.under).toHaveLength(2)
})

it('serves whoever leaves out more, and not who leaves out less or something else', async () => {
  const dist = { ...FILTERS, excludedPaths: ['dist'] }
  listings.hold(dist)
  await disk.list()
  const more = listings.hold({ ...FILTERS, excludedPaths: ['*.md', 'dist'] })
  expect(disk.under).toHaveLength(1)
  expect([more.exclusions.excludesWithin('a/b.md'), more.exclusions.excludesWithin('a/dist')]).toEqual([true, false])
  listings.hold(FILTERS)
  listings.hold({ ...dist, includeHidden: false })
  listings.hold({ ...dist, cwd: '/other' })
  expect(disk.under).toHaveLength(4)
})

it('is made anew in the background when a file comes, and is searched as it was until then', async () => {
  const held = listings.hold(FILTERS)
  await disk.list()
  const before = held.files
  const next = held.next(before.revision, until())
  disk.there.add('b.ts')
  disk.changed('b.ts')
  await vi.advanceTimersByTimeAsync(TIMES.relistGapMs)
  expect(disk.under).toHaveLength(2)
  expect(held.files).toBe(before)
  await disk.list()
  expect((await next).names).toEqual(['a.ts', 'b.ts'])
  expect(held.files).toBe(await next)
})

it('is not made anew more often than a tenth of the time, however much changes', async () => {
  const held = listings.hold(FILTERS)
  await vi.advanceTimersByTimeAsync(2000)
  await disk.list()
  for (let second = 0; second < 19; second += 1) {
    disk.there.add(`${second}.ts`)
    disk.changed(`${second}.ts`)
    await vi.advanceTimersByTimeAsync(1000)
  }
  expect(disk.under).toHaveLength(1)
  await vi.advanceTimersByTimeAsync(1000)
  expect(disk.under).toHaveLength(2)
  // What comes while files are listed waits for the listing after.
  disk.there.add('late.ts')
  disk.changed('late.ts')
  await disk.list()
  expect(held.files.names).toContain('late.ts')
  await vi.advanceTimersByTimeAsync(TIMES.recheckMs - 1)
  expect(disk.under).toHaveLength(2)
})

it('is made anew at once for who changed something, who gets a listing begun after', async () => {
  const own = listings.hold(FILTERS)
  // Its first listing was made for it, and nothing can have changed before.
  const begun = own.listedAnew(until())
  await disk.list()
  expect(disk.under).toHaveLength(1)
  expect(await begun).toBe(own.files)
  const held = listings.hold(FILTERS)
  const [first, second] = [held.listedAnew(until()), held.listedAnew(until())]
  expect(disk.under.map(({ signal }) => signal.aborted)).toEqual([false, true, false])
  disk.there.add('b.ts')
  await disk.list()
  expect(await first).toBe(await second)
  expect((await first).names).toEqual(['a.ts', 'b.ts'])
  expect((await first).revision).toBeGreaterThan(disk.under[0]?.files.revision ?? 0)
})

it('stays the one it was when it is made anew and nothing came or went', async () => {
  listings.hold(FILTERS)
  disk.there.add('src/b.ts')
  await disk.list()
  const held = listings.hold(FILTERS)
  const { files } = held
  const next = vi.fn()
  held.next(files.revision, until()).then(next, () => {})
  // The order files come in is another every time.
  disk.there.delete('a.ts')
  disk.there.add('a.ts')
  const anew = held.listedAnew(until())
  await disk.list()
  expect(await anew).toBe(files)
  expect(next).not.toHaveBeenCalled()
  disk.there.delete('src/b.ts')
  disk.there.add('b.ts')
  const changed = held.listedAnew(until())
  await disk.list()
  expect(await changed).not.toBe(files)
  expect(next).toHaveBeenCalledOnce()
})

it('gives the latest of those that serve', async () => {
  const dist = { ...FILTERS, excludedPaths: ['dist'] }
  listings.hold(dist)
  await disk.list()
  const later = listings.hold(FILTERS)
  await disk.list()
  expect(listings.hold(dist).files).toBe(later.files)
})

it('serves nobody who leaves out more when it could not take all files', async () => {
  disk.there.add('src/needle.ts')
  disk.most = 1
  listings.hold(FILTERS)
  await disk.list()
  expect(listings.hold(FILTERS).files.isCut).toBe(true)
  expect(disk.under).toHaveLength(1)
  const narrowed = listings.hold({ ...FILTERS, excludedPaths: ['a.ts'] })
  await disk.list()
  expect(narrowed.files.names).toEqual(['needle.ts'])
})

it.each([['told', true], ['not told', false]])('is made anew from time to time where changes are %s, while somebody holds it', async (_how, isWatched) => {
  disk.isWatched = isWatched
  const held = listings.hold(FILTERS)
  await disk.list()
  for (const count of [2, 3]) {
    await vi.advanceTimersByTimeAsync(TIMES.recheckMs)
    expect(disk.under).toHaveLength(count)
    await disk.list()
  }
  await vi.advanceTimersByTimeAsync(TIMES.recheckMs - TIMES.keptMs / 2)
  held.release()
  await vi.advanceTimersByTimeAsync(TIMES.keptMs - 1)
  expect(disk.under).toHaveLength(3)
  // Whoever takes it again gets what is due.
  listings.hold(FILTERS)
  await vi.advanceTimersByTimeAsync(0)
  expect(disk.under).toHaveLength(4)
})

it('keeps the last one when a later one fails, and tries again', async () => {
  const held = listings.hold(FILTERS)
  await disk.list()
  const { files } = held
  const failing = vi.spyOn(disk.source, 'list').mockRejectedValueOnce(new Error('no process'))
  disk.changed('.gitignore')
  await vi.advanceTimersByTimeAsync(TIMES.relistGapMs)
  expect(disk.report).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ message: 'no process' }))
  expect(held.files).toBe(files)
  await vi.advanceTimersByTimeAsync(TIMES.recheckMs)
  expect(failing).toHaveBeenCalledTimes(2)
})

it('is not kept when the first one fails, and whoever waits hears why', async () => {
  vi.spyOn(disk.source, 'list').mockRejectedValueOnce(new Error('no such directory'))
  const held = listings.hold(FILTERS)
  await expect(held.next(0, until())).rejects.toThrow('no such directory')
  held.release()
  listings.hold(FILTERS)
  expect(disk.under).toHaveLength(1)
})

it('ends everything when it is disposed', async () => {
  const held = listings.hold(FILTERS)
  const waiting = held.next(0, until()).catch(String)
  listings.dispose()
  expect(disk.under[0]?.signal.aborted).toBe(true)
  expect(await waiting).toContain('no longer kept')
})
