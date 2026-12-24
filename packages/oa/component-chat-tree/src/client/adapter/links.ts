/** Where the conversations of one tree tab open on the canvas: read for its words, lit while the pointer is on one. */
import type { Context } from '@deepseek-ai/cordis'
import type { CardChoice, CardId, ComponentId, LinkDestination, LinkPointing } from '@openatelier/canvas/client/contract'
import type { OpenTarget } from '@openatelier/chat-tree-model'
import { CHAT_SCENES } from '@openatelier/component-chat/contract'
import { conversationRequest } from './index.ts'

/** An open the user has not made yet. */
export interface PendingOpen {
  /** The conversation; undefined for one still to be made. */
  readonly target?: OpenTarget
  /** The card named, or a new one; undefined leaves it to the tab's rule. */
  readonly into?: CardId | 'new-card'
}

/** What a tree tab asks the canvas about its links. */
export interface TreeLinks {
  /**
   * Light where an open goes, until it is taken back.
   * @param open - the open; undefined lights nothing.
   */
  point(open: PendingOpen | undefined): void
  /**
   * Where an open goes now.
   * @param open - the open.
   * @returns the destination; undefined while the tab is not on the canvas shown.
   */
  destinationOf(open: PendingOpen): LinkDestination | undefined
  /** The conversation cards of the canvas shown, the last one used first. */
  cards(): readonly CardChoice[]
}

/**
 * @param ctx - client scope with the canvas.
 * @param from - the tree tab.
 * @returns its questions to the canvas.
 */
export function treeLinks(ctx: Pick<Context, 'canvas'>, from: ComponentId): TreeLinks {
  const pointingOf = ({ target, into }: PendingOpen): LinkPointing => ({
    from, scene: CHAT_SCENES.conversation,
    open: { ...target ? { request: conversationRequest(target) } : {}, ...into === undefined ? {} : { into } },
  })
  return {
    point: (open) => { ctx.canvas.pointLink(open && pointingOf(open)) },
    destinationOf: open => ctx.canvas.linkDestination(pointingOf(open)),
    cards: () => ctx.canvas.cardChoices(CHAT_SCENES.conversation),
  }
}
