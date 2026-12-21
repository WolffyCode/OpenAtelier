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
import type { GitFrame } from '../src/types.ts'
import { TreeCanvas } from './support/fake-canvas.client.ts'

const IGNORED: GitFrame = { type: 'all', entries: [['dist', 'ignored']], isCut: false }
const kept = new KeptThings(window)

afterEach(() => { localStorage.clear() })

/** Open everything in a folder of `/work`, whose `dist` Git ignores. @returns tells of each directory whether it stays closed. */
async function skippedIn(path: string): Promise<(path: string) => boolean> {
  const canvas = new TreeCanvas()
  const tabId = canvas.addTree(canvas.addCard(), { directory: '/work' })
  const expandAll = vi.fn<FileBrowserControls['expandAll']>(() => Promise.resolve('whole'))
  const lifetime = new TreeLifetime({
    // eslint-disable-next-line @typescript-eslint/require-await -- the Host's stream is asynchronous.
    git: new GitStates(() => ({ followGit: async function* () { yield IGNORED } })),
    edit: controls => new TreeEditing({
      directory: () => '/work', controls, disk: new Disk(() => undefined), clipboard: new FilesClipboard(), openFile: vi.fn(), onChanged: vi.fn(),
      t: key => key,
    }),
  })
  lifetime.controls = {
    isSearchOpen: false, isShowingHidden: true, toggleSearch: vi.fn(), showHidden: vi.fn(), refresh: vi.fn(), collapseAll: vi.fn(),
    endSearch: vi.fn(), showRules: vi.fn(), commandEntries: () => [], entryAfter: () => undefined, searchChanged: vi.fn(),
    select: vi.fn(), openDirectory: vi.fn(), expandAll, listedIn: () => undefined,
  } satisfies FileBrowserControls
  const trees = new FileTrees({
    canvas, trees: { get: () => lifetime }, kept, editor: () => undefined, icons: () => undefined, reveal: vi.fn(), say: vi.fn(),
    openSettings: () => undefined, programs: new OpenWith({ applications: vi.fn(), open: vi.fn() }), mayOpenMany: vi.fn(),
  })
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
