/**
 * What a tree tab does to files, over the Host half and real folders: naming, pasting with its questions, duplicating,
 * the trash, and taking each of them back and doing it again.
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DEFAULT_DIRECTORY_ORDER } from '@deepseek-ai/dsh-api-workspace-files/order'
import type { WorkspaceDirectoryOrder } from '@deepseek-ai/dsh-api-workspace-files/types'
import type { FileBrowserControls } from '@deepseek-ai/dsh-client-ui-sidebar-files/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FilesClipboard, type TreeItem } from '../src/client/clipboard.ts'
import { Disk } from '../src/client/disk.ts'
import { dictionaries, type FilesLocaleKey } from '../src/client/locales.ts'
import { TreeEditing, type TakenAnswer, type TakenQuestion } from '../src/client/tree-editing.ts'
import { listed, realChanges } from './support/real-changes.client.ts'

let base: string
let work: string
let other: string
let remote: ReturnType<typeof realChanges>
let clipboard: FilesClipboard
let open: TreeEditing[]

const { zh } = dictionaries
const t = (key: FilesLocaleKey, params: Readonly<Record<string, string>> = {}): string =>
  zh[key].replace(/\{(\w+)\}/gu, (_all, name: string) => params[name] ?? '')

beforeEach(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), 'oa-editing-')))
  work = join(base, 'work')
  other = join(base, 'other')
  mkdirSync(work)
  mkdirSync(other)
  remote = realChanges(join(base, 'trash'))
  clipboard = new FilesClipboard()
  open = []
})

afterEach(() => {
  for (const editing of open) editing.dispose()
  rmSync(base, { recursive: true, force: true })
})

/** A tab on a directory, with what its tree was told. */
function tab(directory = work, order: WorkspaceDirectoryOrder = DEFAULT_DIRECTORY_ORDER) {
  const select = vi.fn<FileBrowserControls['select']>()
  const openDirectory = vi.fn<FileBrowserControls['openDirectory']>()
  const openFile = vi.fn<(path: string) => void>()
  const controls = {
    isSearchOpen: false, isShowingHidden: true, toggleSearch: vi.fn(), showHidden: vi.fn(), refresh: vi.fn(), collapseAll: vi.fn(),
    endSearch: vi.fn(), selected: () => [], select, openDirectory, listedIn: (path: string) => existsSync(path) ? listed(path) : undefined,
  } satisfies FileBrowserControls
  const editing = new TreeEditing({
    directory: () => directory, order: () => order, controls: () => controls, disk: new Disk(() => remote), clipboard, openFile, t,
  })
  open.push(editing)
  const said = () => editing.view.getSnapshot().notice
  return { editing, select, openDirectory, openFile, said, controls }
}

const item = (path: string, isFolder = false): TreeItem => ({ path, name: path.slice(path.lastIndexOf('/') + 1), isFolder })
const write = (folder: string, name: string, text = name): TreeItem => {
  writeFileSync(join(folder, name), text)
  return item(join(folder, name))
}
const folderIn = (parent: string, name: string): TreeItem => {
  mkdirSync(join(parent, name))
  return item(join(parent, name), true)
}
const names = (folder: string): string[] => readdirSync(folder).toSorted()
const read = (...path: string[]): string => readFileSync(join(...path), 'utf8')

/** Name what is being named. */
async function name({ editing }: ReturnType<typeof tab>, text: string | undefined): Promise<void> {
  const { naming } = editing.view.getSnapshot()
  if (naming === undefined) throw new Error('nothing is being named')
  await editing.finishNaming(naming, text, true)
}

/** Answer each question as it comes. */
async function answering(
  editing: TreeEditing, done: Promise<void>, answers: readonly (readonly [TakenAnswer, boolean])[],
): Promise<string[]> {
  const asked: string[] = []
  let answered: TakenQuestion | undefined
  for (const [answer, isForAll] of answers) {
    const question = await vi.waitFor(() => {
      const next = editing.view.getSnapshot().question
      if (next === undefined || next === answered) throw new Error('nothing is asked yet')
      return next
    })
    asked.push(question.name)
    answered = question
    question.answer(answer, isForAll)
  }
  await done
  expect(editing.view.getSnapshot().question).toBeUndefined()
  return asked
}

