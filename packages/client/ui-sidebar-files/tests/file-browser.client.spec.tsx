// @vitest-environment jsdom
/** The tree of a directory its owner names: the directory's own row, its mark, what opening does, and what is kept between drawings. */
import { afterEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent } from '@testing-library/react'
import type { FileBrowserControls, FileBrowserInput } from '../src/client/FileBrowser.tsx'
import type { DirLevel } from '../src/client/store.ts'
import { mountBrowser, PANE, ROOT } from './mount.client.tsx'
import { answer, searchesSettled } from './search-fixture.client.ts'

const LEVEL: DirLevel = { entries: [{ name: 'README.md', type: 'file', size: 1 }, { name: 'src', type: 'directory' }] }
const SRC: DirLevel = { entries: [{ name: 'a.ts', type: 'file', size: 1 }] }
const OTHER = '/work/other'

afterEach(cleanup)

/** A browser with a search button at the end of its first row. */
function open(onOpen?: (paths: readonly string[]) => void) {
  const end = ({ isSearchOpen, toggleSearch }: FileBrowserControls) => <button type="button" aria-expanded={isSearchOpen} onClick={toggleSearch}>find</button>
  const h = mountBrowser({ directory: ROOT, root: { name: 'app', end }, ...onOpen === undefined ? {} : { onOpen } })
  const row = (path: string): HTMLElement => h.view.container.querySelector<HTMLElement>(`[data-files-path="${path}"] button, [data-files-path="${path}"] [aria-disabled]`)!
  return { ...h, row }
}

/** List the root, and answer with its level. */
async function list(h: ReturnType<typeof open>, path = ROOT, level = LEVEL): Promise<void> {
  await act(() => h.script.watches.ready(path))
  await act(() => h.script.settle({ ok: true, value: level }))
}

it('draws the directory and hands a file\'s path to the owner', async () => {
  const onOpen = vi.fn()
  const h = open(onOpen)
  await list(h)
  fireEvent.click(h.row(`${ROOT}/README.md`))
  expect(onOpen).toHaveBeenCalledExactlyOnceWith([`${ROOT}/README.md`], undefined)
  expect(h.view.container.querySelector('[data-files-navigator-resize]')).toBeNull()
})

it('greys files while nothing can open them, and still opens folders', async () => {
  const h = open()
  await list(h)
  expect(h.row(`${ROOT}/README.md`).getAttribute('aria-disabled')).toBe('true')
  fireEvent.click(h.row(`${ROOT}/src`))
  await list(h, `${ROOT}/src`, SRC)
  expect(h.row(`${ROOT}/src/a.ts`)).not.toBeNull()
})

it('marks the owner\'s file where it is listed, without opening folders to reach it', async () => {
  const h = open(vi.fn())
  await list(h)
  const marked = () => [...h.view.container.querySelectorAll('[aria-current]')].map(row => row.closest('[data-files-path]')?.getAttribute('data-files-path'))
  h.given.current = `${ROOT}/README.md`
  h.rerender()
  expect(marked()).toEqual([`${ROOT}/README.md`])
  h.given.current = `${ROOT}/src/a.ts`
  h.rerender()
  expect(marked()).toEqual([])
  expect(h.row(`${ROOT}/src`).getAttribute('aria-expanded')).toBe('false')
  h.given.current = `${OTHER}/README.md`
  h.rerender()
  expect(marked()).toEqual([])
})

it('shows and hides the search bar from the first row, keeping its text and results', async () => {
  const h = open(vi.fn())
  await list(h)
  h.searches.answerWith(answer(['src/a.ts']))
  const button = h.view.getByRole('button', { name: 'find' })
  expect(h.view.queryByRole('searchbox')).toBeNull()
  fireEvent.click(button)
  expect(button.getAttribute('aria-expanded')).toBe('true')
  fireEvent.change(h.view.getByRole('searchbox'), { target: { value: 'a.ts' } })
  await act(searchesSettled)
  expect(h.row(`${ROOT}/src/a.ts`)).not.toBeNull()
  fireEvent.click(button)
  expect(h.view.queryByRole('searchbox')).toBeNull()
  expect(h.instance.getSnapshot().byPane[PANE]?.query).toBe('a.ts')
})

