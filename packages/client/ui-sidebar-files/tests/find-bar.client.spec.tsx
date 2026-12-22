// @vitest-environment jsdom
/** Finding by name: what is found and what is left out, and what is selected after. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent } from '@testing-library/react'
import { DEFAULT_DIRECTORY_ORDER } from '@deepseek-ai/dsh-api-workspace-files/order'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import type { FileBrowserControls, FileBrowserInput } from '../src/client/FileBrowser.tsx'
import { zh } from '../src/client/locales.ts'
import type { DirLevel } from '../src/client/store.ts'
import { mountBrowser, ROOT } from './mount.client.tsx'
import { answer, searchesSettled } from './search-fixture.client.ts'

const LEVEL: DirLevel = { entries: [
  { name: 'node_modules', type: 'directory' }, { name: 'src', type: 'directory' }, { name: 'README.md', type: 'file' }, { name: 'dist', type: 'directory' },
] }
const SRC: DirLevel = { entries: [{ name: 'app.ts', type: 'file' }, { name: 'lib', type: 'directory' }] }
const FINDING = { ignored: ['node_modules'] }

beforeEach(() => { localStorage.clear() })
afterEach(cleanup)

async function open(over: Partial<FileBrowserInput> = {}) {
  const onOpen = vi.fn<NonNullable<FileBrowserInput['onOpen']>>()
  let controls: FileBrowserControls | undefined
  const h = mountBrowser({
    directory: ROOT, onOpen, isShowingHidden: true, finding: FINDING,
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
  return { ...h, onOpen, list, find, rows, picked, said, row, rootRow, controls: () => controls! }
}

const twoFound = answer(['src/lib/app.ts', 'src/app.ts'])

it('asks for names, not in what is ignored, and selects the best of them', async () => {
  const h = await open()
  const field = await h.find('app', twoFound)
  expect(h.searches.started.at(-1)?.request).toEqual({
    query: 'app', order: DEFAULT_DIRECTORY_ORDER, excludedPaths: ['node_modules'], includeHidden: true, respectGitignore: true, isByName: true,
  })
  expect([h.rows(), h.picked(), h.said()]).toEqual([['src', 'src/lib', 'src/lib/app.ts', 'src/app.ts'], ['src/lib/app.ts'], '2 个结果'])
  fireEvent.keyDown(field, { key: 'ArrowDown' })
  expect(h.picked()).toEqual(['src/app.ts'])
  fireEvent.keyDown(field, { key: 'Enter' })
  expect(h.onOpen).toHaveBeenCalledExactlyOnceWith([`${ROOT}/src/app.ts`], undefined)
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

it('says how much there is when not all of it is shown, that there is nothing, and that it failed', async () => {
  const h = await open()
  const cut = answer(['src/app.ts'], { truncated: true })
  if (cut.ok) await h.find('a', { ok: true, value: { ...cut.value, total: 7290 } })
  expect(h.said()).toBe('7,290 个结果，仅显示前 1 个')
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

it('leaves out what is written into it, and says so while that is put away', async () => {
  const h = await open()
  await h.find('app', twoFound)
  const button = (name: string): HTMLElement => h.view.getByRole('button', { name })
  const asked = () => h.searches.started.at(-1)?.request
  expect(h.view.queryByLabelText(zh['find.excluded'], { selector: 'input' })).toBeNull()
  fireEvent.click(button(zh['find.excluded']))
  const field = h.view.getByLabelText(zh['find.excluded'], { selector: 'input' })
  fireEvent.change(field, { target: { value: 'dist, *.log' } })
  await act(searchesSettled)
  expect(asked()).toMatchObject({ excludedPaths: ['dist', '*.log', 'node_modules'], respectGitignore: true })
  // The tree goes on listing them, and the count stands below the field.
  expect(h.said()).toBe('2 个结果')
  const ignoring = button(zh['find.useIgnoreFiles'])
  expect(ignoring.getAttribute('aria-pressed')).toBe('true')
  fireEvent.click(ignoring)
  await act(searchesSettled)
  expect(asked()).toMatchObject({ excludedPaths: ['dist', '*.log'], respectGitignore: false })
  fireEvent.click(button(zh['find.excluded']))
  expect(button(zh['find.excludedInEffect']).hasAttribute('data-in-effect')).toBe(true)
  fireEvent.click(button(zh['find.excludedInEffect']))
  // Commas alone leave out nothing.
  fireEvent.change(h.view.getByLabelText(zh['find.excluded'], { selector: 'input' }), { target: { value: ' , ' } })
  fireEvent.click(button(zh['find.useIgnoreFiles']))
  fireEvent.click(button(zh['find.excluded']))
  expect(button(zh['find.excluded']).hasAttribute('data-in-effect')).toBe(false)
  fireEvent.keyDown(h.view.getByRole('searchbox'), { key: 'Escape' })
  expect(h.rows()).toContain('dist')
})

it('is emptied by its button, and keeps the keyboard', async () => {
  const h = await open()
  const field = await h.find('app', twoFound)
  fireEvent.click(h.view.getByRole('button', { name: zh['search.clear'] }))
  expect([(field as HTMLInputElement).value, document.activeElement, h.view.queryByRole('button', { name: zh['search.clear'] })]).toEqual(['', field, null])
  expect(h.rows()).toContain('README.md')
})

it('leaves out what the owner says, and hides hidden entries when the owner does until the reader chose', async () => {
  const h = await open({ isLeftOut: (_name, path) => path === `${ROOT}/src` })
  expect(h.rows()).toEqual(['dist', 'node_modules', 'README.md'])
  await h.list(ROOT, { entries: [{ name: '.env', type: 'file' }, { name: 'README.md', type: 'file' }] })
  expect(h.rows()).toEqual(['.env', 'README.md'])
  h.given.isShowingHidden = false
  h.rerender()
  expect(h.rows()).toEqual(['README.md'])
})

it('is a tree to a screen reader once it has a name, with what color and letter say in words', async () => {
  const h = await open({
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
