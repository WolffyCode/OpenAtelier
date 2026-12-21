/**
 * The workspace navigator's input to the `sidebar.files.tree` Factory: a pane's
 * listed levels as the tree's levels and directory states.
 *
 * The store keys a level by absolute path and a child by `childPath`, which
 * joins the parent with `/` after dropping its trailing separators, so every
 * key below the root is already a tree key. Only the root differs: its tree
 * key drops its trailing separators too, so `/` becomes the empty key and a
 * Windows drive root `C:\` becomes `C:`, and a top-level child's key still
 * ends at its parent's last `/`.
 *
 * Unless the reader shows them, hidden entries are left out, and a directory
 * whose every entry is hidden says so. The same conversion draws a search's
 * results, whose directories hold only the matches.
 */
import type { RemoteFailure } from '@deepseek-ai/dsh-api-remotes/client'
import type { TreeDirectoryState, TreeEntry } from './FileTree.tsx'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from './locales.ts'
import { isHiddenEntry, isNeverListed } from './search-rules.ts'
import { childPath, type DirLevel, type FilesTreeState } from './store.ts'

/**
 * Say why a directory could not be listed, in terms of the directory.
 * @param t - namespace-bound translate.
 * @param failure - the settled Remote failure.
 * @returns the line to show under the directory.
 */
export function failureLine(t: TranslateNS<'sidebarFiles'>, failure: RemoteFailure): string {
  switch (failure.code) {
    case 'workspace-file/not-found': return t('error.notFound')
    case 'workspace-file/outside-workspace': return t('error.outsideWorkspace')
    case 'workspace-file/not-directory': return t('error.notDirectory')
    case 'workspace-file/no-permission': return t('error.noPermission')
    // Carrier and unclassified host failures reach the reader as themselves:
    // this tree knows nothing useful to add to a transport-level message.
    default: return t('error.unavailable', { message: failure.message })
  }
}

/**
 * The tree key of a workspace root.
 * @param root - the root's absolute path as the Host reports it.
 * @returns the path without trailing separators.
 */
export function treeRootOf(root: string): string {
  return root.replace(/[/\\]+$/, '')
}

/**
 * The store key of the directory a tree key's entry is listed in.
 * @param tree - the pane's tree.
 * @param path - an entry's tree key.
 * @returns the absolute path of its parent, the root spelled as the store keeps it.
 */
export function parentOf(tree: FilesTreeState, path: string): string {
  const parent = path.slice(0, path.lastIndexOf('/'))
  return parent === treeRootOf(tree.root) ? tree.root : parent
}

/** Every listed entry of one level as the tree draws it, made once per listing. */
const treeEntries = new WeakMap<DirLevel, readonly TreeEntry[]>()
/** The same without the hidden ones. */
const shownEntries = new WeakMap<DirLevel, readonly TreeEntry[]>()

function entriesOf(path: string, level: DirLevel): readonly TreeEntry[] {
  const known = treeEntries.get(level)
  if (known !== undefined) return known
  const entries = level.entries.filter(entry => !isNeverListed(entry.name))
    .map(({ name, type, ...facts }): TreeEntry => ({ path: childPath(path, name), name, meta: { kind: type, ...facts } }))
  treeEntries.set(level, entries)
  return entries
}

function shownIn(path: string, level: DirLevel, asked: ReadonlySet<string>): readonly TreeEntry[] {
  const known = shownEntries.get(level)
  if (known !== undefined && asked.size === 0) return known
  const all = entriesOf(path, level)
  const shown = all.filter(entry => !isHiddenEntry(entry) || asked.has(entry.path))
  if (asked.size === 0) shownEntries.set(level, shown)
  return shown
}

