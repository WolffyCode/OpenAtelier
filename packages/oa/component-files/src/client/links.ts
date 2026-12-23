/**
 * Which file trees go with which tabs (目录树能力表 L1, L2): a tree goes with a file in its directory, unless the two were
 * opened from different tabs, as from two conversations. The canvas tells of a tab what opened it, and of nothing else
 * that ties tabs together.
 * @module
 */
import type { ComponentSummary } from '@openatelier/canvas/client/contract'

/**
 * Whether two tabs go together.
 * @param first - a tab.
 * @param second - another.
 * @returns false for tabs opened from two different ones.
 */
export function goTogether(first: ComponentSummary, second: ComponentSummary): boolean {
  if (first.openedFrom === undefined || second.openedFrom === undefined) return true
  return first.openedFrom === second.openedFrom || first.openedFrom === second.id || second.openedFrom === first.id
}
