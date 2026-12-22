/** The face's search: when it runs, the preferences it follows, what it aborts and drops, and the store writes it makes. */
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { DEFAULT_DIRECTORY_ORDER } from '@deepseek-ai/dsh-api-workspace-files/order'
import { RemoteError } from '@deepseek-ai/dsh-client-test-runtime'
import type { PaneId, TabId } from '@deepseek-ai/dsh-client-ui-dockkit/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { filesFace } from '../src/client/face.ts'
import type { WorkspaceSearchPreferenceBook } from '../src/client/search-preferences.ts'
import { defaultSearchPreferences, enabledPaths } from '../src/client/search-rules.ts'
import { createSearch } from '../src/client/search-workspace.ts'
import { createFilesStore } from '../src/client/store.ts'
import { scriptedList } from './scripted-list.client.ts'
import { answer, memoryBook, page, scriptedSearch, searchesSettled } from './search-fixture.client.ts'

const ROOT = '/work/app'
const PANE = 'pane-1' as PaneId
const CAN_OPEN = { getSnapshot: () => () => true, subscribe: () => () => {} }
/** No tab navigates. */
const NO_NAVIGATION = () => ({ getSnapshot: () => ({ address: '', params: undefined, revision: 0 }), subscribe: () => () => {} })

/** One Session's face over a shared book, with its pane attached. */
function session(id: string, book: WorkspaceSearchPreferenceBook) {
  const instance = createFilesStore().create()
  const script = scriptedList()
  const searches = scriptedSearch(['src/a.ts'])
  const face = filesFace(script.list, script.watch, CAN_OPEN, searches, book)(
    { keyOf: () => id as SessionId, navigationOf: NO_NAVIGATION }, instance, () => () => {},
  )
  const tab = new AbortController()
  const release = face.attach(PANE, 'tab-1' as TabId, tab.signal)
  onTestFinished(async () => {
    release()
    tab.abort()
    await script.dispose()
  })
  return {
    instance, searches, search: searches.search, face, release, tab,
    state: () => instance.getSnapshot().byPane[PANE]?.search,
    result: () => instance.getSnapshot().byPane[PANE]?.search?.result,
  }
}

