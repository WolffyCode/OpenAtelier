// @vitest-environment jsdom
/**
 * What a tree tab does to files, over the Host half and real folders: naming, pasting with its questions, duplicating,
 * the trash, and taking each of them back and doing it again.
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { FileBrowserControls } from '@deepseek-ai/dsh-client-ui-sidebar-files/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import { FilesClipboard, type TreeItem } from '../src/client/clipboard.ts'
import { Disk } from '../src/client/disk.ts'
import type { IncomingFiles } from '../src/client/host-files.ts'
import { dictionaries, type FilesLocaleKey } from '../src/client/locales.ts'
import type { TakenAnswer } from '../src/client/carrying.ts'
import { TreeEditing, type EditingPorts, type TakenQuestion } from '../src/client/tree-editing.ts'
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
function tab(directory = work) {
  const select = vi.fn<FileBrowserControls['select']>()
  const openDirectory = vi.fn<FileBrowserControls['openDirectory']>()
  const openFile = vi.fn<(path: string) => void>()
  const onChanged = vi.fn<EditingPorts['onChanged']>()
  const entryAfter = vi.fn<FileBrowserControls['entryAfter']>()
  const searchChanged = vi.fn()
  const controls = {
    isSearchOpen: false, isShowingHidden: true, toggleSearch: vi.fn(), showHidden: vi.fn(), refresh: vi.fn(), collapseAll: vi.fn(),
    endSearch: vi.fn(), commandEntries: () => [], entryAfter, searchChanged, select, openDirectory, showEntry: () => true,
    expandAll: () => Promise.resolve('whole'),
    listedIn: (path: string) => existsSync(path) ? listed(path) : undefined,
  } satisfies FileBrowserControls
  const editing = new TreeEditing({
    directory: () => directory, controls: () => controls, disk: new Disk(() => remote), clipboard,
    openFile, t, onChanged,
  })
  open.push(editing)
  const said = () => editing.view.getSnapshot().notice
  return { editing, select, openDirectory, openFile, said, controls, onChanged, entryAfter, searchChanged }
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

  it('asks about a file and a folder of one name each time, whatever was said for the rest', async () => {
    const it = tab(other)
    const items = [write(work, 'a', 'new'), write(work, 'build', 'new'), folderIn(work, 'docs'), write(work, 'z', 'new')]
    for (const each of ['a', 'docs', 'z']) write(other, each, 'old')
    folderIn(other, 'build')
    write(join(other, 'build'), 'theirs')
    clipboard.hold({ mode: 'copy', root: work, items })
    const pasting = it.editing.paste(other)
    const clashes: unknown[] = []
    it.editing.view.subscribe(() => {
      const { question } = it.editing.view.getSnapshot()
      if (question !== undefined) clashes.push([question.name, question.clash, question.hasMore])
    })
    const asked = await answering(it.editing, pasting, [['replace', true], ['skip', true], ['skip', true]])
    expect(asked).toEqual(['a', 'build', 'docs'])
    expect(clashes).toEqual(expect.arrayContaining([['build', 'file-over-folder', false], ['docs', 'folder-over-file', false]]))
    expect([read(other, 'a'), names(join(other, 'build')), read(other, 'docs'), read(other, 'z')]).toEqual(['new', ['theirs'], 'old', 'new'])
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

describe('two folders of one name', () => {
  /** `src` in both: `a` and `sub/deep` in each, `mine` here alone. */
  const both = (): TreeItem => {
    const mine = folderIn(work, 'src')
    folderIn(mine.path, 'sub')
    for (const each of ['a', 'mine', 'sub/deep']) write(mine.path, each, 'new')
    const theirs = folderIn(other, 'src')
    folderIn(theirs.path, 'sub')
    for (const each of ['a', 'theirs', 'sub/deep']) write(theirs.path, each, 'old')
    return mine
  }

  it('come together item by item, with a question for each taken name, and come apart again', async () => {
    const it = tab(other)
    clipboard.hold({ mode: 'cut', root: work, items: [both()] })
    const pasting = it.editing.paste(other)
    await vi.waitFor(() => { expect(it.editing.view.getSnapshot().question?.clash).toBe('folders') })
    const asked = await answering(it.editing, pasting, [['merge', true], ['replace', false], ['keep-both', false]])
    // `sub` is a folder in both, and the answer for the rest does for it.
    expect(asked).toEqual(['src', 'a', 'deep'])
    expect([names(join(other, 'src')), names(join(other, 'src/sub')), names(work)]).toEqual([['a', 'mine', 'sub', 'theirs'], ['deep', 'deep 副本'], []])
    expect([read(other, 'src/a'), read(other, 'src/sub/deep')]).toEqual(['new', 'old'])
    await it.editing.travel('undo')
    expect(it.said()?.isBad).toBe(false)
    expect([names(join(work, 'src')), names(join(work, 'src/sub'))]).toEqual([['a', 'mine', 'sub'], ['deep']])
    expect([names(join(other, 'src')), names(join(other, 'src/sub')), read(other, 'src/a')]).toEqual([['a', 'sub', 'theirs'], ['deep'], 'old'])
    await it.editing.travel('redo')
    expect([names(work), names(join(other, 'src/sub')), read(other, 'src/a')]).toEqual([[], ['deep', 'deep 副本'], 'new'])
  })

  it('are offered to come together when what was pasted did not say that it is one', async () => {
    const it = tab(other)
    const pasting = it.editing.pasteIncoming({
      items: [{ ...both(), isFolder: false }], picture: undefined, hasUnplaced: false, isTold: true,
    }, other)
    await answering(it.editing, pasting, [['merge', false], ['skip', true], ['merge', true]])
    expect(names(join(other, 'src'))).toEqual(['a', 'mine', 'sub', 'theirs'])
  })

  it('leaves the first where it is when something came into it at the last moment', async () => {
    const it = tab(other)
    const mine = folderIn(work, 'src')
    write(mine.path, 'a')
    folderIn(other, 'src')
    clipboard.hold({ mode: 'cut', root: work, items: [mine] })
    const { trash } = remote
    vi.mocked(trash).mockImplementationOnce((places) => {
      write(mine.path, 'late')
      return trash(places)
    })
    await answering(it.editing, it.editing.paste(other), [['merge', false]])
    expect([names(mine.path), names(join(other, 'src'))]).toEqual([['late'], ['a']])
  })

  it('leave in the first what was skipped, and all of it when copying', async () => {
    const it = tab(other)
    const items = [both()]
    clipboard.hold({ mode: 'copy', root: work, items })
    await answering(it.editing, it.editing.paste(other), [['merge', true], ['skip', true]])
    expect([names(join(work, 'src')), names(join(other, 'src'))]).toEqual([['a', 'mine', 'sub'], ['a', 'mine', 'sub', 'theirs']])
    clipboard.hold({ mode: 'cut', root: work, items })
    await answering(it.editing, it.editing.paste(other), [['merge', true], ['skip', false], ['stop', false]])
    // Stopped at the second taken name: what was not reached stays.
    expect([names(join(work, 'src')), read(other, 'src/a')]).toEqual([['a', 'mine', 'sub'], 'old'])
  })

  it('are not offered to come together when one of them is a file', async () => {
    const it = tab(other)
    write(other, 'src')
    clipboard.hold({ mode: 'copy', root: work, items: [folderIn(work, 'src')] })
    const pasting = it.editing.paste(other)
    await vi.waitFor(() => { expect(it.editing.view.getSnapshot().question?.clash).toBe('folder-over-file') })
    await answering(it.editing, pasting, [['skip', false]])
  })
})