it('comes back as it was left, and starts afresh at another directory', async () => {
  const h = open(vi.fn())
  await list(h)
  fireEvent.click(h.row(`${ROOT}/src`))
  await list(h, `${ROOT}/src`, SRC)
  const body = h.view.container.querySelector<HTMLElement>('[data-files-body]')!
  body.scrollTop = 40
  fireEvent.scroll(body)
  h.view.unmount()
  const back = h.remount()
  expect(back.container.querySelector(`[data-files-path="${ROOT}/src/a.ts"]`)).not.toBeNull()
  expect(back.container.querySelector('[data-files-body]')?.scrollTop).toBe(40)
  back.unmount()
  h.given.directory = OTHER
  const moved = h.remount()
  expect(moved.container.querySelectorAll('[data-files-body] [data-files-entry]')).toHaveLength(0)
  expect(h.instance.getSnapshot().byPane[PANE]?.tree?.root).toBe(OTHER)
})

it('forgets the tree when its owner ends it', async () => {
  const h = open(vi.fn())
  await list(h)
  h.view.unmount()
  await act(async () => { await Promise.resolve() })
  expect(h.instance.getSnapshot().byPane[PANE]).toBeDefined()
  h.lifetime.abort()
  await act(async () => { await Promise.resolve() })
  expect(h.instance.getSnapshot().byPane[PANE]).toBeUndefined()
})

/** A browser that hands its controls out. */
function openWithControls(given: Partial<Parameters<typeof mountBrowser>[0]> = {}) {
  const drawn: { controls?: FileBrowserControls } = {}
  const h = mountBrowser({ directory: ROOT, root: { name: 'app', end: (controls) => { drawn.controls = controls; return null } }, onOpen: vi.fn(), ...given })
  const button = (path: string) => h.view.container.querySelector<HTMLElement>(`[data-files-path="${path}"] button`)
  return { ...h, row: (path: string): HTMLElement => button(path)!, button, controls: (): FileBrowserControls => drawn.controls! }
}

it('draws the owner\'s field over the entry being named, or in a new row of the directory', async () => {
  const h = openWithControls()
  await list(h)
  const naming = () => h.view.container.querySelector('[data-files-naming]')
  const field = <input aria-label="name" />
  h.given.naming = { type: 'rename', path: `${ROOT}/README.md`, field }
  h.rerender()
  expect(naming()?.querySelector('input')).not.toBeNull()
  expect(h.button(`${ROOT}/README.md`)).toBeNull()
  h.given.naming = { type: 'create', path: ROOT, field }
  h.rerender()
  expect(naming()?.nextElementSibling?.getAttribute('data-files-path')).toBe(`${ROOT}/src`)
  expect(h.button(`${ROOT}/README.md`)).not.toBeNull()
  h.given.naming = undefined
  h.rerender()
  expect(naming()).toBeNull()
})

it('gives an entry another name on Enter where the owner does that, and presses it elsewhere', async () => {
  const onRename = vi.fn()
  const h = openWithControls({ onRename })
  await list(h)
  const row = h.row(`${ROOT}/README.md`)
  act(() => { row.focus() })
  expect(fireEvent.keyDown(row, { key: 'Enter' })).toBe(false)
  expect(onRename).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ path: `${ROOT}/README.md`, name: 'README.md', type: 'file' }))
  h.given.onRename = undefined
  h.rerender()
  expect(fireEvent.keyDown(row, { key: 'Enter' })).toBe(true)
  expect(onRename).toHaveBeenCalledOnce()
})

it('subdues the entries the owner names', async () => {
  const h = openWithControls()
  await list(h)
  const plain = h.row(`${ROOT}/README.md`).className
  h.given.dimmed = new Set([`${ROOT}/README.md`])
  h.rerender()
  expect(h.row(`${ROOT}/README.md`).className).not.toBe(plain)
  h.given.dimmed = undefined
  h.rerender()
  expect(h.row(`${ROOT}/README.md`).className).toBe(plain)
})

