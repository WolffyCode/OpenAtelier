// @vitest-environment jsdom
/** Opening everything in a folder: what is left closed, and what is asked of Git first. */
import { afterEach, expect, it, vi } from 'vitest'
import type { FileBrowserControls } from '@deepseek-ai/dsh-client-ui-sidebar-files/client'
import { FilesClipboard } from '../src/client/clipboard.ts'
import { Disk } from '../src/client/disk.ts'
import { GitStates } from '../src/client/git-view.ts'
import { KeptThings } from '../src/client/kept.ts'
import { TreeLifetime } from '../src/client/lifetime.ts'
import { OpenWith } from '../src/client/open-with.ts'
import { TreeEditing } from '../src/client/tree-editing.ts'
import { FileTrees } from '../src/client/trees.ts'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { ComponentId } from '@openatelier/canvas/client/contract'
import { ValueSource } from '@openatelier/canvas/client/observable'
import type { EditorService, EditorSnapshot } from '@openatelier/component-editor/client/contract'
import type { GitFrame } from '../src/types.ts'
import { TreeCanvas } from './support/fake-canvas.client.ts'

const IGNORED: GitFrame = { type: 'all', entries: [['dist', 'ignored']], isCut: false }
const kept = new KeptThings(window)

afterEach(() => { localStorage.clear() })

/** A tree of `/work`, whose `dist` Git ignores, and what it goes by. */
function treeOfWork() {
  const canvas = new TreeCanvas()
  const tabId = canvas.addTree(canvas.addCard(), { directory: '/work' })
  const expandAll = vi.fn<FileBrowserControls['expandAll']>(() => Promise.resolve('whole'))
  const showEntry = vi.fn<FileBrowserControls['showEntry']>(() => true)
  const current = new ValueSource<EditorSnapshot | undefined>(undefined)
  const open = vi.fn<EditorService['open']>()
  const editor = { open, current, goTo: vi.fn(), getSnapshot: () => undefined, subscribe: () => () => {} } satisfies EditorService
  const lifetime = new TreeLifetime({
    // eslint-disable-next-line @typescript-eslint/require-await -- the Host's stream is asynchronous.
    git: new GitStates(() => ({ followGit: async function* () { yield IGNORED } })),
    edit: controls => new TreeEditing({
      directory: () => '/work', controls, disk: new Disk(() => undefined), clipboard: new FilesClipboard(), openFile: vi.fn(), onChanged: vi.fn(),
      t: key => key,
    }),
  })
  const controls = {
    isSearchOpen: false, isShowingHidden: true, toggleSearch: vi.fn(), showHidden: vi.fn(), refresh: vi.fn(), collapseAll: vi.fn(),
    endSearch: vi.fn(), commandEntries: () => [], entryAfter: () => undefined, searchChanged: vi.fn(),
    select: vi.fn(), openDirectory: vi.fn(), showEntry, expandAll, listedIn: () => undefined,
  } satisfies FileBrowserControls
  const trees = new FileTrees({
    canvas, trees: { get: () => lifetime }, kept, editor: () => editor, icons: () => undefined, reveal: vi.fn(), say: vi.fn(),
    openTerminal: () => undefined, openSettings: () => undefined,
    programs: new OpenWith({ applications: vi.fn(), open: vi.fn() }), mayOpenMany: vi.fn(),
  })
  lifetime.controls = controls
  const chat = brandString<ComponentId>('chat')
  /** Bring a file in front, as its card does. */
  const front = (path: string, openedFrom?: ComponentId): void => {
    const file = canvas.addTab(canvas.addCard(), { kind: 'openatelier.test-file', state: {} })
    canvas.components.set(canvas.components.getSnapshot().map(tab => tab.id === file ? { ...tab, openedFrom } : tab))
    current.set({ tabId: file, path } as EditorSnapshot)
    trees.followFile(tabId)
  }
  return { canvas, tabId, trees, lifetime, controls, expandAll, showEntry, current, open, front, chat }
}