describe('what other programs bring', () => {
  const NOTHING: IncomingFiles = { items: [], picture: undefined, hasUnplaced: false, isTold: true }

  it('makes no file of a picture that is too large', async () => {
    const it = tab()
    const picture = new File([''], 'image.png', { type: 'image/png' })
    Object.defineProperty(picture, 'size', { value: 50 * 1024 * 1024 + 1 })
    await it.editing.pasteIncoming({ ...NOTHING, picture }, work)
    expect(it.said()).toMatchObject({ text: zh['picture.tooLarge'], isBad: true })
    expect(remote.writePicture).not.toHaveBeenCalled()
  })

  it('offers what is cut or copied to them, and knows its own files when they come back', async () => {
    const it = tab()
    const inside = folderIn(work, 'src')
    const file = write(work, 'a')
    it.editing.hold('cut', [file])
    expect(remote.offer).toHaveBeenCalledExactlyOnceWith([{ root: work, path: 'a' }])
    await it.editing.pasteIncoming({ ...NOTHING, items: [file] }, inside.path)
    expect([names(work), names(inside.path)]).toEqual([['src'], ['a']])
  })

  it('knows its own files, and keeps the names of theirs, though the system takes their letters apart', async () => {
    const it = tab()
    const inside = folderIn(work, 'src')
    const apart = ({ path }: TreeItem): TreeItem => item(path.normalize('NFD'))
    const [mine, theirs] = [write(work, 'café が.txt'.normalize('NFC')), write(other, 'é 한.txt'.normalize('NFC'))]
    expect(apart(mine).path).not.toBe(mine.path)
    it.editing.hold('cut', [mine])
    await it.editing.pasteIncoming({ ...NOTHING, items: [apart(mine)] }, inside.path)
    expect([names(work), names(inside.path)]).toEqual([['src'], [mine.name]])
    await it.editing.pasteIncoming({ ...NOTHING, items: [apart(theirs)] }, work)
    expect(names(work)).toEqual(['src', theirs.name])
    // Moved, and given back under the name it had.
    await it.editing.pasteIncoming({ ...NOTHING, items: [apart(theirs)] }, inside.path, true)
    expect([names(inside.path), names(other)]).toEqual([[mine.name, theirs.name], []])
    await it.editing.travel('undo')
    expect(names(other)).toEqual([theirs.name])
  })

  it('takes the very name that is on disk before one that looks the same, and guesses between none', async () => {
    const it = tab()
    const sent = async (name: string, onDisk: readonly string[]): Promise<unknown> => {
      const theirs = write(other, name)
      remote.contents.mockResolvedValueOnce({ ok: true, value: { names: onDisk } })
      await it.editing.pasteIncoming({ ...NOTHING, items: [theirs] }, work)
      return vi.mocked(remote.transfer).mock.lastCall?.[0]
    }
    expect(await sent('A\u{30a}.txt', ['A\u{30a}.txt', '\u{212b}.txt'])).toMatchObject({ name: 'A\u{30a}.txt', source: { path: 'A\u{30a}.txt' } })
    expect(await sent('\u{212b}ngstr\u{f6}m', ['\u{c5}ngstr\u{f6}m'])).toMatchObject({ name: '\u{212b}ngstr\u{f6}m' })
    // Two spellings of one letter with two marks, neither of them the one that came.
    expect(await sent('a\u{323}\u{302}', ['\u{1ead}', '\u{1ea1}\u{302}'])).toMatchObject({ name: 'a\u{323}\u{302}', source: { path: 'a\u{323}\u{302}' } })
  })

  it('puts a copy beside a file pasted where it is, though the system takes the letters of its folder apart', async () => {
    const home = folderIn(work, 'café'.normalize('NFC'))
    const it = tab()
    await it.editing.pasteIncoming({ ...NOTHING, items: [item(write(home.path, 'a').path.normalize('NFD'))] }, home.path)
    expect(names(home.path)).toEqual(['a', 'a 副本'])
  })

  it('copies their files, keeps held ones only while nothing else was put on the clipboard', async () => {
    const it = tab()
    const theirs = write(other, 'theirs')
    it.editing.hold('copy', [write(work, 'a')])
    await vi.waitFor(() => { expect(clipboard.leftWithout(true)).toBeUndefined() })
    await it.editing.pasteIncoming({ ...NOTHING, items: [theirs] }, work)
    expect([names(work), names(other)]).toEqual([['a', 'theirs'], ['theirs']])
    await it.editing.pasteIncoming(NOTHING, work)
    expect(it.said()?.text).toBe(zh['menu.nothingHeld'])
    // A browser tells nothing of the computer's clipboard, so this window's files are all there is.
    await it.editing.pasteIncoming({ ...NOTHING, isTold: false }, work)
    expect(names(work)).toEqual(['a', 'a 副本', 'theirs'])
    // What never got there is still this window's to paste.
    remote.offer.mockResolvedValueOnce({ ok: false, error: new RemoteError('file-change/clipboard-unavailable', '', { path: '' }) })
    it.editing.hold('copy', [write(work, 'b')])
    await new Promise((resolve) => { setTimeout(resolve) })
    await it.editing.pasteIncoming(NOTHING, work)
    expect(names(work)).toEqual(['a', 'a 副本', 'b', 'b 副本', 'theirs'])
  })

  it('makes a file of a screenshot and names it at once', async () => {
    const it = tab()
    const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 7])
    vi.useFakeTimers({ now: new Date(2026, 11, 21, 14, 40, 12), toFake: ['Date'] })
    try {
      await it.editing.pasteIncoming({ ...NOTHING, picture: new File([bytes], 'image.png', { type: 'image/png' }) }, work)
    } finally { vi.useRealTimers() }
    expect(names(work)).toEqual(['截屏 2026-12-21 14.40.12.png'])
    expect(readFileSync(join(work, '截屏 2026-12-21 14.40.12.png'))).toEqual(Buffer.from(bytes))
    expect(it.editing.view.getSnapshot().naming).toMatchObject({ type: 'rename', item: { name: '截屏 2026-12-21 14.40.12.png' } })
  })

  it('takes what is dropped as it was dragged, and tells what moved', async () => {
    const it = tab()
    const inside = folderIn(work, 'src')
    const file = write(work, 'a')
    await it.editing.drop({ root: work, items: [file] }, inside.path, 'move')
    await it.editing.drop({ root: undefined, items: [write(other, 'b')] }, inside.path, 'copy')
    expect([names(work), names(inside.path), names(other)]).toEqual([['src'], ['a', 'b'], ['b']])
    expect(it.onChanged.mock.calls[0]?.[0]).toMatchObject([{ type: 'moved', from: { path: 'a' }, to: { path: 'src/a' } }])
    await it.editing.travel('undo')
    await it.editing.travel('undo')
    expect(it.onChanged.mock.calls.at(-1)?.[0]).toMatchObject([{ type: 'moved', from: { path: 'src/a' }, to: { path: 'a' } }])
  })
})

