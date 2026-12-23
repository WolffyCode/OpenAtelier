import { brandString } from '@deepseek-ai/dsh-brand'
import type { CardId, ComponentId } from '@openatelier/canvas/client/contract'
import { expect, it, vi } from 'vitest'
import { z } from 'zod'
import { FILES_KIND } from '../src/contract.ts'
import { createFilesService, stateBeside } from '../src/client/service.ts'
import { filesStateSchema } from '../src/client/state.ts'
import { TreeCanvas } from './support/fake-canvas.client.ts'

const WORK = '/work/工作 目录'

function setup() {
  const canvas = new TreeCanvas()
  const onOpened = vi.fn<(directory: string) => void>()
  const show = vi.fn<(tabId: ComponentId, path: string) => void>()
  return { canvas, onOpened, show, files: createFilesService(canvas, onOpened, show) }
}

it('opens empty in a new card, or at a directory, beside the focused card', async () => {
  const { canvas, files, onOpened } = setup()
  const empty = await files.open()
  if (empty.status === 'rejected') throw new Error('It opens')
  expect(files.getSnapshot(empty.tabId)).toEqual({ tabId: empty.tabId, directory: undefined })
  expect(canvas.createCard).toHaveBeenLastCalledWith({ first: { kind: FILES_KIND, mode: 'state', state: {} }, userInitiated: true })
  const second = await files.open({ directory: WORK })
  if (second.status === 'rejected') throw new Error('It opens')
  expect(second.cardId).not.toBe(empty.cardId)
  expect(onOpened.mock.calls).toEqual([[WORK]])
  expect(files.getSnapshot(second.tabId)?.directory).toBe(WORK)
  expect(canvas.createCard).toHaveBeenLastCalledWith({
    first: { kind: FILES_KIND, mode: 'state', state: { directory: WORK } }, near: empty.cardId, userInitiated: true,
  })
})

it('opens in the card it is given', async () => {
  const { canvas, files } = setup()
  const cardId = canvas.addCard()
  await expect(files.open({ cardId, directory: WORK })).resolves.toMatchObject({ status: 'opened', cardId })
  expect(canvas.createCard).not.toHaveBeenCalled()
})

it('refuses a directory that is not absolute and a card that is not there, and opens nothing', async () => {
  const { canvas, files } = setup()
  for (const directory of ['', 'work', './work', '~/work']) {
    await expect(files.open({ directory })).resolves.toEqual({ status: 'rejected', reason: 'relative-directory' })
  }
  await expect(files.open({ cardId: brandString<CardId>('gone') })).resolves.toEqual({ status: 'rejected', reason: 'no-card' })
  expect(canvas.components.getSnapshot()).toEqual([])
})

it('moves one tab to another directory and leaves the other where it was', async () => {
  const { canvas, files } = setup()
  const cardId = canvas.addCard()
  const first = canvas.addTree(cardId, { directory: '/a' })
  const second = canvas.addTree(cardId, { directory: '/a' })
  await expect(files.setDirectory(first, WORK)).resolves.toEqual({ status: 'changed' })
  expect([files.getSnapshot(first)?.directory, files.getSnapshot(second)?.directory]).toEqual([WORK, '/a'])
})

it('shows where a file is in the nearest tree that goes with its tab, and opens one beside without any', async () => {
  const { canvas, files, show } = setup()
  const file = `${WORK}/src/a.ts`
  const editor = canvas.addTab(canvas.addCard(), { kind: 'openatelier.test-note', state: {} })
  canvas.addTree(canvas.addCard(), { directory: '/elsewhere' })
  await expect(files.locate({ path: 'a.ts' })).resolves.toEqual({ status: 'rejected', reason: 'relative-path' })
  const opened = await files.locate({ path: file, from: editor })
  if (opened.status !== 'opened') throw new Error('It opens beside')
  expect(files.getSnapshot(opened.tabId)?.directory).toBe(`${WORK}/src`)
  expect(show).toHaveBeenLastCalledWith(opened.tabId, file)
  const wide = canvas.addTree(canvas.addCard(), { directory: '/work' })
  await expect(files.locate({ path: file, from: editor })).resolves.toMatchObject({ status: 'revealed', tabId: opened.tabId })
  // The nearer one was opened from another conversation than the file.
  canvas.components.set(canvas.components.getSnapshot().map((tab) => {
    if (tab.id === opened.tabId) return { ...tab, openedFrom: brandString<ComponentId>('chat-1') }
    return tab.id === editor ? { ...tab, openedFrom: brandString<ComponentId>('chat-2') } : tab
  }))
  await expect(files.locate({ path: file, from: editor })).resolves.toMatchObject({ status: 'revealed', tabId: wide })
  expect(show).toHaveBeenLastCalledWith(wide, file)
})

