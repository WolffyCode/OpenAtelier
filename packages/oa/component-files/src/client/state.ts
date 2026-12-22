/** The state of a file tree tab, checked before the canvas hands a record to the kind. */
import { isAbsoluteWorkspacePath } from '@deepseek-ai/dsh-util-workspace-path'
import type { FileBrowserPlace } from '@deepseek-ai/dsh-client-ui-sidebar-files/client'
import type { WorkspaceDirectoryOrder } from '@deepseek-ai/dsh-api-workspace-files/types'
import { z } from 'zod'
import { DEFAULT_VIEW, EXPANDED_KEPT, type FilesTabState, type FilesView } from '../contract.ts'

const absolutePath = z.string().refine(isAbsoluteWorkspacePath)
/** The choices of a view, each of which may be left out. */
export const viewSchema: z.ZodType<Partial<FilesView>> = z.strictObject({
  sortBy: z.enum(['name', 'type', 'modified']).exactOptional(),
  isReversed: z.boolean().exactOptional(),
  foldersFirst: z.boolean().exactOptional(),
  letterCase: z.enum(['mixed', 'upper', 'lower']).exactOptional(),
  isCompact: z.boolean().exactOptional(),
  isNested: z.boolean().exactOptional(),
  isGitShown: z.boolean().exactOptional(),
  isIgnoredShown: z.boolean().exactOptional(),
  findsBy: z.enum(['filter', 'mark']).exactOptional(),
  isFindExact: z.boolean().exactOptional(),
})

/** A record with another key, or a path that is not absolute, is broken state; the canvas then says it cannot open it. */
export const filesStateSchema: z.ZodType<FilesTabState> = z.strictObject({
  directory: absolutePath.exactOptional(),
  view: viewSchema.exactOptional(),
  expanded: z.array(absolutePath).max(EXPANDED_KEPT).exactOptional(),
  isRootClosed: z.literal(true).exactOptional(),
  scrollTop: z.number().nonnegative().exactOptional(),
})

/**
 * How a tab shows its folders.
 * @param state - the tab's state.
 * @param chosen - what the user chose for every tab.
 * @returns the defaults with those choices over them, and the tab's own over both.
 */
export function viewOf(state: FilesTabState, chosen: Partial<FilesView>): FilesView {
  return { ...DEFAULT_VIEW, ...chosen, ...state.view }
}

/**
 * The choices that differ from what is there without them.
 * @param view - every choice.
 * @param base - what is there without them.
 * @returns the others left out.
 */
export function changedView(view: FilesView, base: FilesView): Partial<FilesView> {
  return Object.fromEntries(Object.entries(view).filter(([key, value]) => value !== base[key as keyof FilesView]))
}

/**
 * The order a tab lists its folders in.
 * @param view - how it shows them.
 * @returns the order, as the listing takes it.
 */
export function orderOf({ sortBy, isReversed, foldersFirst, letterCase }: Pick<FilesView, 'sortBy' | 'isReversed' | 'foldersFirst' | 'letterCase'>): WorkspaceDirectoryOrder {
  return { by: sortBy, isReversed, directoriesFirst: foldersFirst, letterCase }
}

/**
 * Change how a tab shows its folders.
 * @param state - the tab's state.
 * @param change - the choices made now.
 * @param chosen - what the user chose for every tab.
 * @returns the state after it, which holds only what differs from that.
 */
export function withView(state: FilesTabState, change: Partial<FilesView>, chosen: Partial<FilesView>): FilesTabState {
  const own = changedView({ ...viewOf(state, chosen), ...change }, viewOf({}, chosen))
  const { view: _before, ...rest } = state
  return Object.keys(own).length === 0 ? rest : { ...rest, view: own }
}

/**
 * Keep where a tab's tree is.
 * @param state - the tab's state.
 * @param place - the open folders, whether the directory itself is closed, and how far it is scrolled.
 * @returns the state after it.
 */
export function withPlace(
  state: FilesTabState, place: FileBrowserPlace,
): FilesTabState {
  const { expanded: _expanded, isRootClosed: _isRootClosed, scrollTop: _scrollTop, ...rest } = state
  const expanded = place.expanded.slice(0, EXPANDED_KEPT)
  const scrollTop = Math.round(place.scrollTop)
  const isRootClosed = place.isRootClosed === true ? { isRootClosed: true as const } : {}
  return { ...rest, ...expanded.length === 0 ? {} : { expanded }, ...isRootClosed, ...scrollTop === 0 ? {} : { scrollTop } }
}
