// @vitest-environment jsdom
/** Finding by name in a tree whose owner chose how: filtering, marking in the tree, the rules, and what is selected after. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent } from '@testing-library/react'
import { DEFAULT_DIRECTORY_ORDER } from '@deepseek-ai/dsh-api-workspace-files/order'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import type { FileBrowserControls, FileBrowserInput } from '../src/client/FileBrowser.tsx'
import type { TreeFinding } from '../src/client/FindBar.tsx'
import { zh } from '../src/client/locales.ts'
import type { DirLevel } from '../src/client/store.ts'
import { mountBrowser, ROOT } from './mount.client.tsx'
import { answer, searchesSettled } from './search-fixture.client.ts'

const LEVEL: DirLevel = { entries: [
  { name: 'node_modules', type: 'directory' }, { name: 'src', type: 'directory' }, { name: 'README.md', type: 'file' }, { name: 'dist', type: 'directory' },
] }
const SRC: DirLevel = { entries: [{ name: 'app.ts', type: 'file' }, { name: 'lib', type: 'directory' }] }
const SKIPS = ['node_modules']
const DEFAULTS = { showHidden: true, excluded: ['.git'] }

beforeEach(() => { localStorage.clear() })
afterEach(cleanup)

async function open(shows: TreeFinding['shows'] = 'filter', over: Partial<FileBrowserInput> = {}) {
  const onChange = vi.fn<TreeFinding['onChange']>()
  const onOpen = vi.fn<NonNullable<FileBrowserInput['onOpen']>>()
  let controls: FileBrowserControls | undefined
  const h = mountBrowser({
    directory: ROOT, onOpen, defaults: DEFAULTS, finding: { shows, isExact: false, skips: SKIPS, onChange },
    root: {
      name: 'app', end: (given) => {
        controls = given
        return <button type="button" onClick={given.toggleSearch}>find</button>
      },
    },
    ...over,
  })
  const list = async (path: string, level: DirLevel): Promise<void> => {
    await act(() => h.script.watches.ready(path))
    await act(() => h.script.settle({ ok: true, value: level }))
  }
  await list(ROOT, LEVEL)
  const find = async (text: string, result: ReturnType<typeof answer>): Promise<HTMLElement> => {
    if (h.view.queryByRole('searchbox') === null) fireEvent.click(h.view.getByText('find'))
    h.searches.answerWith(result)
    fireEvent.change(h.view.getByRole('searchbox'), { target: { value: text } })
    await act(searchesSettled)
    return h.view.getByRole('searchbox')
  }
  const { container } = h.view
  /** The rows below the directory's own. */
  const rows = (): (string | null)[] => [...container.querySelectorAll('[data-files-body] [data-files-path]')].map(row => row.getAttribute('data-files-path')?.slice(ROOT.length + 1) ?? null)
  const picked = (): (string | null)[] => [...container.querySelectorAll('[class*="picked"]')].map(row => row.closest('[data-files-path]')?.getAttribute('data-files-path')?.slice(ROOT.length + 1) ?? null)
  const said = (): string => container.querySelector('[data-files-search-status]')?.textContent ?? ''
  const row = (path: string): HTMLElement => container.querySelector<HTMLElement>(`[data-files-path="${ROOT}/${path}"] button`)!
  const rootRow = (): HTMLElement => container.querySelector<HTMLElement>(`[data-files-path="${ROOT}"] > div > button`)!
  return { ...h, onChange, onOpen, list, find, rows, picked, said, row, rootRow, controls: () => controls! }
}

const twoFound = answer(['src/lib/app.ts', 'src/app.ts'])