it('selects what the owner asks for once it is listed, and tells what a directory holds', async () => {
  const h = openWithControls()
  await list(h)
  expect(h.controls().listedIn(ROOT)?.map(entry => entry.name)).toEqual(['src', 'README.md'])
  expect(h.controls().listedIn(`${ROOT}/src`)).toBeUndefined()
  act(() => { h.controls().openDirectory(`${ROOT}/src`) })
  act(() => { h.controls().select([`${ROOT}/src/a.ts`], true) })
  await list(h, `${ROOT}/src`, SRC)
  await vi.waitFor(() => { expect(document.activeElement).toBe(h.row(`${ROOT}/src/a.ts`)) })
  expect(h.controls().commandEntries().map(entry => entry.path)).toEqual([`${ROOT}/src/a.ts`])
  // One that is open stays open.
  act(() => { h.controls().openDirectory(`${ROOT}/src`); h.controls().openDirectory(ROOT) })
  expect(h.row(`${ROOT}/src`).getAttribute('aria-expanded')).toBe('true')
})

it('goes to an entry the owner names once the tree is there, out of a search too, and leaves the keyboard alone', async () => {
  const h = openWithControls()
  await list(h)
  const before = document.activeElement
  act(() => { expect(h.controls().showEntry(`${ROOT}/src/a.ts`, false)).toBe(true) })
  await list(h, `${ROOT}/src`, SRC)
  await vi.waitFor(() => { expect(h.controls().commandEntries().map(entry => entry.path)).toEqual([`${ROOT}/src/a.ts`]) })
  expect(h.row(`${ROOT}/src`).getAttribute('aria-expanded')).toBe('true')
  expect(document.activeElement).toBe(before)
  act(() => { h.controls().toggleSearch() })
  expect(h.view.queryByRole('searchbox')).not.toBeNull()
  act(() => { h.controls().showEntry(`${ROOT}/README.md`, false) })
  expect(h.view.queryByRole('searchbox')).toBeNull()
  await vi.waitFor(() => { expect(h.controls().commandEntries().map(entry => entry.path)).toEqual([`${ROOT}/README.md`]) })
})

it('closes the directory by its own row, which ends what was watched, and opens it as it was', async () => {
  const onPlace = vi.fn<NonNullable<FileBrowserInput['onPlace']>>()
  const h = openWithControls({ onPlace })
  await list(h)
  fireEvent.click(h.row(`${ROOT}/src`))
  await list(h, `${ROOT}/src`, SRC)
  const watched = [...h.script.watches.opened]
  const paths = () => [...h.view.container.querySelectorAll('[data-files-path]')].map(row => row.getAttribute('data-files-path'))
  const whole = [ROOT, `${ROOT}/src`, `${ROOT}/src/a.ts`, `${ROOT}/README.md`]
  expect(paths()).toEqual(whole)
  fireEvent.click(h.row(ROOT))
  expect([paths(), h.row(ROOT).getAttribute('aria-expanded')]).toEqual([[ROOT], 'false'])
  expect(onPlace).toHaveBeenLastCalledWith({ expanded: [`${ROOT}/src`], scrollTop: 0, isRootClosed: true })
  expect(watched.map(watch => watch.signal.aborted)).toEqual([true, true])
  const asked = h.script.list.mock.calls.length
  act(() => { h.controls().refresh(); h.controls().collapseAll() })
  expect(h.script.list.mock.calls.length).toBe(asked)
  expect(onPlace).toHaveBeenLastCalledWith({ expanded: [], scrollTop: 0, isRootClosed: true })
  // What it held is there at once, and is read again.
  act(() => { h.controls().openDirectory(`${ROOT}/src`) })
  expect(paths()).toEqual(whole)
  await act(() => h.script.watches.ready(ROOT, 1))
  await act(() => h.script.settle({ ok: true, value: { entries: [{ name: 'src', type: 'directory' }] } }))
  expect(paths()).toEqual([ROOT, `${ROOT}/src`, `${ROOT}/src/a.ts`])
})