describe('the face\'s search', () => {
  it('searches nothing for a pane no navigator attached', () => {
    const h = session('s-1', memoryBook())
    h.face.setQuery('pane-2' as PaneId, ROOT, 'a')
    h.face.retrySearch('pane-2' as PaneId)
    expect(h.search).not.toHaveBeenCalled()
    expect(h.instance.getSnapshot().byPane['pane-2' as PaneId]).toBeUndefined()
    // A search field that goes after its pane was forgotten leaves nothing to record.
    h.face.searchDrawn('pane-2' as PaneId, null)
    expect(h.instance.getSnapshot().byPane['pane-2' as PaneId]).toBeUndefined()
  })

  it('asks the Host with the trimmed query and the workspace\'s preferences, pending until the answer draws the matches as a tree', async () => {
    const h = session('s-1', memoryBook())
    h.searches.answerWith(undefined)
    h.face.setQuery(PANE, ROOT, '  a ')
    expect(h.search).toHaveBeenCalledExactlyOnceWith('s-1', {
      query: 'a', order: DEFAULT_DIRECTORY_ORDER, excludedPaths: enabledPaths(defaultSearchPreferences().rules), includeHidden: false, respectGitignore: true,
    }, expect.any(AbortSignal))
    expect(h.state()).toEqual({ pending: true, result: undefined })
    h.searches.started[0]!.settle(answer(['src/a.ts'], { truncated: true, incomplete: true }))
    await searchesSettled()
    expect(h.state()?.pending).toBe(false)
    expect(h.result()).toMatchObject({
      kind: 'found', query: 'a', count: 1, truncated: true, incomplete: true, hiddenLeftOut: true, excluded: true,
      tree: { root: ROOT, collapsed: [] },
    })
    // Whitespace around the same text searches nothing new.
    h.face.setQuery(PANE, ROOT, 'a')
    expect(h.search).toHaveBeenCalledOnce()
    expect(h.instance.getSnapshot().byPane[PANE]?.query).toBe('a')
  })

  it('aborts the running search when a newer one starts, keeping the last result drawn and dropping the older answer', async () => {
    const h = session('s-1', memoryBook())
    h.face.setQuery(PANE, ROOT, 'a')
    await searchesSettled()
    const first = h.result()
    h.searches.answerWith(undefined)
    h.face.setQuery(PANE, ROOT, 'ab')
    h.face.setQuery(PANE, ROOT, 'abc')
    const [, older, newer] = h.searches.started
    expect(older?.signal.aborted).toBe(true)
    expect(newer?.signal.aborted).toBe(false)
    expect(h.state()).toEqual({ pending: true, result: first })
    // The newer answer draws; the older one, arriving later, is dropped.
    newer!.settle(answer(['abc.ts']))
    await searchesSettled()
    older!.settle(answer(['ab.ts']))
    await searchesSettled()
    expect(h.result()).toMatchObject({ query: 'abc', count: 1 })
    expect(h.state()?.pending).toBe(false)
  })

  it('aborts a running search when the query is cleared or the pane is forgotten, and writes nothing for it', async () => {
    const h = session('s-1', memoryBook())
    h.searches.answerWith(undefined)
    h.face.setQuery(PANE, ROOT, 'a')
    const cleared = h.searches.started[0]!
    h.face.setQuery(PANE, ROOT, '')
    expect(cleared.signal.aborted).toBe(true)
    // Typing the same text again searches anew, and the dropped answer does not draw.
    h.face.setQuery(PANE, ROOT, 'a')
    cleared.settle(answer(['old.ts']))
    await searchesSettled()
    expect(h.state()).toEqual({ pending: true, result: undefined })

    const running = h.searches.started[1]!
    h.release()
    h.tab.abort()
    await searchesSettled()
    expect(running.signal.aborted).toBe(true)
    running.settle(answer(['late.ts']))
    await searchesSettled()
    expect(h.instance.getSnapshot().byPane[PANE]).toBeUndefined()
  })

  it('records a failed search as a failure, and searches again on retry', async () => {
    const h = session('s-1', memoryBook())
    h.searches.answerWith(undefined)
    h.face.setQuery(PANE, ROOT, 'a')
    const failure = new RemoteError('gateway/internal', 'host is gone', {})
    h.searches.started[0]!.settle({ ok: false, error: failure })
    await searchesSettled()
    expect(h.state()).toEqual({ pending: false, result: { kind: 'failed', query: 'a', failure } })
    h.face.retrySearch(PANE)
    expect(h.search).toHaveBeenCalledTimes(2)
    // A failure belongs to the query that failed, so a new search drops it instead of drawing it beside the spinner.
    expect(h.state()).toEqual({ pending: true, result: undefined })
    // A rejected call, which only an assembly fault causes, is reported rather than left pending.
    h.searches.started[1]!.reject(new Error('no search method'))
    await searchesSettled()
    expect(h.state()).toMatchObject({
      pending: false, result: { kind: 'failed', query: 'a', failure: { code: 'gateway/internal', message: 'no search method' } },
    })
    h.face.retrySearch(PANE)
    h.searches.started[2]!.reject('refused')
    await searchesSettled()
    expect(h.result()).toMatchObject({ kind: 'failed', failure: { message: 'refused' } })
    // Without a query there is nothing to retry.
    h.face.setQuery(PANE, ROOT, '')
    h.face.retrySearch(PANE)
    expect(h.search).toHaveBeenCalledTimes(3)
  })

  it('searches again on refresh while the pane has a query, and not once the query is blank', async () => {
    const h = session('s-1', memoryBook())
    h.face.setQuery(PANE, ROOT, 'a')
    await searchesSettled()
    expect(h.search).toHaveBeenCalledTimes(1)
    h.face.refresh(PANE)
    expect(h.search).toHaveBeenCalledTimes(2)
    expect(h.search).toHaveBeenLastCalledWith('s-1', expect.objectContaining({ query: 'a' }), expect.anything())
    h.face.setQuery(PANE, ROOT, '')
    h.face.refresh(PANE)
    expect(h.search).toHaveBeenCalledTimes(2)
  })

  it('follows one workspace\'s preferences, shared by every Session rooted there, until the query is blank', async () => {
    const book = memoryBook()
    const one = session('s-1', book)
    const two = session('s-2', book)
    const elsewhere = session('s-3', book)
    expect(two.face.keyedHooks.searchPreferences(ROOT)).toBe(one.face.keyedHooks.searchPreferences(`${ROOT}/`))
    two.face.setQuery(PANE, ROOT, 'a')
    elsewhere.face.setQuery(PANE, '/work/other', 'a')
    const before = one.face.keyedHooks.searchPreferences('/work/other').getSnapshot()
    one.face.setSearchPreferences(ROOT, { rules: [], showHidden: true })
    expect(two.search).toHaveBeenLastCalledWith(
      's-2', { query: 'a', order: DEFAULT_DIRECTORY_ORDER, excludedPaths: [], includeHidden: true, respectGitignore: true }, expect.any(AbortSignal),
    )
    await searchesSettled()
    expect(two.result()).toMatchObject({ hiddenLeftOut: false, excluded: false })
    expect(elsewhere.search).toHaveBeenCalledOnce()
    expect(one.face.keyedHooks.searchPreferences('/work/other').getSnapshot()).toBe(before)
    // The `.gitignore` choice is a preference like the others.
    one.face.setSearchPreferences(ROOT, { respectGitignore: false })
    expect(two.search).toHaveBeenLastCalledWith('s-2', expect.objectContaining({ respectGitignore: false }), expect.any(AbortSignal))
    // A change to another root's entry leaves this root's search alone.
    one.face.setSearchPreferences('/work/other', { ...defaultSearchPreferences(), rules: [] })
    expect(two.search).toHaveBeenCalledTimes(3)

    // A pane that moves to another root follows that root instead.
    two.face.setQuery(PANE, '/work/other', 'a')
    expect(two.search).toHaveBeenCalledTimes(4)
    one.face.setSearchPreferences(ROOT, defaultSearchPreferences())
    expect(two.search).toHaveBeenCalledTimes(4)

    two.face.setQuery(PANE, '/work/other', ' ')
    expect(two.state()).toBeUndefined()
    one.face.setSearchPreferences('/work/other', { ...defaultSearchPreferences(), showHidden: true })
    expect(two.search).toHaveBeenCalledTimes(4)
  })

  it('searches the checkout a held query\'s pane moves to, with that checkout\'s preferences', async () => {
    const book = memoryBook()
    const h = session('s-1', book)
    h.face.setSearchPreferences('/work/other', { showHidden: true })
    const release = h.face.hold(PANE, ROOT)
    h.face.setQuery(PANE, ROOT, 'a')
    await searchesSettled()
    expect(h.search).toHaveBeenCalledOnce()
    expect(h.result()).toMatchObject({ tree: { root: ROOT } })
    // The Session enters another checkout: the tree restarts there, and so does the held search.
    const moved = h.face.hold(PANE, '/work/other')
    release()
    expect(h.search).toHaveBeenLastCalledWith('s-1', expect.objectContaining({ query: 'a', includeHidden: true }), expect.any(AbortSignal))
    await searchesSettled()
    expect(h.result()).toMatchObject({ tree: { root: '/work/other' }, hiddenLeftOut: false })
    // Holding the same root again searches nothing new; the new root's preferences are followed now.
    h.face.hold(PANE, '/work/other')()
    expect(h.search).toHaveBeenCalledTimes(2)
    h.face.setSearchPreferences(ROOT, { showHidden: true })
    expect(h.search).toHaveBeenCalledTimes(2)
    h.face.setSearchPreferences('/work/other', { respectGitignore: false })
    expect(h.search).toHaveBeenCalledTimes(3)
    moved()
  })

  it('does not search again when the listed levels change under shown results', async () => {
    const h = session('s-1', memoryBook())
    h.instance.actions.start(PANE, ROOT)
    h.face.setQuery(PANE, ROOT, 'a')
    await searchesSettled()
    const shown = h.result()
    h.instance.actions.loaded(PANE, ROOT, { entries: [{ name: 'src', type: 'directory' }] })
    await searchesSettled()
    expect(h.search).toHaveBeenCalledOnce()
    expect(h.result()).toBe(shown)
  })
})