it('asks for names, never in what is not looked into, and selects the best of them', async () => {
  const h = await open()
  const field = await h.find('app', twoFound)
  expect(h.searches.started.at(-1)?.request).toEqual({
    query: 'app', order: DEFAULT_DIRECTORY_ORDER, excludedPaths: ['.git', 'node_modules'], includeHidden: true, respectGitignore: true, matching: 'loose',
  })
  expect([h.rows(), h.picked(), h.said()]).toEqual([['src', 'src/lib', 'src/lib/app.ts', 'src/app.ts'], ['src/lib/app.ts'], '2 个'])
  fireEvent.keyDown(field, { key: 'ArrowDown' })
  expect(h.picked()).toEqual(['src/app.ts'])
  fireEvent.keyDown(field, { key: 'Enter' })
  expect(h.onOpen).toHaveBeenCalledExactlyOnceWith([`${ROOT}/src/app.ts`], undefined)
  h.given.finding = { ...h.given.finding!, isExact: true }
  h.rerender()
  await act(searchesSettled)
  expect(h.searches.started.at(-1)?.request.matching).toBe('words')
})

it('goes to what was selected when it ends, and back to where it was without that', async () => {
  const h = await open()
  fireEvent.click(h.row('README.md'))
  let field = await h.find('app', twoFound)
  fireEvent.keyDown(field, { key: 'Escape' })
  expect([h.view.queryByRole('searchbox'), h.picked()]).toEqual([null, ['README.md']])
  await act(async () => { await Promise.resolve() })
  expect(document.activeElement).toBe(h.row('README.md'))
  field = await h.find('app', twoFound)
  fireEvent.keyDown(field, { key: 'ArrowDown' })
  fireEvent.keyDown(field, { key: 'Escape' })
  await h.list(`${ROOT}/src`, SRC)
  expect(h.picked()).toEqual(['src/app.ts'])
  // A folder is gone to, not opened.
  field = await h.find('src', answer(['src/']))
  fireEvent.keyDown(field, { key: 'Enter' })
  expect([h.view.queryByRole('searchbox'), h.picked()]).toEqual([null, ['src']])
})

it('gives the keyboard to the directory\'s row when nothing was selected before, for the arrows to go on from', async () => {
  const h = await open()
  const field = await h.find('nothing', answer([]))
  fireEvent.keyDown(field, { key: 'Escape' })
  await act(async () => { await Promise.resolve() })
  expect([document.activeElement, h.picked()]).toEqual([h.rootRow(), []])
  fireEvent.keyDown(h.rootRow(), { key: 'ArrowDown' })
  expect(document.activeElement).toBe(h.row('dist'))
})

it('marks what it found in the tree, and steps through it from the top', async () => {
  const h = await open('mark')
  const first = answer(['src/lib/app.ts', 'src/app.ts', 'README.md'])
  const field = await h.find('a', first)
  expect(h.rows()).toEqual(['dist', 'node_modules', 'src', 'README.md'])
  expect(h.row('src').parentElement?.textContent).toBe('src2')
  expect(h.said()).toBe('3 个')
  fireEvent.keyDown(field, { key: 'Enter' })
  await h.list(`${ROOT}/src`, SRC)
  // `lib` comes before the files of `src`, and is opened for what is in it.
  await h.list(`${ROOT}/src/lib`, { entries: [{ name: 'app.ts', type: 'file' }] })
  expect([h.picked(), h.said()]).toEqual([['src/lib/app.ts'], '1 / 3'])
  fireEvent.keyDown(field, { key: 'Enter', shiftKey: true })
  expect([h.picked(), h.said()]).toEqual([['README.md'], '3 / 3'])
  expect(document.activeElement).toBe(field)
  fireEvent.keyDown(field, { key: 'Escape' })
  expect(document.activeElement).toBe(h.row('README.md'))
})

it('says how much there is when not all of it is shown, that there is nothing, and that it failed', async () => {
  const h = await open()
  const cut = answer(['src/app.ts'], { truncated: true })
  if (cut.ok) await h.find('a', { ok: true, value: { ...cut.value, total: 7290 } })
  expect(h.said()).toBe('7,290 个，仅显示前 1 个')
  await h.find('b', answer([]))
  expect(h.said()).toBe(zh['find.none'])
  await h.find('c', { ok: false, error: new RemoteError('workspace-file/search-failed', 'gone', {}) })
  expect(h.said()).toBe(zh['find.failed'])
})

