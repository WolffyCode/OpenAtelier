/** The state of a file tree tab, checked before the canvas hands a record to the kind. */
import { isAbsoluteWorkspacePath } from '@deepseek-ai/dsh-util-workspace-path'
import type { WorkspaceDirectoryOrder } from '@deepseek-ai/dsh-api-workspace-files/types'
import { z } from 'zod'
import { DEFAULT_VIEW, EXPANDED_KEPT, type FilesTabState, type FilesView } from '../contract.ts'

const absolutePath = z.string().refine(isAbsoluteWorkspacePath)
const viewSchema: z.ZodType<Partial<FilesView>> = z.strictObject({
  sortBy: z.enum(['name', 'type', 'modified']).exactOptional(),
  isReversed: z.boolean().exactOptional(),
  foldersFirst: z.boolean().exactOptional(),
  letterCase: z.enum(['mixed', 'upper', 'lower']).exactOptional(),
  isCompact: z.boolean().exactOptional(),
})

/** A record with another key, or a path that is not absolute, is broken state; the canvas then says it cannot open it. */
export const filesStateSchema: z.ZodType<FilesTabState> = z.strictObject({
  directory: absolutePath.exactOptional(),
  view: viewSchema.exactOptional(),
  expanded: z.array(absolutePath).max(EXPANDED_KEPT).exactOptional(),
  scrollTop: z.number().nonnegative().exactOptional(),
})

/**
 * How a tab shows its folders.
 * @param state - the tab's state.
 * @returns the defaults with the tab's own choices over them.
 */
export function viewOf(state: FilesTabState): FilesView {
  return { ...DEFAULT_VIEW, ...state.view }
}

/**
 * The order a tab lists its folders in.
 * @param view - how it shows them.
 * @returns the order, as the listing takes it.
 */
export function orderOf({ sortBy, isReversed, foldersFirst, letterCase }: Omit<FilesView, 'isCompact'>): WorkspaceDirectoryOrder {
  return { by: sortBy, isReversed, directoriesFirst: foldersFirst, letterCase }
}

/**
 * Change how a tab shows its folders.
 * @param state - the tab's state.
 * @param change - the choices made now.
 * @returns the state after it, which holds only what differs from the defaults.
 */
export function withView(state: FilesTabState, change: Partial<FilesView>): FilesTabState {
  const view = { ...viewOf(state), ...change }
  const changed = Object.entries(view).filter(([key, value]) => value !== DEFAULT_VIEW[key as keyof FilesView])
  const own = Object.fromEntries(changed) as Partial<FilesView>
  const { view: _before, ...rest } = state
  return Object.keys(own).length === 0 ? rest : { ...rest, view: own }
}

/**
 * Keep where a tab's tree is.
 * @param state - the tab's state.
 * @param place - the open folders and how far it is scrolled.
 * @returns the state after it.
 */
export function withPlace(
  state: FilesTabState, place: { readonly expanded: readonly string[]; readonly scrollTop: number },
): FilesTabState {
  const { expanded: _expanded, scrollTop: _scrollTop, ...rest } = state
  const expanded = place.expanded.slice(0, EXPANDED_KEPT)
  const scrollTop = Math.round(place.scrollTop)
  return { ...rest, ...expanded.length === 0 ? {} : { expanded }, ...scrollTop === 0 ? {} : { scrollTop } }
}
