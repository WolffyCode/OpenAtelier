// @vitest-environment jsdom
/**
 * What a command on the tree is for, and where the keyboard goes once entries are gone. The keys, the rows' menus and a
 * drag get the same answer, from the rows that are drawn: nothing out of sight is ever cut, dragged or thrown away.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent } from '@testing-library/react'
import type { FileBrowserControls, FileBrowserEntry, FileBrowserInput } from '../src/client/FileBrowser.tsx'
import type { DirLevel } from '../src/client/store.ts'
import { mountBrowser, ROOT } from './mount.client.tsx'
import { answer, searchesSettled } from './search-fixture.client.ts'

const file = (name: string) => ({ name, type: 'file' as const })
const folder = (name: string) => ({ name, type: 'directory' as const })
const LEVEL: DirLevel = { entries: [file('a.test.ts'), file('a.ts'), file('b.ts'), file('x.log')] }
/** `a.test.ts` goes under `a.ts`. */
const nest = (names: readonly string[]) => new Map(names.filter(name => name === 'a.test.ts').map(name => [name, 'a.ts']))

beforeEach(() => { localStorage.clear() })
afterEach(cleanup)

const below = (path: string): string => path.slice(ROOT.length + 1)
/** An entry, with what is put away under it. */
const told = ({ path, putAway = [] }: FileBrowserEntry): string => [path, ...putAway.map(each => each.path)].map(below).join(' + ')

const LEFT_OUT: ReadonlySet<string> = new Set(['.git'])
const FINDING = { ignored: [] }

async function open(level = LEVEL, over: Partial<FileBrowserInput> = {}) {
  const menuTarget = vi.fn((entries: readonly FileBrowserEntry[]) => ({ kind: 'test', value: entries }) as never)
  const drawn: { controls?: FileBrowserControls } = {}
  const h = mountBrowser({
    directory: ROOT, onOpen: vi.fn(), menuTarget, isShowingHidden: true, leftOut: LEFT_OUT, finding: FINDING,
    root: { name: 'app', end: (controls) => { drawn.controls = controls; return null } },
    ...over,
  })
  const controls = (): FileBrowserControls => drawn.controls!
  const list = async (path: string, next: DirLevel): Promise<void> => {
    await act(() => h.script.watches.ready(path))
    await act(() => h.script.settle({ ok: true, value: next }))
  }
  await list(ROOT, level)
  const row = (path: string): HTMLElement => h.view.container.querySelector<HTMLElement>(`[data-files-path="${ROOT}/${path}"] button`)!
  const pick = (path: string, isAdding = true): void => { fireEvent.click(row(path), isAdding ? { ctrlKey: true, metaKey: true } : {}) }
  /** What a key is for. */
  const byKey = (): readonly string[] => controls().commandEntries().map(told)
  /** What the menu of a row is for. */
  const byMenu = (path: string): readonly string[] => {
    menuTarget.mockClear()
    fireEvent.contextMenu(row(path))
    return menuTarget.mock.lastCall?.[0].map(told) ?? []
  }
  const find = async (text: string, paths: readonly string[]): Promise<void> => {
    if (!controls().isSearchOpen) act(() => { controls().toggleSearch() })
    h.searches.answerWith(answer(paths))
    fireEvent.change(h.view.getByRole('searchbox'), { target: { value: text } })
    await act(searchesSettled)
  }
  const after = (...paths: string[]): string | undefined => {
    const next = controls().entryAfter(paths.map(path => `${ROOT}/${path}`))
    return next === undefined ? undefined : below(next)
  }
  return { ...h, controls, list, row, pick, byKey, byMenu, find, after }
}

it('is for no file that was put away again under another', async () => {
  const h = await open(LEVEL, { nest })
  fireEvent.click(h.row('a.ts').querySelector('[data-files-arrow]')!)
  h.pick('a.test.ts', false)
  h.pick('b.ts')
  expect(h.byKey()).toEqual(['a.test.ts', 'b.ts'])
  // Collapsing everything leaves the selection as it was.
  fireEvent.keyDown(h.row('b.ts'), { key: 'ArrowLeft', ctrlKey: true, metaKey: true })
  expect(h.row('a.test.ts')).toBeNull()
  expect(h.byKey()).toEqual(['b.ts'])
  expect(h.byMenu('b.ts')).toEqual(['b.ts'])
})

it('is for nothing the tree stopped showing', async () => {
  const h = await open()
  h.pick('x.log', false)
  h.given.isLeftOut = name => name === 'x.log'
  h.rerender()
  h.pick('b.ts')
  expect(h.byKey()).toEqual(['b.ts'])
  expect(h.byMenu('b.ts')).toEqual(['b.ts'])
})

