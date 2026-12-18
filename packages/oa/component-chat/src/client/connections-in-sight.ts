/**
 * The history of every conversation tab in a card in sight stays connected, not only that of the tab its card shows
 * (负责人 12-19). A card mounts only the tab it shows, and a Session that no reference keeps connected goes cold and
 * drops its history: showing another tab, or the tab left in a card a tab was dragged out of, loaded that history again
 * and said 「载入历史…」 for a couple of frames (测试员 12-19). The views stay as they are, one per card; only the
 * connection outlives them while the card is in sight, so the data is there when a view comes back.
 * @module
 */
import type { SessionReference, SessionTarget } from '@deepseek-ai/dsh-api-session-controller/client'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { CanvasId, CardId, ComponentId } from '@openatelier/canvas/client/contract'

/**
 * How long a tab's connection outlives its card leaving the view. A card dragged along the view's edge, or panned past
 * and back, comes back within a few seconds: it keeps its connection instead of dropping and reloading it each time.
 * Past that the user has moved on, and a connection kept longer only holds a page of history nobody looks at.
 */
export const KEPT_AFTER_LEAVING_MS = 3000

/** A conversation tab the chat component holds, with the Session it shows. */
export interface HeldConversation {
  readonly componentId: ComponentId
  readonly cardId: CardId
  readonly canvasId: CanvasId
  readonly sessionId: SessionId
  readonly target: SessionTarget
}

/** What the connections follow, and how they are made. */
export interface ConnectionsInSightSources {
  /** The open conversation tabs the chat component holds, on every canvas. */
  readonly tabs: () => readonly HeldConversation[]
  /** The cards of the canvas shown with any of them in the viewport. */
  readonly visible: HostObservable<ReadonlySet<CardId>>
  readonly currentCanvas: HostObservable<CanvasId>
  /** A reference that keeps a Session's history connected. */
  readonly connect: (target: SessionTarget) => SessionReference
}

interface Kept {
  readonly sessionId: SessionId
  readonly reference: SessionReference
}

/** The connections kept for the conversation tabs in sight, by tab. */
export class ConnectionsInSight {
  private readonly kept = new Map<ComponentId, Kept>()
  private readonly leaving = new Map<ComponentId, ReturnType<typeof setTimeout>>()

  constructor(private readonly sources: ConnectionsInSightSources) {}

  /**
   * Follow the view and the canvas shown until the returned function is called, which lets every connection go.
   * @returns the stop function.
   */
  watch(): () => void {
    const stopVisible = this.sources.visible.subscribe(() => { this.reconcile() })
    const stopCanvas = this.sources.currentCanvas.subscribe(() => { this.reconcile() })
    this.reconcile()
    return () => {
      stopVisible()
      stopCanvas()
      for (const componentId of [...this.kept.keys()]) this.release(componentId)
    }
  }

  /**
   * Connect the tabs whose card is in sight, and let go of the rest: at once when the tab is closed, its card is
   * closed, it shows another Session or the canvas shown changed, {@link KEPT_AFTER_LEAVING_MS} after its card left the
   * view otherwise. Called again whenever the tabs held change.
   */
  reconcile(): void {
    const canvas = this.sources.currentCanvas.getSnapshot()
    const visible = this.sources.visible.getSnapshot()
    const isInSight = (tab: HeldConversation): boolean => tab.canvasId === canvas && visible.has(tab.cardId)
    const tabs = new Map(this.sources.tabs().map(tab => [tab.componentId, tab]))
    for (const tab of tabs.values()) {
      if (!isInSight(tab)) continue
      this.stopLeaving(tab.componentId)
      if (this.kept.get(tab.componentId)?.sessionId === tab.sessionId) continue
      this.release(tab.componentId)
      this.kept.set(tab.componentId, { sessionId: tab.sessionId, reference: this.sources.connect(tab.target) })
    }
    for (const [componentId, kept] of [...this.kept]) {
      const tab = tabs.get(componentId)
      const isStill = tab?.sessionId === kept.sessionId
      if (isStill && isInSight(tab)) continue
      if (isStill && tab.canvasId === canvas) this.startLeaving(componentId)
      else this.release(componentId)
    }
  }

  private startLeaving(componentId: ComponentId): void {
    if (this.leaving.has(componentId)) return
    this.leaving.set(componentId, setTimeout(() => { this.release(componentId) }, KEPT_AFTER_LEAVING_MS))
  }

  private stopLeaving(componentId: ComponentId): void {
    clearTimeout(this.leaving.get(componentId))
    this.leaving.delete(componentId)
  }

  private release(componentId: ComponentId): void {
    this.stopLeaving(componentId)
    this.kept.get(componentId)?.reference.release()
    this.kept.delete(componentId)
  }
}
