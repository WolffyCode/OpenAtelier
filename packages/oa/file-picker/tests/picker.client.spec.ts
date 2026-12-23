/** One open picker without its dialog: where it begins, what can be selected, what confirming answers and what it changes. */
import { expect, it, vi } from 'vitest'
import { HOME, HOST, MemoryDisk, memoryOf, openPicker } from './support/memory-disk.client.ts'

const project = () => new MemoryDisk([
  `${HOME}/work/shop/src/index.ts`, `${HOME}/work/shop/readme.md`, `${HOME}/work/notes/`, `${HOME}/work/.git/`, `${HOME}/work/file 10.txt`,
  `${HOME}/work/file 2.txt`, `${HOME}/work/Player.app/`, `${HOME}/Desktop/`,
])

it('begins where the caller says, answers the folder shown, and begins there the next time', async () => {
  const memory = memoryOf()
  const first = await openPicker(project(), { startPath: `${HOME}/work`, rememberKey: 'project' }, memory)
  expect(first.names()).toEqual(['notes', 'shop', 'file 2.txt', 'file 10.txt', 'Player.app'])
  expect(first.state().target).toEqual({ paths: [`${HOME}/work`], isShownFolder: true })
  first.picker.enter(`${HOME}/work/shop`)
  await first.listed()
  first.picker.press(first.rowOf('src'), 'only')
  first.picker.confirm()
  expect(first.finish).toHaveBeenCalledExactlyOnceWith({ hostId: HOST, paths: [`${HOME}/work/shop/src`], files: [] })

  const again = await openPicker(project(), { startPath: `${HOME}/work`, rememberKey: 'project' }, memory)
  expect(again.state()).toMatchObject({ folder: `${HOME}/work/shop`, recent: [`${HOME}/work/shop/src`] })
  // Another caller has its own.
  expect((await openPicker(project(), { rememberKey: 'attachment' }, memory)).state().folder).toBe(HOME)
})

it('goes home when the folder remembered is gone', async () => {
  const memory = memoryOf()
  memory.keepLastFolder(HOST, 'project', `${HOME}/gone`)
  const { state } = await openPicker(project(), { rememberKey: 'project' }, memory)
  await vi.waitFor(() => { expect(state().folder).toBe(HOME) })
})

it('picks folders only, and says why of anything else', async () => {
  const { picker, state, rowOf, finish, selected } = await openPicker(project(), { startPath: `${HOME}/work` })
  picker.press(rowOf('file 2.txt'), 'only')
  expect(state().notice).toMatchObject({ type: 'refused', row: { refusal: 'folders-only' } })
  picker.press(rowOf('Player.app'), 'only')
  expect(selected()).toEqual([])
  picker.press(rowOf('shop'), 'only')
  // One folder is picked, whatever is held.
  picker.press(rowOf('notes'), 'toggle')
  expect(state().target.paths).toEqual([`${HOME}/work/notes`])
  picker.open(rowOf('shop'))
  expect(state().folder).toBe(`${HOME}/work/shop`)
  expect(finish).not.toHaveBeenCalled()
})

it('picks several files of the types asked for', async () => {
  const text = { label: 'Text', extensions: ['.txt'] }
  const disk = project()
  const { picker, state, rowOf, finish, selected } = await openPicker(disk, { mode: 'files', startPath: `${HOME}/work`, filters: [text] })
  expect(state().target.blocker).toEqual({ type: 'nothing' })
  expect(rowOf('Player.app').refusal).toBe('other-type')
  picker.press(rowOf('file 2.txt'), 'only')
  picker.press(rowOf('file 10.txt'), 'range')
  picker.press(rowOf('shop'), 'toggle')
  expect(selected()).toHaveLength(3)
  // A folder among them is not answered.
  picker.confirm()
  const paths = [`${HOME}/work/file 2.txt`, `${HOME}/work/file 10.txt`]
  expect(finish).toHaveBeenCalledOnce()
  expect(finish.mock.calls[0]?.[0]).toMatchObject({ hostId: HOST, paths, files: paths.map(path => ({ path })) })
  // A picked file is read when it is asked for, in as many parts as the Host gives it in.
  const file = finish.mock.calls[0]?.[0]?.files[0]
  expect(await file?.size()).toBe(5)
  expect(await (await file?.read())?.text()).toBe('file ')
  disk.items.delete(`${HOME}/work/file 2.txt`)
  await expect(file?.read()).rejects.toThrow('gone')
  picker.setFilter(undefined)
  expect(rowOf('Player.app').refusal).toBeUndefined()
})