/** A face that finds files by name, with the page's search bar open over a held tree. */
function finding() {
  const h = session('s-1', memoryBook())
  h.searches.answerWith(undefined)
  const release = h.face.hold(PANE, ROOT, { finding: { ignored: ['node_modules'] } })
  onTestFinished(release)
  const found = () => {
    const result = h.result()
    return result?.kind === 'found' ? result.tree.shape : undefined
  }
  return { ...h, found, selected: () => h.instance.getSnapshot().byPane[PANE]?.selection.focus }
}

describe('results that come in pages', () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] }) })
  afterEach(() => { vi.useRealTimers() })
  const settle = (ms = 0): Promise<unknown> => vi.advanceTimersByTimeAsync(ms)

  it('are drawn at once, and what comes soon after with the next drawing, the best selected', async () => {
    const h = finding()
    h.face.setQuery(PANE, ROOT, 'a')
    const search = h.searches.started[0]!
    search.send(page(['src/xa.ts'], { isLast: false, total: 1 }))
    search.send(page(['a.ts'], { isLast: false, total: 2 }))
    await searchesSettled()
    expect(h.state()).toMatchObject({ pending: true, result: { count: 1, total: 1 } })
    expect(h.selected()).toBe(`${ROOT}/src/xa.ts`)
    await settle(199)
    expect(h.result()).toMatchObject({ count: 1, total: 1 })
    await settle(2)
    expect(h.result()).toMatchObject({ count: 2, total: 2 })
    expect(h.selected()).toBe(`${ROOT}/a.ts`)
    search.send(page(['lib/x/a.ts'], { best: 'a.ts', isLast: false, total: 3 }))
    await settle(10)
    // The last page waits for nothing.
    search.settle(answer(['lib/a.ts'], { best: 'a.ts', total: 4 }))
    await settle()
    expect(h.state()).toMatchObject({ pending: false, result: { count: 4 } })
  })

  it('leave what the reader selected and collapsed as it is', async () => {
    const h = finding()
    h.face.setQuery(PANE, ROOT, 'a')
    const search = h.searches.started[0]!
    search.send(page(['src/xa.ts', 'src/ya.ts'], { isLast: false }))
    await settle()
    h.face.selectEntries(PANE, [`${ROOT}/src/ya.ts`], false)
    h.face.toggleSearch(PANE, `${ROOT}/src`)
    search.settle(answer(['a.ts', 'src/deep/a.ts'], { total: 4 }))
    await settle(100)
    expect(h.selected()).toBe(`${ROOT}/src/ya.ts`)
    expect(h.result()).toMatchObject({ count: 4, tree: { collapsed: [`${ROOT}/src`] } })
    // Another text is another search, whose results are all open.
    h.face.setQuery(PANE, ROOT, 'ab')
    h.searches.started[1]!.settle(answer(['src/ab.ts']))
    await settle()
    expect(h.selected()).toBe(`${ROOT}/src/ab.ts`)
    expect(h.result()).toMatchObject({ tree: { collapsed: [] } })
  })

  it('are kept until the better ones are whole when the first turn out not to be the best', async () => {
    const h = finding()
    h.face.setQuery(PANE, ROOT, 'a')
    const search = h.searches.started[0]!
    search.send(page(['1/xa.ts', '2/xa.ts'], { isLast: false }))
    await settle()
    search.send(page(['a1.ts'], { isLast: false, startsOver: true, truncated: true, total: 9 }))
    await settle(200)
    expect(h.result()).toMatchObject({ count: 2, truncated: false })
    search.settle(answer(['a2.ts'], { truncated: true, total: 9 }))
    await settle()
    expect(h.result()).toMatchObject({ count: 2, truncated: true, total: 9 })
    expect([...h.found()?.levels.get(ROOT)?.entries ?? []].map(({ name }) => name)).toEqual(['a1.ts', 'a2.ts'])
  })

  it('come a part at a time when there are thousands, and are whole in the end', async () => {
    const h = finding()
    h.face.setQuery(PANE, ROOT, 'a')
    const paths = Array.from({ length: 25_000 }, (_, at) => `${at % 50}/a${at}.ts`)
    h.searches.started[0]!.settle(answer(paths))
    await searchesSettled()
    expect(h.state()).toMatchObject({ pending: true, result: { count: 3000, total: 25_000 } })
    await settle(100)
    expect(h.state()).toMatchObject({ pending: false, result: { count: 25_000 } })
  })

  it('say how many files were searched when the workspace has more', async () => {
    const h = finding()
    h.face.setQuery(PANE, ROOT, 'a')
    h.searches.started[0]!.settle(answer(['a.ts'], { isCut: true, listed: 1_000_000 }))
    await settle()
    expect(h.result()).toMatchObject({ searchedFirst: 1_000_000 })
  })
})

