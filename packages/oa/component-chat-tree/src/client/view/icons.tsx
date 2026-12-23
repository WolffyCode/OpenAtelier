/**
 * The tree's drawings, by what they mean. v1 drew them with lucide; the shared v1 icon set
 * lives in `@openatelier/ui-brand`, and this table is the one place the tree names its entries.
 * @module
 */
import { Icon, type IconName } from '@openatelier/ui-brand/client/icons'

/** What a drawing is for in the tree. */
export type TreeIconRole =
  | 'back' | 'clear' | 'restore'
  | 'newConversation' | 'archived' | 'display' | 'search' | 'folder' | 'folderOpen' | 'chevron'
  | 'more' | 'archive' | 'unpin' | 'add' | 'missing'

/** v1's lucide drawing for each role (v1's tree-row.tsx, tree-view.tsx). */
const DRAWINGS: Readonly<Record<TreeIconRole, IconName>> = {
  back: 'lucide/chevron-left',
  clear: 'lucide/x',
  restore: 'lucide/archive-restore',
  newConversation: 'lucide/square-pen',
  archived: 'lucide/archive',
  display: 'lucide/settings-2',
  search: 'lucide/search',
  folder: 'lucide/folder',
  folderOpen: 'lucide/folder-open',
  chevron: 'lucide/chevron-down',
  more: 'lucide/ellipsis',
  archive: 'lucide/archive',
  unpin: 'lucide/pin-off',
  add: 'lucide/plus',
  missing: 'lucide/triangle-alert',
}

/**
 * One of the tree's drawings.
 * @param props.role - what it is for.
 * @param props.size - its square size in px.
 * @returns the drawing.
 */
export function TreeIcon({ role, size }: { readonly role: TreeIconRole; readonly size: number }) {
  return <Icon name={DRAWINGS[role]} size={size} />
}