it('stands in the way of a folder that is closed, or that the caller does not take', async () => {
  const disk = project()
  disk.closed.add(`${HOME}/work/notes`)
  const { picker, state, rowOf, finish } = await openPicker(disk, {
    startPath: `${HOME}/work`, disabled: [{ path: `${HOME}/work/shop`, reason: 'added before' }],
  })
  await vi.waitFor(() => { expect(rowOf('notes').isClosed).toBe(true) })
  picker.press(rowOf('notes'), 'only')
  expect(state().target.blocker).toEqual({ type: 'unreadable', name: 'notes' })
  picker.open(rowOf('notes'))
  expect(state().folder).toBe(`${HOME}/work`)
  picker.press(rowOf('shop'), 'only')
  expect(state().target.blocker).toEqual({ type: 'disabled', name: 'shop', reason: 'added before' })
  picker.confirm()
  expect(finish).not.toHaveBeenCalled()
})

it('goes up with the folder it came from selected, and back and forward', async () => {
  const { picker, state, listed, selected } = await openPicker(project(), { startPath: `${HOME}/work/shop` })
  picker.goUp()
  await listed()
  expect([state().folder, selected()]).toEqual([`${HOME}/work`, [`${HOME}/work/shop`]])
  picker.goBack()
  expect([state().folder, state().forward]).toEqual([`${HOME}/work/shop`, [`${HOME}/work`]])
  picker.goForward()
  expect(state().folder).toBe(`${HOME}/work`)
  picker.goTo('desktop')
  expect(state().folder).toBe(`${HOME}/Desktop`)
  // The computer has no such folder.
  picker.goTo('downloads')
  expect(state().folder).toBe(`${HOME}/Desktop`)
})

it('walks the list with the keys, into open folders and out of them', async () => {
  const { picker, state, names, selected } = await openPicker(project(), { startPath: `${HOME}/work` })
  picker.moveFocus({ by: 1, isStretching: false })
  picker.moveFocus({ by: 1, isStretching: false })
  expect(selected()).toEqual([`${HOME}/work/shop`])
  picker.goRight()
  await vi.waitFor(() => { expect(names()).toEqual(['notes', 'shop', 'src', 'readme.md', 'file 2.txt', 'file 10.txt', 'Player.app']) })
  picker.moveFocus({ by: 1, isStretching: false })
  picker.goLeft()
  expect(selected()).toEqual([`${HOME}/work/shop`])
  picker.goLeft()
  expect(state().expanded.size).toBe(0)
  picker.typeLetter('n', 0)
  expect(selected()).toEqual([`${HOME}/work/notes`])
})

it('shows the folder selected in the column beside it', async () => {
  const { picker, state, rowOf } = await openPicker(project(), { startPath: `${HOME}/work` })
  picker.setView('columns')
  picker.press(rowOf('shop'), 'only')
  await vi.waitFor(() => { expect(state().columns.at(-1)?.listing.status).toBe('complete') })
  expect(state().columns.map(column => column.folder)).toEqual([HOME, `${HOME}/work`, `${HOME}/work/shop`])
  expect(state().columns[0]?.leadsTo).toBe(`${HOME}/work`)
  picker.goRight()
  await vi.waitFor(() => { expect(state().target.paths).toEqual([`${HOME}/work/shop/src`]) })
})

it('searches the folder at once and other folders after it, and keeps what is selected', async () => {
  const disk = project()
  disk.suggestions = [{ name: 'shop-old', path: '/Volumes/old/shop-old', hits: [0, 1] }]
  const { picker, state, names, rowOf } = await openPicker(disk, { startPath: `${HOME}/work` })
  picker.press(rowOf('notes'), 'only')
  picker.setQuery('SHO')
  expect(names()).toEqual(['shop'])
  expect(rowOf('shop').hit).toEqual({ start: 0, end: 3 })
  expect(state().target.paths).toEqual([`${HOME}/work/notes`])
  await picker.lookFurther()
  expect(state().found).toEqual({ type: 'names', typed: 'SHO', suggestions: disk.suggestions })
})