it('says why a tab did not move', async () => {
  const { canvas, files } = setup()
  const tab = canvas.addTree(canvas.addCard(), { directory: '/a' })
  await expect(files.setDirectory(tab, 'b')).resolves.toEqual({ status: 'rejected', reason: 'relative-directory' })
  await expect(files.setDirectory(brandString<ComponentId>('gone'), '/b')).resolves.toEqual({ status: 'rejected', reason: 'no-tab' })
  const note = canvas.addTab(canvas.addCard(), { kind: 'openatelier.test-note', state: {} })
  await expect(files.setDirectory(note, '/b')).resolves.toEqual({ status: 'rejected', reason: 'no-tab' })
  canvas.setState.mockResolvedValueOnce({ status: 'rejected', reason: 'refused' })
  await expect(files.setDirectory(tab, '/b')).resolves.toEqual({ status: 'rejected', reason: 'not-saved' })
  expect(files.getSnapshot(tab)?.directory).toBe('/a')
})

it('tells of a tab coming, moving and going, and of nothing else', async () => {
  const { canvas, files } = setup()
  const cardId = canvas.addCard()
  const coming = brandString<ComponentId>('tab-2')
  const heard = vi.fn()
  const stop = files.subscribe(coming, heard)
  expect(canvas.addTree(cardId)).toBe(coming)
  expect(heard).toHaveBeenCalledTimes(1)
  const other = canvas.addTree(cardId)
  await files.setDirectory(other, '/b')
  expect(heard).toHaveBeenCalledTimes(1)
  await files.setDirectory(coming, WORK)
  expect(heard).toHaveBeenCalledTimes(2)
  canvas.removeTab(coming)
  expect(heard).toHaveBeenCalledTimes(3)
  expect(files.getSnapshot(coming)).toBeUndefined()
  stop()
  canvas.addTree(cardId)
  expect(heard).toHaveBeenCalledTimes(3)
})

it('begins a copy where the copied tree is, and any other new tab empty', () => {
  const { canvas } = setup()
  const cardId = canvas.addCard()
  const tree = canvas.addTree(cardId, { directory: WORK })
  const note = canvas.addTab(cardId, { kind: 'openatelier.test-note', state: { directory: WORK } })
  expect(stateBeside(canvas, tree)).toStrictEqual({ directory: WORK })
  expect(stateBeside(canvas, note)).toStrictEqual({})
  expect(stateBeside(canvas, undefined)).toStrictEqual({})
})

it('keeps the directory, how it is shown and where it was, as plain JSON', () => {
  for (const state of [{}, { directory: WORK }, { directory: 'C:\\work' }, { directory: WORK, view: { sortBy: 'type' }, expanded: [`${WORK}/src`], scrollTop: 12 }]) {
    expect(filesStateSchema.parse(state)).toStrictEqual(state)
    expect(z.json().safeParse(filesStateSchema.parse(state)).success).toBe(true)
  }
  for (const broken of [{ directory: 'work' }, { directory: undefined }, { directory: WORK, expanded: ['src'] }, { directory: WORK, view: { sortBy: 'size' } }]) {
    expect(filesStateSchema.safeParse(broken).success).toBe(false)
  }
})

it('opens what another version kept, without what it does not know', () => {
  const kept = { directory: WORK, view: { sortBy: 'type', oneOfAnotherVersion: 'x' }, scrollTop: 12, alsoOfIt: { a: 1 } }
  expect(filesStateSchema.parse(kept)).toStrictEqual({ directory: WORK, view: { sortBy: 'type' }, scrollTop: 12 })
})
