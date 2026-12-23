/** The workspace navigator's listed levels as the file tree's entries and directory states. */
import { describe, expect, it, vi } from 'vitest'
import { DEFAULT_DIRECTORY_ORDER } from '@deepseek-ai/dsh-api-workspace-files/order'
import { makeTranslate, RemoteError } from '@deepseek-ai/dsh-client-test-runtime'
import { zh } from '../src/client/locales.ts'
import type { FilesTreeState } from '../src/client/store.ts'
import { locateFile } from '../src/client/store.ts'
import { FoundLevelBuilder, parentOf, treeRootOf, workspaceDirectories, workspaceLevels, type FoundLevels } from '../src/client/workspace-tree.ts'
import { FoundTree } from '../src/client/search-tree.ts'

const t = makeTranslate(zh)

/** A tree at `root` with `src` listed below it. */
function listed(root: string): FilesTreeState {
  const top = treeRootOf(root)
  return {
    root, autoRefresh: true, expanded: [root, `${top}/src`],
    levels: {
      [root]: { kind: 'ready', level: { entries: [{ name: 'src', type: 'directory' }, { name: 'pipe', type: 'other' }] } },
      [`${top}/src`]: { kind: 'ready', level: { entries: [{ name: 'a.ts', type: 'file' }] } },
    },
  }
}

describe('workspace tree keys', () => {
  it.each([
    ['/work/app', '/work/app'],
    ['/work/app/', '/work/app'],
    ['/', ''],
    ['C:\\', 'C:'],
    ['C:\\repo', 'C:\\repo'],
    ['\\\\server\\share\\', '\\\\server\\share'],
  ])('keys root %j as %j, its entries one slash below it, and their parents back to the root as stored', (root, key) => {
    const tree = listed(root)
    expect(workspaceEntries(tree, false)).toEqual([
      { path: `${key}/src`, name: 'src', meta: { kind: 'directory' } },
      { path: `${key}/pipe`, name: 'pipe', meta: { kind: 'other' } },
      { path: `${key}/src/a.ts`, name: 'a.ts', meta: { kind: 'file' } },
    ])
    expect(parentOf(tree, `${key}/src`)).toBe(root)
    expect(parentOf(tree, `${key}/src/lib`)).toBe(`${key}/src`)
    expect(Object.keys(workspaceDirectories(tree, t, { showHidden: false }))).toEqual([key, `${key}/src`])
  })
})

/** Every entry the tree can reach from its root, level by level. */
function workspaceEntries(tree: Parameters<typeof workspaceLevels>[0], showHidden: boolean, asked?: readonly string[]) {
  const levels = workspaceLevels(tree, { showHidden }, asked)
  const reached = [...levels.get(treeRootOf(tree.root))?.entries ?? []]
  for (const entry of reached) reached.push(...levels.get(entry.path)?.entries ?? [])
  return reached
}

describe('workspaceDirectories', () => {
  it('reports a directory loading until its first listing, then its failure and that the rest is coming', () => {
    const failure = new RemoteError('workspace-file/not-found', 'gone', { path: '/r' })
    const states = workspaceDirectories({
      root: '/r',
      expanded: ['/r', '/r/a', '/r/b', '/r/c', '/r/d'],
      levels: {
        '/r': { kind: 'ready', level: { entries: [], isPartial: true }, failure, refreshing: true },
        '/r/b': { kind: 'loading' },
        '/r/c': { kind: 'failed', failure },
        '/r/d': { kind: 'ready', level: { entries: [] } },
      },
    }, t, { showHidden: false })
    expect(states).toEqual({
      '/r': { failure: zh['error.notFound'], isPartial: true },
      '/r/a': { loading: 'soon' },
      '/r/b': { loading: 'soon' },
      '/r/c': { failure: zh['error.notFound'] },
      '/r/d': {},
    })
  })
})