it('goes where a typed path leads, and completes one', async () => {
  const { picker, state, listed, selected } = await openPicker(project())
  picker.setQuery('~/wor')
  await picker.completePath()
  expect(state().query).toBe('~/work/')
  expect(await picker.goToPath('~/work/shop/README.md')).toBe(true)
  await listed()
  expect([state().folder, selected()]).toEqual([`${HOME}/work/shop`, [`${HOME}/work/shop/readme.md`]])
  expect(await picker.goToPath('~/nowhere/at/all')).toBe(false)
  expect(state().notice).toEqual({ type: 'path-not-found', path: '~/nowhere/at/all' })
})

it('arrives in the folder it shows already, so the keyboard leaves the search field', async () => {
  const { picker, state } = await openPicker(project(), { startPath: `${HOME}/work` })
  const { arrivals, back } = state()
  picker.setQuery('~/work')
  expect(await picker.goToPath('~/work')).toBe(true)
  expect(state()).toMatchObject({ folder: `${HOME}/work`, arrivals: arrivals + 1, query: '', back })
  picker.setQuery('~/nowhere')
  expect(await picker.goToPath('~/nowhere')).toBe(false)
  expect(state()).toMatchObject({ arrivals: arrivals + 1, query: '~/nowhere' })
})

it('makes a folder with a free name and selects it, and gives an item another name', async () => {
  const { picker, state, names, selected } = await openPicker(project(), { startPath: `${HOME}/work` })
  picker.startNew(true, 'notes')
  expect(state().naming).toEqual({ type: 'new', isFolder: true, name: 'notes 2' })
  await picker.finishNaming('shop')
  expect(state().notice).toEqual({ type: 'name', problem: 'taken' })
  picker.startNew(true, 'notes')
  await picker.finishNaming('a/b')
  expect(state().notice).toEqual({ type: 'name', problem: 'invalid' })
  picker.startNew(true, 'notes')
  await picker.finishNaming('fresh')
  expect([selected(), state().target.paths]).toEqual([[`${HOME}/work/fresh`], [`${HOME}/work/fresh`]])
  picker.startRename()
  await picker.finishNaming('fresher')
  expect(names()).toContain('fresher')
  expect(names()).not.toContain('fresh')
})

it('copies, moves, asks about a taken name, and moves to the trash', async () => {
  const disk = project()
  disk.add(`${HOME}/Desktop/file 2.txt`)
  const { picker, state, names, rowOf, listed } = await openPicker(disk, { mode: 'files', startPath: `${HOME}/work` })
  picker.press(rowOf('file 2.txt'), 'only')
  await picker.duplicate()
  expect(names()).toContain('file 2.txt copy')
  picker.press(rowOf('file 2.txt'), 'only')
  picker.hold('cut')
  picker.enter(`${HOME}/Desktop`)
  await listed()
  const pasting = picker.paste(false)
  await vi.waitFor(() => { expect(state().taken).toBe('file 2.txt') })
  picker.answer('stop')
  await pasting
  expect(disk.items.has(`${HOME}/work/file 2.txt`)).toBe(true)
  const replacing = picker.paste(false)
  await vi.waitFor(() => { expect(state().taken).toBe('file 2.txt') })
  picker.answer('replace')
  await replacing
  expect(disk.items.has(`${HOME}/work/file 2.txt`)).toBe(false)
  // What was cut can be pasted once.
  expect(picker.canPaste()).toBe(false)
  await picker.trash()
  expect(names()).toEqual([])
  expect(state().notice).toEqual({ type: 'done', what: 'trashed', name: 'file 2.txt' })
})

it('says why a folder is not listed, and lists it again', async () => {
  const disk = project()
  disk.closed.add(`${HOME}/work`)
  const { picker, state } = await openPicker(disk, { startPath: `${HOME}/work` })
  expect(state().listing).toMatchObject({ status: 'failed', failure: 'no-permission' })
  expect(state().target.blocker).toEqual({ type: 'unreadable', name: 'work' })
  disk.closed.clear()
  picker.reload()
  await vi.waitFor(() => { expect(state().listing.status).toBe('complete') })
})
