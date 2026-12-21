// @vitest-environment jsdom
/** What a tree draws while its files are changed: the field for a name, the question over it and the strip below. */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { dictionaries, type FilesLocaleKey } from '../src/client/locales.ts'
import type { NameVerdict } from '../src/client/names.ts'
import type { EditingNotice, Naming } from '../src/client/tree-editing.ts'
import { EditingDock, NameField, TakenCard } from '../src/client/view/editing.tsx'

afterEach(cleanup)

const { zh } = dictionaries
const t = (key: FilesLocaleKey, params: Readonly<Record<string, string>> = {}): string =>
  zh[key].replace(/\{(\w+)\}/gu, (_all, name: string) => params[name] ?? '')

const TAKEN: NameVerdict = { level: 'error', key: 'name.taken', params: { name: 'taken' } }
const RENAME: Naming = { type: 'rename', item: { path: '/w/a.test.ts', name: 'a.test.ts', isFolder: false } }

/** The field, where the name “taken” is and an empty one cannot be used. */
function field(naming: Naming) {
  const finishNaming = vi.fn(() => Promise.resolve())
  const check = (_naming: Naming, text: string): NameVerdict | undefined => {
    if (text === '') return { level: 'error', key: 'name.empty', params: {} }
    return text === 'taken' ? TAKEN : undefined
  }
  const onKeyDown = vi.fn()
  render(<div onKeyDown={onKeyDown}><NameField naming={naming} editing={{ check, finishNaming }} t={t} /></div>)
  return { finishNaming, onKeyDown, input: screen.getByRole<HTMLInputElement>('textbox') }
}

it('starts with the keyboard and the name without its extension selected, and takes it on Enter', () => {
  const { finishNaming, onKeyDown, input } = field(RENAME)
  expect(document.activeElement).toBe(input)
  expect([input.value, input.selectionStart, input.selectionEnd]).toEqual(['a.test.ts', 0, 6])
  fireEvent.change(input, { target: { value: 'b.ts' } })
  fireEvent.keyDown(input, { key: 'Enter', isComposing: true })
  expect(finishNaming).not.toHaveBeenCalled()
  fireEvent.keyDown(input, { key: 'Enter' })
  expect(finishNaming).toHaveBeenCalledExactlyOnceWith(RENAME, 'b.ts', true)
  // The tree and the canvas have keys of their own.
  expect(onKeyDown).not.toHaveBeenCalled()
})

it('drops the name on Escape', () => {
  const { finishNaming, input } = field(RENAME)
  fireEvent.change(input, { target: { value: 'b.ts' } })
  fireEvent.keyDown(input, { key: 'Escape' })
  expect(finishNaming).toHaveBeenCalledExactlyOnceWith(RENAME, undefined, true)
})

it('stays on a name that cannot be used and says why, by what the folder holds when Enter is pressed', () => {
  const naming: Naming = { type: 'create', folder: '/w', isFolder: false }
  const { finishNaming, input } = field(naming)
  expect(screen.queryByRole('alert')).toBeNull()
  fireEvent.keyDown(input, { key: 'Enter' })
  expect(screen.getByRole('alert').textContent).toBe(zh['name.empty'])
  fireEvent.change(input, { target: { value: 'taken' } })
  expect(screen.getByRole('alert').textContent).toBe(t('name.taken', { name: 'taken' }))
  expect(input.getAttribute('aria-invalid')).toBe('true')
  fireEvent.keyDown(input, { key: 'Enter' })
  expect(finishNaming).not.toHaveBeenCalled()
})

it('takes a usable name when the field is left', () => {
  const { finishNaming, input } = field(RENAME)
  fireEvent.change(input, { target: { value: 'b.ts' } })
  fireEvent.blur(input)
  expect(finishNaming).toHaveBeenCalledExactlyOnceWith(RENAME, 'b.ts', false)
})

it('asks what to do about a taken name, once or for all of them, and stops on Escape', () => {
  const answer = vi.fn()
  const view = render(<TakenCard question={{ name: 'a', folder: 'work', clash: 'alike', hasMore: true, answer }} t={t} />)
  expect(document.activeElement?.textContent).toBe(zh['taken.keepBoth'])
  fireEvent.click(screen.getByText(zh['taken.replace']))
  expect(answer).toHaveBeenLastCalledWith('replace', false)
  fireEvent.click(screen.getByRole('checkbox'))
  fireEvent.click(screen.getByText(zh['taken.skip']))
  expect(answer).toHaveBeenLastCalledWith('skip', true)
  fireEvent.keyDown(screen.getByRole('alertdialog'), { key: 'Escape' })
  expect(answer).toHaveBeenLastCalledWith('stop', false)
  view.rerender(<TakenCard question={{ name: 'a', folder: 'work', clash: 'alike', hasMore: false, answer }} t={t} />)
  expect(screen.queryByRole('checkbox')).toBeNull()
})

it('offers to bring two folders together first, and only two folders', () => {
  const answer = vi.fn()
  render(<TakenCard question={{ name: 'src', folder: 'work', clash: 'folders', hasMore: true, answer }} t={t} />)
  expect(document.activeElement?.textContent).toBe(zh['taken.merge'])
  expect(screen.getByText(zh['taken.forAllFolders'])).toBeDefined()
  fireEvent.click(screen.getByText(zh['taken.merge']))
  expect(answer).toHaveBeenLastCalledWith('merge', false)
})

it('says which would take the place of which when a file meets a folder', () => {
  const question = { name: 'build', folder: 'work', hasMore: false, answer: vi.fn() }
  const view = render(<TakenCard question={{ ...question, clash: 'file-over-folder' }} t={t} />)
  expect(view.container.textContent).toContain('用文件替换文件夹「build」')
  expect(screen.queryByText(zh['taken.merge'])).toBeNull()
  view.rerender(<TakenCard question={{ ...question, clash: 'folder-over-file' }} t={t} />)
  expect(view.container.textContent).toContain('用文件夹替换文件「build」')
})

it('tells how far a copy is and stops it, and afterwards what failed and why', () => {
  const editing = { hush: vi.fn(), holdNotice: vi.fn(), travel: vi.fn(() => Promise.resolve()) }
  const stop = vi.fn()
  const notice: EditingNotice = { text: '已拷贝「a」', isBad: true, canUndo: true, failures: [{ name: 'b', reason: 'why' }] }
  const view = render(<EditingDock job={{ mode: 'copy', name: 'a', done: 1, total: 4, stop }} notice={notice} editing={editing} t={t} />)
  expect(screen.getByRole('status').textContent).toContain(t('job.copy', { done: '1', total: '4' }))
  expect(screen.queryByText(notice.text)).toBeNull()
  fireEvent.click(screen.getByText(zh['job.stop']))
  expect(stop).toHaveBeenCalledOnce()
  view.rerender(<EditingDock job={undefined} notice={notice} editing={editing} t={t} />)
  expect(screen.getByRole('alert').textContent).toContain(notice.text)
  expect(screen.queryByRole('listitem')).toBeNull()
  fireEvent.click(screen.getByText(zh['notice.why']))
  expect(screen.getByRole('listitem').textContent).toBe('bwhy')
  fireEvent.click(screen.getByText(zh['notice.undo']))
  expect(editing.travel).toHaveBeenCalledExactlyOnceWith('undo')
  fireEvent.click(screen.getByLabelText(zh['notice.close']))
  expect(editing.hush).toHaveBeenCalledOnce()
  view.rerender(<EditingDock job={undefined} notice={undefined} editing={editing} t={t} />)
  expect(view.container.textContent).toBe('')
})
