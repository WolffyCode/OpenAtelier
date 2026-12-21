// @vitest-environment jsdom
/** The tree of a directory its owner names: its header, its mark, what opening does, and what is kept between drawings. */
import { afterEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent } from '@testing-library/react'
import type { FileBrowserControls } from '../src/client/FileBrowser.tsx'
import type { DirLevel } from '../src/client/store.ts'
import { mountBrowser, PANE, ROOT } from './mount.client.tsx'
import { answer, searchesSettled } from './search-fixture.client.ts'

const LEVEL: DirLevel = { entries: [{ name: 'README.md', type: 'file', size: 1 }, { name: 'src', type: 'directory' }] }
const SRC: DirLevel = { entries: [{ name: 'a.ts', type: 'file', size: 1 }] }
const OTHER = '/work/other'

afterEach(cleanup)

/** A browser whose header is one search button. */
function open(onOpen?: (paths: readonly string[]) => void) {
  const header = ({ isSearchOpen, toggleSearch }: FileBrowserControls) => <button type="button" aria-expanded={isSearchOpen} onClick={toggleSearch}>find</button>
  const h = mountBrowser({ directory: ROOT, header, ...onOpen === undefined ? {} : { onOpen } })
  const row = (path: string): HTMLElement => h.view.container.querySelector<HTMLElement>(`[data-files-path="${path}"] button, [data-files-path="${path}"] [aria-disabled]`)!
  return { ...h, row }
}

/** List the root, and answer with its level. */
async function list(h: ReturnType<typeof open>, path = ROOT, level = LEVEL): Promise<void> {
  await act(() => h.script.watches.ready(path))
  await act(() => h.script.settle({ ok: true, value: level }))
}

it('draws the directory below the owner\'s header and hands a file\'s path to the owner', async () => {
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

it('shows and hides the search bar from the header, keeping its text and results', async () => {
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
  expect(moved.container.querySelectorAll('[data-files-entry]')).toHaveLength(0)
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