/** Open everything in a folder of the tree. @returns tells of each directory whether it stays closed. */
async function skippedIn(path: string): Promise<(path: string) => boolean> {
  const { trees, tabId, expandAll } = treeOfWork()
  trees.expandAll(tabId, path)
  await vi.waitFor(() => { expect(expandAll).toHaveBeenCalledOnce() })
  const [, skips] = expandAll.mock.calls[0]!
  return each => skips(each, each.slice(each.lastIndexOf('/') + 1))
}

it('leaves closed what was installed and what Git ignores, though the rows do not show it', async () => {
  const isSkipped = await skippedIn('/work')
  expect(['/work/src', '/work/node_modules', '/work/dist', '/work/dist/js'].map(isSkipped)).toEqual([false, true, true, true])
})

it('opens an ignored folder whole when it is the one asked for', async () => {
  const isSkipped = await skippedIn('/work/dist')
  expect(['/work/dist/js', '/work/dist/js/lib', '/work/dist/node_modules'].map(isSkipped)).toEqual([false, false, true])
})

it('goes to the file that comes in front in its directory, without the keyboard, and stays where it was left at first', () => {
  const { front, showEntry } = treeOfWork()
  front('/work/a.ts')
  expect(showEntry).not.toHaveBeenCalled()
  front('/work/src/b.ts')
  expect(showEntry).toHaveBeenLastCalledWith('/work/src/b.ts', false)
  front('/elsewhere/c.ts')
  front('/workshop/d.ts')
  expect(showEntry).toHaveBeenCalledOnce()
})

it('does not follow a file of another conversation, while it is searched, or once that is turned off', async () => {
  const { canvas, tabId, trees, lifetime, controls, front, showEntry, chat } = treeOfWork()
  trees.followFile(tabId)
  canvas.components.set(canvas.components.getSnapshot().map(tab => tab.id === tabId ? { ...tab, openedFrom: chat } : tab))
  front('/work/a.ts', brandString<ComponentId>('other-chat'))
  lifetime.controls = { ...controls, isSearchOpen: true }
  front('/work/b.ts', chat)
  lifetime.controls = controls
  expect(showEntry).not.toHaveBeenCalled()
  front('/work/c.ts', chat)
  expect(showEntry).toHaveBeenCalledOnce()
  trees.menuTree(tabId)?.setView({ isFollowing: false })
  await vi.waitFor(() => { expect(canvas.setState).toHaveBeenCalled() })
  await Promise.resolve()
  front('/work/d.ts', chat)
  expect(showEntry).toHaveBeenCalledOnce()
})

it('keeps what is selected while it opens files itself', async () => {
  const { tabId, trees, showEntry, current, open } = treeOfWork()
  trees.followFile(tabId)
  open.mockImplementation(async ({ path }) => {
    await Promise.resolve()
    current.set({ tabId: brandString<ComponentId>('file'), path } as EditorSnapshot)
    trees.followFile(tabId)
    return { status: 'opened', tabId: brandString<ComponentId>('file'), cardId: 'card' as never }
  })
  await trees.open(tabId, ['/work/a.ts', '/work/b.ts'], { isKept: true } as never)
  trees.followFile(tabId)
  expect(open).toHaveBeenCalledTimes(2)
  expect(showEntry).not.toHaveBeenCalled()
})

it('waits for a tree that is not drawn, and lets go of an entry of a directory it has left', () => {
  const { canvas, tabId, trees, lifetime, controls, showEntry } = treeOfWork()
  lifetime.controls = undefined
  trees.show(tabId, '/work/src/a.ts', true)
  lifetime.controls = controls
  showEntry.mockReturnValueOnce(false)
  trees.showWaiting(tabId)
  trees.showWaiting(tabId)
  trees.showWaiting(tabId)
  expect(showEntry.mock.calls).toEqual([['/work/src/a.ts', true], ['/work/src/a.ts', true]])
  lifetime.controls = undefined
  trees.show(tabId, '/work/src/b.ts', true)
  canvas.components.set(canvas.components.getSnapshot().map(tab => tab.id === tabId ? { ...tab, state: { directory: '/other' } } : tab))
  lifetime.controls = controls
  trees.showWaiting(tabId)
  expect(showEntry).toHaveBeenCalledTimes(2)
})
