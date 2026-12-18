/**
 * Which cards a window sees (C11, 画布交互规格 7): the ones in the viewport (`visible`), the ones the user is looking at
 * (`seen`, 「正在看」), and the ones the canvas keeps drawn (`mountedAround`). Notifications and the dots at the screen's
 * edge read the first two; only the card layer reads the third. Everything a card shows comes from the models, so a card
 * that leaves the drawn ring is destroyed and comes back as it was.
 * @module
 */
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import { READABLE_ZOOM, visibleShareOf } from '../layout/camera.ts'
import { rectsOverlap, viewportOf, type AreaSize, type Camera, type WorldRect } from '../layout/world.ts'
import type { CardId, CardRecord } from '../types.ts'
import type { CameraFlightView } from './camera-controller.ts'
import { derived, sameSet, ValueSource } from './observable.ts'

/** A card is looked at once more than this share of it is in the viewport (露出一大半)… */
export const SEEN_SHARE = 0.5
/**
 * …for this long without a break, so cards a flight or a pan only sweeps past do not count (C11). The focused card does
 * not wait: the user works in it, so what comes into it comes before their eyes (S7 正在看, 负责人 12-18).
 */
export const SEEN_AFTER_MS = 1000
/** The drawn ring reaches this share of the canvas area beyond each side of the viewport (视野四周各多挂半屏). */
const RING_REACH = 0.5

/** The clock `seen` waits on. */
export interface SeenClock {
  readonly now: () => number
  /** @returns the cancel. */
  readonly after: (ms: number, run: () => void) => () => void
}

const SYSTEM_CLOCK: SeenClock = {
  now: () => performance.now(),
  after: (ms, run) => {
    const timer = setTimeout(run, ms)
    return () => { clearTimeout(timer) }
  },
}

/** What the view is worked out from: the window's cards, camera and state. */
/** What the view reads of a drawn card: where it is drawn and whether it is pinned. */
export interface ViewedCard {
  readonly record: Pick<CardRecord, 'id' | 'pinned'>
  readonly rect: WorldRect
}

export interface CardViewSources {
  /** The open cards of the canvas shown. */
  readonly drawn: HostObservable<readonly ViewedCard[]>
  readonly camera: HostObservable<Camera>
  readonly area: HostObservable<AreaSize>
  /** The flight in progress, with where it passes. */
  readonly flight: HostObservable<CameraFlightView | undefined>
  readonly maximized: HostObservable<CardId | undefined>
  /** Whether the window is in front. */
  readonly foreground: HostObservable<boolean>
  /** The card the keyboard works in. */
  readonly focused: HostObservable<CardId | undefined>
  readonly clock?: SeenClock
}


/**
 * The part of the world kept drawn around a camera: its viewport and half the canvas area more on each side.
 * @param camera - the camera.
 * @param area - the canvas area.
 * @returns the ring, in world coordinates.
 */
export function drawnRingOf(camera: Camera, area: AreaSize): WorldRect {
  const viewport = viewportOf(camera, area)
  const reachX = viewport.w * RING_REACH
  const reachY = viewport.h * RING_REACH
  return { x: viewport.x - reachX, y: viewport.y - reachY, w: viewport.w + 2 * reachX, h: viewport.h + 2 * reachY }
}

/**
 * How much of a card is in sight: a pinned card is all on the screen; while a card is maximized only it shows, whole.
 * @param card - the card.
 * @param sources - the camera, area and maximized card.
 * @returns the share, 0 to 1.
 */
function shownShareOf(card: ViewedCard, sources: CardViewSources): number {
  const maximized = sources.maximized.getSnapshot()
  if (maximized !== undefined) return card.record.id === maximized ? 1 : 0
  if (card.record.pinned !== undefined) return 1
  return visibleShareOf(sources.camera.getSnapshot(), card.rect, sources.area.getSnapshot())
}

/** The cards a window sees, looks at and keeps drawn. */
export class CardView {
  /** Cards with any of them in the viewport (pinned ones always; only the maximized one while one is). */
  readonly visible: HostObservable<ReadonlySet<CardId>>
  /**
   * Cards the user is looking at: more than half in sight for a second without a break (the focused card at once), the
   * window in front, zoomed in to where their words can be read (S7: 50% and up; view-only cards below that are too small
   * to read; pinned and maximized cards are drawn as usual, so they count).
   */
  readonly seen = new ValueSource<ReadonlySet<CardId>>(new Set(), sameSet)

