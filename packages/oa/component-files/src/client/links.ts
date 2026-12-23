/**
 * Which file trees go with which tabs (目录树能力表 L1, L2): a tree goes with a file in its directory, unless the two were
 * opened from different tabs, as from two conversations. The canvas tells of a tab what opened it, and of nothing else
 * that ties tabs together.
 * @module
 */
import { relativeDirectoryUnder } from '@deepseek-ai/dsh-util-workspace-path'
import type { CanvasService, ComponentId, ComponentSummary } from '@openatelier/canvas/client/contract'
import { FILES_KIND } from '../contract.ts'
import { filesStateSchema } from './state.ts'

/** What the ties are read from. */
export type CanvasOfLinks = Pick<CanvasService, 'cards' | 'components'>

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

/**
 * The tree that shows where an entry is.
 * @param canvas - the canvas shown.
 * @param path - the entry's absolute path.
 * @param from - the tab it is asked for from.
 * @returns the tree: of those that go with the tab if there are any, the one of the nearest directory, else the one drawn on top.
 */
export function treeOf(canvas: CanvasOfLinks, path: string, from: ComponentId | undefined): ComponentSummary | undefined {
  const tabs = canvas.components.getSnapshot()
  const asking = tabs.find(tab => tab.id === from)
  const heightOf = new Map(canvas.cards.getSnapshot().map(card => [card.id, card.z]))
  const trees = tabs.flatMap((tab) => {
    if (tab.kind !== FILES_KIND || tab.status !== 'open') return []
    const state = filesStateSchema.safeParse(tab.state)
    const directory = state.success ? state.data.directory : undefined
    if (directory === undefined || relativeDirectoryUnder(directory, path) === undefined) return []
    const isTied = asking === undefined || goTogether(tab, asking)
    return [{ tab, isTied, depth: directory.length, height: heightOf.get(tab.cardId) ?? 0 }]
  })
  const [best] = trees.sort((left, right) => (
    Number(right.isTied) - Number(left.isTied) || right.depth - left.depth || right.height - left.height
  ))
  return best?.tab
}
