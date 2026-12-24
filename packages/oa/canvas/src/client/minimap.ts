/**
 * The minimap (C4, S11 1.7, S14 五, S6 6): while the canvas is dragged with ⇧⌘ or a card is moved, a small map of every
 * card on the canvas shown and the view on it comes up; one second after the move stops it fades. It reads the canvas
 * model and the camera only, never the page, so cards the canvas has not drawn (C11) are on it too. It is also up while
 * the pointer is on something that opens out of sight, with where that is marked.
 * @module
 */
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { PaletteName } from '@openatelier/ui-brand/client/palette'
import type { CanvasExtent } from '../extent.ts'
import type { WorldRect } from '../layout/world.ts'
import type { CardId, CardRecord, ComponentId } from '../types.ts'
import type { FocusTarget } from '../contract.ts'
import type { DeviceStorage } from './device-storage.ts'
import { derived, sameItemsBy, ValueSource } from './observable.ts'

/** After a move stops the minimap stays this long, then fades over {@link MINIMAP_FADE_MS} (S11 1.7). */
export const MINIMAP_LINGER_MS = 1000
export const MINIMAP_FADE_MS = 300

/** Where the minimap is: not there, shown, or fading after a move stopped. */
export type MinimapPhase = 'hidden' | 'shown' | 'fading'

/** One card as the minimap draws it. */
export interface MinimapCard {
  readonly id: CardId
  readonly rect: WorldRect
  /** The color of the kind of its shown tab; undefined for a kind with none (a plugin that is gone). */
  readonly color: PaletteName | undefined
  readonly isFocused: boolean
}

/** A tab as far as the minimap reads it: which component it is and of what kind. */
export type MappedTab =
  | { readonly kind: 'component'; readonly record: { readonly id: ComponentId; readonly kind: string } }
  | { readonly kind: 'placeholder'; readonly placeholder: { readonly id: ComponentId; readonly type: { readonly kind: string } } }

/** A card as far as the minimap reads it: where it is drawn, its tabs and the one shown. */
export interface MappedCard {
  readonly record: Pick<CardRecord, 'id' | 'pinned'>
  readonly rect: WorldRect
  readonly tabs: readonly MappedTab[]
  readonly selected: ComponentId | undefined
}

/** The kinds as far as the minimap reads them: the color of each. */
export interface MappedKinds {
  readonly revision: HostObservable<number>
  effective(kind: string): { readonly color: PaletteName } | undefined
}

/** What the minimap is worked out from. */
export interface MinimapSources {
  readonly storage: DeviceStorage
  readonly drawn: HostObservable<readonly MappedCard[]>
  readonly focused: HostObservable<FocusTarget | undefined>
  readonly maximized: HostObservable<CardId | undefined>
  /** The shown canvas's range: a one-screen canvas has nothing off screen to map. */
  readonly extent: HostObservable<CanvasExtent>
  readonly registry: MappedKinds
  /** Where the open the pointer is on goes, as far as that is out of sight. */
  readonly pointed: HostObservable<readonly WorldRect[]>
  /** The clock the fade waits on; the system one when not given. */
  readonly after?: (ms: number, run: () => void) => () => void
}

const PIN_KEY = 'openatelier.canvas.minimap.pinned'

// The last choice seeds new windows. Open windows keep their own preference.
function readPinned(storage: DeviceStorage): boolean {
  try {
    return storage.getItem(PIN_KEY) === 'true'
  } catch (error) {
    console.warn('canvas: could not read minimap preference', error)
    return false
  }
}

const SYSTEM_AFTER = (ms: number, run: () => void): (() => void) => {
  const timer = setTimeout(run, ms)
  return () => { clearTimeout(timer) }
}

function sameCard(left: MinimapCard, right: MinimapCard): boolean {
  const { rect: a } = left
  const { rect: b } = right
  const isSamePlace = a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h
  return left.id === right.id && isSamePlace && left.color === right.color && left.isFocused === right.isFocused
}

/** The minimap of one window. */
export class MinimapModel {
  /**
   * Whether the minimap is up. While a card is maximized it is not: nothing on the canvas moves then; nor on a
   * one-screen canvas, which shows all of itself (需求清单 一.3「固定一屏不出」).
   */
  readonly phase: HostObservable<MinimapPhase>
  /**
   * The cards on the map: every open card of the canvas shown, drawn or not, but the pinned ones, which stay on the
   * screen and have no place in the world.
   */
  readonly cards: HostObservable<readonly MinimapCard[]>

  /** Where the open the pointer is on goes, out of sight: marked on the map. */
  readonly pointed: HostObservable<readonly WorldRect[]>

  private readonly storage: DeviceStorage
  private readonly pinned: ValueSource<boolean>
  readonly isPinned: HostObservable<boolean>
  private readonly moving = new ValueSource<MinimapPhase>('hidden')
  private arranging = 0
  private cancelWait: () => void = () => {}
  private readonly after: (ms: number, run: () => void) => () => void

  /** @param sources - the window's cards, focus, maximized card and kinds. */
  constructor(sources: MinimapSources) {
    const { drawn, focused, maximized, extent, registry } = sources
    this.storage = sources.storage
    this.pointed = sources.pointed
    this.pinned = new ValueSource(readPinned(this.storage))
    this.isPinned = this.pinned
    this.after = sources.after ?? SYSTEM_AFTER
    this.phase = derived([this.moving, maximized, extent, this.isPinned, this.pointed], () => {
      const isWholeCanvasShown = maximized.getSnapshot() !== undefined || extent.getSnapshot().mode === 'fixed'
      if (isWholeCanvasShown) return 'hidden'
      const isAsked = this.isPinned.getSnapshot() || this.pointed.getSnapshot().length > 0
      return isAsked ? 'shown' : this.moving.getSnapshot()
    })
    this.cards = derived([drawn, focused, registry.revision], () => {
      const focusedCard = focused.getSnapshot()?.cardId
      return drawn.getSnapshot()
        .filter(card => card.record.pinned === undefined)
        .map((card): MinimapCard => {
          const shown = card.tabs.find(tab => (tab.kind === 'component' ? tab.record.id : tab.placeholder.id) === card.selected)
          const kind = shown?.kind === 'component' ? shown.record.kind : shown?.placeholder.type.kind
          return {
            id: card.record.id,
            rect: card.rect,
            color: kind === undefined ? undefined : registry.effective(kind)?.color,
            isFocused: card.record.id === focusedCard,
          }
        })
    }, sameItemsBy(sameCard))
  }

  /** Change this window immediately, even when the device cannot retain the preference. */
  togglePinned(): void {
    const next = !this.pinned.getSnapshot()
    this.pinned.set(next)
    try {
      this.storage.setItem(PIN_KEY, String(next))
    } catch (error) {
      console.warn('canvas: could not store minimap preference', error)
    }
  }

  /**
   * A move of the canvas or of a card began or ended: the minimap comes up at once, and goes a second after the last
   * move ends; a move beginning while it fades brings it back.
   * @param isMoving - true when a move begins, false when it ends.
   */
  reportArranging(isMoving: boolean): void {
    this.cancelWait()
    this.cancelWait = () => {}
    if (isMoving) {
      this.arranging += 1
      this.moving.set('shown')
      return
    }
    this.arranging = Math.max(0, this.arranging - 1)
    if (this.arranging > 0) return
    this.cancelWait = this.after(MINIMAP_LINGER_MS, () => {
      this.moving.set('fading')
      this.cancelWait = this.after(MINIMAP_FADE_MS, () => { this.moving.set('hidden') })
    })
  }
}
