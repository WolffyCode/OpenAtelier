// @vitest-environment jsdom
/** The card that tells of one item, and the page of the settings. */
import { afterEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import { ValueSource } from '@openatelier/canvas/client/observable'
import { DEFAULT_SETTINGS, KeptThings } from '../src/client/kept.ts'
import { dictionaries, type FilesLocaleKey } from '../src/client/locales.ts'
import { About, type ItemTeller } from '../src/client/view/About.tsx'
import { SettingsPage } from '../src/client/view/FilesSettings.tsx'
import type { FolderSize, ItemFacts } from '../src/types.ts'

afterEach(() => {
  cleanup()
  localStorage.clear()
})

const { zh } = dictionaries
const t = (key: FilesLocaleKey, params: Readonly<Record<string, string>> = {}): string =>
  zh[key].replace(/\{(\w+)\}/gu, (_all, name: string) => params[name] ?? '')

async function about(told: ItemFacts | undefined, frames: readonly FolderSize[] = []) {
  const describe = vi.fn<ItemTeller['describe']>(() => Promise.resolve(told === undefined
    ? { ok: false, error: new RemoteError('file-change/not-found', 'gone', { path: '/work/src/a.test.ts' }) }
    : { ok: true, value: told }))
  // eslint-disable-next-line @typescript-eslint/require-await -- the Host's stream is asynchronous.
  const measure = vi.fn(async function* () { yield* frames })
  const onClose = vi.fn()
  const facts = new ValueSource<ItemTeller | undefined>({ describe, measure })
  const view = render(<About item={{ path: '/work/src/a.test.ts', top: 40 }} facts={facts} state="modified" onClose={onClose} t={t} />)
  await act(async () => { await Promise.resolve() })
  const lines = (): Record<string, string> => Object.fromEntries([...view.container.querySelectorAll('dl > div')]
    .map(line => [line.querySelector('dt')?.textContent ?? '', line.querySelector('dd')?.textContent ?? '']))
  return { lines, onClose, describe, measure, card: screen.getByRole('dialog', { name: 'a.test.ts 的简介' }) }
}

const TIMES = { modifiedMs: new Date(2026, 11, 21, 14, 40, 12).getTime(), createdMs: new Date(2026, 0, 2, 3, 4, 5).getTime() }

it('tells of a file, with the keyboard in the card until it goes', async () => {
  const { lines, card, onClose } = await about({ kind: 'file', size: 1_234_567, isReadOnly: true, ...TIMES })
  expect(lines()).toEqual({
    种类: 'TS 文件', 大小: '1.2 MB（1,234,567 字节）', 位置: '/work/src', 创建时间: '2026-01-02 03:04:05', 修改时间: '2026-12-21 14:40:12', Git: '已修改', 权限: '只读',
  })
  expect(document.activeElement).toBe(card)
  fireEvent.keyDown(card, { key: 'Escape' })
  expect(onClose).toHaveBeenLastCalledWith(true)
  fireEvent.blur(card)
  expect(onClose).toHaveBeenLastCalledWith(false)
})

it('counts a folder once it is asked to, and tells where a link leads', async () => {
  const folder = await about({ kind: 'folder', ...TIMES }, [{ files: 1, bytes: 10, isDone: false }, { files: 1200, bytes: 20, isDone: true }])
  expect(folder.lines()).toMatchObject({ 种类: '文件夹', 大小: '计算' })
  expect(folder.measure).not.toHaveBeenCalled()
  await act(async () => {
    fireEvent.click(screen.getByText('计算'))
    await new Promise((resolve) => { setTimeout(resolve, 0) })
  })
  expect(folder.lines()).toMatchObject({ 大小: '20 字节，1,200 个文件' })
  cleanup()
  const link = await about({ kind: 'link', target: '../gone', isBroken: true, ...TIMES })
  expect(link.lines()).toMatchObject({ 种类: '符号链接', 链接到: '../gone（已失效）' })
})

it('says that a folder was not counted to its end, and counts it again', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const folder = await about({ kind: 'folder', ...TIMES })
  const press = (name: string) => act(async () => {
    fireEvent.click(screen.getByText(name))
    await new Promise((resolve) => { setTimeout(resolve, 0) })
  })
  // eslint-disable-next-line @typescript-eslint/require-await -- the Host's stream is asynchronous.
  folder.measure.mockImplementationOnce(async function* () {
    yield { files: 1, bytes: 10, isDone: false }
    throw new Error('lost')
  })
  await press('计算')
  expect(folder.lines()).toMatchObject({ 大小: '没能算完 重新计算' })
  // eslint-disable-next-line @typescript-eslint/require-await -- as above.
  folder.measure.mockImplementationOnce(async function* () { yield { files: 1, bytes: 10, isDone: false } })
  await press('重新计算')
  expect(folder.lines()).toMatchObject({ 大小: '没能算完 重新计算' })
  // eslint-disable-next-line @typescript-eslint/require-await -- as above.
  folder.measure.mockImplementationOnce(async function* () { yield { files: 2, bytes: 20, isDone: true } })
  await press('重新计算')
  expect(folder.lines()).toMatchObject({ 大小: '20 字节，2 个文件' })
  warn.mockRestore()
})