describe('naming', () => {
  it('makes a file through new folders and opens it; undone it is gone with them, redone it is back', async () => {
    const it = tab()
    it.editing.startCreating(false, work)
    expect(it.openDirectory).toHaveBeenLastCalledWith(work)
    await name(it, 'src/lib/a.ts')
    expect(names(join(work, 'src/lib'))).toEqual(['a.ts'])
    expect(it.openFile).toHaveBeenCalledExactlyOnceWith(join(work, 'src/lib/a.ts'))
    expect(it.openDirectory.mock.calls.slice(1)).toEqual([[join(work, 'src')], [join(work, 'src/lib')]])
    expect(it.said()).toMatchObject({ text: '已新建「src/lib/a.ts」', isBad: false, canUndo: true })
    await it.editing.travel('undo')
    expect(names(work)).toEqual([])
    await it.editing.travel('redo')
    expect(names(join(work, 'src/lib'))).toEqual(['a.ts'])
    // What the user wrote in it since does not go with it.
    writeFileSync(join(work, 'src/lib/a.ts'), 'written since')
    await it.editing.travel('undo')
    expect(it.said()).toMatchObject({ text: '「src」新建之后改过了，没有撤销', isBad: true, failures: [{ name: 'src', reason: zh['reason.changedSince'] }] })
    expect(read(work, 'src/lib/a.ts')).toBe('written since')
  })

  it('makes a folder for a name that ends with a separator, and changes nothing for no name', async () => {
    const it = tab()
    it.editing.startCreating(false, work)
    await name(it, undefined)
    it.editing.startCreating(false, work)
    await name(it, '  ')
    expect([names(work), it.said()]).toEqual([[], undefined])
    it.editing.startCreating(false, work)
    await name(it, 'docs/')
    expect(it.openFile).not.toHaveBeenCalled()
    expect(it.select).toHaveBeenLastCalledWith([join(work, 'docs')], true)
    expect(listed(work)).toMatchObject([{ name: 'docs', type: 'directory' }])
  })

  it('renames and takes it back, and says why when the disk disagrees with the tree', async () => {
    const it = tab()
    const file = write(work, 'a.ts')
    it.editing.startRenaming(file)
    await name(it, 'A.ts')
    expect(names(work)).toEqual(['A.ts'])
    expect(it.said()?.text).toBe('已将「a.ts」重命名为「A.ts」')
    await it.editing.travel('undo')
    expect(names(work)).toEqual(['a.ts'])
    // Taken since the tree listed the folder.
    it.controls.listedIn = () => []
    write(work, 'taken')
    it.editing.startRenaming(file)
    await name(it, 'taken')
    expect(it.said()).toMatchObject({ isBad: true, canUndo: false, failures: [{ name: 'a.ts', reason: '那里已经有同名的项目' }] })
    expect(names(work)).toEqual(['a.ts', 'taken'])
  })
})

describe('cutting, copying and pasting', () => {
  it('copies into another tree again and again, and moves what was cut once', async () => {
    const from = tab()
    const to = tab(other)
    const file = write(work, 'a')
    from.editing.hold('copy', [file])
    expect(from.said()?.text).toBe('已拷贝「a」')
    await to.editing.paste(other)
    await from.editing.paste(work)
    expect([names(work), names(other)]).toEqual([['a', 'a 副本'], ['a']])
    const cut = write(work, 'cut')
    from.editing.hold('cut', [cut])
    await to.editing.paste(other)
    expect([names(work), names(other)]).toEqual([['a', 'a 副本'], ['a', 'cut']])
    expect(clipboard.held.getSnapshot()).toBeUndefined()
    // Taken back in the tab that did it, it returns to the other tree.
    await to.editing.travel('undo')
    expect([names(work), names(other)]).toEqual([['a', 'a 副本', 'cut'], ['a']])
  })

  it('moves copied files here when asked to, and leaves what is there already', async () => {
    const it = tab()
    const inside = folderIn(work, 'src')
    const file = write(work, 'a')
    it.editing.hold('copy', [file])
    await it.editing.paste(work, true)
    expect(it.said()?.text).toBe(zh['did.nothing'])
    it.editing.hold('copy', [file])
    await it.editing.paste(inside.path, true)
    expect([names(work), names(inside.path)]).toEqual([['src'], ['a']])
  })

  it('asks for each taken name, and gives every answer its due', async () => {
    const it = tab(other)
    const items = ['a', 'b', 'c', 'd', 'e'].map(each => write(work, each, 'new'))
    for (const each of ['a', 'b', 'c', 'e']) write(other, each, 'old')
    clipboard.hold({ mode: 'copy', root: work, items })
    const asked = await answering(it.editing, it.editing.paste(other), [['keep-both', false], ['replace', false], ['skip', false], ['stop', false]])
    expect(asked).toEqual(['a', 'b', 'c', 'e'])
    expect(names(other)).toEqual(['a', 'a 副本', 'b', 'c', 'd', 'e'])
    expect(['a', 'a 副本', 'b', 'c', 'e'].map(each => read(other, each))).toEqual(['old', 'new', 'new', 'old', 'old'])
    expect(it.said()?.text).toBe('已停止。已拷贝 3 项到「other」')
    await it.editing.travel('undo')
    expect(names(other)).toEqual(['a', 'b', 'c', 'e'])
    expect(read(other, 'b')).toBe('old')
    await it.editing.travel('redo')
    expect([read(other, 'b'), read(other, 'a 副本'), names(other)]).toEqual(['new', 'new', ['a', 'a 副本', 'b', 'c', 'd', 'e']])
  })

  it('takes one answer for the rest of the files, and asks again for folders', async () => {
    const it = tab(other)
    const items = [write(work, 'a', 'new'), write(work, 'b', 'new'), folderIn(work, 'src')]
    write(other, 'a', 'old')
    write(other, 'b', 'old')
    folderIn(other, 'src')
    write(join(other, 'src'), 'theirs')
    clipboard.hold({ mode: 'copy', root: work, items })
    const asked = await answering(it.editing, it.editing.paste(other), [['replace', true], ['skip', false]])
    expect(asked).toEqual(['a', 'src'])
    expect([read(other, 'a'), read(other, 'b'), names(join(other, 'src'))]).toEqual(['new', 'new', ['theirs']])
  })

  it('goes on past what fails and names it, and never puts a folder into itself', async () => {
    const it = tab()
    const folder = folderIn(work, 'src')
    const items = [folder, item(join(work, 'gone')), write(work, 'a')]
    it.editing.hold('cut', items)
    await it.editing.paste(folder.path)
    expect(names(folder.path)).toEqual(['a'])
    expect(it.said()).toMatchObject({
      text: '已移动「a」到「src」，2 个失败', isBad: true, canUndo: true,
      failures: [{ name: 'src', reason: zh['reason.intoItself'] }, { name: 'gone', reason: zh['reason.notFound'] }],
    })
  })

  it('duplicates beside the originals', async () => {
    const it = tab()
    await it.editing.duplicate([write(work, 'a.ts'), folderIn(work, 'src')])
    expect(names(work)).toEqual(['a 副本.ts', 'a.ts', 'src', 'src 副本'])
    await it.editing.travel('undo')
    expect(names(work)).toEqual(['a.ts', 'src'])
  })

  it('does one thing at a time, and stops what is running with the tab', async () => {
    const it = tab(other)
    write(other, 'a', 'old')
    clipboard.hold({ mode: 'copy', root: work, items: [write(work, 'a', 'new')] })
    const pasting = it.editing.paste(other)
    await vi.waitFor(() => { expect(it.editing.view.getSnapshot().question).toBeDefined() })
    await it.editing.duplicate([item(join(other, 'a'))])
    expect(it.said()?.text).toBe(zh.busy)
    it.editing.dispose()
    await pasting
    expect([names(other), read(other, 'a')]).toEqual([['a'], 'old'])
  })
})