describe('the listing a search looks through', () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] }) })
  afterEach(() => { vi.useRealTimers() })
  const settle = (ms = 0): Promise<unknown> => vi.advanceTimersByTimeAsync(ms)

  it('is asked for when the search bar comes, and let go when it goes', () => {
    const h = finding()
    expect(h.searches.listings).toHaveLength(0)
    h.instance.actions.searchBarShown(PANE, true)
    expect(h.searches.listings).toHaveLength(1)
    expect(h.searches.listings[0]).toMatchObject({ filters: { excludedPaths: expect.arrayContaining(['node_modules']) as string[], includeHidden: false } })
    h.face.setQuery(PANE, ROOT, 'a')
    h.face.setQuery(PANE, ROOT, '')
    expect(h.searches.listings).toHaveLength(1)
    expect(h.searches.listings[0]?.signal.aborted).toBe(false)
    h.face.leaveSearch(PANE, { takesKeyboard: false })
    expect(h.searches.listings[0]?.signal.aborted).toBe(true)
  })

  it('goes with the pane, and moves with its directory', async () => {
    const h = finding()
    h.instance.actions.searchBarShown(PANE, true)
    const moved = h.face.hold(PANE, '/work/other')
    expect(h.searches.listings.map(({ signal }) => signal.aborted)).toEqual([true, false])
    moved()
    h.release()
    h.tab.abort()
    await settle()
    expect(h.searches.listings[1]?.signal.aborted).toBe(true)
  })

  it('brings the results up to date when a later one is there, whose selection and scroll stay', async () => {
    const h = finding()
    h.instance.actions.searchBarShown(PANE, true)
    h.face.setQuery(PANE, ROOT, 'a')
    h.searches.listings[0]!.tell(7)
    h.searches.started[0]!.settle(answer(['a.ts', 'b/a.ts'], { revision: 7 }))
    await settle()
    expect(h.search).toHaveBeenCalledOnce()
    h.face.selectEntries(PANE, [`${ROOT}/b/a.ts`], false)
    h.searches.listings[0]!.tell(8)
    await settle()
    expect(h.search).toHaveBeenCalledTimes(2)
    expect(h.searches.started[1]?.request).not.toHaveProperty('isListedAnew')
    // The old results stay until all of the new ones are there.
    h.searches.started[1]!.send(page(['a.ts'], { isLast: false, revision: 8 }))
    await settle(200)
    expect(h.result()).toMatchObject({ count: 2 })
    h.searches.started[1]!.settle(answer(['b/a.ts', 'new/a.ts'], { revision: 8 }))
    await settle()
    expect(h.result()).toMatchObject({ count: 3 })
    expect(h.selected()).toBe(`${ROOT}/b/a.ts`)
  })

  it('is searched again after the last change alone, whichever listing the Host answers from', async () => {
    const h = finding()
    h.instance.actions.searchBarShown(PANE, true)
    h.searches.listings[0]!.tell(7)
    await settle()
    h.face.setQuery(PANE, ROOT, 'a')
    // One that the Host keeps for another pane.
    h.searches.started[0]!.settle(answer(['a.ts'], { revision: 3 }))
    await settle(60_000)
    expect(h.search).toHaveBeenCalledOnce()
    // From now on that one is heard of.
    expect(h.searches.listings.map(({ signal }) => signal.aborted)).toEqual([true, false])
    h.searches.listings[1]!.tell(3)
    await settle(60_000)
    expect(h.search).toHaveBeenCalledOnce()
    // A Host that was started again may count from below.
    h.searches.answerWith(answer(['a.ts'], { revision: 2 }))
    h.searches.listings[1]!.tell(2)
    await settle(60_000)
    expect([h.search.mock.calls.length, h.searches.listings.length]).toEqual([2, 2])
  })

  it('is the one it was again when the one that answered is gone', async () => {
    const h = finding()
    h.instance.actions.searchBarShown(PANE, true)
    h.searches.listings[0]!.tell(7)
    await settle()
    h.searches.answerWith(answer(['a.ts'], { revision: 9 }))
    h.face.setQuery(PANE, ROOT, 'a')
    await settle()
    h.searches.answerWith(answer(['a.ts'], { revision: 7 }))
    h.searches.listings[1]!.tell(7)
    await settle(60_000)
    expect([h.search.mock.calls.length, h.searches.listings.length]).toEqual([2, 2])
  })

  it('is another for a search that leaves out more when it was cut', async () => {
    const h = finding()
    h.face.setSearchPreferences(ROOT, { excluded: 'dist' })
    h.instance.actions.searchBarShown(PANE, true)
    h.searches.listings[0]!.tell(7, true)
    await settle()
    h.searches.answerWith(answer(['a.ts'], { revision: 7, isCut: true }))
    h.face.setQuery(PANE, ROOT, 'a')
    await settle()
    expect(h.searches.listings).toHaveLength(1)
    h.face.setSearchPreferences(ROOT, { excluded: '*.md, dist' })
    await settle()
    expect(h.searches.listings.map(({ signal }) => signal.aborted)).toEqual([true, false])
    expect(h.search).toHaveBeenCalledTimes(2)
  })

  it('is another as soon as it turns out to be cut, and is searched once more then', async () => {
    const h = finding()
    h.face.setSearchPreferences(ROOT, { excluded: 'dist' })
    h.instance.actions.searchBarShown(PANE, true)
    h.face.setSearchPreferences(ROOT, { excluded: '*.md, dist' })
    h.searches.answerWith(answer(['a.ts'], { revision: 7, isCut: true }))
    h.face.setQuery(PANE, ROOT, 'a')
    await settle()
    expect(h.searches.listings).toHaveLength(1)
    h.searches.listings[0]!.tell(7, true)
    await settle()
    expect(h.searches.listings.map(({ signal }) => signal.aborted)).toEqual([true, false])
    expect(h.search).toHaveBeenCalledOnce()
    h.searches.answerWith(answer(['a.ts'], { revision: 8 }))
    h.searches.listings[1]!.tell(8)
    await settle(60_000)
    expect(h.search).toHaveBeenCalledTimes(2)
    expect(h.searches.listings).toHaveLength(2)
  })

  it('stays as it is while a rule is typed that is none yet, and leaves out what is ignored until that is to be searched too', async () => {
    const h = finding()
    h.instance.actions.searchBarShown(PANE, true)
    h.face.setQuery(PANE, ROOT, 'a')
    h.face.setSearchPreferences(ROOT, { excluded: 'src/**, ' })
    h.face.setSearchPreferences(ROOT, { excluded: 'src/**, [, ' })
    expect(h.search.mock.calls.map(([, { excludedPaths }]) => excludedPaths)).toEqual([['node_modules'], ['src/**', 'node_modules']])
    h.face.setSearchPreferences(ROOT, { respectGitignore: false })
    await settle(500)
    expect(h.search.mock.lastCall?.[1]).toMatchObject({ excludedPaths: ['src/**'], respectGitignore: false })
  })

  it('serves a rule more at once, and is asked for anew when one is gone, no sooner than typing stops', async () => {
    const h = finding()
    h.face.setSearchPreferences(ROOT, { excluded: 'dist' })
    h.instance.actions.searchBarShown(PANE, true)
    h.face.setQuery(PANE, ROOT, 'a')
    h.face.setSearchPreferences(ROOT, { excluded: '*.md, dist' })
    expect(h.search).toHaveBeenCalledTimes(2)
    expect(h.searches.listings).toHaveLength(1)
    for (const [at, path] of ['dis', 'di', 'd'].entries()) {
      h.face.setSearchPreferences(ROOT, { excluded: path })
      await settle(at === 0 ? 100 : 300)
      expect(h.search).toHaveBeenCalledTimes(3)
    }
    h.face.setSearchPreferences(ROOT, { excluded: '' })
    await settle(399)
    expect(h.search).toHaveBeenCalledTimes(3)
    await settle(1)
    expect(h.search).toHaveBeenCalledTimes(4)
    expect(h.search.mock.lastCall?.[1].excludedPaths).toEqual(['node_modules'])
    expect(h.searches.listings.map(({ signal }) => signal.aborted)).toEqual([true, true, false])
  })
})