/**
 * Every listed level of a pane's tree, collapsed ones included, each entry named as its listing spells it. A level's
 * list stays the same while its listing does, so the tree works out again only what was listed anew.
 * @param tree - the pane's root and level states.
 * @param showHidden - whether hidden entries are drawn.
 * @param asked - the tree keys of the directory a link opened the page at and
 *   its ancestors, whose rows are drawn with it even while hidden entries stay
 *   hidden; `locateFile` supplies the keys, so they match the ones drawn here.
 * @returns each directory's entries, keyed as the tree draws them.
 */
export function workspaceLevels(
  tree: Pick<FilesTreeState, 'root' | 'levels'>, showHidden: boolean, asked: readonly string[] = [],
): ReadonlyMap<string, readonly TreeEntry[]> {
  const { root, levels } = tree
  // The reader asked for this folder by name, so the tree shows the way to it.
  const revealed = new Set(asked)
  const drawn = new Map<string, readonly TreeEntry[]>()
  for (const [path, state] of Object.entries(levels)) {
    if (state.kind !== 'ready') continue
    const { level } = state
    drawn.set(path === root ? treeRootOf(path) : path, showHidden ? entriesOf(path, level) : shownIn(path, level, revealed))
  }
  return drawn
}

const NOTHING_ASKED: ReadonlySet<string> = new Set()
/** The state last told of each listing, given again while it says the same, so that its rows are not drawn again. */
const toldStates = new WeakMap<DirLevel, TreeDirectoryState>()
const LOADING: TreeDirectoryState = { loading: true }

function sameState(level: DirLevel, state: TreeDirectoryState): TreeDirectoryState {
  const told = toldStates.get(level)
  const isSame = told?.failure === state.failure && told?.isPartial === state.isPartial && told?.omitted === state.omitted
  if (told !== undefined && isSame) return told
  toldStates.set(level, state)
  return state
}

/**
 * Each directory's listing state: loading until its first listing settles, then
 * its latest failure, whether the rest of its listing is still coming, and
 * whether it holds only hidden entries that are not drawn.
 * @param tree - the pane's root, level states, and expanded directories.
 * @param t - namespace-bound translate, for failure lines.
 * @param showHidden - whether hidden entries are drawn.
 * @returns the states keyed as the tree draws them.
 */
export function workspaceDirectories(
  tree: Pick<FilesTreeState, 'root' | 'levels' | 'expanded'>,
  t: TranslateNS<'sidebarFiles'>,
  showHidden: boolean,
): Record<string, TreeDirectoryState> {
  const { root, levels, expanded } = tree
  const directories: Record<string, TreeDirectoryState> = {}
  const keyOf = (path: string): string => path === root ? treeRootOf(path) : path
  for (const path of expanded) directories[keyOf(path)] = LOADING
  for (const [path, level] of Object.entries(levels)) {
    const key = keyOf(path)
    if (level.kind === 'loading') directories[key] = LOADING
    else if (level.kind === 'failed') directories[key] = { failure: failureLine(t, level.failure) }
    else {
      const state: { failure?: string; isPartial?: true; omitted?: 'hidden' } = {}
      if (level.failure !== undefined) state.failure = failureLine(t, level.failure)
      if (level.level.isPartial === true) state.isPartial = true
      const shown = showHidden ? entriesOf(path, level.level) : shownIn(path, level.level, NOTHING_ASKED)
      const isAllLeftOut = level.level.entries.length > 0 && shown.length === 0
      if (isAllLeftOut) state.omitted = 'hidden'
      directories[key] = sameState(level.level, state)
    }
  }
  return directories
}

/**
 * Each directory of a search's results, which holds only the matches below it,
 * so a matched directory without matched descendants draws no empty line.
 * @param tree - the results as a tree.
 * @returns the states keyed as the tree draws them.
 */
export function searchDirectories(tree: Pick<FilesTreeState, 'root' | 'levels'>): Record<string, TreeDirectoryState> {
  return Object.fromEntries(Object.keys(tree.levels)
    .map(path => [path === tree.root ? treeRootOf(path) : path, { omitted: 'unmatched' } as const]))
}