describe('the trash', () => {
  it('goes on to the next entry, and gives back what it took', async () => {
    const it = tab()
    const [a, b, c] = ['a', 'b', 'c'].map(each => write(work, each)) as [TreeItem, TreeItem, TreeItem]
    await it.editing.trash([a, b])
    expect(names(work)).toEqual(['c'])
    expect(it.select).toHaveBeenLastCalledWith([c.path], true)
    expect(it.said()?.text).toBe('已将 2 项移到废纸篓')
    await it.editing.travel('undo')
    expect(names(work)).toEqual(['a', 'b', 'c'])
    await it.editing.trash([c])
    expect(it.select).toHaveBeenLastCalledWith([b.path], true)
    // The next is the one shown next.
    const upwards = tab(work, { ...DEFAULT_DIRECTORY_ORDER, isReversed: true })
    await upwards.editing.trash([b])
    expect(upwards.select).toHaveBeenLastCalledWith([a.path], true)
  })

  it('says that it was emptied, and does not go on to an earlier step by itself', async () => {
    const it = tab()
    it.editing.startCreating(true, work)
    await name(it, 'first')
    await it.editing.trash([write(work, 'a')])
    rmSync(join(base, 'trash'), { recursive: true })
    await it.editing.travel('undo')
    expect(it.said()).toMatchObject({ isBad: true, failures: [{ name: 'a', reason: zh['reason.trashEmptied'] }] })
    expect(names(work)).toEqual(['first'])
    await it.editing.travel('undo')
    expect(names(work)).toEqual([])
    await it.editing.travel('undo')
    expect(it.said()?.text).toBe(zh['undo.none'])
  })

  it('stops where something else took the place, and leaves both', async () => {
    const it = tab()
    await it.editing.trash([write(work, 'a', 'mine')])
    write(work, 'a', 'theirs')
    await it.editing.travel('undo')
    expect(it.said()).toMatchObject({ isBad: true, failures: [{ reason: zh['reason.nameTaken'] }] })
    expect(read(work, 'a')).toBe('theirs')
  })
})

it('says that nothing could be asked while the Host half is not there', async () => {
  const quiet = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const editing = new TreeEditing({
    directory: () => work, order: () => DEFAULT_DIRECTORY_ORDER, controls: () => undefined, disk: new Disk(() => undefined), clipboard,
    openFile: () => {}, t,
  })
  open.push(editing)
  await editing.trash([write(work, 'a')])
  expect(editing.view.getSnapshot().notice).toMatchObject({ isBad: true, failures: [{ name: 'a', reason: zh['reason.failed'] }] })
  expect(names(work)).toEqual(['a'])
  quiet.mockRestore()
})