describe('the trash', () => {
  it('goes on to where the tree says, or selects nothing, and gives back what it took', async () => {
    const it = tab()
    const [a, b, c] = ['a', 'b', 'c'].map(each => write(work, each)) as [TreeItem, TreeItem, TreeItem]
    // Asked while they still have their rows.
    it.entryAfter.mockImplementationOnce(() => existsSync(a.path) ? c.path : undefined)
    await it.editing.trash([a, b])
    expect(it.entryAfter).toHaveBeenCalledExactlyOnceWith([a.path, b.path])
    expect(it.searchChanged).toHaveBeenCalledOnce()
    expect(names(work)).toEqual(['c'])
    expect(it.select).toHaveBeenLastCalledWith([c.path], true)
    expect(it.said()?.text).toBe('已将 2 项移到废纸篓')
    await it.editing.travel('undo')
    expect(names(work)).toEqual(['a', 'b', 'c'])
    await it.editing.trash([c])
    expect(it.select).toHaveBeenLastCalledWith([], true)
  })

  it('gives what was replaced its own spelling back each time, however often it is done again', async () => {
    const it = tab()
    const [old, sub] = ['Caf\u{e9}', folderIn(work, 'sub')]
    write(work, old, 'theirs')
    // A disk that tells the two spellings apart has nothing to replace.
    if (!existsSync(join(work, 'cafe\u{301}'))) return
    const mine = write(sub.path, 'cafe\u{301}', 'mine')
    await answering(it.editing, it.editing.drop({ root: work, items: [mine] }, work, 'move'), [['replace', false]])
    for (let time = 0; time < 2; time += 1) {
      await it.editing.travel('undo')
      expect([names(work), read(work, old), names(sub.path)]).toEqual([[old, 'sub'], 'theirs', [mine.name]])
      expect(it.select).toHaveBeenLastCalledWith([mine.path, join(work, old)], true)
      await it.editing.travel('redo')
      expect([names(work), read(work, mine.name), names(sub.path)]).toEqual([[mine.name, 'sub'], 'mine', []])
    }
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
    directory: () => work, controls: () => undefined, disk: new Disk(() => undefined), clipboard,
    openFile: () => {}, onChanged: () => {}, t,
  })
  open.push(editing)
  await editing.trash([write(work, 'a')])
  expect(editing.view.getSnapshot().notice).toMatchObject({ isBad: true, failures: [{ name: 'a', reason: zh['reason.failed'] }] })
  expect(names(work)).toEqual(['a'])
  quiet.mockRestore()
})