describe('hidden entries', () => {
  const tree: FilesTreeState = {
    root: '/r', autoRefresh: true, expanded: ['/r', '/r/.agents'],
    levels: {
      '/r': { kind: 'ready', level: { entries: [{ name: '.agents', type: 'directory' }, { name: 'a.ts', type: 'file' }] } },
      '/r/.agents': { kind: 'ready', level: { entries: [{ name: '.keep', type: 'file' }] } },
    },
  }

  it('leaves them out, and says a directory of only hidden entries holds some, until they are shown', () => {
    expect(workspaceEntries(tree, false).map(entry => entry.path)).toEqual(['/r/a.ts'])
    expect(workspaceDirectories(tree, t, { showHidden: false })).toEqual({ '/r': {}, '/r/.agents': { omitted: 'hidden' } })
    expect(workspaceEntries(tree, true).map(entry => entry.path)).toEqual(['/r/.agents', '/r/a.ts', '/r/.agents/.keep'])
    expect(workspaceDirectories(tree, t, { showHidden: true })).toEqual({ '/r': {}, '/r/.agents': {} })
  })

  it('draws the folder a link opened through its hidden ancestors, and nothing else hidden', () => {
    const levels: FilesTreeState['levels'] = {
      '/r': {
        kind: 'ready',
        level: {
          entries: [{ name: '.config', type: 'directory' }, { name: '.config2', type: 'directory' }, { name: '.env', type: 'file' }, { name: 'a.ts', type: 'file' }],
        },
      },
      '/r/.config': { kind: 'ready', level: { entries: [{ name: '.nested', type: 'directory' }, { name: 'config.json', type: 'file' }] } },
      '/r/.config/.nested': { kind: 'ready', level: { entries: [{ name: 'deep.json', type: 'file' }] } },
      '/r/.config2': { kind: 'ready', level: { entries: [{ name: 'other.json', type: 'file' }] } },
    }
    // The link named the folder, so the way to it and what it holds are drawn; the
    // hidden siblings beside it stay out.
    expect(workspaceEntries({ root: '/r', levels }, false, ['/r/.config', '/r/.config/.nested']).map(entry => entry.path)).toEqual([
      '/r/.config', '/r/a.ts',
      '/r/.config/.nested', '/r/.config/config.json', '/r/.config/.nested/deep.json',
    ])
    // A way that stops higher leaves the deeper hidden levels out with their folder.
    expect(workspaceEntries({ root: '/r', levels }, false, ['/r/.config']).map(entry => entry.path)).toEqual([
      '/r/.config', '/r/a.ts', '/r/.config/config.json',
    ])
    // No folder named: hidden entries stay out, as before.
    expect(workspaceEntries({ root: '/r', levels }, false).map(entry => entry.path)).toEqual(['/r/a.ts'])
    // Showing hidden entries draws them all, whether or not a folder was named.
    expect(workspaceEntries({ root: '/r', levels }, true, ['/r/.config'])).toEqual(workspaceEntries({ root: '/r', levels }, true))
  })

  it('draws a hidden folder a link opened under a Windows root, whose keys keep its spelling', () => {
    const root = 'C:\\repo'
    const tree: FilesTreeState = {
      root, autoRefresh: true, expanded: [root, `${root}/.agents`],
      levels: {
        [root]: { kind: 'ready', level: { entries: [{ name: '.agents', type: 'directory' }, { name: '.env', type: 'file' }, { name: 'src', type: 'directory' }] } },
        [`${root}/.agents`]: { kind: 'ready', level: { entries: [{ name: 'skill.md', type: 'file' }] } },
        [`${root}/src`]: { kind: 'ready', level: { entries: [] } },
      },
    }
    // The walk names the way in the tree's own keys, which keep the root's backslashes.
    const location = locateFile(tree, '.agents', 'any')
    expect(location.current).toBe(`${root}/.agents`)
    expect(workspaceEntries(tree, false, location.ancestors.map(ancestor => ancestor.path)).map(entry => entry.path)).toEqual([
      `${root}/.agents`, `${root}/src`, `${root}/.agents/skill.md`,
    ])
    expect(workspaceEntries(tree, false)).toEqual([{ path: `${root}/src`, name: 'src', meta: { kind: 'directory' } }])
  })

  it('leaves out the kept levels below a hidden directory once hidden entries are no longer shown', () => {
    const levels: FilesTreeState['levels'] = {
      '/r': { kind: 'ready', level: { entries: [{ name: '.config', type: 'directory' }, { name: 'src', type: 'directory' }] } },
      '/r/.config': { kind: 'ready', level: { entries: [{ name: 'app', type: 'directory' }, { name: 'config.json', type: 'file' }] } },
      '/r/.config/app': { kind: 'ready', level: { entries: [{ name: 'a.json', type: 'file' }] } },
      '/r/src': { kind: 'ready', level: { entries: [{ name: 'b.ts', type: 'file' }] } },
    }
    expect(workspaceEntries({ root: '/r', levels }, false).map(entry => entry.path)).toEqual(['/r/src', '/r/src/b.ts'])
    expect(workspaceEntries({ root: '/r', levels }, true).map(entry => entry.path)).toContain('/r/.config/app/a.json')
  })

  it('leaves out the names it is told to even with hidden entries shown, and keeps a level while its listing is the same', () => {
    const entries = [{ name: '.git', type: 'directory' as const }, { name: '.env', type: 'file' as const }]
    const level = { entries, order: DEFAULT_DIRECTORY_ORDER }
    const listed = (refreshing?: true) => ({ root: '/r', levels: { '/r': { kind: 'ready' as const, level, ...refreshing === undefined ? {} : { refreshing } } } })
    // The files page names none, so the reader who shows hidden entries finds .git there.
    expect(workspaceLevels(listed(), { showHidden: true }).get('/r')?.entries.map(entry => entry.name)).toEqual(['.git', '.env'])
    const isLeftOut = (name: string, path: string): boolean => name === '.git' && path === '/r/.git'
    const first = workspaceLevels(listed(), { showHidden: true, isLeftOut }).get('/r')
    expect(first?.entries.map(entry => entry.name)).toEqual(['.env'])
    expect(first?.order).toBe(DEFAULT_DIRECTORY_ORDER)
    expect(workspaceLevels(listed(true), { showHidden: true, isLeftOut }).get('/r')).toBe(first)
  })

  it('leaves the same out of what a search found, going only through what came since', () => {
    const found = new FoundTree('/r', DEFAULT_DIRECTORY_ORDER)
    const isLeftOut = vi.fn((name: string) => name === 'gone.ts')
    const builder = new FoundLevelBuilder()
    const namesIn = ({ levels }: FoundLevels, path: string) => levels.get(path)?.entries.map(entry => entry.name)
    found.add([{ path: 'a/1.ts', type: 'file' }, { path: 'a/gone.ts', type: 'file' }, { path: 'b/1.ts', type: 'file' }])
    const first = builder.levels(found.shape(), { showHidden: true, isLeftOut })
    expect([namesIn(first, '/r'), namesIn(first, '/r/a')]).toEqual([['a', 'b'], ['1.ts']])
    isLeftOut.mockClear()
    found.add([{ path: 'b/2.ts', type: 'file' }])
    const shape = found.shape()
    const second = builder.levels(shape, { showHidden: true, isLeftOut })
    expect(isLeftOut.mock.calls.map(([name]) => name)).toEqual(['1.ts', '2.ts'])
    expect([namesIn(second, '/r/a'), namesIn(second, '/r/b')]).toEqual([['1.ts'], ['1.ts', '2.ts']])
    expect(second.versions.basis).toBe(first.versions.basis)
    // Another choice of what is shown makes all of it anew.
    const all = builder.levels(shape, { showHidden: true })
    expect(namesIn(all, '/r/a')).toEqual(['1.ts', 'gone.ts'])
    expect(all.versions.basis).not.toBe(second.versions.basis)
  })
})
