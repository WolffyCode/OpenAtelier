/**
 * The canvases as the notices see them (S11 2.4, 2.10): where a Session is open, which cards are being looked at, and
 * going to a card when the user opens a notice. Only through `ctx.canvas` and `ctx.canvases`.
 * @module
 */
import type {} from '@openatelier/component-chat/client/service'
import { CHAT_SCENES, type ConversationTargetMap } from '@openatelier/component-chat/contract'
import type { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ContentPlace, SceneRequest } from '@openatelier/canvas/client/contract'
import type { CanvasId, CardId, ComponentId } from '@openatelier/canvas/types'
import { projectColorVar } from '@openatelier/ui-brand/client/palette'
import type { NoticeCanvas } from '../contract.ts'

/** How long going to a card on another canvas waits for that canvas to come up. */
const CANVAS_SWITCH_WAIT_MS = 5000

type SessionId = ConversationTargetMap['session']['session']

/** What the notice model reads of the canvases and asks of them. */
export interface NoticePlaces {
  /** Everything below changes only when one of these does. */
  readonly changes: readonly HostObservable<unknown>[]
  /** @returns every open tab showing the Session, on every canvas. */
  sessionPlaces(sessionId: string): readonly ContentPlace[]
  /** Keep the places of these Sessions worked out, and let the others go. */
  retainSessions(sessionIds: ReadonlySet<string>): void
  /** @returns the cards being looked at (「正在看」) on the canvas shown. */
  seenCards(): ReadonlySet<CardId>
  currentCanvas(): CanvasId
  /** @returns the canvas as the notice center names it; undefined for one not in the list. */
  canvasOf(canvasId: CanvasId): NoticeCanvas | undefined
  /** @returns the localized name of a tab's kind (「对话」); undefined for a tab not on the canvas shown. */
  kindNameOf(componentId: ComponentId): string | undefined
  /** Go to a tab, switching canvas first when it is on another one; the camera flies as for any jump the user asked for. */
  go(place: ContentPlace): Promise<void>
  /** Go to a card, or one of its tabs, on the canvas given (the one shown when not given). */
  goToCard(cardId: CardId, tabId: ComponentId | undefined, canvasId: CanvasId | undefined): Promise<void>
  /** Open the Session in a new card beside the focused one on the canvas shown, as ⇧⌘F does for one open nowhere. */
  openSession(sessionId: string): Promise<void>
}

/**
 * @param sessionId - a Session.
 * @returns the request that opens it, as a conversation list opens it.
 */
function sessionScene(sessionId: string): SceneRequest {
  const session = brandString<SessionId>(sessionId)
  return { scene: CHAT_SCENES.conversation, target: { target: { type: 'session', session } } }
}

/**
 * Wait until a condition holds over an observable.
 * @param source - what the condition reads.
 * @param holds - the condition.
 * @param what - named in the error when it never holds.
 */
function until(source: HostObservable<unknown>, holds: () => boolean, what: string): Promise<void> {
  if (holds()) return Promise.resolve()
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      release()
      // The one caller, opening a notice, logs it; the user is left on the canvas switched to.
      reject(/* plain-error: A canvas that never shows the card is a defect the console names. */ new Error(
        `notices: ${what} did not come up in ${String(CANVAS_SWITCH_WAIT_MS)} ms`,
      ))
    }, CANVAS_SWITCH_WAIT_MS)
    const release = source.subscribe(() => {
      if (!holds()) return
      clearTimeout(timer)
      release()
      resolve()
    })
  })
}

/**
 * @param ctx - the plugin context, with `canvas` and `canvases` injected.
 * @returns the canvases as the notice model reads them.
 */
export function canvasPlaces(ctx: Context): NoticePlaces {
  const canvas = ctx.canvas
  // One source per Session the notices name, held while they name it: reading it is a lookup, and the canvas works it
  // out again only when the places change, not on every refresh of every notice (审查 4.2).
  const sessionSources = new Map<string, { readonly places: HostObservable<readonly ContentPlace[]>; readonly release: () => void }>()
  const switchTo = async (canvasId: CanvasId | undefined, isThere: () => boolean, what: string) => {
    if (canvasId === undefined || canvas.currentCanvas.getSnapshot() === canvasId) return
    ctx.canvases.switchTo(canvasId)
    await until(canvas.components, () => canvas.currentCanvas.getSnapshot() === canvasId && isThere(), what)
  }
  return {
    changes: [canvas.components, canvas.view.seen, canvas.currentCanvas, ctx.canvases.list],
    sessionPlaces: (sessionId) => {
      const held = sessionSources.get(sessionId)
      if (held !== undefined) return held.places.getSnapshot()
      const places = canvas.placesOf(sessionScene(sessionId))
      // Held by a listener: the notices refresh on the canvases' changes, so it has nothing to do itself.
      sessionSources.set(sessionId, { places, release: places.subscribe(() => {}) })
      return places.getSnapshot()
    },
    retainSessions: (sessionIds) => {
      for (const [sessionId, held] of sessionSources) {
        if (sessionIds.has(sessionId)) continue
        held.release()
        sessionSources.delete(sessionId)
      }
    },
    seenCards: () => canvas.view.seen.getSnapshot(),
    currentCanvas: () => canvas.currentCanvas.getSnapshot(),
    canvasOf: (canvasId) => {
      const summary = ctx.canvases.list.getSnapshot().find(listed => listed.id === canvasId)
      if (summary === undefined) return undefined
      return { id: summary.id, name: summary.name, color: projectColorVar(summary.color) }
    },
    kindNameOf: (componentId) => {
      const component = canvas.components.getSnapshot().find(listed => listed.id === componentId)
      return component === undefined ? undefined : canvas.kindOf(component.kind)?.label()
    },
    go: async (place) => {
      const isTabThere = () => canvas.components.getSnapshot().some(listed => listed.id === place.componentId)
      await switchTo(place.canvasId, isTabThere, `the tab ${place.componentId}`)
      await canvas.reveal(place.componentId, { userInitiated: true, focus: true })
    },
    goToCard: async (cardId, tabId, canvasId) => {
      const isCardThere = () => canvas.cards.getSnapshot().some(listed => listed.id === cardId)
      await switchTo(canvasId, isCardThere, `the card ${cardId}`)
      await canvas.reveal(tabId ?? cardId, { userInitiated: true, focus: true })
    },
    openSession: async (sessionId) => {
      const near = canvas.focused.getSnapshot()?.cardId
      await canvas.open(sessionScene(sessionId), { userInitiated: true, inNewCard: true, ...near === undefined ? {} : { near } })
    },
  }
}
