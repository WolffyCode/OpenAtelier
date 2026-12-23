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
  newConversation: 'lucide/pencil',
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

/** The CLIs with a mark of their own, by the CLI id the model gives; any other draws the generic agent (3.2). */
const CLI_MARKS: ReadonlyMap<string, IconName> = new Map([
  ['claude', 'cli/claude'],
  ['codex', 'cli/codex'],
  ['deepseek', 'cli/deepseek'],
])
const UNKNOWN_CLI: IconName = 'lucide/bot'

/**
 * One of the tree's drawings.
 * @param props.role - what it is for.
 * @param props.size - its square size in px.
 * @returns the drawing.
 */
export function TreeIcon({ role, size }: { readonly role: TreeIconRole; readonly size: number }) {
  return <Icon name={DRAWINGS[role]} size={size} />
}

/**
 * A conversation's CLI at the start of its row: its own mark, or a bot for one without.
 * @param props.cliId - the CLI the conversation runs on; undefined while the model does not know it.
 * @param props.size - its square size in px.
 * @returns the drawing.
 */
export function CliIcon({ cliId, size }: { readonly cliId: string | undefined; readonly size: number }) {
  const mark = cliId === undefined ? UNKNOWN_CLI : CLI_MARKS.get(cliId) ?? UNKNOWN_CLI
  return <Icon name={mark} size={size} />
}
