/**
 * Browser contract of the shell: the slots it declares after it occupies `root`, and the island item order.
 * @module @openatelier/shell/client/contract
 */
import type {} from '@deepseek-ai/dsh-client-ui-slots/client'

/** The stage the shell declares; the canvas registers its single occupant. */
export const SHELL_STAGE_SLOT = 'oa.shell.stage'
/** Attribute on the island's root element, so an item can place what it opens against the island. */
export const ISLAND_ATTRIBUTE = 'data-oa-island'
/** The island's leading segment, right after the grip: the shown canvas. The shell draws a divider after it. */
export const ISLAND_CANVAS_SLOT = 'oa.shell.island.canvas'
/** The island item list slot after the divider, ordered by `order`. */
export const ISLAND_ITEM_SLOT = 'oa.shell.island.item'
/** The `order` of the island items after the divider: Sessions, new Session, search, settings. */
export const ISLAND_ORDER = { sessions: 20, newSession: 30, search: 40, settings: 90 } as const

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface SlotMap {
    /** The window content under the island. The canvas registers the single occupant; without one the window is empty. */
    'oa.shell.stage': { kind: 'single'; scope: 'root' }
    /** The canvas segment at the start of the island. The canvas registers the single occupant. */
    'oa.shell.island.canvas': { kind: 'single'; scope: 'root' }
    /**
     * One island item, ordered by `order` from `ISLAND_ORDER`. Each plugin registers its own items with an `id`;
     * without registrations the island is empty.
     */
    'oa.shell.island.item': { kind: 'list'; scope: 'root' }
  }
}