it('reads nothing of a directory that starts closed until it opens, and goes on from there', async () => {
  const h = openWithControls({ startAt: { expanded: [`${ROOT}/src`], scrollTop: 0, isRootClosed: true } })
  await act(async () => { await Promise.resolve() })
  expect(h.view.container.querySelectorAll('[data-files-path]')).toHaveLength(1)
  expect(h.script.list).not.toHaveBeenCalled()
  fireEvent.click(h.row(ROOT))
  await list(h)
  await list(h, `${ROOT}/src`, SRC)
  expect(h.button(`${ROOT}/src/a.ts`)).not.toBeNull()
})

it('starts a directory it comes back to where the owner says then, not where it was at first', async () => {
  const h = openWithControls({ startAt: { expanded: [], scrollTop: 0, isRootClosed: true } })
  const isOpen = () => h.row(h.given.directory).getAttribute('aria-expanded')
  expect(isOpen()).toBe('false')
  h.given.startAt = { expanded: [], scrollTop: 0 }
  h.given.directory = OTHER
  h.rerender()
  await act(async () => { await Promise.resolve() })
  expect(isOpen()).toBe('true')
  h.given.directory = ROOT
  h.rerender()
  await act(async () => { await Promise.resolve() })
  expect(isOpen()).toBe('true')
  // What the owner keeps while it is drawn moves nothing.
  h.given.startAt = { expanded: [], scrollTop: 0, isRootClosed: true }
  h.rerender()
  expect(isOpen()).toBe('true')
})

it('has the directory\'s row for what it is: no menu, drag or decoration of an entry, and a place for what is dropped', async () => {
  const menuTarget = vi.fn(() => ({ kind: 'test', value: [] }) as never)
  const h = openWithControls({ isDraggable: true, menuTarget, decorate: () => ({ letter: 'M', title: 'M' }) })
  h.given.root = { ...h.given.root, title: ROOT, below: <p>below</p> }
  h.rerender()
  await list(h)
  const first = h.row(ROOT)
  expect([first.title, first.parentElement?.draggable, h.row(`${ROOT}/src`).parentElement?.draggable]).toEqual([ROOT, false, true])
  fireEvent.contextMenu(first)
  expect(menuTarget).not.toHaveBeenCalled()
  expect(h.controls().commandEntries(ROOT)).toEqual([])
  const { className } = first.parentElement!
  h.given.dropInto = ROOT
  h.rerender()
  expect(h.row(ROOT).parentElement?.className).not.toBe(className)
  expect(h.view.getByText('below')).toBeTruthy()
})

it('draws the root of the whole disk, and closes and opens it', async () => {
  const onExpandAll = vi.fn()
  const h = openWithControls({ directory: '/', onExpandAll, root: { name: '/', end: () => null } })
  await list(h, '/')
  expect(h.row('').textContent).toBe('/')
  fireEvent.click(h.row(''))
  expect(h.button('/src')).toBeNull()
  fireEvent.click(h.row(''), { altKey: true })
  expect(onExpandAll).toHaveBeenCalledExactlyOnceWith('/')
  fireEvent.click(h.row(''))
  expect(h.button('/src')).not.toBeNull()
})

it('shows the tree again when the owner ends the search', async () => {
  const h = openWithControls()
  await list(h)
  h.searches.answerWith(answer(['src/a.ts']))
  act(() => { h.controls().toggleSearch() })
  fireEvent.change(h.view.getByRole('searchbox'), { target: { value: 'a.ts' } })
  await act(searchesSettled)
  expect(h.button(`${ROOT}/README.md`)).toBeNull()
  act(() => { h.controls().endSearch() })
  expect(h.view.queryByRole('searchbox')).toBeNull()
  expect(h.button(`${ROOT}/README.md`)).not.toBeNull()
})

