/** Which changes make a listing out of date. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ListedFiles } from '../src/listed-files.ts'
import { ListingNews } from '../src/listing-news.ts'

const listed = (...paths: string[]): ListedFiles => {
  const files = new ListedFiles()
  for (const path of paths) files.add(path)
  files.end({ isCut: false, isPartial: false })
  return files
}

let there: Map<string, 'file' | 'directory' | 'other'>
const outOfDate = vi.fn()
const newsOf = (filters: { includeHidden?: boolean; excludedPaths?: string[] } = {}): ListingNews => {
  const news = new ListingNews(
    { cwd: '/work', excludedPaths: [], includeHidden: true, respectGitignore: true, ...filters }, path => Promise.resolve(there.get(path)), outOfDate,
  )
  news.listed(listed('src/app.ts'))
  return news
}
const settle = (): Promise<unknown> => vi.advanceTimersByTimeAsync(1000)

beforeEach(() => {
  vi.useFakeTimers()
  outOfDate.mockClear()
  there = new Map([['src', 'directory'], ['src/app.ts', 'file']])
})
afterEach(() => { vi.useRealTimers() })

it.each([
  ['a file that came', 'src/new.ts', 'file'],
  ['a folder that came', 'moved-in', 'directory'],
  ['a listed file that went', 'src/app.ts', undefined],
  ['a listed folder that went', 'src', undefined],
  ['a listed folder that another took the place of', 'src', 'directory'],
  ['a listed file that is a folder now', 'src/app.ts', 'directory'],
  ['a listed folder with nothing in it any more', 'src', 'other'],
] as const)('%s does', async (_what, path, kind) => {
  if (kind === undefined) there.delete(path)
  else there.set(path, kind)
  newsOf().heard(path)
  await settle()
  expect(outOfDate).toHaveBeenCalledOnce()
})

it.each([
  ['what is written into a listed file', 'src/app.ts'],
  ['a file that came and went', 'src/gone.ts'],
  ['version control', '.git/index'],
  ['a file in a folder that is left out', 'dist/a/b.js'],
  ['a hidden file that is not searched', '.cache/x'],
  ['a link, or a folder with nothing in it', 'src/link'],
])('%s does not', async (_what, path) => {
  if (path !== 'src/gone.ts') there.set(path, path === 'src/link' ? 'other' : 'file')
  newsOf({ includeHidden: false, excludedPaths: ['dist'] }).heard(path)
  await settle()
  expect(outOfDate).not.toHaveBeenCalled()
})

it('a file ripgrep ignores does once, until the rules change', async () => {
  const news = newsOf()
  there.set('out/a.js', 'file')
  news.heard('out/a.js')
  await settle()
  expect(outOfDate).toHaveBeenCalledTimes(1)
  news.listingBegins()
  news.listed(listed('src/app.ts'))
  news.heard('out/a.js')
  await settle()
  expect(outOfDate).toHaveBeenCalledTimes(1)
  news.heard('.gitignore')
  expect(outOfDate).toHaveBeenCalledTimes(2)
  news.heard('out/a.js')
  await settle()
  expect(outOfDate).toHaveBeenCalledTimes(3)
})

it.each(['before the next listing', 'while files are listed', 'as the listing ends'])('a file that went %s does when it is back', async (when) => {
  const news = newsOf()
  const goes = (): void => {
    there.delete('z.ts')
    news.heard('z.ts')
  }
  there.set('z.ts', 'file')
  news.heard('z.ts')
  await settle()
  if (when === 'before the next listing') {
    goes()
    await settle()
  }
  news.listingBegins()
  if (when === 'while files are listed') goes()
  if (when === 'as the listing ends') there.delete('z.ts')
  news.listed(listed('src/app.ts'))
  if (when === 'as the listing ends') news.heard('z.ts')
  await settle()
  outOfDate.mockClear()
  there.set('z.ts', 'file')
  news.heard('z.ts')
  await settle()
  expect(outOfDate).toHaveBeenCalledOnce()
})

it('a file that came does again after a listing that failed', async () => {
  const news = newsOf()
  there.set('z.ts', 'file')
  news.heard('z.ts')
  await settle()
  news.listingBegins()
  news.failed(listed('src/app.ts'))
  news.heard('z.ts')
  await settle()
  expect(outOfDate).toHaveBeenCalledTimes(2)
})

it('anything at all, or very much at once, does without being looked at', async () => {
  const news = newsOf()
  news.heard(undefined)
  expect(outOfDate).toHaveBeenCalledOnce()
  for (let at = 0; at < 600; at += 1) news.heard(`${at}`)
  await settle()
  expect(outOfDate).toHaveBeenCalledTimes(2)
})

it('what comes while files are listed is held against that listing', async () => {
  const news = newsOf()
  news.listingBegins()
  there.set('src/new.ts', 'file')
  news.heard('src/new.ts')
  await settle()
  news.listed(listed('src/app.ts', 'src/new.ts'))
  await settle()
  expect(outOfDate).not.toHaveBeenCalled()
})