  private readonly clock: SeenClock
  /** When each card started being looked at, while it still is. */
  private readonly lookingSince = new Map<CardId, number>()
  private cancelWait: () => void = () => {}

  /** @param sources - the window's cards, camera and state. */
  constructor(private readonly sources: CardViewSources) {
    this.clock = sources.clock ?? SYSTEM_CLOCK
    const { drawn, camera, area, maximized } = sources
    this.visible = derived([drawn, camera, area, maximized], () => new Set(drawn.getSnapshot()
      .filter(card => shownShareOf(card, sources) > 0)
      .map(card => card.record.id)), sameSet)
  }

  /**
   * The cards to keep drawn: those in the ring around the viewport or around any camera the flight passes, pinned and
   * maximized ones, and the ones the window works with wherever they are.
   * @param held - the cards the window works with now (the focused card, one being renamed, the linkage panel's).
   * @returns the cards, changing only when the set does.
   */
  mountedAround(held: HostObservable<ReadonlySet<CardId>>): HostObservable<ReadonlySet<CardId>> {
    const { drawn, camera, area, flight, maximized } = this.sources
    return derived([drawn, camera, area, flight, maximized, held], () => this.mountedNow(held.getSnapshot()), sameSet)
  }

  /**
   * Keep `seen` following the window.
   * @returns the disposer.
   */
  follow(): () => void {
    const { drawn, camera, area, maximized, foreground, focused } = this.sources
    const update = (): void => { this.updateSeen() }
    const releases = [drawn, camera, area, maximized, foreground, focused].map(source => source.subscribe(update))
    update()
    return () => {
      for (const release of releases) release()
      this.cancelWait()
      this.lookingSince.clear()
      this.seen.set(new Set())
    }
  }

  private mountedNow(kept: ReadonlySet<CardId>): ReadonlySet<CardId> {
    const { drawn, camera, area, flight, maximized } = this.sources
    const size = area.getSnapshot()
    // Before the canvas has been laid out nothing tells where the view reaches: every card stays drawn.
    const isUnmeasured = size.width === 0 || size.height === 0
    if (isUnmeasured) return new Set(drawn.getSnapshot().map(card => card.record.id))
    const cameras = [camera.getSnapshot(), ...flight.getSnapshot()?.path ?? []]
    const rings = cameras.map(at => drawnRingOf(at, size))
    const maximizedId = maximized.getSnapshot()
    return new Set(drawn.getSnapshot()
      .filter((card) => {
        const isHeld = kept.has(card.record.id) || card.record.id === maximizedId || card.record.pinned !== undefined
        return isHeld || rings.some(ring => rectsOverlap(card.rect, ring))
      })
      .map(card => card.record.id))
  }

  private updateSeen(): void {
    const { drawn, camera, foreground } = this.sources
    const now = this.clock.now()
    const isFar = camera.getSnapshot().zoom < READABLE_ZOOM
    const looked = new Set(foreground.getSnapshot()
      ? drawn.getSnapshot()
        .filter((card) => {
          const isDrawnAsUsual = card.record.pinned !== undefined || this.sources.maximized.getSnapshot() === card.record.id
          return (isDrawnAsUsual || !isFar) && shownShareOf(card, this.sources) > SEEN_SHARE
        })
        .map(card => card.record.id)
      : [])
    for (const cardId of this.lookingSince.keys()) if (!looked.has(cardId)) this.lookingSince.delete(cardId)
    for (const cardId of looked) if (!this.lookingSince.has(cardId)) this.lookingSince.set(cardId, now)
    const focusedId = this.sources.focused.getSnapshot()
    const isSeen = (cardId: CardId, since: number): boolean => cardId === focusedId || now - since >= SEEN_AFTER_MS
    const seen = new Set([...this.lookingSince].filter(([cardId, since]) => isSeen(cardId, since)).map(([cardId]) => cardId))
    this.seen.set(seen)
    // One wait, for the next card to have been looked at long enough.
    this.cancelWait()
    this.cancelWait = () => {}
    const pending = [...this.lookingSince].filter(([cardId, since]) => !isSeen(cardId, since)).map(([, since]) => since)
    if (pending.length === 0) return
    const wait = Math.min(...pending) + SEEN_AFTER_MS - now
    this.cancelWait = this.clock.after(wait, () => { this.updateSeen() })
  }
}