it('draws a directory\'s color before its row and on the line of what is in it, and nothing on the others', async () => {
  const h = openWithControls()
  await list(h)
  fireEvent.click(h.row(`${ROOT}/src`))
  await list(h, `${ROOT}/src`, SRC)
  const colored = () => [...h.view.container.querySelectorAll<HTMLElement>('[style*="--files-guide-color"]')]
    .map(mark => [mark.closest('[data-files-path]')?.getAttribute('data-files-path'), mark.style.getPropertyValue('--files-guide-color')])
  expect(colored()).toEqual([])
  h.given.colors = new Map([[`${ROOT}/src`, 'green']])
  h.rerender()
  expect(colored()).toEqual([[`${ROOT}/src`, 'green'], [`${ROOT}/src/a.ts`, 'green']])
})

it('marks the directory something dragged would go into with what is in it, and lets rows be dragged', async () => {
  const h = openWithControls({ isDraggable: true })
  await list(h)
  fireEvent.click(h.row(`${ROOT}/src`))
  await list(h, `${ROOT}/src`, SRC)
  const looks = () => ['src', 'src/a.ts', 'README.md'].map(name => h.row(`${ROOT}/${name}`).parentElement?.className)
  const plain = looks()
  expect(h.row(`${ROOT}/src`).parentElement?.draggable).toBe(true)
  h.given.dropInto = `${ROOT}/src`
  h.rerender()
  const [folder, inside, beside] = looks()
  expect([folder === plain[0], inside === plain[1], beside === plain[2]]).toEqual([false, false, true])
  h.given.dropInto = undefined
  h.rerender()
  expect(looks()).toEqual(plain)
})

it('opens everything in a directory level by level, but for links and what the owner skips', async () => {
  const onExpandAll = vi.fn()
  const h = openWithControls({ onExpandAll })
  await list(h)
  fireEvent.click(h.row(`${ROOT}/src`), { altKey: true })
  expect(onExpandAll).toHaveBeenCalledExactlyOnceWith(`${ROOT}/src`)
  expect(h.row(`${ROOT}/src`).getAttribute('aria-expanded')).toBe('false')
  let end: string | undefined
  act(() => { void h.controls().expandAll(`${ROOT}/src`, (_path, name) => name === 'skipped', new AbortController().signal).then((how) => { end = how }) })
  await list(h, `${ROOT}/src`, { entries: [
    { name: 'lib', type: 'directory' }, { name: 'link', type: 'directory', link: { target: '..' } }, { name: 'skipped', type: 'directory' },
  ] })
  await list(h, `${ROOT}/src/lib`, SRC)
  const open = [...h.view.container.querySelectorAll('[aria-expanded="true"]')]
  expect(open.map(row => row.closest('[data-files-path]')?.getAttribute('data-files-path'))).toEqual([ROOT, `${ROOT}/src`, `${ROOT}/src/lib`])
  expect(end).toBe('whole')
})

const folders = (count: number) => Array.from({ length: count }, (_, index) => ({ name: `d${String(index).padStart(4, '0')}`, type: 'directory' as const }))

it('opens no more of a directory once too many rows came, and leaves the rest closed', async () => {
  const onPlace = vi.fn<NonNullable<FileBrowserInput['onPlace']>>()
  const h = openWithControls({ onPlace })
  await list(h)
  let end: string | undefined
  act(() => { void h.controls().expandAll(`${ROOT}/src`, () => false, new AbortController().signal).then((how) => { end = how }) })
  await list(h, `${ROOT}/src`, { entries: folders(60) })
  for (let at = 0; at < 50; at += 1) await list(h, `${ROOT}/src/d${String(at).padStart(4, '0')}`, { entries: folders(20) })
  expect(end).toBe('cut')
  const expanded = onPlace.mock.lastCall?.[0].expanded ?? []
  expect([expanded.length, expanded.includes(`${ROOT}/src/d0049`), expanded.includes(`${ROOT}/src/d0050`)]).toEqual([51, true, false])
  expect(h.controls().listedIn(`${ROOT}/src/d0050`)).toBeUndefined()
})

it('stops opening a directory when it is told to', async () => {
  const h = openWithControls()
  await list(h)
  const stopping = new AbortController()
  let end: string | undefined
  act(() => { void h.controls().expandAll(`${ROOT}/src`, () => false, stopping.signal).then((how) => { end = how }) })
  await act(async () => {
    stopping.abort()
    await Promise.resolve()
  })
  expect(end).toBe('stopped')
})
