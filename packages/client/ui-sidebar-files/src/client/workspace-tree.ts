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
 * whose every entry is hidden says so. A search's results leave out the same.
 */
import type { RemoteFailure } from '@deepseek-ai/dsh-api-remotes/client'
import type { TreeDirectoryState, TreeEntry } from './FileTree.tsx'
import type { FoundShape } from './search-tree.ts'
import type { TreeLevel, TreeVersions } from './tree-rows.ts'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from './locales.ts'
import { isHiddenEntry } from './search-rules.ts'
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

/** What of a tree's entries is drawn. */
export interface ShownEntries {
  /** Whether hidden entries are. */
  readonly showHidden: boolean
  /**
   * Whether an entry is left out even then, by its name and its key. Keep it the same between draws.
   */
  readonly isLeftOut?: ((name: string, path: string) => boolean) | undefined
}

/**
 * Whether an entry is drawn.
 * @param shown - what of the tree is.
 * @param name - the entry's name.
 * @param path - its key.
 * @returns `false` for one that is left out, or hidden while hidden entries are not drawn.
 */
export function isShownEntry(shown: ShownEntries, name: string, path: string): boolean {
  return shown.isLeftOut?.(name, path) !== true && (shown.showHidden || !isHiddenEntry({ name }))
}

/** One listing's entries as the tree draws them, for one choice of what is shown. */
interface DrawnLevel extends ShownEntries {
  readonly level: TreeLevel
}

/** What each listing was last drawn as, given again while the choice is the same. */
const drawnLevels = new WeakMap<DirLevel, DrawnLevel>()

function levelShown(path: string, level: DirLevel, shown: ShownEntries, asked: ReadonlySet<string>): TreeLevel {
  const { showHidden, isLeftOut } = shown
  const known = drawnLevels.get(level)
  const isKnown = known !== undefined && known.showHidden === showHidden && known.isLeftOut === isLeftOut
  if (isKnown && asked.size === 0) return known.level
  const entries: TreeEntry[] = []
  for (const { name, type, ...facts } of level.entries) {
    const entry: TreeEntry = { path: childPath(path, name), name, meta: { kind: type, ...facts } }
    const isAsked = asked.has(entry.path) && isLeftOut?.(name, entry.path) !== true
    if (isAsked || isShownEntry(shown, name, entry.path)) entries.push(entry)
  }
  const drawn: TreeLevel = { entries, order: level.order }
  if (asked.size === 0) drawnLevels.set(level, { showHidden, isLeftOut, level: drawn })
  return drawn
}

/**
 * Every listed level of a pane's tree, collapsed ones included, each entry named as its listing spells it. A level
 * stays the same while its listing does, so the tree works out again only what was listed anew.
 * @param tree - the pane's root and level states.
 * @param shown - which entries are drawn.
 * @param asked - the tree keys of the directory a link opened the page at and
 *   its ancestors, whose rows are drawn with it even while hidden entries stay
 *   hidden; `locateFile` supplies the keys, so they match the ones drawn here.
 * @returns each directory's entries, keyed as the tree draws them.
 */
export function workspaceLevels(
  tree: Pick<FilesTreeState, 'root' | 'levels'>, shown: ShownEntries, asked: readonly string[] = [],
): ReadonlyMap<string, TreeLevel> {
  const { root, levels } = tree
  // The reader asked for this folder by name, so the tree shows the way to it.
  const revealed = new Set(asked)
  const drawn = new Map<string, TreeLevel>()
  for (const [path, state] of Object.entries(levels)) {
    if (state.kind !== 'ready') continue
    drawn.set(path === root ? treeRootOf(path) : path, levelShown(path, state.level, shown, revealed))
  }
  return drawn
}

const NOTHING_ASKED: ReadonlySet<string> = new Set()
/** The state last told of each listing, given again while it says the same, so that its rows are not drawn again. */
const toldStates = new WeakMap<DirLevel, TreeDirectoryState>()
const LOADING_SOON: TreeDirectoryState = { loading: 'soon' }
const LOADING_SLOWLY: TreeDirectoryState = { loading: 'slow' }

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
 * @param shown - which entries are drawn.
 * @returns the states keyed as the tree draws them.
 */
export function workspaceDirectories(
  tree: Pick<FilesTreeState, 'root' | 'levels' | 'expanded'>,
  t: TranslateNS<'sidebarFiles'>,
  shown: ShownEntries,
): Record<string, TreeDirectoryState> {
  const { root, levels, expanded } = tree
  const directories: Record<string, TreeDirectoryState> = {}
  const keyOf = (path: string): string => path === root ? treeRootOf(path) : path
  for (const path of expanded) directories[keyOf(path)] = LOADING_SOON
  for (const [path, level] of Object.entries(levels)) {
    const key = keyOf(path)
    if (level.kind === 'loading') directories[key] = level.isSlow === true ? LOADING_SLOWLY : LOADING_SOON
    else if (level.kind === 'failed') directories[key] = { failure: failureLine(t, level.failure) }
    else {
      const state: { failure?: string; isPartial?: true; omitted?: 'hidden' } = {}
      if (level.failure !== undefined) state.failure = failureLine(t, level.failure)
      if (level.level.isPartial === true) state.isPartial = true
      const isAllLeftOut = level.level.entries.length > 0 && levelShown(path, level.level, shown, NOTHING_ASKED).entries.length === 0
      if (isAllLeftOut) state.omitted = 'hidden'
      directories[key] = sameState(level.level, state)
    }
  }
  return directories
}

/** A tree's levels with numbers that tell what of them is as before. */
export interface FoundLevels {
  readonly levels: ReadonlyMap<string, TreeLevel>
  readonly versions: TreeVersions
}

/**
 * What a search found as the tree draws it, without what the tree leaves out. It keeps what it made between calls, so
 * that results which come by the thousand are gone through once.
 */
export class FoundLevelBuilder {
  private last: { readonly shape: FoundShape; readonly shown: ShownEntries; readonly made: FoundLevels } | undefined

  /**
   * Leave out of the results what the tree leaves out.
   * @param shape - what was found.
   * @param shown - which entries are drawn.
   * @returns the levels, the same while neither changes.
   */
  levels(shape: FoundShape, shown: ShownEntries): FoundLevels {
    const { last } = this
    const isSameShown = last?.shown.showHidden === shown.showHidden && last.shown.isLeftOut === shown.isLeftOut
    if (last !== undefined && isSameShown && last.shape === shape) return last.made
    const follows = last !== undefined && isSameShown && last.shape.tree === shape.tree && last.shape.serial + 1 === shape.serial
    const levels = new Map(follows ? last.made.levels : [])
    for (const path of follows ? shape.changed : shape.levels.keys()) {
      const level = shape.levels.get(path)
      if (level === undefined) {
        levels.delete(path)
        continue
      }
      const entries = level.entries.filter(entry => isShownEntry(shown, entry.name, entry.path))
      levels.set(path, entries.length === level.entries.length ? level : { ...level, entries })
    }
    const made = { levels, versions: { basis: follows ? last.made.versions.basis : {}, of: shape.versions } }
    this.last = { shape, shown, made }
    return made
  }
}
