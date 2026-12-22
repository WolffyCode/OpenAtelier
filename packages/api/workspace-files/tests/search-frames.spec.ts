/** Searching a listing while it is made: what comes when, and that the end does not depend on it. */
import { expect, it } from 'vitest'
import { PathExclusions } from '../src/excluded-paths.ts'
import { ListedFiles } from '../src/listed-files.ts'
import { DEFAULT_DIRECTORY_ORDER } from '../src/order.ts'
import { searchListed, type SearchSpec } from '../src/search.ts'
import { pagesOf, signal } from './harness.ts'
import { wholeSearch } from './search-harness.ts'

const spec = (query: string, options: Partial<SearchSpec> = {}): SearchSpec => ({
  query, matching: 'loose', exclusions: new PathExclusions([]), exclusionsKey: '', maxResults: 10_000, ...options,
})
const END = { isCut: false, isPartial: false }
const listedWhole = (paths: readonly string[]): ListedFiles => {
  const files = new ListedFiles()
  for (const path of paths) files.add(path)
  files.end(END)
  return files
}

it('tells of matches before the listing ends', async () => {
  const files = new ListedFiles()
  const frames = searchListed(files, spec('app'), signal())[Symbol.asyncIterator]()
  const first = frames.next()
  files.add('src/app.ts')
  expect((await first).value).toMatchObject({ matches: [{ path: 'src/app.ts' }], best: 'src/app.ts', total: 1, listed: 1, isLast: false })
  const second = frames.next()
  files.add('app/main.ts')
  files.end(END)
  expect((await second).value).toMatchObject({ matches: [{ path: 'app', type: 'directory' }], best: 'app', total: 2, listed: 2, isLast: true })
})

it('gives the same however the files came, those over the cap left out alike', async () => {
  const paths = Array.from({ length: 40 }, (_, at) => `${at % 4}/app${at}.ts`)
  const capped = spec('app', { maxResults: 7 })
  const whole = await wholeSearch(searchListed(listedWhole(paths), capped, signal()))
  const files = new ListedFiles()
  const pages = searchListed(files, capped, signal())[Symbol.asyncIterator]()
  const first = pages.next()
  for (const path of paths.toReversed()) files.add(path)
  const early = await first
  files.end(END)
  const rest = await pagesOf({ [Symbol.asyncIterator]: () => pages })
  expect(rest[0]?.startsOver).toBe(true)
  const both = await wholeSearch((async function* () { yield* early.done === true ? [] : [early.value]; yield* rest })())
  expect(both).toEqual(whole)
  expect(whole).toMatchObject({ total: 40, truncated: true })
  expect(whole.matches).toHaveLength(7)
})

it('answers a longer query as if it were the first', async () => {
  const paths = ['Menu.ts', 'src/men.ts', '目录/每年.md', 'MarkEditor.ts', 'x-me.ts', 'menu/none.ts']
  const typedOn = listedWhole(paths)
  for (const query of ['m', 'me', 'men', 'menu', 'mn', 'menu n', 'menu no', 'menu/n']) {
    const [inARow, alone] = [typedOn, listedWhole(paths)].map(files => wholeSearch(searchListed(files, spec(query), signal())))
    expect(await inARow, query).toEqual(await alone)
  }
})

it('sends many matches in pages', async () => {
  const paths = Array.from({ length: 5000 }, (_, at) => `folder/x-app-${at}.ts`)
  const pages = await pagesOf(searchListed(listedWhole([...paths, 'app.ts']), spec('app'), signal()))
  expect(pages.map(page => page.matches.length)).toEqual([500, 2000, 2000, 501])
  expect(new Set(pages.flatMap(page => page.matches.map(match => match.path))).size).toBe(5001)
})

it('sends what is around the best in the tree before the rest, and each match once', async () => {
  const paths = Array.from({ length: 5000 }, (_, at) => `folder/${String(at).padStart(4, '0')}-app.ts`)
  const files = listedWhole([...paths.toReversed(), 'folder/2500-b/app.ts'])
  const pages = await pagesOf(searchListed(files, spec('app', { order: DEFAULT_DIRECTORY_ORDER }), signal()))
  // The folder of the best comes before the files beside it.
  const first = pages[0]?.matches.map(match => match.path) ?? []
  expect(pages[0]?.best).toBe('folder/2500-b/app.ts')
  expect(first.toSorted()).toEqual(['folder/2500-b/app.ts', ...paths.slice(0, 100)].toSorted())
  expect(new Set(pages.flatMap(page => page.matches.map(match => match.path))).size).toBe(5001)
  expect(pages.at(-1)?.isLast).toBe(true)
})

it('fails with the listing, and stops for the caller alone', async () => {
  const files = new ListedFiles()
  const leaving = new AbortController()
  const [left, stayed] = [pagesOf(searchListed(files, spec('a'), leaving.signal)), pagesOf(searchListed(files, spec('a'), signal()))]
  leaving.abort(new Error('typed on'))
  await expect(left).rejects.toThrow('typed on')
  files.fail(new Error('no process'))
  await expect(stayed).rejects.toThrow('no process')
})