it('keeps the row of the directory while nothing was found yet, nothing at all, or it failed, and never selects it', async () => {
  const h = await open()
  const first = h.rootRow()
  const field = await h.find('b', answer([]))
  expect([h.rootRow(), h.rows()]).toEqual([first, []])
  fireEvent.keyDown(field, { key: 'ArrowDown' })
  await h.find('c', { ok: false, error: new RemoteError('workspace-file/search-failed', 'gone', {}) })
  expect([h.rootRow(), h.rows()]).toEqual([first, []])
  await h.find('app', twoFound)
  fireEvent.keyDown(field, { key: 'ArrowUp' })
  fireEvent.keyDown(field, { key: 'ArrowUp' })
  fireEvent.keyDown(field, { key: 'ArrowUp' })
  expect([h.rootRow(), h.picked()]).toEqual([first, ['src']])
  // Closed, it puts the results away and leaves the tree as it is.
  fireEvent.click(first)
  expect(h.rows()).toEqual([])
  fireEvent.keyDown(field, { key: 'Escape' })
  expect(h.rows()).toContain('README.md')
})

it('counts what it marked in the directory while that is closed', async () => {
  const h = await open('mark')
  await h.find('a', answer(['src/app.ts', 'README.md']))
  expect(h.rootRow().parentElement?.textContent).toBe('appfind')
  fireEvent.click(h.rootRow())
  expect(h.rootRow().parentElement?.textContent).toBe('app2find')
})

it('changes how it finds, and opens the rules, which say what the tree lists too', async () => {
  const h = await open()
  act(() => { h.controls().showRules() })
  expect(h.view.getByText(zh['rules.title'])).toBeTruthy()
  const field = h.view.getByPlaceholderText(zh['settings.add'])
  fireEvent.change(field, { target: { value: 'dist' } })
  fireEvent.keyDown(field, { key: 'Enter' })
  fireEvent.keyDown(field, { key: 'Escape' })
  expect(h.rows()).toEqual(['node_modules', 'src', 'README.md'])
  fireEvent.click(h.view.getByRole('radio', { name: zh['find.mark'] }))
  fireEvent.click(h.view.getByText(zh['find.exact']))
  expect(h.onChange.mock.calls).toEqual([[{ shows: 'mark' }], [{ isExact: true }]])
})

it('leaves out what the owner says, and lists by its defaults until the reader chose', async () => {
  const h = await open('filter', { isLeftOut: (_name, path) => path === `${ROOT}/src` })
  expect(h.rows()).toEqual(['dist', 'node_modules', 'README.md'])
  h.given.defaults = { showHidden: true, excluded: ['dist'] }
  h.rerender()
  expect(h.rows()).toEqual(['node_modules', 'README.md'])
})

it('is a tree to a screen reader once it has a name, with what color and letter say in words', async () => {
  const h = await open('filter', {
    label: 'work', decorate: ({ path, isDirectory }) => isDirectory ? undefined : { color: 'red', letter: 'M', words: '已修改', title: path },
  })
  expect(h.view.getByRole('tree', { name: 'work' }).getAttribute('aria-multiselectable')).toBe('true')
  const item = h.view.getByRole('treeitem', { name: 'README.md, 已修改' })
  expect(['aria-level', 'aria-posinset', 'aria-setsize', 'aria-selected', 'title'].map(name => item.getAttribute(name)))
    .toEqual(['2', '4', '4', 'false', `${ROOT}/README.md`])
  expect(h.view.getByRole('treeitem', { name: 'src' }).getAttribute('aria-expanded')).toBe('false')
  const first = h.view.getByRole('treeitem', { name: 'app' })
  expect(['aria-level', 'aria-posinset', 'aria-setsize'].map(name => first.getAttribute(name))).toEqual(['1', '1', '1'])
  // It is drawn beside the tree, which says that it is its own.
  const owned = h.view.getByRole('tree').getAttribute('aria-owns')
  expect(first.closest('ul')?.id).toBe(owned)
  expect(item.closest('[data-files-path]')?.querySelector('[data-files-letter]')?.textContent).toBe('M')
})