it('is for nothing while a search found nothing', async () => {
  const h = await open()
  h.pick('a.ts', false)
  h.pick('b.ts')
  await h.find('zzz', [])
  expect(h.byKey()).toEqual([])
  expect(h.after('a.ts')).toBeUndefined()
})

it('never goes on to an entry that is not shown, such as .git', async () => {
  const h = await open({ entries: [folder('.claude'), folder('.git'), file('b.ts')] })
  h.pick('.claude', false)
  expect(h.after('.claude')).toBe('b.ts')
  // Selected all the same, it is still not what a command is for.
  act(() => { h.controls().select([`${ROOT}/.git`], false) })
  h.pick('b.ts')
  expect(h.byKey()).toEqual(['b.ts'])
  expect(h.byMenu('b.ts')).toEqual(['b.ts'])
})

it('says which files are put away under the one a command is for, and leaves those that are shown to themselves', async () => {
  const h = await open(LEVEL, { nest })
  h.pick('a.ts', false)
  expect(h.byKey()).toEqual(['a.ts + a.test.ts'])
  expect(h.byMenu('a.ts')).toEqual(['a.ts + a.test.ts'])
  fireEvent.click(h.row('a.ts').querySelector('[data-files-arrow]')!)
  expect(h.byKey()).toEqual(['a.ts'])
  // What was under it gets a row beside it.
  expect(h.after('a.ts')).toBe('a.test.ts')
  expect(h.after('a.test.ts')).toBe('a.ts')
})

it('takes the row a command was given on when it is not selected, and selects it', async () => {
  const h = await open()
  h.pick('a.ts', false)
  let entries: readonly FileBrowserEntry[] = []
  act(() => { entries = h.controls().commandEntries(`${ROOT}/b.ts`) })
  expect(entries.map(told)).toEqual(['b.ts'])
  expect(h.byKey()).toEqual(['b.ts'])
})

it('goes on among what was found, and never to a folder that is only the way there', async () => {
  const h = await open({ entries: [folder('apps'), folder('src')] })
  await h.find('app', ['src/app.ts', 'src/apple.ts', 'apps/', 'apps/one/app.ts'])
  expect(h.after('src/app.ts')).toBe('src/apple.ts')
  expect(h.after('src/apple.ts')).toBe('src/app.ts')
  // `apps` was found too, and has another that is gone in it.
  expect(h.after('src/app.ts', 'src/apple.ts')).toBe('apps/one/app.ts')
  await h.find('apps', ['apps/', 'apps/one/app.ts'])
  expect(h.after('apps/one/app.ts')).toBeUndefined()
  expect(h.after('apps')).toBeUndefined()
})

it('searches again after a change, from files listed anew, and leaves what is selected and where it is', async () => {
  const h = await open({ entries: [folder('src')] })
  await h.find('app', ['src/app.ts', 'src/apple.ts', 'src/apply.ts'])
  act(() => { h.controls().select([`${ROOT}/src/apply.ts`], true) })
  const body = h.view.container.querySelector<HTMLElement>('[data-files-body]')!
  body.scrollTop = 30
  fireEvent.scroll(body)
  h.searches.answerWith(answer(['src/app.ts', 'src/apply.ts']))
  act(() => { h.controls().searchChanged() })
  await act(searchesSettled)
  expect(h.searches.started.at(-1)?.request.isListedAnew).toBe(true)
  expect([h.byKey(), body.scrollTop, h.row('src/apple.ts')]).toEqual([['src/apply.ts'], 30, null])
  // Nothing is left to go on to: nothing is selected, and the best is not picked for the reader either.
  act(() => { h.controls().select([], true) })
  await act(async () => { await Promise.resolve() })
  expect(document.activeElement).toBe(h.view.container.querySelector(`[data-files-path="${ROOT}"] > div > button`))
  act(() => { h.controls().searchChanged() })
  await act(searchesSettled)
  expect(h.byKey()).toEqual([])
})

it('opens everything in a folder but for what is not shown, which does not count either', async () => {
  const h = await open({ entries: [folder('.git'), folder('src')] })
  let end: string | undefined
  act(() => { void h.controls().expandAll(ROOT, () => false, new AbortController().signal).then((how) => { end = how }) })
  await h.list(`${ROOT}/src`, { entries: [file('a.ts')] })
  await act(async () => { await Promise.resolve() })
  expect(end).toBe('whole')
  expect(h.controls().listedIn(`${ROOT}/.git`)).toBeUndefined()
})