it('says so when there is nothing to tell', async () => {
  await about(undefined)
  expect(screen.getByRole('alert').textContent).toBe(zh['about.failed'])
})

it('changes what every tree shows, what none lists, and which files go under others', () => {
  const kept = new KeptThings(window)
  const change = vi.fn((chosen: Parameters<KeptThings['changeSettings']>[0]) => { kept.changeSettings(chosen) })
  const page = () => <SettingsPage t={t} change={change} settings={kept.settings.getSnapshot()} />
  const view = render(page())
  const again = (): void => { view.rerender(page()) }
  expect(screen.queryByText(zh['settings.restore'])).toBeNull()
  fireEvent.click(screen.getByRole('switch', { name: zh['menu.nested'] }))
  fireEvent.click(screen.getByRole('switch', { name: zh['menu.showHidden'] }))
  again()
  expect(kept.settings.getSnapshot()).toMatchObject({ view: { isNested: true }, isShowingHidden: false })
  const field = screen.getByLabelText(zh['settings.addRule'])
  // A rule is a name or a place, as in the tree's own list of them.
  fireEvent.change(field, { target: { value: '*.log' } })
  fireEvent.keyDown(field, { key: 'Enter' })
  again()
  expect(screen.getByRole('alert').textContent).toBe(zh['settings.badRule'])
  expect(field).toMatchObject({ value: '*.log', ariaInvalid: 'true' })
  expect(kept.settings.getSnapshot().excluded).toEqual(DEFAULT_SETTINGS.excluded)
  fireEvent.change(field, { target: { value: ' ./dist/ ' } })
  expect(screen.queryByRole('alert')).toBeNull()
  fireEvent.keyDown(field, { key: 'Enter' })
  again()
  fireEvent.click(screen.getByRole('button', { name: '去掉 .git' }))
  again()
  expect(kept.settings.getSnapshot().excluded).toEqual([...DEFAULT_SETTINGS.excluded.filter(name => name !== '.git'), 'dist'])
  const file = screen.getByLabelText(zh['settings.addFile'])
  fireEvent.change(file, { target: { value: '*.vue' } })
  fireEvent.keyDown(file, { key: 'Enter' })
  again()
  const under = screen.getAllByLabelText(zh['settings.addUnder']).at(-1)!
  fireEvent.change(under, { target: { value: '*.vue.d.ts' } })
  fireEvent.keyDown(under, { key: 'Enter' })
  again()
  expect(kept.settings.getSnapshot().nesting.at(-1)).toEqual({ file: '*.vue', under: ['*.vue.d.ts'] })
  // The next window begins with the same.
  expect(new KeptThings(window).settings.getSnapshot()).toEqual(kept.settings.getSnapshot())
  fireEvent.click(screen.getByText(zh['settings.restore']))
  again()
  const { excluded, nesting } = DEFAULT_SETTINGS
  expect(kept.settings.getSnapshot()).toMatchObject({ excluded, nesting, view: { isNested: true } })
  kept.dispose()
})