describe('createSearch', () => {
  const request = { query: 'a', excludedPaths: ['dist'], includeHidden: false, respectGitignore: true }

  it('passes the session, the request, and the signal through, and returns the Host\'s pages as they are', () => {
    const pages = scriptedSearch().search('s-1' as SessionId, request, new AbortController().signal)
    const search = vi.fn(() => pages)
    const { signal } = new AbortController()
    const bound = createSearch({ workspaceFiles: { search, searchListing: vi.fn() }, $stream: vi.fn() } as never)
    expect(bound.search('s-1' as SessionId, request, signal)).toBe(pages)
    expect(search).toHaveBeenCalledWith('s-1', request, signal)
  })

  it('keeps the files listed through a stream that is opened again when the connection is lost, until it is ended', async () => {
    const accept = vi.fn()
    const dispose = vi.fn(async () => {})
    const searchListing = vi.fn()
    const $stream = vi.fn(({ open }: { open: (signal: AbortSignal) => unknown }) => {
      open(new AbortController().signal)
      return { async* [Symbol.asyncIterator]() { yield { value: { revision: 3, listed: 5 }, accept } }, dispose }
    })
    const bound = createSearch({ workspaceFiles: { search: vi.fn(), searchListing }, $stream } as never)
    const { query: _query, ...filters } = request
    const told = []
    for await (const frame of bound.keepListed('s-1' as SessionId, filters, new AbortController().signal)) told.push(frame)
    expect(told).toEqual([{ revision: 3, listed: 5 }])
    expect(searchListing).toHaveBeenCalledWith('s-1', filters, expect.any(AbortSignal))
    expect(accept).toHaveBeenCalledOnce()
    expect(dispose).toHaveBeenCalled()
    for await (const frame of bound.keepListed('s-1' as SessionId, filters, AbortSignal.abort())) told.push(frame)
    expect($stream).toHaveBeenCalledOnce()
  })
})
