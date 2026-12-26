/**
 * The canvas service (`ctx.canvas`, 0310 §2.1 and §6.2) without any rendering.
 *
 * Opening goes through one queue per canvas, and the queue only holds synchronous steps (review item 10):
 * ① decide and hold a place (a `pending` card written for it, a placeholder tab in memory); ② compare identities and
 * commit, or withdraw. Waiting for the user (a create view) and for `init` (creating a session) happens outside the
 * queue, so other opens, new cards and closes keep running; when the result comes back a step ② is queued and
 * compares identities again. A late result whose placeholder is gone is dropped.
 *
 * Of the nine steps of scheme §3.4, 1a has: 1 find the kind, 2 compare identities, 3 an explicit card, 6 the default
 * placement, 7 the placement check (the infinite canvas lets everything through), 8 commit, 9 camera and focus.
 * Step 5 (links) asks the link model where an open from a tab goes; step 4 (same-card opens) comes with a later phase.
 * @module
 */
import { z } from 'zod'
import { brandString } from '@deepseek-ai/dsh-brand'
import { HarnessError } from '@deepseek-ai/dsh-error'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import type { HostId, HostLink, HostLinkState } from '@openatelier/hosts/client/contract'
import type { IconName } from '@openatelier/ui-brand/client/icons'
import type { Translate } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {
  CanvasComponentType, CanvasService, CardName, CardSight, CardSummary, ComponentCreateContext, ComponentKind, ComponentSummary,
  CardChoice, ComponentKindLook, ComponentWriteResult, ContentPlace, CreateCardOptions, FocusRequest, FocusTarget, LinkDestination,
  LinkPointing, NewComponent, SceneKind,
  OpenOptions, OpenResult, PlaceDescription, PlaceWords, RevealOptions, WhereChooserWords,
  CardStatus, TabStatus, UnfinishedTab,
  UnfinishedWork,
} from '../contract.ts'
import { isOutOfReach } from '../contract.ts'
import { isPinned, newComponentRecord, placeAmong, tabNameWithin } from '../records.ts'
import type { CanvasChange, CanvasId, CardId, CardRecord, ComponentId, ComponentRecord, PinnedPlace } from '../types.ts'
import {
  findSpotFrom, isClearSpot, isInsideBounds, placeBeside, placeHeadAt, placeInView, placeInViewCentre, placeNear, planFitInto,
  type FitMove,
} from '../layout/placement.ts'
import type { CanvasBounds, CanvasExtent } from '../extent.ts'
import type { Extent, WorldRect } from '../layout/world.ts'
import { fitScaleOf, shownRectOf, storedFieldsOf, type FitScale } from '../layout/fit-scale.ts'
import { sightOf } from '../layout/sight.ts'
import { OA_CANVAS_INVALID_STATE, OA_CANVAS_OUTBOX_FULL, OA_CANVAS_STORE_FAILED, OA_CANVAS_WRITE_REFUSED } from '../error-codes.ts'
import { cardName, type CardNameCopy } from './card-name.ts'
import { describePlace } from './place-description.ts'
import { wordsOfPlace, wordsOfSide, wordsOfWhereChooser } from './place-words.ts'
import type { CanvasLocaleKey } from './locales.ts'
import { derived, derivedList, sameItems, sameItemsBy, sameSet, ValueSource } from './observable.ts'
import { CardStatusModel } from './card-status.ts'
import { CardView } from './card-view.ts'
import type { CameraMove } from '../layout/camera-flight.ts'
import type { CameraController } from './camera-controller.ts'
import type { CanvasRecords, CanvasRecordsView } from './records.ts'
import { EdgeMarks, type EdgeMarkSource } from './edge-dots.ts'
import { GRID_KIND } from './grid-kind.ts'
import { LinkModel, type LinkRoute, type OpenScene } from './link-model.ts'
import type { ErasedComponentType, TypeRegistry, ShownLinkItem } from './registry.ts'

/** The host part of an identity key for a component that has no host. */
const CLIENT_HOST = 'client'
const NO_PLACES: readonly ContentPlace[] = []
/** The glyph of a tab whose kind no plugin registers now (S12 三: a card tab without an icon of its own). */
const UNKNOWN_KIND_GLYPH: IconName = 'general/layout'
const NO_CARDS: ReadonlySet<CardId> = new Set()

export interface CanvasModelOptions {
  readonly records: CanvasRecords
  /** The canvas this window shows; switching it shows another canvas's cards with the same model (C7). */
  readonly canvas: HostObservable<CanvasId>
  readonly registry: TypeRegistry
  readonly localHost: HostId
  /** The window's camera: where new cards go in sight, and what brings a card into view. */
  readonly camera: CameraController
  /** The shown canvas's range (S14): cards are placed only inside it. The canvas modes own it (乙7). */
  readonly extent: HostObservable<CanvasExtent>
  /** Whether an implementation registered a starting view in `canvas.component.starting`. */
  readonly hasStartingView: (implementation: string) => boolean
  /** Say on the canvas that this kind of content cannot be shown yet. */
  readonly notifyUnsupported: () => void
  /** How a card's name is written in the window's language (卡片实现规格 8.1). */
  readonly cardNameCopy: CardNameCopy
  /** The canvas's copy, for saying places (place-words.ts). */
  readonly placeCopy: Translate<CanvasLocaleKey>
  readonly newId: () => string
  /** Let files go into a card's content in this window (S9 L6); a window without content takes none. */
  readonly dropIntoCard?: (cardId: CardId, files: readonly File[]) => Promise<boolean>
  /** Whether the window is in front, for what the user looks at (C11); always in front when not given. */
  readonly foreground?: HostObservable<boolean>
  /** The window's link to a host, for the tabs on it that go offline (K9, S16); every host connected when not given. */
  readonly linkOf?: (hostId: HostId | undefined) => HostLink | undefined
}

/** An open the user started that several open cards of this canvas show, waiting for them to pick one (L5). */
export interface OpenChoice {
  /** The tabs showing it, the card on top first. */
  readonly candidates: readonly FocusTarget[]
}

/** What this window held on a canvas it is not showing: given back when the canvas is shown again (C7). */
interface HeldOnCanvas {
  readonly focus?: FocusTarget | undefined
  readonly maximized?: CardId | undefined
}

/** A tab still waiting for its state while its `init` runs, or after it failed. Memory only. */
export interface Placeholder {
  readonly id: ComponentId
  readonly cardId: CardId
  readonly type: ErasedComponentType
  readonly hostId: HostId | undefined
  /** Makes the tab's state; run again by a retry after it failed. */
  readonly init: (context: ComponentCreateContext) => Promise<unknown>
  /** A placeholder whose kind shows its starting view meanwhile (K12), rather than saying it is being made. */
  readonly hasStartingView: boolean
  /** The grid tab this one turns, shown in its place meanwhile and closed in the write that commits this one. */
  readonly replaces: ComponentId | undefined
  /** The tab this one goes right of (复制页签); last when undefined. */
  readonly rightOf: ComponentId | undefined
  /** The card was written for this placeholder and goes with it when it is withdrawn empty. */
  readonly isNewCard: boolean
  /** Its new card was put down where the user pointed, so the camera stays where it is (S10 第四节). */
  readonly keepsCamera: boolean
  readonly near: ComponentId | undefined
  readonly userInitiated: boolean
  readonly controller: AbortController
}

interface SameContentMerge {
  readonly kept: ComponentId
  readonly state?: JsonValue
}

/** Where a drop puts its tabs and which one the destination will show. */
export interface IntoCardPlan {
  readonly moved: readonly ComponentId[]
  readonly merged: readonly (SameContentMerge & { readonly incoming: ComponentId })[]
  readonly shown: ComponentId
}

/** One tab of a drawn card. */
export type DrawnTab =
  | { readonly kind: 'component'; readonly record: ComponentRecord }
  | { readonly kind: 'placeholder'; readonly placeholder: Placeholder; readonly failed: boolean }

/** Minimum card size when none of its kinds names one (spec 4-07, 卡片实现规格 10.2: 260 × 180). */
export const DEFAULT_MIN_SIZE: Extent = { w: 260, h: 180 }

/** A card the canvas draws: its record, its tabs in strip order, and the tab showing. */
export interface DrawnCard {
  readonly record: CardRecord
  /**
   * Where it is drawn in the world: its stored place, scaled on a range that follows the window (S14 五, C8b). Read this,
   * not the record's place, for anything the user sees or points at; a pinned card's is its stored one.
   */
  readonly rect: WorldRect
  /** The least size it may be drawn or resized to: the largest least of its tabs' kinds. */
  readonly minSize: Extent
  readonly tabs: readonly DrawnTab[]
  readonly selected: ComponentId | undefined
}

/** What the open steps return: the result, and the write that makes it durable. */
interface StepOutcome<T> {
  readonly result: T
  readonly written: Promise<void>
}

type StateOutcome = { readonly ok: true; readonly state: unknown } | { readonly ok: false; readonly error: unknown }

/** Where a new card goes. */
interface Placement {
  /** The user's pointer: the header's centre goes there, over other cards. */
  readonly pointer?: { readonly x: number; readonly y: number } | undefined
  readonly at?: { readonly x: number; readonly y: number } | undefined
  /** In the middle of the view, over any card there, when no `nearCard` is given. */
  readonly isInViewCentre?: boolean | undefined
  readonly nearCard?: CardId | undefined
}

/** Where a new component goes, as asked: a new card placed somewhere, or an existing card. */
type Destination = { readonly placement: Placement } | { readonly cardId: CardId }

/** A destination checked against the records: a new card (with an id already minted, or not), or an open card. */
type ResolvedDestination = { readonly placement: Placement; readonly newCardId?: CardId } | { readonly card: CardRecord }

/** What a commit carries besides the new tab. */
interface CommitExtras {
  /** The placeholder the tab takes the place of; its focus passes to the tab. */
  readonly replacing?: ComponentId
  /** The card was made for this tab and is written with it. */
  readonly isNewCard?: boolean
  /** The tab that opened this one through a link. */
  readonly openedFrom?: ComponentId
  /** The grid tab this one turns: the new tab takes its place in the strip and it closes in the same write. */
  readonly replacesTab?: ComponentId | undefined
  /** The tab the new tab goes right of; after the last when undefined. */
  readonly rightOf?: ComponentId | undefined
  /** The new card was put down where the user pointed, so the camera stays where it is (S10 第四节). */
  readonly keepsCamera?: boolean
  /** Why the camera goes to a card that was there already; `switch` when not given. */
  readonly move?: CameraMove
}

/** The tab an open comes from and what its kind opens the content as. */
interface OpenSource {
  readonly from: ComponentId
  readonly item: ShownLinkItem
}

/** Where in its card's strip a new tab being made goes. */
interface NewTabPlace {
  /** A grid tab it turns. */
  readonly replaces?: ComponentId
  /** A tab it goes right of, the tab it was made from (复制页签). */
  readonly rightOf?: ComponentId
}

const NOTHING_WRITTEN: Promise<void> = Promise.resolve()

/** One content, whichever tab shows it: kind, host and identity; undefined for a kind whose state has no identity. */
function contentKeyOf(type: ErasedComponentType, hostId: HostId | undefined, state: unknown): string | undefined {
  const identity = type.identityOf(state)
  return identity === undefined ? undefined : JSON.stringify([type.kind, hostId ?? CLIENT_HOST, identity])
}

function matchesContent(type: ErasedComponentType, hostId: HostId | undefined, state: unknown) {
  const key = contentKeyOf(type, hostId, state)
  if (key === undefined) return undefined
  return (tab: ComponentRecord) => tab.kind === type.kind && contentKeyOf(type, tab.hostId, tab.state) === key
}

function samePlace(left: ContentPlace, right: ContentPlace): boolean {
  return left.canvasId === right.canvasId && left.cardId === right.cardId && left.componentId === right.componentId
}

/** A window that does not say whether it is in front counts as in front. */
const ALWAYS_IN_FRONT: HostObservable<boolean> = { getSnapshot: () => true, subscribe: () => () => {} }
const CONNECTED_LINK: HostLink = {
  status: { getSnapshot: () => ({ state: 'connected', since: 0 }), subscribe: () => () => {} },
  reconnect: () => {},
}
const alwaysConnected = (): HostLink => CONNECTED_LINK

function sameFocus(left: FocusTarget | undefined, right: FocusTarget | undefined): boolean {
  return left?.cardId === right?.cardId && left?.componentId === right?.componentId
}

function rectOf(card: CardRecord): WorldRect {
  return { x: card.x, y: card.y, w: card.w, h: card.h }
}

/** The canvas service and the state its view draws. */
export class CanvasModel implements Omit<CanvasService, 'lightDrop'> {
  private readonly placeholders = new Map<string, Placeholder>()
  /** A placeholder tab the user is looking at, per card; committed tabs are selected in the card record. */
  private readonly placeholderSelection = new Map<CardId, ComponentId>()
  /** The tabs being made whose `init` failed; they wait for a retry. */
  private readonly failedStarts = new Set<ComponentId>()
  /**
   * Tabs whose `init` failed while this window was cut off from their host: they stay being made, and run again once it
   * is back; they fail only when it cannot be reached (S7 正在创建, S16).
   */
  private readonly startsAwaitingHost = new Set<ComponentId>()
  /** The links followed for tabs waiting on their host, by host; undefined while the model is not following them. */
  private hostWatches: Map<string, () => void> | undefined
  private readonly focusRequests = new Map<ComponentId, ValueSource<FocusRequest>>()
  /** The focus and maximized card of each canvas this window is not showing now. */
  private readonly heldOnCanvas = new Map<CanvasId, HeldOnCanvas>()
  /** The canvas the window showed last, so a switch knows which canvas it left. */
  private shownCanvasId: CanvasId
  /** Targets whose close is queued but not done yet. */
  private readonly closing = new Set<string>()
  /** Bumps whenever memory-only state that the drawn cards read changes. */
  private readonly local = new ValueSource(0)
  private queue: Promise<unknown> = Promise.resolve()

  readonly focused = new ValueSource<FocusTarget | undefined>(undefined, sameFocus)
  /** The card filling the canvas (spec 4-11): a view of this window only, never written to the records. */
  readonly maximized = new ValueSource<CardId | undefined>(undefined)
  /** The open waiting for the user to pick a card; the selector draws it. A view of this window only. */
  readonly openChoice = new ValueSource<OpenChoice | undefined>(undefined)
  /** Tells the opener of the waiting open what became of it. */
  private tellPicked: ((picked: FocusTarget | undefined) => void) | undefined
  readonly currentCanvas: HostObservable<CanvasId>
  /** The cards to draw, lowest first. */
  readonly drawn: HostObservable<readonly DrawnCard[]>
  readonly cards: HostObservable<readonly CardSummary[]>
  readonly components: HostObservable<readonly ComponentSummary[]>
  /**
   * Every open tab of every canvas but deleted ones, by the content it shows (kind, host, identity): one content can be
   * open in several cards (K12), and the sync badge, the paired cards and `placesOf` all read this one index.
   */
  private readonly placesByContent: HostObservable<ReadonlyMap<string, readonly ContentPlace[]>>
  /** The other cards of the canvas shown whose tab shows what the focused tab shows (S12 6.1 配对描边). */
  readonly pairedCards: HostObservable<ReadonlySet<CardId>>
  /** Where what a tab opens goes, and the panel's state (S9). */
  readonly links: LinkModel
  /** The shown canvas's range and mode (S14), as the canvas modes give it. */
  readonly extent: HostObservable<CanvasExtent>
  /** Which cards this window sees and looks at, and which it keeps drawn (C11). */
  readonly view: CardView
  /** What plugins say of the cards of the canvas shown, for the dots at its edges (S11 2.6). */
  readonly edgeMarks = new EdgeMarks()
  /** Every tab's and card's state, from the models alone (K9). */
  readonly statuses: CardStatusModel

  /** @param options - records, registry, camera and the plugin's helpers. */
  constructor(private readonly options: CanvasModelOptions) {
    const { records, registry, canvas } = options
    this.currentCanvas = canvas
    this.shownCanvasId = canvas.getSnapshot()
    const sources = [records, canvas, this.local, registry.revision]
    this.drawn = derivedList([...sources, options.extent], () => this.computeDrawn(), card => card.record.id, sameDrawnCard)
    this.cards = derived([records, canvas, registry.revision, options.extent], () => this.computeCards(), sameItemsBy(sameCardSummary))
    this.components = derived(sources, () => this.computeComponents(), sameItemsBy(sameComponentSummary))
    this.placesByContent = derived([records, registry.revision], () => this.computePlacesByContent())
    this.pairedCards = derived([this.focused, this.drawn, this.placesByContent], () => this.computePairedCards(), sameSet)
    this.extent = options.extent
    this.links = new LinkModel({
      records, canvas, registry, maximized: this.maximized, write: changes => this.write(changes), newId: options.newId,
      shownIn: request => this.openPlacesOf(request),
      cardsShowing: scene => new Set(this.cardsShowing(scene).map(card => card.id)),
      landingBeside: (source, scene) => this.landingBeside(source, scene),
    })
    const { camera } = options
    this.view = new CardView({
      drawn: this.drawn, camera: camera.camera, area: camera.area, flight: camera.flight, maximized: this.maximized,
      foreground: options.foreground ?? ALWAYS_IN_FRONT, focused: derived([this.focused], () => this.focused.getSnapshot()?.cardId),
    })
    this.statuses = new CardStatusModel({ records, registry, drawn: this.drawn, linkOf: options.linkOf ?? alwaysConnected })
    // The records and the model are made together for one connection and dropped together, so this needs no release.
    records.subscribe(() => { this.reconcile() })
    canvas.subscribe(() => { this.switchCanvas() })
    // A start comes back to the card that had the focus where the canvas was left; the keyboard waits for a click.
    this.focused.set(this.leftFocusOn(this.shownCanvasId))
    this.focused.subscribe(() => { this.dropKeyboardRequestsBesides(this.focused.getSnapshot()?.componentId) })
  }

  registerType<K extends ComponentKind>(type: CanvasComponentType<K>): () => void {
    return this.options.registry.register(type)
  }

  open(request: OpenScene, options: OpenOptions): Promise<OpenResult> {
    return this.settle(this.enqueue(() => this.openStep(request, options)))
  }

  titleOf(componentId: ComponentId): HostObservable<string> | undefined {
    const record = this.component(componentId)
    if (record === undefined) return undefined
    const place = { id: record.id, cardId: record.cardId, hostId: record.hostId }
    return this.options.registry.effective(record.kind)?.title(place, record.state)
  }

  statusOf(cardId: CardId): HostObservable<CardStatus | undefined> {
    return this.statuses.statusOf(cardId)
  }

  tabStatusOf(componentId: ComponentId): HostObservable<TabStatus | undefined> {
    return this.statuses.tabStatusOf(componentId)
  }

  sightOf(cardId: CardId): CardSight | undefined {
    const card = this.cards.getSnapshot().find(summary => summary.id === cardId && summary.status === 'open')
    return card === undefined ? undefined : sightOf(card.rect, this.options.camera.viewport())
  }

  describePlace(place: ContentPlace): PlaceDescription | undefined {
    const card = this.storedCard(place.cardId)
    const component = this.component(place.componentId)
    const canvas = this.stored.canvases.get(place.canvasId)
    const isOpenThere = card?.status === 'open' && card.canvasId === place.canvasId && canvas?.status !== 'deleted'
    if (card === undefined || component === undefined || !isOpenThere) return undefined
    const tabs = this.componentsOf(card.id).map(tab => ({ id: tab.id, kind: tab.kind, title: this.tabTitleOf(tab) }))
    const sight = place.canvasId === this.currentCanvasId() ? this.sightOf(card.id) : undefined
    const isMaximized = this.maximized.getSnapshot() === card.id
    const tier = this.options.camera.tier.getSnapshot()
    const isFarTier = tier === 'summary' || tier === 'block'
    const shown = sight === undefined ? undefined : {
      sight,
      isMaximized,
      isVisible: this.view.visible.getSnapshot().has(card.id),
      isSummarized: isFarTier && !isMaximized && !isPinned(card),
    }
    return describePlace({
      tab: component.id,
      tabs,
      givenCardName: card.name,
      glyph: this.kindOf(component.kind)?.glyph ?? UNKNOWN_KIND_GLYPH,
      shown,
    })
  }
  placeWords(place: PlaceDescription): PlaceWords {
    return wordsOfPlace(place, this.options.placeCopy)
  }

  sideWords(side: CardSight['side']): string {
    return wordsOfSide(side, this.options.placeCopy)
  }

  whereChooserWords(name: string, count: number): WhereChooserWords {
    return wordsOfWhereChooser(name, count, this.options.placeCopy)
  }


  /** The name a tab shows: its kind's title for it, else the name the user gave it, else its kind's name. */
  private tabTitleOf(component: ComponentRecord): string {
    const fallback = component.alias ?? this.options.registry.effective(component.kind)?.label() ?? component.kind
    return this.titleOf(component.id)?.getSnapshot() || fallback
  }

  /**
   * What letting files go on a card does, as the kind of the tab it shows says (S9 L6).
   * @param cardId - an open card.
   * @returns the line at its foot; undefined when it does not take files.
   */
  filesDropLabelOf(cardId: CardId): string | undefined {
    const card = this.openCard(cardId)
    const shownId = card === undefined ? undefined : this.selectedOf(card)
    const shown = shownId === undefined ? undefined : this.component(shownId)
    if (shown === undefined) return undefined
    const place = { id: shown.id, cardId: shown.cardId, hostId: shown.hostId }
    return this.options.registry.effective(shown.kind)?.filesDropLabel(place, shown.state)
  }

  /**
   * Whether the tab a card shows is out of its host's reach (过目单 141): files let go on the card are refused.
   * @param cardId - an open card.
   * @returns true while that tab's host is not connected.
   */
  isShownTabOutOfReach(cardId: CardId): boolean {
    const card = this.openCard(cardId)
    const shownId = card === undefined ? undefined : this.selectedOf(card)
    return shownId !== undefined && isOutOfReach(this.tabStatusOf(shownId).getSnapshot())
  }

  async dropFiles(componentId: ComponentId, files: readonly File[]): Promise<boolean> {
    const revealed = await this.reveal(componentId, { userInitiated: true, focus: true })
    if (revealed.status !== 'revealed' && revealed.status !== 'opened') return false
    return await this.options.dropIntoCard?.(revealed.cardId, files) ?? false
  }

  pointLink(pointing: LinkPointing | undefined): void {
    this.links.point(pointing)
  }

  linkDestination(pointing: LinkPointing): LinkDestination | undefined {
    const end = this.links.destinationOf(pointing)
    if (end?.kind === 'switch') return { ...end, cardName: this.shownNameOf(end.place.cardId) }
    if (end?.kind === 'into') return { ...end, cardName: this.shownNameOf(end.cardId) }
    return end
  }

  cardChoices(scene: SceneKind): readonly CardChoice[] {
    const cards = this.cardsShowing(scene).toSorted((left, right) => right.z - left.z)
    const names = cards.map(card => this.shownNameOf(card.id))
    return cards.map((card, index) => {
      const name = names[index] ?? ''
      const isShared = names.filter(other => other === name).length > 1
      const where = isShared ? this.whereWordsOf(card.id) : undefined
      return { cardId: card.id, name, tabCount: this.componentsOf(card.id).length, where }
    })
  }

  /**
   * The name a card goes by in a list of places to open into: the user's own, or that of the tab it shows now.
   * @param cardId - an open card of the canvas shown.
   * @returns the name; its tabs' name for a card showing none that is stored.
   */
  shownNameOf(cardId: CardId): string {
    const card = this.cardRecord(cardId)
    const shownId = card === undefined ? undefined : this.selectedOf(card)
    const shown = shownId === undefined ? undefined : this.component(shownId)
    return card?.name ?? (shown === undefined ? this.cardNameOf(cardId)?.name ?? '' : this.tabTitleOf(shown))
  }

  private whereWordsOf(cardId: CardId): string | undefined {
    const sight = this.sightOf(cardId)
    if (sight === undefined) return undefined
    return sight.isOnScreen ? this.sideWords(sight.side) : this.options.placeCopy('place.outside')
  }

  /** The open cards of the canvas shown with a tab of a kind that shows a scene. */
  private cardsShowing(scene: SceneKind): CardRecord[] {
    const showsScene = (tab: ComponentRecord): boolean => this.options.registry.effective(tab.kind)?.acceptsScene(scene) === true
    return this.canvasCards().filter(card => card.status === 'open' && this.componentsOf(card.id).some(showsScene))
  }

  /** The tabs of open cards of the canvas shown that show what a request opens, the top card's first. */
  private openPlacesOf(request: OpenScene): readonly FocusTarget[] {
    const canvasId = this.currentCanvasId()
    return this.placesOf(request).getSnapshot()
      .filter(place => place.canvasId === canvasId)
      .toSorted((left, right) => (this.cardRecord(right.cardId)?.z ?? 0) - (this.cardRecord(left.cardId)?.z ?? 0))
      .map(({ cardId, componentId }) => ({ cardId, componentId }))
  }

  /** Where a new card for a scene goes beside a card. */
  private landingBeside(source: CardRecord, scene: SceneKind): WorldRect | undefined {
    const type = this.options.registry.inForce().find(candidate => candidate.acceptsScene(scene))
    if (type === undefined) return undefined
    return this.spotFor(type.defaultSize, { nearCard: source.id })
  }

  registerEdgeMarks(source: EdgeMarkSource): () => void {
    return this.edgeMarks.register(source)
  }

  cardNameOf(cardId: CardId): CardName | undefined {
    return this.cardNameFrom(cardId, this.cardRecord(cardId)?.name)
  }

  /**
   * The name a card's tabs give it (卡片实现规格 8.1), whatever the user named it: a cleared name goes back to it.
   * @param cardId - the card.
   * @returns the name; undefined for a card not on the canvas.
   */
  tabsCardNameOf(cardId: CardId): string | undefined {
    return this.cardNameFrom(cardId, undefined)?.name
  }

  /**
   * A card's name (卡片实现规格 8.1) from its tabs, or the one given; on whichever canvas it is.
   * @param cardId - the card.
   * @param given - the name the user gave it, if any.
   * @returns the name; undefined for a card not on any canvas yet.
   */
  private cardNameFrom(cardId: CardId, given: string | undefined): CardName | undefined {
    const card = this.stored.cards.get(cardId)
    if (card === undefined || card.status === 'pending') return undefined
    const at = this.cardsOn(card.canvasId).filter(other => other.status !== 'pending').findIndex(other => other.id === cardId)
    const tabs = this.componentsOf(cardId).map(tab => ({ id: tab.id, kind: tab.kind, title: this.tabTitleOf(tab) }))
    return cardName(tabs, at + 1, this.options.cardNameCopy, given)
  }

  kindOf(kind: string): ComponentKindLook | undefined {
    const type = this.options.registry.effective(kind)
    return type === undefined ? undefined : { label: type.label, glyph: type.glyph, color: type.color }
  }

  countCardsOf(pluginId: string): number {
    const { cards, components } = this.stored
    const held = [...components.values()].filter(({ kind }) => this.options.registry.effective(kind)?.plugin === pluginId)
    return new Set(held.map(({ cardId }) => cardId).filter(cardId => cards.get(cardId)?.status === 'open')).size
  }

  placesOf(request: OpenScene): HostObservable<readonly ContentPlace[]> {
    return derived([this.placesByContent, this.options.registry.revision], () => {
      const acceptor = this.acceptorOf(request)
      if (!acceptor.ok) return NO_PLACES
      const parsed = acceptor.type.parse(acceptor.state)
      if (!parsed.ok) return NO_PLACES
      const key = contentKeyOf(acceptor.type, this.hostFor(acceptor.type, request.host), parsed.state)
      return key === undefined ? NO_PLACES : this.placesByContent.getSnapshot().get(key) ?? NO_PLACES
    }, sameItemsBy(samePlace))
  }

  /**
   * Every open tab showing what this tab shows, itself included (the sync badge on its label).
   * @param componentId - a committed tab.
   * @returns the places; just this tab, or none, while nothing else shows it.
   */
  placesOfComponent(componentId: ComponentId): HostObservable<readonly ContentPlace[]> {
    return derived([this.placesByContent], () => {
      const key = this.contentKeyOfComponent(componentId)
      return key === undefined ? NO_PLACES : this.placesByContent.getSnapshot().get(key) ?? NO_PLACES
    }, sameItemsBy(samePlace))
  }

  /**
   * A canvas's name, for saying where else a tab is open.
   * @param canvasId - the canvas.
   * @returns its name; undefined when there is no such canvas.
   */
  canvasName(canvasId: CanvasId): string | undefined {
    return this.stored.canvases.get(canvasId)?.name
  }

  canOpen(request: OpenScene): HostObservable<boolean> {
    return derived([this.options.registry.revision], () => this.acceptorOf(request).ok)
  }

  createCard(options: CreateCardOptions): Promise<OpenResult> {
    const first = eraseFirst(options.first)
    const placement: Placement = { pointer: options.pointer, at: options.at, nearCard: options.near }
    if (first === undefined) {
      return this.placeBlank(placement, options.userInitiated)
    }
    return this.addNew({ placement }, first, options.userInitiated)
  }

  /**
   * Drop a session into a fresh card even if another tab already displays it.
   * @param first - the registered component and its state.
   * @param pointer - the header centre in world coordinates.
   * @returns the result of the validated creation.
   */
  createDroppedCard(first: Extract<GivenNewComponent, { mode: 'state' }>, pointer: NonNullable<CreateCardOptions['pointer']>): Promise<OpenResult> {
    return this.settle(this.enqueue(() => this.stateStep(first.kind, first.state, first.host, { placement: { pointer } }, true, true)))
  }

  /**
   * A blank card the user asked for in the middle of the view, over any card there (S10 第四节: ⇧⌘D with the pointer off
   * the canvas).
   * @returns the open's result.
   */
  createBlankCardInView(): Promise<OpenResult> {
    return this.placeBlank({ isInViewCentre: true }, true)
  }

  private placeBlank(placement: Placement, userInitiated: boolean): Promise<OpenResult> {
    return this.settle(this.enqueue(() => this.placeAnew(this.gridType(), null, undefined, { placement }, userInitiated)))
  }

  addComponent(cardId: CardId, component: NewComponent, options: { readonly userInitiated: boolean }): Promise<OpenResult> {
    return this.addNew({ cardId }, eraseNew(component), options.userInitiated)
  }

  /**
   * Add a grid tab after a card's last tab and show it (新增页签, 卡片实现规格 10.1): its first icon takes the keyboard.
   * @param cardId - an open card.
   * @returns the write's result.
   */
  addGridTab(cardId: CardId): Promise<OpenResult> {
    return this.settle(this.enqueue(() => {
      const card = this.openCard(cardId)
      if (card === undefined) return { result: { status: 'rejected', reason: 'invalid-target' }, written: NOTHING_WRITTEN }
      return this.placeAnew(this.gridType(), null, undefined, { card }, true)
    }))
  }

  /**
   * Start a kind directly in a new card from its bar button, with no intermediate grid tab.
   * @param kind - a kind offered by the grid.
   * @returns the result after the kind finishes starting.
   */
  openNewCardOf(kind: string): Promise<OpenResult> {
    const nearCard = this.focused.getSnapshot()?.cardId
    const placement: Placement = nearCard === undefined ? { isInViewCentre: true } : { nearCard }
    return this.startKind(kind, { placement }, {})
  }

  /**
   * Turn a grid tab into a new component of a kind where it is (卡片实现规格 10.3): the kind's `start` gives the state;
   * while it is pending the tab shows the kind's starting view, and the write that commits it closes the grid tab.
   * @param gridId - the grid tab.
   * @param kind - the kind picked.
   * @returns the result.
   */
  convertGrid(gridId: ComponentId, kind: string): Promise<OpenResult> {
    const grid = this.component(gridId)
    if (grid?.kind !== GRID_KIND) return Promise.resolve({ status: 'rejected', reason: 'unsupported' })
    return this.startKind(kind, { cardId: grid.cardId }, { replaces: gridId })
  }

  private startKind(kind: string, target: Destination, place: NewTabPlace): Promise<OpenResult> {
    const type = this.options.registry.effective(kind)
    if (type?.isInGrid !== true) return Promise.resolve({ status: 'rejected', reason: 'unsupported' })
    const start: ErasedNewComponent = { kind, mode: 'init', init: context => Promise.resolve(type.start(context)) }
    return this.addNew(target, start, true, place)
  }

  /**
   * 复制页签 (卡片实现规格 10.4): a new tab of the same kind right of this one, shown and given the keyboard. Its content
   * is a new one, from the kind's `start` near this tab (a conversation's workspace), not a copy of this tab's.
   * @param tabId - a tab of an open card.
   * @returns the result; unsupported for a kind with no `start`.
   */
  duplicateTab(tabId: ComponentId): Promise<OpenResult> {
    const tab = this.component(tabId)
    const type = tab === undefined ? undefined : this.options.registry.effective(tab.kind)
    if (tab === undefined || type?.hasStart !== true) return Promise.resolve({ status: 'rejected', reason: 'unsupported' })
    const start: ErasedNewComponent = {
      kind: tab.kind, host: tab.hostId, mode: 'init', init: context => Promise.resolve(type.start(context)),
    }
    return this.addNew({ cardId: tab.cardId }, start, true, { rightOf: tabId })
  }

  /**
   * Run again a tab's `init` that failed: the tab is still there, with what its starting view holds (K12).
   * @param placeholderId - the failed tab.
   */
  retryStart(placeholderId: ComponentId): void {
    const placeholder = this.placeholders.get(placeholderId)
    if (placeholder === undefined || !this.failedStarts.has(placeholderId)) return
    this.failedStarts.delete(placeholderId)
    this.bumpLocal()
    void this.settle(this.runInit(placeholder))
  }

  /**
   * Keep the tabs that failed to be made while their host was cut off waiting on it: back, they run their `init` again;
   * unreachable, they fail. Until this follows, such a tab fails at once.
   * @returns the disposer.
   */
  followHostLinks(): () => void {
    const watches = new Map<string, () => void>()
    this.hostWatches = watches
    for (const placeholderId of this.startsAwaitingHost) {
      const placeholder = this.placeholders.get(placeholderId)
      if (placeholder !== undefined) this.watchHostOf(placeholder)
    }
    return () => {
      for (const release of watches.values()) release()
      watches.clear()
      if (this.hostWatches === watches) this.hostWatches = undefined
    }
  }

  /**
   * Whether a tab's `init` failed and waits for a retry (「没建成，请重试」).
   * @param placeholderId - a tab being made.
   * @returns true while it waits.
   */
  hasFailedStart(placeholderId: ComponentId): boolean {
    return this.failedStarts.has(placeholderId)
  }

  reveal(target: CardId | ComponentId, options: RevealOptions): Promise<OpenResult> {
    return this.settle(this.enqueue(() => this.revealStep(target, options, 'switch')))
  }

  /**
   * Aim the camera at a card: it goes to the middle even when it is in sight, and becomes the focused one. The keyboard
   * stays where it is.
   * @param cardId - the card.
   * @returns the outcome.
   */
  aimAt(cardId: CardId): Promise<OpenResult> {
    return this.settle(this.enqueue(() => this.revealStep(cardId, { userInitiated: true, focus: false }, 'aim')))
  }

  /**
   * Finish the open waiting for a pick: bring the picked tab to the user.
   * @param componentId - one of the candidates.
   * @returns the reveal's result; rejected when it is not a candidate of the waiting open.
   */
  pickOpenChoice(componentId: ComponentId): Promise<OpenResult> {
    const isCandidate = this.openChoice.getSnapshot()?.candidates.some(candidate => candidate.componentId === componentId) ?? false
    if (!isCandidate) return Promise.resolve({ status: 'rejected', reason: 'invalid-target' })
    const tellPicked = this.tellPicked
    this.tellPicked = undefined
    this.openChoice.set(undefined)
    const revealed = this.reveal(componentId, { userInitiated: true, focus: true })
    void revealed.then(
      (result) => { tellPicked?.(result.status === 'revealed' ? { cardId: result.cardId, componentId: result.componentId } : undefined) },
      () => { tellPicked?.(undefined) },
    )
    return revealed
  }

  /**
   * The tabs of a canvas's open cards that have not finished something, as their kinds report it now; the confirmation
   * before deleting the canvas lists them (C7).
   * @param canvasId - the canvas, shown or not.
   * @returns the tabs, card by card.
   */
  unfinishedOn(canvasId: CanvasId): readonly UnfinishedTab[] {
    const unfinished: UnfinishedTab[] = []
    const openCards = [...this.stored.cards.values()].filter(card => card.canvasId === canvasId && card.status === 'open')
    for (const card of openCards) {
      for (const component of this.componentsOf(card.id)) {
        const work = this.unfinishedOf(component.id)
        if (work !== undefined) unfinished.push({ cardId: card.id, componentId: component.id, work })
      }
    }
    return unfinished
  }

  unfinishedOf(componentId: ComponentId): UnfinishedWork | undefined {
    const component = this.component(componentId)
    if (component === undefined) return undefined
    const place = { id: component.id, cardId: component.cardId, hostId: component.hostId }
    return this.options.registry.effective(component.kind)?.unfinished(place, component.state)?.getSnapshot()
  }

  /** Give up the open waiting for a pick: nothing moves. */
  dismissOpenChoice(): void {
    this.openChoice.set(undefined)
    this.tellPicked?.(undefined)
    this.tellPicked = undefined
  }

  close(target: CardId | ComponentId): Promise<boolean> {
    return this.settle(this.queueClose(target))
  }

  /**
   * Close a card or a tab as the user asked here: settles once it is closed in this window, while the write goes on
   * to the Host and waits for it while it is away (卡片实现规格 8.1: the undo bar comes with the card going, S16 一).
   * @param target - the card or the tab.
   * @returns whether it closed.
   */
  async closeHere(target: CardId | ComponentId): Promise<boolean> {
    const { result, written } = await this.queueClose(target)
    written.catch((error: unknown) => {
      // A refused write has reverted in the records, so the window shows again what the Host keeps.
      console.error(`canvas: the Host refused closing ${target}; it is undone here`, error)
    })
    return result
  }

  /**
   * Whether a close of this component or its card is queued and not done yet.
   * @param focus - the focused component.
   * @returns true while it is closing.
   */
  isClosing(focus: FocusTarget): boolean {
    return this.closing.has(focus.componentId) || this.closing.has(focus.cardId)
  }

  /**
   * A committed component.
   * @param componentId - the component.
   * @returns its record, or undefined when there is none.
   */
  component(componentId: ComponentId): ComponentRecord | undefined {
    return this.stored.components.get(componentId)
  }

  /**
   * The keyboard focus requests of a component; created on first use.
   * @param componentId - the component.
   * @returns its request counter.
   */
  focusRequestOf(componentId: ComponentId): ValueSource<FocusRequest> {
    const existing = this.focusRequests.get(componentId)
    if (existing !== undefined) return existing
    const sameRequest = (left: FocusRequest, right: FocusRequest): boolean => left.seq === right.seq && left.taken === right.taken
    const created = new ValueSource<FocusRequest>({ seq: 0, taken: 0 }, sameRequest)
    this.focusRequests.set(componentId, created)
    return created
  }

  /**
   * Make a component the focused one (a click on a card's header or tab, a pointer or focus inside its body, or the
   * body's own claim). Only an explicit user gesture on the header or a tab asks its body to take the keyboard.
   * @param target - the component, or undefined for the empty canvas.
   * @param requestKeyboard - whether this is a header or tab click.
   */
  focus(target: FocusTarget | undefined, requestKeyboard: boolean): void {
    // Only the tab a card shows can hold the focus, so ⌘W never closes a tab the user cannot see.
    if (target !== undefined && !this.isShown(target)) return
    this.focused.set(target)
    if (target === undefined) return
    this.raise(target.cardId)
    if (requestKeyboard) this.requestKeyboard(target.componentId)
  }

  /**
   * Fill the canvas with a card. The maximized card is the focused one, so shortcuts act on the card in sight.
   * @param cardId - an open card.
   */
  maximize(cardId: CardId): void {
    const card = this.openCard(cardId)
    if (card === undefined) return
    this.maximized.set(cardId)
    const shown = this.shownTabOf(card)
    if (shown !== undefined) this.focus({ cardId, componentId: shown }, false)
  }

  /** Put a maximized card back in its place on the canvas. */
  restore(): void {
    this.maximized.set(undefined)
  }

  /**
   * Record that a body put the keyboard focus into itself.
   * @param componentId - the component.
   * @param seq - the request it answered.
   */
  focusTaken(componentId: ComponentId, seq: number): void {
    const source = this.focusRequestOf(componentId)
    const current = source.getSnapshot()
    if (seq <= current.taken) return
    source.set({ seq: current.seq, taken: Math.min(seq, current.seq) })
  }

  /**
   * Show a tab of a card: a committed one is written as the card's `selected`, a placeholder is shown from memory.
   * @param cardId - the card.
   * @param tabId - the tab.
   * @returns the write.
   */
  selectTab(cardId: CardId, tabId: ComponentId): Promise<void> {
    if (this.placeholders.get(tabId)?.cardId === cardId) {
      this.placeholderSelection.set(cardId, tabId)
      this.bumpLocal()
      return NOTHING_WRITTEN
    }
    const card = this.cardRecord(cardId)
    const isTab = this.componentsOf(cardId).some(component => component.id === tabId)
    if (card === undefined || !isTab) return NOTHING_WRITTEN
    this.dropPlaceholderSelection(cardId)
    if (card.selected === tabId) return NOTHING_WRITTEN
    return this.write([{ type: 'card', value: { ...card, selected: tabId } }])
  }

  /**
   * Move or resize a card.
   * @param cardId - the card.
   * @param moved - only the sides the gesture moved, so a size another window set while this one dragged stays.
   * @returns the write.
   */
  moveCard(cardId: CardId, moved: Partial<WorldRect>): Promise<void> {
    const card = this.cardRecord(cardId)
    if (card === undefined) return NOTHING_WRITTEN
    return this.write([{ type: 'card', value: { ...card, ...storedFieldsOf(moved, this.fitScale()) } }])
  }

  /**
   * Open a closed card again just as it was (卡片实现规格 8.1 第 6 条): its place, size, tabs, shown tab and pin, on top,
   * as the focused card with the keyboard in its shown tab; a maximized card is restored first. The undo of a card
   * close and ⇧⌘T.
   * @param cardId - a closed card of the canvas shown.
   * @returns the write; nothing for a card that is not closed or is on another canvas.
   */
  reopenCard(cardId: CardId): Promise<void> {
    const card = this.cardRecord(cardId)
    if (card?.status !== 'closed' || card.canvasId !== this.currentCanvasId()) return NOTHING_WRITTEN
    const { closedAt: _closedAt, ...rest } = card
    const opened: CardRecord = { ...rest, status: 'open', z: this.topZ() + 1 }
    // A maximized card would hide the one coming back (8.1 第 5 条): it goes back to its place first.
    this.restore()
    const written = this.write([{ type: 'card', value: opened }])
    const shown = this.shownTabOf(opened)
    if (shown !== undefined) {
      this.focused.set({ cardId, componentId: shown })
      this.requestKeyboard(shown)
    }
    this.bringIntoView(opened, 'show')
    return written
  }

  /**
   * The card of the canvas shown closed last, for ⇧⌘T.
   * @returns its id; undefined when none of its cards is closed.
   */
  lastClosedCard(): CardId | undefined {
    const closed = this.canvasCards().filter(card => card.status === 'closed')
    const [latest] = closed.toSorted((first, second) => (second.closedAt ?? 0) - (first.closedAt ?? 0))
    return latest?.id
  }

  /**
   * Where a canvas's cards that sit in its world are drawn, pinned ones left out.
   * @param range - the canvas and its range in this window.
   * @returns each card's place with its id.
   */
  worldPlacesOn({ canvasId, extent }: RangedCanvas): (WorldRect & { readonly id: CardId })[] {
    const scale = fitScaleOf(extent.base, extent.bounds)
    return this.worldCardsOn(canvasId).filter(card => this.isDrawn(card)).map(card => ({ ...this.drawnRectOf(card, scale), id: card.id }))
  }

  /**
   * Where a canvas's cards outside a range would go if the canvas changed to it (S14 三): the canvas modes ask this
   * before changing, and ask the user first when anything moves. It reads where the cards are drawn, which the change
   * stores first ({@link drawnPlaceChanges}).
   * @param range - the canvas and its range in this window.
   * @param bounds - the new range.
   * @returns the moves, none when every card is inside.
   */
  planFitInto({ canvasId, extent }: RangedCanvas, bounds: CanvasBounds): FitMove<CardId>[] {
    const scale = fitScaleOf(extent.base, extent.bounds)
    const open = this.worldCardsOn(canvasId).filter(card => card.status === 'open')
    return planFitInto(open.map(card => ({ id: card.id, rect: this.drawnRectOf(card, scale) })), bounds)
  }

  /**
   * The writes that store a canvas's cards where this window draws them, for a change of mode to go with in one write:
   * the base they are scaled from goes, and they stay where the user sees them (S14 三「换回无限画布：卡都不动，位置只有
   * 一份」). Whole pixels, as cards are laid out, so changing back and forth gathers no fractions; a card held at its
   * least size keeps that size. None for a card drawn as stored.
   * @param range - the canvas and its range in this window.
   * @returns the card writes.
   */
  drawnPlaceChanges({ canvasId, extent }: RangedCanvas): CanvasChange[] {
    const scale = fitScaleOf(extent.base, extent.bounds)
    const changes: CanvasChange[] = []
    for (const card of this.worldCardsOn(canvasId)) {
      if (card.status === 'closed') continue
      const drawn = this.drawnRectOf(card, scale)
      const kept = { x: Math.round(drawn.x), y: Math.round(drawn.y), w: Math.round(drawn.w), h: Math.round(drawn.h) }
      if (sameRect(kept, rectOf(card))) continue
      changes.push({ type: 'card', value: { ...card, ...kept } })
    }
    return changes
  }

  /**
   * Move a canvas's cards in one write, as a change of mode moves them in (S14 三); one that lies over cards comes on
   * top. The range they were just laid out in is the canvas's own now, so they are stored where they are drawn.
   * @param canvasId - the canvas.
   * @param moves - from {@link planFitInto}, once the mode is changed.
   * @returns the write.
   */
  moveCards(canvasId: CanvasId, moves: readonly FitMove<CardId>[]): Promise<void> {
    let topZ = this.topZ(canvasId)
    const changes: CanvasChange[] = []
    for (const move of moves) {
      const card = this.stored.cards.get(move.id)
      if (card === undefined) continue
      if (move.isOnTop) topZ += 1
      const z = move.isOnTop ? topZ : card.z
      changes.push({ type: 'card', value: { ...card, x: move.rect.x, y: move.rect.y, z } })
    }
    return changes.length === 0 ? NOTHING_WRITTEN : this.write(changes)
  }

  /**
   * Whether one card can be merged into another as tabs (spec 4-09): both open in the world, neither pinned nor
   * maximized nor still holding a tab that is being created, and the dragged one has a tab to give.
   * @param sourceId - the card dragged.
   * @param targetId - the card under the pointer.
   * @returns true when the merge may go ahead.
   */
  canMerge(sourceId: CardId, targetId: CardId): boolean {
    return this.componentsOf(sourceId).length > 0 && this.canTakeFrom(sourceId, targetId)
  }

  /**
   * Whether a tab dragged out of its card can go into another card (卡片设计稿 动画二): the tab is a stored one and
   * both cards take part in a merge.
   * @param tabId - the tab dragged.
   * @param targetId - the card under the pointer.
   * @returns true when the tab may go in.
   */
  canMergeTab(tabId: ComponentId, targetId: CardId): boolean {
    const tab = this.component(tabId)
    return tab !== undefined && this.canTakeFrom(tab.cardId, targetId)
  }

  /**
   * Merge a card into another as tabs (spec 4-09): unmerged tabs follow the target’s tabs in strip order, the
   * target comes to the front showing the tab the merged card showed, with the focus and the keyboard, and the merged
   * card goes. One write, so all of it lands or none of it does; a refused merge puts the focus back on the dragged
   * card, which its tab never left.
   * @param sourceId - the card dragged.
   * @param targetId - the card it was dropped on.
   * @returns the write.
   */
  mergeCard(sourceId: CardId, targetId: CardId): Promise<void> {
    return this.settle(this.enqueue(() => this.moveInto(sourceId, targetId)))
  }

  /**
   * Move one tab dragged out of its card into another card, after its last tab, and show it there (卡片设计稿 动画二);
   * the kind can merge it into a matching tab, as when merging a card.
   * @param tabId - the tab dragged.
   * @param targetId - the card it was dropped on.
   * @returns the write.
   */
  mergeTab(tabId: ComponentId, targetId: CardId): Promise<void> {
    return this.settle(this.enqueue(() => {
      const tab = this.component(tabId)
      if (!tab) return { result: undefined, written: NOTHING_WRITTEN }
      return this.moveInto(tab.cardId, targetId, tabId)
    }))
  }

  /**
   * Move a tab to another place in its own strip.
   * @param tabId - the tab dragged.
   * @param before - the tab it now comes before; null for the end.
   * @returns the write.
   */
  moveTab(tabId: ComponentId, before: ComponentId | null): Promise<void> {
    const tab = this.component(tabId)
    if (tab === undefined || this.openCard(tab.cardId) === undefined || before === tabId) return NOTHING_WRITTEN
    return this.write([{ type: 'move-tab', id: tabId, sourceId: tab.cardId, cardId: tab.cardId, before }])
  }

  /**
   * Take a tab out of its card into a new card of its own, at the front, with the focus (卡片设计稿 动画二). One write:
   * the new card, then the tab moved into it; the card it left keeps its other tabs. A refused write leaves the tab
   * where it was, with the focus.
   * @param tabId - the tab dragged out.
   * @param rect - where the new card goes, as large as the card the tab left (owner 2026-12-16).
   * @returns the write.
   */
  detachTab(tabId: ComponentId, rect: WorldRect): Promise<void> {
    const tab = this.component(tabId)
    const source = tab === undefined ? undefined : this.openCard(tab.cardId)
    const isSoleTab = source !== undefined && this.componentsOf(source.id).length < 2
    if (tab === undefined || source === undefined || isSoleTab || isPinned(source)) return NOTHING_WRITTEN
    const card: CardRecord = {
      id: this.newComponentCardId(), canvasId: this.currentCanvasId(), ...this.storedRectOf(rect), z: this.topZ() + 1, status: 'open',
    }
    const written = this.write([{ type: 'card', value: card }, { type: 'move-tab', id: tabId, sourceId: source.id, cardId: card.id, before: null }])
    this.focus({ cardId: card.id, componentId: tabId }, true)
    return written.catch((error: unknown) => {
      this.restoreDroppedFocus({ cardId: source.id, componentId: tabId })
      throw error
    })
  }

  /**
   * Rename a tab (卡片实现规格 4.2 重命名): what the user typed becomes its name, cut to 60 characters; nothing typed, or
   * the name its kind gives, gives the tab back the kind's name.
   * @param tabId - a stored tab.
   * @param typed - what the user typed.
   * @param given - the name its kind gives it now (a Session's name, else the kind's name).
   * @returns the write; nothing when the name does not change.
   */
  renameTab(tabId: ComponentId, typed: string, given: string): Promise<void> {
    const tab = this.component(tabId)
    if (tab === undefined) return NOTHING_WRITTEN
    const name = tabNameWithin(typed.trim())
    const alias = name === '' || name === given ? null : name
    if ((tab.alias ?? null) === alias) return NOTHING_WRITTEN
    return this.write([{ type: 'component-alias', id: tabId, alias }])
  }

  /**
   * 拆成新卡 (卡片实现规格 10.4): the tab goes into a new card as large as its card, right of it, top edges level, in the
   * first free spot rightwards; the new card comes to the front with the focus. As a drag out, in one write.
   * @param tabId - a tab of an open card with other tabs.
   * @returns the write; nothing for the only tab of a card or a tab of a pinned card.
   */
  splitTab(tabId: ComponentId): Promise<void> {
    const tab = this.component(tabId)
    const source = tab === undefined ? undefined : this.openCard(tab.cardId)
    if (source === undefined) return NOTHING_WRITTEN
    const others = this.worldCards().filter(card => card.status !== 'closed').map(card => this.drawnRectOf(card))
    const sourceRect = this.drawnRectOf(source)
    return this.detachTab(tabId, placeBeside({ w: sourceRect.w, h: sourceRect.h }, sourceRect, others, this.bounds()))
  }

  /**
   * 关闭其他页签 (卡片实现规格 8.3): every other tab of the card closes in one write, the tabs being made there too, and
   * the kept tab is shown with the focus. Whether to ask first is the caller's: it lists what is unfinished.
   * @param tabId - the tab to keep.
   * @returns the write.
   */
  closeOtherTabs(tabId: ComponentId): Promise<void> {
    return this.settle(this.enqueue(() => {
      const tab = this.component(tabId)
      const card = tab === undefined ? undefined : this.openCard(tab.cardId)
      if (card === undefined) return { result: undefined, written: NOTHING_WRITTEN }
      const withdrawn = this.placeholdersOf(card.id).map(placeholder => this.withdraw(placeholder))
      const closes: CanvasChange[] = this.componentsOf(card.id)
        .filter(component => component.id !== tabId)
        .map(component => ({ type: 'close-tab', id: component.id, keepsCard: false }))
      const written = this.write([...closes, { type: 'card', value: { ...card, selected: tabId } }])
      this.focus({ cardId: card.id, componentId: tabId }, true)
      return { result: undefined, written: Promise.all([written, ...withdrawn]).then(() => undefined) }
    }))
  }

  /** Whether a card's tabs can go into another card: both open in the world, neither pinned nor maximized nor creating. */
  private canTakeFrom(sourceId: CardId, targetId: CardId): boolean {
    if (sourceId === targetId) return false
    const isMergeable = (card: CardRecord | undefined): card is CardRecord => card !== undefined
      && !isPinned(card) && this.maximized.getSnapshot() !== card.id && !this.hasPlaceholders(card.id)
    return isMergeable(this.openCard(sourceId)) && isMergeable(this.openCard(targetId))
  }

  /**
   * For each tab entering a card, decide whether to append it or which existing tab to merge it into.
   * Preview and release each use the latest records because the destination can change during a drag.
   * @param sourceId - card giving up the tabs.
   * @param tabIds - tabs in their strip order.
   * @param targetId - card receiving them.
   * @param shown - incoming tab to select, or its survivor when merged.
   * @returns the moves and merges in order, with only changed states.
   */
  planIntoCard(sourceId: CardId, tabIds: readonly ComponentId[], targetId: CardId, shown: ComponentId): IntoCardPlan {
    const present = this.componentsOf(targetId)
    const moved: ComponentId[] = []
    const merged: Array<SameContentMerge & { readonly incoming: ComponentId }> = []
    let selected = shown
    for (const id of tabIds) {
      const tab = this.component(id)
      if (!tab || tab.cardId !== sourceId) continue
      const type = this.options.registry.effective(tab.kind)
      const match = type && this.mergeIn(present, type, tab.hostId, tab.state)
      if (!match) {
        moved.push(id)
        present.push(tab)
        continue
      }
      merged.push({ incoming: id, ...match })
      if (id === shown) selected = match.kept
    }
    return { moved, merged, shown: selected }
  }

  private moveInto(sourceId: CardId, targetId: CardId, tabId?: ComponentId): StepOutcome<void> {
    const source = this.openCard(sourceId)
    const shown = tabId ?? (source && this.selectedOf(source))
    if (!shown || !this.canTakeFrom(sourceId, targetId)) return { result: undefined, written: NOTHING_WRITTEN }
    const tabIds = tabId === undefined ? this.componentsOf(sourceId).map(tab => tab.id) : [tabId]
    const plan = this.planIntoCard(sourceId, tabIds, targetId, shown)
    const changes: CanvasChange[] = plan.moved.map(id => ({ type: 'move-tab', id, sourceId, cardId: targetId, before: null }))
    const mergedStates = new Map<ComponentId, JsonValue>()
    for (const merge of plan.merged) {
      const incoming = this.component(merge.incoming)
      const kept = this.component(merge.kept)
      if (!incoming || !kept) return { result: undefined, written: NOTHING_WRITTEN }
      const prior = mergedStates.get(kept.id)
      changes.push({
        type: 'merge-tab',
        incoming: { id: incoming.id, cardId: sourceId, state: incoming.state },
        kept: { id: kept.id, cardId: targetId, state: prior === undefined ? kept.state : prior },
        ...merge.state === undefined ? {} : { state: merge.state },
      })
      if (merge.state !== undefined) mergedStates.set(kept.id, merge.state)
    }
    changes.push({ type: 'card-patch', id: targetId, fields: { selected: plan.shown, z: this.topZ() + 1 } })
    const written = this.write(changes)
    const landed = { cardId: targetId, componentId: plan.shown }
    this.focus(landed, true)
    return { result: undefined, written: written.catch((error: unknown) => {
      this.restoreDroppedFocus({ cardId: sourceId, componentId: shown }, landed)
      throw error
    }) }
  }

  /**
   * After a refused move: the revert has brought the focus back with the tab to the card it never left, or dropped it;
   * either way that card comes to the front and its body takes the keyboard again. A focus on anything else is the
   * user's own since the release, and stays.
   */
  private restoreDroppedFocus(target: FocusTarget, landed?: FocusTarget): void {
    const focus = this.focused.getSnapshot()
    if (focus === undefined || sameFocus(focus, target) || sameFocus(focus, landed)) this.focus(target, true)
  }

  /**
   * Rename a card (S7 重命名卡片): what the user typed becomes its name, cut like a tab's, and stops following its tabs;
   * nothing typed, or the name its tabs give, gives it back that one.
   * @param cardId - the card.
   * @param typed - what the user typed.
   * @returns the write; nothing when the name does not change.
   */
  renameCard(cardId: CardId, typed: string): Promise<void> {
    const card = this.cardRecord(cardId)
    if (card === undefined) return NOTHING_WRITTEN
    const { name: _given, ...unnamed } = card
    const fromTabs = this.tabsCardNameOf(cardId)
    const name = tabNameWithin(typed.trim())
    const isGiven = name !== '' && name !== fromTabs
    if ((card.name ?? '') === (isGiven ? name : '')) return NOTHING_WRITTEN
    return this.write([{ type: 'card', value: isGiven ? { ...unnamed, name } : unnamed }])
  }

  /**
   * Fold a card's tab strip to the tab shown and 「⌄ n」, or open it again (卡片实现规格 21).
   * @param cardId - the card.
   * @param isCollapsed - whether the strip is folded.
   * @returns the write; nothing when it already is.
   */
  collapseTabStrip(cardId: CardId, isCollapsed: boolean): Promise<void> {
    const card = this.cardRecord(cardId)
    if (card === undefined || (card.tabStripCollapsed === true) === isCollapsed) return NOTHING_WRITTEN
    const { tabStripCollapsed: _collapsed, ...open } = card
    return this.write([{ type: 'card', value: isCollapsed ? { ...open, tabStripCollapsed: true } : open }])
  }

  /**
   * Pin a card to the screen, or move a pinned card on it.
   * @param cardId - the card.
   * @param pinned - where it stays on the screen, and at what scale.
   * @returns the write.
   */
  pinCard(cardId: CardId, pinned: PinnedPlace): Promise<void> {
    const card = this.cardRecord(cardId)
    if (card === undefined) return NOTHING_WRITTEN
    return this.write([{ type: 'card', value: { ...card, pinned } }])
  }

  /**
   * Put a pinned card back in the world where it is seen; when it would cover another card it goes to the nearest
   * free spot, as a card opened at a point does (placeNear), so it stays where the user looks.
   * @param cardId - the card.
   * @param seen - its world rectangle under the current camera.
   * @returns the write.
   */
  unpinCard(cardId: CardId, seen: WorldRect): Promise<void> {
    const card = this.cardRecord(cardId)
    if (card === undefined) return NOTHING_WRITTEN
    const others = this.worldCards().filter(other => other.id !== cardId && other.status === 'open').map(other => this.drawnRectOf(other))
    const spot = placeNear({ w: seen.w, h: seen.h }, seen, others, this.bounds())
    const { pinned: _pinned, ...rest } = card
    return this.write([{ type: 'card', value: { ...rest, ...this.storedRectOf(spot) } }])
  }

  /**
   * Replace a component's state after its kind's schema accepts it.
   * @param componentId - the component.
   * @param state - the new state.
   * @returns whether the change was accepted, or why it was reverted.
   * @throws {HarnessError} `OA_CANVAS_INVALID_STATE` when the state does not fit the kind.
   */
  async setState(componentId: ComponentId, state: unknown): Promise<ComponentWriteResult> {
    const component = this.options.records.getSnapshot().components.get(componentId)
    if (component === undefined) return { status: 'rejected', reason: 'missing' }
    const parsed = this.options.registry.effective(component.kind)?.parse(state)
    if (parsed?.ok !== true) throw new HarnessError(`canvas: state does not fit kind "${component.kind}"`, OA_CANVAS_INVALID_STATE)
    try {
      await this.write([{ type: 'component-state', id: componentId, state: jsonOf(parsed.state) }])
      return { status: 'written' }
    } catch (error) {
      if (!(error instanceof HarnessError)) throw error
      if (error.code === OA_CANVAS_OUTBOX_FULL) return { status: 'rejected', reason: 'outbox-full' }
      if (error.code === OA_CANVAS_STORE_FAILED || error.code === OA_CANVAS_WRITE_REFUSED) {
        return { status: 'rejected', reason: 'refused' }
      }
      throw error
    }
  }

  /**
   * The placeholder of a create view.
   * @param id - the placeholder id.
   * @returns the placeholder, or undefined once it is gone.
   */
  placeholder(id: ComponentId): Placeholder | undefined {
    return this.placeholders.get(id)
  }

  /**
   * The context a create view gets.
   * @param placeholder - its placeholder.
   * @returns the create context.
   */
  createContextOf(placeholder: Placeholder): ComponentCreateContext {
    return {
      canvasId: this.currentCanvasId(),
      cardId: placeholder.cardId,
      host: placeholder.hostId,
      near: placeholder.near,
      signal: placeholder.controller.signal,
    }
  }

  // ---- queue -------------------------------------------------------------------------------------------------------

  private enqueue<T>(step: () => StepOutcome<T>): Promise<StepOutcome<T>> {
    const result = this.queue.then(step)
    this.queue = result.catch(() => undefined)
    return result
  }

  private async settle<T>(pending: Promise<StepOutcome<T>>): Promise<T> {
    const { result, written } = await pending
    await written
    return result
  }

  private queueClose(target: CardId | ComponentId): Promise<StepOutcome<boolean>> {
    this.closing.add(target)
    return this.enqueue(() => {
      this.closing.delete(target)
      return this.closeStep(target)
    })
  }

  // ---- open --------------------------------------------------------------------------------------------------------

  private acceptorOf(request: OpenScene): { readonly ok: true; readonly type: ErasedComponentType; readonly state: unknown }
    | { readonly ok: false; readonly reason: 'no-acceptor' | 'unsupported' } {
    const host = request.host ?? this.options.localHost
    let hasAcceptor = false
    for (const type of this.options.registry.inForce()) {
      const accepted = type.accept(request.scene, request.target, host)
      if (accepted === undefined) {
        hasAcceptor ||= type.acceptsScene(request.scene)
        continue
      }
      return { ok: true, type, state: accepted }
    }
    return { ok: false, reason: hasAcceptor ? 'unsupported' : 'no-acceptor' }
  }

  private openStep(request: OpenScene, options: OpenOptions): StepOutcome<OpenResult> {
    const acceptor = this.acceptorOf(request)
    if (!acceptor.ok) {
      this.options.notifyUnsupported()
      return { result: { status: 'rejected', reason: acceptor.reason }, written: NOTHING_WRITTEN }
    }
    const parsed = acceptor.type.parse(acceptor.state)
    if (!parsed.ok) return { result: { status: 'rejected', reason: 'invalid-target' }, written: NOTHING_WRITTEN }
    const hostId = this.hostFor(acceptor.type, request.host)
    const fromCard = options.from === undefined ? undefined : this.cardOfComponent(options.from)
    const nearCard = options.near ?? fromCard?.id
    if (options.inNewCard === true) {
      // Asked for a second card of what is open already (S12 5.1): no pick, no link, no reveal of the one open.
      if (options.userInitiated) this.dismissOpenChoice()
      // Beside the focused card, or in the middle of the view when none has the focus (S12 一).
      const placement: Placement = nearCard === undefined ? { isInViewCentre: true } : { nearCard }
      return this.placeAnew(acceptor.type, parsed.state, hostId, { placement }, options.userInitiated)
    }
    // ⇧ 点 and a middle click always open it anew (S9 规则表「新卡开在哪」), so they are decided before anything already
    // showing it is looked at: no pick among the cards that show it, no reveal of the one that does.
    const isAlwaysNew = options.alwaysNew === true
    // A newer open of the user's makes a waiting pick stale. Only the user is asked: a background open (an agent's)
    // reveals one of the cards as before and moves nothing.
    if (options.userInitiated) {
      this.dismissOpenChoice()
      const shownInOpenCards = isAlwaysNew ? [] : this.sameComponents(this.currentCanvasId(), acceptor.type, hostId, parsed.state)
        .filter(component => this.openCard(component.cardId) !== undefined)
      if (shownInOpenCards.length > 1) return this.offerChoice(shownInOpenCards)
    }
    const explicit = options.card === undefined ? undefined : this.openCard(options.card)
    const item = options.from === undefined ? undefined : this.links.openingOf(options.from, request.scene)
    const source: OpenSource | undefined = options.from === undefined || item === undefined ? undefined : { from: options.from, item }
    if (explicit !== undefined && isAlwaysNew && source !== undefined) {
      return this.arrived(this.openIntoCard(explicit, acceptor.type, hostId, parsed.state, options.userInitiated, source), source, options)
    }
    const end = options.from === undefined || explicit !== undefined || isAlwaysNew
      ? undefined
      : this.links.destinationOf({ from: options.from, scene: request.scene, open: { request } })
    if (source?.item.listing !== undefined && end?.kind === 'switch') {
      const shown = this.component(end.place.componentId)
      if (shown !== undefined) {
        this.links.noteLinkedOpen()
        const revealed = this.revealComponent(shown, options.userInitiated, options.userInitiated, { move: 'browse' })
        return this.arrived(revealed, source, options)
      }
    }
    const from = explicit === undefined ? options.from : undefined
    const linked = from === undefined ? undefined : this.links.routeOf(from, request.scene, isAlwaysNew)
    if (linked === undefined) {
      const target: ResolvedDestination = explicit === undefined ? { placement: { nearCard } } : { card: explicit }
      if (isAlwaysNew) return this.placeAnew(acceptor.type, parsed.state, hostId, target, options.userInitiated)
      return this.placeState(acceptor.type, parsed.state, hostId, target, options.userInitiated)
    }
    // The user opening by a rule is shown, the first times, that ⇧ opens a new card instead (卡片实现规格 20).
    if (options.userInitiated && !isAlwaysNew) this.links.noteLinkedOpen()
    const outcome = this.openLinked(linked, acceptor.type, parsed.state, hostId, options.userInitiated, source)
    return source === undefined ? outcome : this.arrived(outcome, source, options)
  }

  /** Where the user's open went lights up; an agent's open in the background lights nothing (S9 L7). */
  private arrived(outcome: StepOutcome<OpenResult>, source: OpenSource, { userInitiated }: OpenOptions): StepOutcome<OpenResult> {
    const { result } = outcome
    const isArrival = result.status === 'opened' || result.status === 'revealed'
    if (userInitiated && isArrival) {
      this.links.noteArrival(result, { componentId: source.from, scene: source.item.scene }, result.status === 'revealed')
    }
    return outcome
  }

  /** Several open cards show what the user opened: keep the pick for the selector, move nothing. */
  private offerChoice(components: readonly ComponentRecord[]): StepOutcome<OpenResult> {
    const zOf = (component: ComponentRecord): number => this.cardRecord(component.cardId)?.z ?? 0
    const candidates = [...components]
      .sort((left, right) => zOf(right) - zOf(left))
      .map(component => ({ cardId: component.cardId, componentId: component.id }))
    this.openChoice.set({ candidates })
    const picked = new Promise<FocusTarget | undefined>((resolve) => { this.tellPicked = resolve })
    return { result: { status: 'choosing', candidates, picked }, written: NOTHING_WRITTEN }
  }

  private addNew(target: Destination, erased: ErasedNewComponent, userInitiated: boolean, place: NewTabPlace = {}): Promise<OpenResult> {
    if (erased.mode === 'state') {
      return this.settle(this.enqueue(() => this.stateStep(erased.kind, erased.state, erased.host, target, userInitiated)))
    }
    const held = this.enqueue(() => this.holdStep(erased, target, userInitiated, place))
    return this.settle(held.then(async ({ result, written }) => {
      if (result.status !== 'held') return { result: result.result, written }
      const placeholder = result.placeholder
      // The init starts only once its placeholder is durable: when that write fails, reconcile has already withdrawn
      // the placeholder and nothing was made that would need releasing. A lost reply may still have stored the pending
      // card, so it is taken back; the Host leaves it alone if it is not there.
      await written.catch((error: unknown) => {
        if (placeholder.isNewCard) this.releaseNewCard(placeholder.cardId).catch(reportWriteFailure)
        throw error
      })
      return this.runInit(placeholder)
    }))
  }

  /** Step ② of a held placeholder: run its `init`, then commit what it gave. */
  private async runInit(placeholder: Placeholder): Promise<StepOutcome<OpenResult>> {
    // An init that throws before returning its promise fails like one that rejects.
    const outcome = await new Promise<unknown>((resolve) => { resolve(placeholder.init(this.createContextOf(placeholder))) }).then(
      (state): StateOutcome => ({ ok: true, state }),
      (error: unknown): StateOutcome => ({ ok: false, error }),
    )
    return this.enqueue(() => this.commitStep(placeholder, outcome))
  }

  private stateStep(
    kind: string, state: unknown, host: HostId | undefined,
    target: Destination, userInitiated: boolean, alwaysNew = false,
  ): StepOutcome<OpenResult> {
    const type = this.options.registry.effective(kind)
    if (type === undefined) return { result: { status: 'rejected', reason: 'unsupported' }, written: NOTHING_WRITTEN }
    const parsed = type.parse(state)
    if (!parsed.ok) return { result: { status: 'rejected', reason: 'invalid-target' }, written: NOTHING_WRITTEN }
    const cardTarget = this.resolveCardTarget(target)
    if (cardTarget === undefined) return { result: { status: 'rejected', reason: 'invalid-target' }, written: NOTHING_WRITTEN }
    const hostId = this.hostFor(type, host)
    if (alwaysNew) return this.placeAnew(type, parsed.state, hostId, cardTarget, userInitiated)
    return this.placeState(type, parsed.state, hostId, cardTarget, userInitiated)
  }

  /** Step ① of an `init` component: decide, and hold the place with a placeholder (in a grid tab's place when it turns one). */
  private holdStep(
    component: ErasedNewComponent & { readonly mode: 'init' },
    target: Destination,
    userInitiated: boolean,
    place: NewTabPlace,
  ): StepOutcome<{ readonly status: 'held'; readonly placeholder: Placeholder } | { readonly status: 'done'; readonly result: OpenResult }> {
    const done = (result: OpenResult): StepOutcome<{ readonly status: 'done'; readonly result: OpenResult }> =>
      ({ result: { status: 'done', result }, written: NOTHING_WRITTEN })
    const type = this.options.registry.effective(component.kind)
    if (type === undefined) return done({ status: 'rejected', reason: 'unsupported' })
    const hostId = this.hostFor(type, component.host)
    const cardTarget = this.resolveCardTarget(target)
    if (cardTarget === undefined) return done({ status: 'rejected', reason: 'invalid-target' })
    const { replaces } = place
    // A grid tab turns once: a second pick of an icon before the first is held finds it taken.
    const isGridLost = replaces !== undefined
      && ('placement' in cardTarget || this.component(replaces)?.cardId !== cardTarget.card.id || this.isReplaced(replaces))
    if (isGridLost) return done({ status: 'rejected', reason: 'invalid-target' })
    const changes: CanvasChange[] = []
    const isNewCard = 'placement' in cardTarget
    const card = isNewCard ? this.newCardRecord(type.defaultSize, cardTarget.placement, 'pending') : cardTarget.card
    const keepsCamera = isNewCard && cardTarget.placement.pointer !== undefined
    if (isNewCard) changes.push({ type: 'card', value: card })
    const focusedHere = this.focused.getSnapshot()
    const placeholder: Placeholder = {
      id: this.newComponentId(),
      cardId: card.id,
      type,
      hostId,
      init: component.init,
      hasStartingView: this.options.hasStartingView(type.implementation),
      replaces,
      rightOf: isNewCard ? undefined : this.tabIn(cardTarget.card.id, place.rightOf),
      isNewCard,
      keepsCamera,
      // A copy is made near the tab it copies, as a pick in a grid is near the grid tab the focus is on.
      near: place.rightOf ?? focusedHere?.componentId,
      userInitiated,
      controller: new AbortController(),
    }
    this.placeholders.set(placeholder.id, placeholder)
    this.placeholderSelection.set(card.id, placeholder.id)
    this.bumpLocal()
    const written = this.write(changes)
    if (userInitiated) {
      this.focused.set({ cardId: card.id, componentId: placeholder.id })
      // A starting view takes the keyboard while its tab is made, so what the user types right away is kept (K12).
      if (placeholder.hasStartingView) this.requestKeyboard(placeholder.id)
      if (!keepsCamera) this.bringIntoView(card, isNewCard ? 'show' : 'switch')
    }
    return { result: { status: 'held', placeholder }, written }
  }

  /** Step ③ of a held placeholder: commit its state, reveal the same content already there, or withdraw. */
  private commitStep(placeholder: Placeholder, outcome: StateOutcome): StepOutcome<OpenResult> {
    // A late result, success or failure, of a placeholder the user already closed changes nothing.
    const isGone = this.placeholders.get(placeholder.id) !== placeholder
    if (isGone) return { result: { status: 'cancelled' }, written: NOTHING_WRITTEN }
    if (!outcome.ok && this.awaitsHost(placeholder)) {
      // Cut off from its host, the tab keeps being made and runs again once the host is back (S7 正在创建).
      this.startsAwaitingHost.add(placeholder.id)
      this.watchHostOf(placeholder)
      this.bumpLocal()
      return { result: { status: 'cancelled' }, written: NOTHING_WRITTEN }
    }
    if (!outcome.ok) {
      // The tab stays, with what was typed into it, and says it could not be made; a retry runs its init again
      // (负责人 12-17: 没建成，请重试). Closing it withdraws it as before.
      this.failedStarts.add(placeholder.id)
      this.bumpLocal()
      return { result: { status: 'cancelled' }, written: NOTHING_WRITTEN.then(() => { throw outcome.error }) }
    }
    if (outcome.state === undefined) return { result: { status: 'cancelled' }, written: this.withdraw(placeholder) }
    const parsed = placeholder.type.parse(outcome.state)
    if (!parsed.ok) return { result: { status: 'rejected', reason: 'invalid-target' }, written: this.withdraw(placeholder) }
    const card = this.storedCard(placeholder.cardId)
    /* v8 ignore next -- reconcile withdraws a placeholder as soon as its card is gone, so it is never committed */
    if (card === undefined) return { result: { status: 'cancelled' }, written: this.withdraw(placeholder) }
    const existing = this.findSame(card.canvasId, placeholder.type, placeholder.hostId, parsed.state)
    if (existing !== undefined && card.canvasId !== this.currentCanvasId()) {
      // The same content is already on the canvas the user left: it is the focus there, and nothing moves here.
      if (placeholder.userInitiated) this.holdFocusOn(card.canvasId, { cardId: existing.cardId, componentId: existing.id })
      return { result: { status: 'revealed', cardId: existing.cardId, componentId: existing.id }, written: this.withdraw(placeholder) }
    }
    if (existing !== undefined) {
      const withdrawn = this.withdraw(placeholder)
      const revealed = this.revealComponent(existing, placeholder.userInitiated, placeholder.userInitiated)
      return { result: revealed.result, written: Promise.all([withdrawn, revealed.written]).then(() => undefined) }
    }
    this.dropPlaceholder(placeholder)
    const committed = this.commitInto(card, placeholder.type, placeholder.hostId, parsed.state, placeholder.userInitiated, {
      replacing: placeholder.id, replacesTab: this.tabIn(card.id, placeholder.replaces), rightOf: this.tabIn(card.id, placeholder.rightOf),
      keepsCamera: placeholder.keepsCamera,
    })
    if (!placeholder.isNewCard) return committed
    // The pending card was written for this tab alone: when its write fails the card is taken back (review R5). The
    // write may have landed even so (a lost reply), and then the Host keeps the opened card (review S3).
    const written = committed.written.catch((error: unknown) => {
      this.releaseNewCard(placeholder.cardId).catch(reportWriteFailure)
      throw error
    })
    return { result: committed.result, written }
  }

  /** Steps 2–9 for a checked state: reveal the same content, or commit it into a card. */
  private placeState(
    type: ErasedComponentType, state: unknown, hostId: HostId | undefined,
    target: ResolvedDestination, userInitiated: boolean,
  ): StepOutcome<OpenResult> {
    const existing = this.findSame(this.currentCanvasId(), type, hostId, state)
    if (existing !== undefined) return this.revealComponent(existing, userInitiated, userInitiated)
    return this.placeAnew(type, state, hostId, target, userInitiated)
  }

  /** A new placement bypasses canvas-wide lookup. Tabs in the destination can still merge. */
  private placeAnew(
    type: ErasedComponentType, state: unknown, hostId: HostId | undefined,
    target: ResolvedDestination, userInitiated: boolean,
  ): StepOutcome<OpenResult> {
    if ('card' in target) {
      return this.openIntoCard(target.card, type, hostId, state, userInitiated)
    }
    const card = this.newCardRecord(type.defaultSize, target.placement, 'pending', target.newCardId)
    const keepsCamera = target.placement.pointer !== undefined
    return this.commitInto(card, type, hostId, state, userInitiated, { isNewCard: true, keepsCamera })
  }

  /**
   * Search only the destination card. As in 1.x, a link must open there even if another card shows the same
   * content (link routing decision, 2026-12-17).
   */
  private openIntoCard(
    card: CardRecord, type: ErasedComponentType, hostId: HostId | undefined, state: unknown,
    userInitiated: boolean, source?: OpenSource,
  ): StepOutcome<OpenResult> {
    const isListed = source?.item.listing !== undefined
    const move: CameraMove = isListed ? 'browse' : 'switch'
    const merge = this.mergeIn(this.componentsOf(card.id), type, hostId, state)
    const kept = merge && this.component(merge.kept)
    if (kept) return this.revealComponent(kept, userInitiated, userInitiated, { mergedState: merge.state, move })
    if (source === undefined) return this.commitInto(card, type, hostId, state, userInitiated)
    const rightOf = isListed ? this.selectedOf(card) : undefined
    return this.commitInto(card, type, hostId, state, userInitiated, { openedFrom: source.from, rightOf, move })
  }

  private openLinked(
    route: LinkRoute, type: ErasedComponentType, state: unknown, hostId: HostId | undefined, userInitiated: boolean,
    source: OpenSource | undefined,
  ): StepOutcome<OpenResult> {
    if (route.kind === 'into') {
      return this.openIntoCard(route.target, type, hostId, state, userInitiated, source)
    }
    const placed = this.newCardRecord(type.defaultSize, { nearCard: route.source.id }, 'pending')
    const card = route.group === undefined ? placed : { ...placed, linkGroups: [route.group] }
    return this.commitInto(card, type, hostId, state, userInitiated, { isNewCard: true, openedFrom: route.from })
  }

  /** Step 8 and 9: write the component, open and select it in its card, then bring it to the user if they asked. */
  private commitInto(
    card: CardRecord, type: ErasedComponentType, hostId: HostId | undefined, state: unknown, userInitiated: boolean,
    extras: CommitExtras = {},
  ): StepOutcome<OpenResult> {
    const { replacing, isNewCard = false, openedFrom, replacesTab, rightOf, keepsCamera = false, move = 'switch' } = extras
    const siblings = this.componentsOf(card.id)
    const replaced = siblings.find(sibling => sibling.id === replacesTab)
    const rightOfIndex = siblings.findIndex(sibling => sibling.id === rightOf)
    const insertAt = rightOfIndex < 0 ? siblings.length : rightOfIndex + 1
    // Only the Host can renumber existing tabs. Create at the end, then move in the same write.
    const before = siblings[insertAt]
    const order = replaced?.order ?? placeAmong(siblings, siblings.length).order
    const component = newComponentRecord({
      id: this.newComponentId(), cardId: card.id, order, kind: type.kind, state: jsonOf(state),
      ...hostId === undefined ? {} : { hostId },
      ...openedFrom === undefined ? {} : { openedFrom },
    })
    const opened: CardRecord = { ...card, status: 'open', selected: component.id }
    const changes: CanvasChange[] = isNewCard ? [{ type: 'card', value: card }] : []
    changes.push({ type: 'component', value: component })
    if (replaced === undefined && before !== undefined) {
      changes.push({ type: 'move-tab', id: component.id, sourceId: card.id, cardId: card.id, before: before.id })
    }
    // The card keeps its size and place; the new tab fills it where the grid was (卡片实现规格 10.3).
    if (replaced !== undefined) changes.push({ type: 'close-tab', id: replaced.id, keepsCard: true })
    changes.push({ type: 'card', value: opened })
    this.dropPlaceholderSelection(card.id)
    const written = this.write(changes)
    const committed: FocusTarget = { cardId: card.id, componentId: component.id }
    const result: OpenResult = { status: 'opened', ...committed }
    // A tab the user started on a canvas they have left since lands there, and the canvas shown is left alone.
    if (card.canvasId !== this.currentCanvasId()) {
      const wasFocusedThere = replacing !== undefined && this.heldOnCanvas.get(card.canvasId)?.focus?.componentId === replacing
      if (userInitiated || wasFocusedThere) this.holdFocusOn(card.canvasId, committed)
      return { result, written }
    }
    const wasFocused = replacing !== undefined && this.focused.getSnapshot()?.componentId === replacing
    if (userInitiated || wasFocused) this.focused.set(committed)
    if (userInitiated) {
      this.requestKeyboard(component.id)
      if (!keepsCamera) this.bringIntoView(opened, isNewCard ? 'show' : move)
    }
    return { result, written }
  }

  // ---- reveal, close -----------------------------------------------------------------------------------------------

  private revealStep(target: CardId | ComponentId, options: RevealOptions, move: CameraMove): StepOutcome<OpenResult> {
    const component = this.options.records.getSnapshot().components.get(target)
    if (component !== undefined) return this.revealComponent(component, options.userInitiated, options.focus, { move })
    const card = this.cardRecord(target)
    if (card === undefined || card.status === 'pending') {
      return { result: { status: 'rejected', reason: 'invalid-target' }, written: NOTHING_WRITTEN }
    }
    const selected = this.selectedOf(card)
    const shown = selected === undefined ? undefined : this.options.records.getSnapshot().components.get(selected)
    // A card without a stored tab is an old one: cards are made with a grid tab now, and old data is not repaired.
    if (shown === undefined) return { result: { status: 'rejected', reason: 'invalid-target' }, written: NOTHING_WRITTEN }
    return this.revealComponent(shown, options.userInitiated, options.focus, { move })
  }

  /**
   * Reveal a committed component: reopen its card when closed, select it, and bring it to the user if asked.
   * @param component - the component.
   * @param userInitiated - whether the user asked, so it takes the focus and the camera goes to it.
   * @param focus - whether its content takes the keyboard.
   * @param extras - why the camera goes there, `switch` unless the user aims at the card; and a replacement state from
   *   the kind, written together with the selection.
   * @returns the outcome.
   */
  private revealComponent(
    component: ComponentRecord, userInitiated: boolean, focus: boolean,
    { move = 'switch', mergedState }: { readonly move?: CameraMove; readonly mergedState?: JsonValue | undefined } = {},
  ): StepOutcome<OpenResult> {
    const card = this.cardRecord(component.cardId)
    if (card === undefined) return { result: { status: 'rejected', reason: 'invalid-target' }, written: NOTHING_WRITTEN }
    const reopened = this.reopened(card)
    const selected: CardRecord = { ...reopened, selected: component.id }
    const isUnchanged = reopened === card && card.selected === component.id
    this.dropPlaceholderSelection(card.id)
    const changes: CanvasChange[] = []
    if (mergedState !== undefined) changes.push({ type: 'component-state', id: component.id, state: mergedState })
    if (reopened !== card) changes.push({ type: 'card', value: selected })
    else if (!isUnchanged) changes.push({ type: 'card-patch', id: card.id, fields: { selected: component.id } })
    const written = this.write(changes)
    if (userInitiated) {
      this.focused.set({ cardId: card.id, componentId: component.id })
      this.bringIntoView(selected, move)
    }
    if (focus) this.requestKeyboard(component.id)
    return { result: { status: 'revealed', cardId: card.id, componentId: component.id }, written }
  }

  private closeStep(target: CardId | ComponentId): StepOutcome<boolean> {
    const placeholder = this.placeholders.get(target)
    if (placeholder !== undefined) return { result: true, written: this.closePlaceholder(placeholder) }
    const component = this.options.records.getSnapshot().components.get(target)
    // A closed card keeps its components for identity matching (0310 §6.2); only an open card's tab closes.
    if (component !== undefined && this.openCard(component.cardId) === undefined) return { result: false, written: NOTHING_WRITTEN }
    if (component !== undefined) return this.closeComponent(component)
    const card = this.cardRecord(target)
    if (card === undefined || card.status === 'closed') return { result: false, written: NOTHING_WRITTEN }
    return { result: true, written: this.closeCard(card) }
  }

  /** Close a tab being made: the grid tab it turns goes with it, since the user closed the one tab they saw there. */
  private closePlaceholder(placeholder: Placeholder): Promise<void> {
    const withdrawn = this.withdraw(placeholder)
    const gridId = this.tabIn(placeholder.cardId, placeholder.replaces)
    const grid = gridId === undefined ? undefined : this.component(gridId)
    if (grid === undefined) return withdrawn
    return Promise.all([withdrawn, this.closeComponent(grid).written]).then(() => undefined)
  }

  /** Close a tab; the Host settles it against the card as stored then (0310 §3.1), this window shows its own guess. */
  private closeComponent(component: ComponentRecord): StepOutcome<boolean> {
    const keepsCard = this.hasPlaceholders(component.cardId)
    const wasFocused = this.focused.getSnapshot()?.componentId === component.id
    const written = this.write([{ type: 'close-tab', id: component.id, keepsCard }])
    // The focus stays in the card, on the tab it shows now; reconcile already let go of the closed one.
    const card = this.cardRecord(component.cardId)
    const shown = card === undefined ? undefined : this.shownTabOf(card)
    if (wasFocused && shown !== undefined) this.focused.set({ cardId: component.cardId, componentId: shown })
    return { result: true, written }
  }

  /** Close a card: its placeholders go at once, the Host settles the card. */
  private closeCard(card: CardRecord): Promise<void> {
    for (const placeholder of [...this.placeholders.values()]) {
      if (placeholder.cardId === card.id) this.dropPlaceholder(placeholder)
    }
    return this.write([{ type: 'close-card', id: card.id }])
  }

  /** Whether a placeholder's card can still take it: open, or the pending card written for it. */
  private isPlaceholderHome(placeholder: Placeholder): boolean {
    const status = this.storedCard(placeholder.cardId)?.status
    return status === 'open' || (status === 'pending' && placeholder.isNewCard)
  }

  /**
   * Follow records changed from outside this step: another window closing a card or a tab, or a write of this window
   * that the Host refused. Placeholders in a card that can no longer take them are withdrawn, and the focus leaves a
   * tab that is gone, so a page command never acts on it.
   */
  private reconcile(): void {
    for (const placeholder of [...this.placeholders.values()]) {
      if (!this.isPlaceholderHome(placeholder)) this.dropPlaceholder(placeholder)
    }
    this.keepFocusOnItsComponent()
    const maximized = this.maximized.getSnapshot()
    if (maximized !== undefined && this.openCard(maximized) === undefined) this.restore()
    this.dropGoneCandidates()
    this.dropGoneFocusRequests()
  }

  /** A merge or a close in another window can remove a tab without going through closeComponent. */
  private dropGoneFocusRequests(): void {
    const { components } = this.stored
    for (const id of this.focusRequests.keys()) {
      if (!components.has(id) && !this.placeholders.has(id)) this.focusRequests.delete(id)
    }
  }

  /**
   * Showing another canvas only shows another part of the same model (owner 2026-12-17): the focus and maximized card
   * of the canvas left are kept for it and given back when it is shown again, and the tabs still being created there (a
   * grid pick, a session being made) go on. Only a waiting pick, which is about this very moment, goes.
   */
  private switchCanvas(): void {
    const left = this.shownCanvasId
    const shown = this.currentCanvasId()
    if (left === shown) return
    this.heldOnCanvas.set(left, { focus: this.focused.getSnapshot(), maximized: this.maximized.getSnapshot() })
    this.shownCanvasId = shown
    const held = this.heldOnCanvas.get(shown)
    this.heldOnCanvas.delete(shown)
    this.dismissOpenChoice()
    // What this window held there wins; a canvas it has not shown yet comes back to where any window left it.
    const heldFocus = held?.focus !== undefined && this.isShown(held.focus) ? held.focus : undefined
    const focus = held === undefined ? this.leftFocusOn(shown) : heldFocus
    const maximized = held?.maximized !== undefined && this.openCard(held.maximized) !== undefined ? held.maximized : undefined
    this.focused.set(focus)
    this.maximized.set(maximized)
    if (focus !== undefined) this.requestKeyboard(focus.componentId)
  }

  /**
   * The card that has the focus on a canvas: the focus of the canvas shown, or the one kept for a canvas this window
   * left; written with where the canvas was left.
   * @param canvasId - the canvas.
   * @returns the card; undefined without a focus there.
   */
  focusedCardOn(canvasId: CanvasId): CardId | undefined {
    if (canvasId === this.shownCanvasId) return this.focused.getSnapshot()?.cardId
    return this.heldOnCanvas.get(canvasId)?.focus?.cardId
  }

  /** The tab shown in the card that had the focus where the canvas was left, while that card is still open. */
  private leftFocusOn(canvasId: CanvasId): FocusTarget | undefined {
    const cardId = this.stored.canvases.get(canvasId)?.view?.focusCardId
    const card = cardId === undefined ? undefined : this.openCard(cardId)
    const componentId = card === undefined ? undefined : this.shownTabOf(card)
    return card === undefined || componentId === undefined ? undefined : { cardId: card.id, componentId }
  }

  /**
   * Focus a tab committed on a canvas this window is not showing: it is the focus there once that canvas is shown.
   * @param target - the tab and its card.
   * @param canvasId - the card's canvas.
   */
  private holdFocusOn(canvasId: CanvasId, target: FocusTarget): void {
    this.heldOnCanvas.set(canvasId, { ...this.heldOnCanvas.get(canvasId), focus: target })
  }

  /**
   * The focus rests on a component, not on a card: a focused tab that went into another card (its card merged, the tab
   * dragged out, either from another window too) keeps the focus there when that card shows it, so the focus never
   * passes through nothing while a tab moves and the keyboard stays with it. A tab no card shows any more drops it.
   */
  private keepFocusOnItsComponent(): void {
    const focus = this.focused.getSnapshot()
    if (focus === undefined || this.isShown(focus)) return
    const component = this.stored.components.get(focus.componentId)
    const followed: FocusTarget | undefined = component === undefined
      ? undefined
      : { cardId: component.cardId, componentId: component.id }
    this.focused.set(followed !== undefined && this.isShown(followed) ? followed : undefined)
  }

  /**
   * Keep the waiting pick in step with the records: a tab moved to another card is a candidate there, one closed (or
   * in a closed card) is not; with one left there is nothing to choose.
   */
  private dropGoneCandidates(): void {
    const choice = this.openChoice.getSnapshot()
    if (choice === undefined) return
    const remaining: FocusTarget[] = []
    for (const candidate of choice.candidates) {
      const component = this.stored.components.get(candidate.componentId)
      if (component === undefined || this.openCard(component.cardId) === undefined) continue
      remaining.push({ cardId: component.cardId, componentId: component.id })
    }
    const isUnchanged = remaining.length === choice.candidates.length
      && remaining.every((candidate, index) => candidate.cardId === choice.candidates[index]?.cardId)
    if (isUnchanged) return
    if (remaining.length > 1) this.openChoice.set({ candidates: remaining })
    else this.dismissOpenChoice()
  }

  /**
   * Whether a tab is the one its card shows now. The focus may only rest there: a tab another window closed, or one
   * hidden because another window selected a different tab, cannot be the target of ⌘W.
   * @param focus - the tab and its card.
   * @returns true when the card is drawn and shows this tab.
   */
  isShown(focus: FocusTarget): boolean {
    const card = this.cardRecord(focus.cardId)
    return card !== undefined && this.shownTabOf(card) === focus.componentId
  }

  /** Withdraw a placeholder: its card goes too when it was written for it and holds nothing else. */
  private withdraw(placeholder: Placeholder): Promise<void> {
    this.dropPlaceholder(placeholder)
    if (this.focused.getSnapshot()?.componentId === placeholder.id) this.focused.set(undefined)
    for (const [canvasId, held] of this.heldOnCanvas) {
      if (held.focus?.componentId === placeholder.id) this.heldOnCanvas.set(canvasId, { ...held, focus: undefined })
    }
    return placeholder.isNewCard ? this.releaseNewCard(placeholder.cardId) : NOTHING_WRITTEN
  }

  /**
   * Take back a card written for a placeholder. Whether it is still the empty pending card is the Host's call: this
   * window may not know if its last write landed.
   */
  private releaseNewCard(cardId: CardId): Promise<void> {
    return this.write([{ type: 'release-card', id: cardId }])
  }

  /**
   * Whether a tab that failed to be made waits on its host: the model follows the links, and this window's link to the
   * tab's host is down but not given up on.
   */
  private awaitsHost(placeholder: Placeholder): boolean {
    if (this.hostWatches === undefined || this.options.linkOf === undefined) return false
    const state = this.options.linkOf(placeholder.hostId)?.status.getSnapshot().state
    return state === 'starting' || state === 'reconnecting'
  }

  /** Follow the link to a waiting tab's host, once per host. */
  private watchHostOf(placeholder: Placeholder): void {
    const watches = this.hostWatches
    const link = this.options.linkOf?.(placeholder.hostId)
    const hostKey = placeholder.hostId ?? this.options.localHost
    if (watches === undefined || link === undefined || watches.has(hostKey)) return
    watches.set(hostKey, link.status.subscribe(() => { this.settleStartsOn(hostKey, link.status.getSnapshot().state) }))
  }

  /** A host's link changed: its waiting tabs run again once it is back, and fail once it cannot be reached. */
  private settleStartsOn(hostKey: string, state: HostLinkState): void {
    const isBack = state === 'connected'
    const isUnreachable = state === 'failed'
    if (!isBack && !isUnreachable) return
    const settled = [...this.startsAwaitingHost]
      .map(placeholderId => this.placeholders.get(placeholderId))
      .filter((placeholder): placeholder is Placeholder => placeholder !== undefined
        && (placeholder.hostId ?? this.options.localHost) === hostKey)
    if (settled.length === 0) return
    for (const placeholder of settled) {
      this.startsAwaitingHost.delete(placeholder.id)
      // The same way as a retry: the init runs again and its result goes through the queue (K12).
      if (isBack) void this.settle(this.runInit(placeholder))
      else this.failedStarts.add(placeholder.id)
    }
    this.bumpLocal()
  }

  private dropPlaceholder(placeholder: Placeholder): void {
    this.placeholders.delete(placeholder.id)
    this.focusRequests.delete(placeholder.id)
    this.failedStarts.delete(placeholder.id)
    this.startsAwaitingHost.delete(placeholder.id)
    if (this.placeholderSelection.get(placeholder.cardId) === placeholder.id) this.placeholderSelection.delete(placeholder.cardId)
    placeholder.controller.abort()
    this.bumpLocal()
  }

  private dropPlaceholderSelection(cardId: CardId): void {
    if (this.placeholderSelection.delete(cardId)) this.bumpLocal()
  }

  // ---- reading records ---------------------------------------------------------------------------------------------

  private get stored(): CanvasRecordsView {
    return this.options.records.getSnapshot()
  }

  /** A card on any canvas: a tab still being created goes on while its canvas is not shown. */
  private storedCard(cardId: string): CardRecord | undefined {
    return this.stored.cards.get(cardId)
  }

  private cardRecord(cardId: string): CardRecord | undefined {
    const card = this.stored.cards.get(cardId)
    return card?.canvasId === this.currentCanvasId() ? card : undefined
  }

  private openCard(cardId: CardId): CardRecord | undefined {
    const card = this.cardRecord(cardId)
    return card?.status === 'open' ? card : undefined
  }

  private cardOfComponent(componentId: ComponentId): CardRecord | undefined {
    const component = this.stored.components.get(componentId)
    return component === undefined ? undefined : this.openCard(component.cardId)
  }

  private componentsOf(cardId: CardId): ComponentRecord[] {
    return [...this.stored.components.values()]
      .filter(component => component.cardId === cardId)
      .toSorted((left, right) => left.order - right.order)
  }

  private currentCanvasId(): CanvasId {
    return this.options.canvas.getSnapshot()
  }

  private canvasCards(): CardRecord[] {
    return this.cardsOn(this.currentCanvasId())
  }

  private cardsOn(canvasId: CanvasId): CardRecord[] {
    return [...this.stored.cards.values()].filter(card => card.canvasId === canvasId)
  }

  /** The cards in the world, without the ones pinned to the screen. */
  private worldCards(): CardRecord[] {
    return this.worldCardsOn(this.currentCanvasId())
  }

  private worldCardsOn(canvasId: CanvasId): CardRecord[] {
    return this.cardsOn(canvasId).filter(card => !isPinned(card))
  }

  /** Whether a placeholder of this window turns this grid tab, which it hides meanwhile. */
  private isReplaced(componentId: ComponentId): boolean {
    return [...this.placeholders.values()].some(placeholder => placeholder.replaces === componentId)
  }

  /** A tab a placeholder is placed by (the grid tab it turns, the tab it goes right of), while it is still in the card. */
  private tabIn(cardId: CardId, tabId: ComponentId | undefined): ComponentId | undefined {
    return tabId !== undefined && this.component(tabId)?.cardId === cardId ? tabId : undefined
  }

  /** The canvas's own grid kind; the plugin registers it before anything opens. */
  private gridType(): ErasedComponentType {
    const type = this.options.registry.effective(GRID_KIND)
    if (type === undefined) {
      throw /* plain-error: The plugin registers the grid kind before it serves the canvas and drops it only with the plugin. */ new Error(
        'canvas: the grid kind is not registered',
      )
    }
    return type
  }

  private hasPlaceholders(cardId: CardId): boolean {
    return [...this.placeholders.values()].some(placeholder => placeholder.cardId === cardId)
  }

  /** The committed tab a card shows: its `selected` when that is one of its tabs drawn, else the first. */
  private selectedOf(card: CardRecord): ComponentId | undefined {
    const components = this.componentsOf(card.id).filter(component => !this.isReplaced(component.id))
    return components.find(component => component.id === card.selected)?.id ?? components[0]?.id
  }

  private contentKeyOfComponent(componentId: ComponentId): string | undefined {
    const component = this.stored.components.get(componentId)
    const type = component === undefined ? undefined : this.options.registry.effective(component.kind)
    return component === undefined || type === undefined ? undefined : contentKeyOf(type, component.hostId, component.state)
  }

  private computePlacesByContent(): ReadonlyMap<string, readonly ContentPlace[]> {
    const { canvases, cards, components } = this.stored
    const places = new Map<string, ContentPlace[]>()
    for (const component of components.values()) {
      const card = cards.get(component.cardId)
      const isCardOpen = card?.status === 'open' && canvases.get(card.canvasId)?.status !== 'deleted'
      if (card === undefined || !isCardOpen) continue
      const key = this.contentKeyOfComponent(component.id)
      if (key === undefined) continue
      const place: ContentPlace = { canvasId: card.canvasId, cardId: card.id, componentId: component.id }
      places.set(key, [...places.get(key) ?? [], place])
    }
    return places
  }

  private computePairedCards(): ReadonlySet<CardId> {
    const focus = this.focused.getSnapshot()
    const key = focus === undefined ? undefined : this.contentKeyOfComponent(focus.componentId)
    if (focus === undefined || key === undefined) return NO_CARDS
    const shownTabs = new Set(this.drawn.getSnapshot().map(card => card.selected))
    const paired = (this.placesByContent.getSnapshot().get(key) ?? NO_PLACES)
      .filter(place => place.cardId !== focus.cardId && shownTabs.has(place.componentId))
      .map(place => place.cardId)
    return paired.length === 0 ? NO_CARDS : new Set(paired)
  }

  /** The committed tabs of a canvas, in open or closed cards, that show the same content as this state. */
  private sameComponents(canvasId: CanvasId, type: ErasedComponentType, hostId: HostId | undefined, state: unknown): ComponentRecord[] {
    const matches = matchesContent(type, hostId, state)
    if (!matches) return []
    const cardIds = new Set([...this.stored.cards.values()]
      .filter(card => card.canvasId === canvasId && card.status !== 'pending')
      .map(card => card.id))
    return [...this.stored.components.values()].filter(component => cardIds.has(component.cardId) && matches(component))
  }

  private findSame(canvasId: CanvasId, type: ErasedComponentType, hostId: HostId | undefined, state: unknown): ComponentRecord | undefined {
    return this.sameComponents(canvasId, type, hostId, state)[0]
  }

  /** A later tab in the same batch must see the state the previous merge will leave behind. */
  private mergeIn(
    present: ComponentRecord[], type: ErasedComponentType, hostId: HostId | undefined, state: unknown,
  ): SameContentMerge | undefined {
    const matches = matchesContent(type, hostId, state)
    if (!matches) return undefined
    const index = present.findIndex(matches)
    const kept = present[index]
    if (!kept) return undefined
    const answer = type.mergeOf(kept.state, state)
    if (!answer.merges) return undefined
    const next = jsonOf(answer.state)
    if (JSON.stringify(next) === JSON.stringify(kept.state)) return { kept: kept.id }
    present[index] = { ...kept, state: next }
    return { kept: kept.id, state: next }
  }

  private hostFor(type: ErasedComponentType, requested: HostId | undefined): HostId | undefined {
    return type.host === 'client' ? undefined : requested ?? this.options.localHost
  }

  private resolveCardTarget(target: Destination): ResolvedDestination | undefined {
    if ('placement' in target) return target
    const card = this.openCard(target.cardId)
    return card === undefined ? undefined : { card }
  }

  // ---- writing records ---------------------------------------------------------------------------------------------

  private write(changes: readonly CanvasChange[]): Promise<void> {
    if (changes.length === 0) return NOTHING_WRITTEN
    return this.options.records.write(changes)
  }

  private newComponentId(): ComponentId {
    return brandString<ComponentId>(this.options.newId())
  }

  private newComponentCardId(): CardId {
    return brandString<CardId>(this.options.newId())
  }

  /** A card record placed by step 6: at a point, beside a card, or in a free spot in view. */
  private newCardRecord(size: Extent, placement: Placement, status: CardRecord['status'], id?: CardId): CardRecord {
    return {
      id: id ?? this.newComponentCardId(),
      canvasId: this.currentCanvasId(),
      ...this.storedRectOf(this.spotFor(size, placement)),
      z: this.topZ() + 1,
      status,
    }
  }

  /** Where a new card goes among the cards there now, as it is drawn. */
  private spotFor(size: Extent, placement: Placement): WorldRect {
    const others = this.worldCards().filter(card => card.status !== 'closed').map(card => this.drawnRectOf(card))
    const nearCard = placement.nearCard === undefined ? undefined : this.openCard(placement.nearCard)
    const near = nearCard === undefined || isPinned(nearCard) ? undefined : nearCard
    return this.placeRect(size, placement, near, others)
  }

  private placeRect(size: Extent, placement: Placement, near: CardRecord | undefined, others: readonly WorldRect[]): WorldRect {
    const bounds = this.bounds()
    if (placement.pointer !== undefined) return placeHeadAt(size, placement.pointer, bounds)
    if (placement.at !== undefined) return placeNear(size, placement.at, others, bounds)
    if (near !== undefined) return placeBeside(size, this.drawnRectOf(near), others, bounds)
    // What is in sight outside the bars (K13 ①): a card the canvas shows the user never lands under one.
    const usable = this.options.camera.usableViewport()
    if (placement.isInViewCentre === true) return placeInViewCentre(size, usable, bounds)
    return placeInView(size, usable, others, bounds)
  }

  /** A closed card opened again: back at its spot, or further right when that is taken. */
  private reopened(card: CardRecord): CardRecord {
    if (card.status !== 'closed') return card
    const others = this.worldCards().filter(other => other.id !== card.id && other.status === 'open').map(other => this.drawnRectOf(other))
    const drawn = this.drawnRectOf(card)
    const isSpotKept = isClearSpot(drawn, others) && isInsideBounds(drawn, this.bounds())
    const { closedAt: _closedAt, ...rest } = card
    if (isSpotKept) return { ...rest, status: 'open', z: this.topZ() + 1 }
    // Only the place moves: its size stays as stored, whatever the scale draws it at.
    const spot = findSpotFrom(drawn, others, this.bounds())
    return { ...rest, ...storedFieldsOf({ x: spot.x, y: spot.y }, this.fitScale()), status: 'open', z: this.topZ() + 1 }
  }

  /**
   * The shown canvas's range (S14): where cards are placed, moved and resized.
   * @returns its bounds; none on the unlimited canvas.
   */
  bounds(): CanvasBounds {
    return this.options.extent.getSnapshot().bounds
  }

  /** How the shown canvas's stored places map to drawn ones: the range against the base its cards were laid out in. */
  private fitScale(): FitScale {
    const { base, bounds } = this.options.extent.getSnapshot()
    return fitScaleOf(base, bounds)
  }

  /** Where a card is drawn in the world (S14 五): its stored place scaled, never under its least size; pinned as stored. */
  private drawnRectOf(card: CardRecord, scale: FitScale = this.fitScale()): WorldRect {
    if (isPinned(card)) return rectOf(card)
    return shownRectOf(rectOf(card), scale, this.minSizeOfKinds(this.kindsOf(card.id)))
  }

  /** Where a place drawn on the shown canvas is stored: the inverse of {@link drawnRectOf}. */
  private storedRectOf(drawn: WorldRect): WorldRect {
    return { ...drawn, ...storedFieldsOf(drawn, this.fitScale()) }
  }

  /** The kinds of a card's tabs, stored and being made. */
  private kindsOf(cardId: CardId): string[] {
    const stored = this.componentsOf(cardId).map(component => component.kind)
    return [...stored, ...this.placeholdersOf(cardId).map(placeholder => placeholder.type.kind)]
  }

  /**
   * The least size of a card with tabs of these kinds: the largest least of the kinds; a kind without one, or a card
   * without tabs, counts as the default.
   */
  private minSizeOfKinds(kinds: readonly string[]): Extent {
    if (kinds.length === 0) return DEFAULT_MIN_SIZE
    const sizes = kinds.map(kind => this.options.registry.effective(kind)?.minSize ?? DEFAULT_MIN_SIZE)
    return { w: Math.max(...sizes.map(size => size.w)), h: Math.max(...sizes.map(size => size.h)) }
  }

  private topZ(canvasId: CanvasId = this.currentCanvasId()): number {
    return Math.max(0, ...this.cardsOn(canvasId).map(card => card.z))
  }

  /**
   * Put a card above the others.
   * @param cardId - the card.
   */
  raise(cardId: CardId): void {
    const card = this.cardRecord(cardId)
    if (card === undefined) return
    const isOnTop = this.canvasCards().every(other => other.id === cardId || other.z < card.z)
    if (isOnTop) return
    void this.write([{ type: 'card', value: { ...card, z: this.topZ() + 1 } }]).catch(reportWriteFailure)
  }

  /**
   * Only the focused component can be waiting to take the keyboard. One the focus has left gives its request up, so a
   * body that mounts after the user moved on (a click on the empty canvas or in another card right after a tab was
   * taken out) does not take the keyboard back (spec 12: the empty canvas holds no focus).
   */
  private dropKeyboardRequestsBesides(focusedId: ComponentId | undefined): void {
    for (const [componentId, requests] of this.focusRequests) {
      const { seq, taken } = requests.getSnapshot()
      if (componentId === focusedId || seq === taken) continue
      requests.set({ seq, taken: seq })
    }
  }

  private requestKeyboard(componentId: ComponentId): void {
    const source = this.focusRequestOf(componentId)
    const current = source.getSnapshot()
    source.set({ seq: current.seq + 1, taken: current.taken })
  }

  /**
   * Bring a card the user asked for into sight.
   * @param card - the card.
   * @param move - why the camera goes there.
   */
  private bringIntoView(card: CardRecord, move: CameraMove): void {
    // Going to another card while one is maximized restores it first (spec 4-11, as VS Code's maximized editor group).
    const maximized = this.maximized.getSnapshot()
    if (maximized === card.id) return
    if (maximized !== undefined) this.restore()
    this.options.camera.reveal({ cardId: card.id, rect: this.drawnRectOf(card), isPinned: isPinned(card) }, { userInitiated: true, move })
  }

  private bumpLocal(): void {
    this.local.set(this.local.getSnapshot() + 1)
  }

  // ---- published views ---------------------------------------------------------------------------------------------

  private placeholdersOf(cardId: CardId): Placeholder[] {
    return [...this.placeholders.values()].filter(placeholder => placeholder.cardId === cardId)
  }

  /** Whether the canvas draws a card: open, or pending with a placeholder of this window. */
  private isDrawn(card: CardRecord): boolean {
    return card.status === 'open' || (card.status === 'pending' && this.hasPlaceholders(card.id))
  }

  /** The tab a drawn card shows: a placeholder this window looks at, else the committed selection, else a placeholder. */
  private shownTabOf(card: CardRecord): ComponentId | undefined {
    if (!this.isDrawn(card)) return undefined
    const own = this.placeholdersOf(card.id)
    const local = this.placeholderSelection.get(card.id)
    if (local !== undefined && own.some(placeholder => placeholder.id === local)) return local
    return this.selectedOf(card) ?? own[0]?.id
  }

  private computeDrawn(): DrawnCard[] {
    const scale = this.fitScale()
    const drawn: DrawnCard[] = []
    for (const card of this.canvasCards().toSorted((left, right) => left.z - right.z)) {
      if (!this.isDrawn(card)) continue
      const placeholders = this.placeholdersOf(card.id)
      const drawnPlaceholder = (placeholder: Placeholder): DrawnTab =>
        ({ kind: 'placeholder', placeholder, failed: this.failedStarts.has(placeholder.id) })
      // A placeholder turning a grid tab is drawn where the grid tab was, a copy right of the tab it copies; the others
      // come after the stored tabs.
      const stored = this.componentsOf(card.id)
      const tabs: DrawnTab[] = stored.flatMap((record) => {
        const turning = placeholders.find(placeholder => placeholder.replaces === record.id)
        const shown: DrawnTab = turning === undefined ? { kind: 'component', record } : drawnPlaceholder(turning)
        const copies = placeholders.filter(placeholder => placeholder.rightOf === record.id).map(drawnPlaceholder)
        return [shown, ...copies]
      })
      const isDrawnInPlace = (placeholder: Placeholder): boolean =>
        stored.some(record => record.id === placeholder.replaces || record.id === placeholder.rightOf)
      tabs.push(...placeholders.filter(placeholder => !isDrawnInPlace(placeholder)).map(drawnPlaceholder))
      const minSize = this.minSizeOfKinds(this.kindsOf(card.id))
      drawn.push({ record: card, rect: this.drawnRectOf(card, scale), minSize, tabs, selected: this.shownTabOf(card) })
    }
    return drawn
  }

  private computeCards(): CardSummary[] {
    return this.canvasCards()
      .filter(card => card.status !== 'pending')
      .map(card => ({
        id: card.id,
        canvasId: card.canvasId,
        status: card.status === 'closed' ? 'closed' : 'open',
        rect: this.drawnRectOf(card),
        componentIds: this.componentsOf(card.id).map(component => component.id),
        selected: this.selectedOf(card),
        placed: true,
        z: card.z,
      }))
  }

  storedComponentsOf(kind: ComponentKind): readonly Pick<ComponentSummary, 'hostId' | 'state' | 'status'>[] {
    const recorded = [...this.stored.components.values()].filter(component => component.kind === kind)
    return recorded.map(({ hostId, state, cardId }) => ({
      hostId, state, status: this.stored.cards.get(cardId)?.status === 'open' ? 'open' : 'closed',
    }))
  }

  private computeComponents(): ComponentSummary[] {
    const summaries: ComponentSummary[] = []
    for (const card of this.canvasCards()) {
      if (card.status === 'pending') continue
      for (const component of this.componentsOf(card.id)) {
        const type = this.options.registry.effective(component.kind)
        summaries.push({
          id: component.id,
          cardId: card.id,
          kind: component.kind,
          hostId: component.hostId,
          state: component.state,
          title: component.alias ?? type?.label() ?? component.kind,
          status: card.status === 'closed' ? 'closed' : 'open',
          openedFrom: component.openedFrom,
        })
      }
    }
    return summaries
  }
}

/** A canvas, shown or not, and the range it has in this window. */
export interface RangedCanvas {
  readonly canvasId: CanvasId
  readonly extent: CanvasExtent
}

/** A new component after type erasure, as a caller gives it (0310 §2.1). */
type GivenNewComponent = { readonly kind: string; readonly host?: HostId | undefined } & (
  | { readonly mode: 'state'; readonly state: unknown }
  | { readonly mode: 'init'; readonly init: (signal: AbortSignal) => Promise<unknown> }
)

/** A new component as the model runs it: an `init` gets the tab's whole create context, as a kind's `start` does. */
type ErasedNewComponent = { readonly kind: string; readonly host?: HostId | undefined } & (
  | { readonly mode: 'state'; readonly state: unknown }
  | { readonly mode: 'init'; readonly init: (context: ComponentCreateContext) => Promise<unknown> }
)

function erase(component: GivenNewComponent): ErasedNewComponent {
  if (component.mode === 'state') return component
  const { init } = component
  return { kind: component.kind, host: component.host, mode: 'init', init: context => init(context.signal) }
}

function eraseNew(component: NewComponent): ErasedNewComponent {
  return erase(component)
}

/**
 * The first component of a new card as the model reads it. Without merged kinds `NewComponent` is `never`, so the
 * model's own program types `first` as always absent; the given type keeps both cases.
 */
function eraseFirst(first: CreateCardOptions['first']): ErasedNewComponent | undefined {
  const given: GivenNewComponent | undefined = first
  return given === undefined ? undefined : erase(given)
}

const jsonSchema = z.json()

/** A checked state as stored JSON; a kind whose schema lets non-JSON values through fails here, not on the Host. */
function jsonOf(state: unknown): JsonValue {
  return jsonSchema.parse(state)
}


function sameTab(left: DrawnTab, right: DrawnTab): boolean {
  if (left.kind === 'component') return right.kind === 'component' && left.record === right.record
  return right.kind === 'placeholder' && left.placeholder === right.placeholder && left.failed === right.failed
}

function sameRect(left: WorldRect, right: WorldRect): boolean {
  return left.x === right.x && left.y === right.y && left.w === right.w && left.h === right.h
}

function sameDrawnCard(left: DrawnCard, right: DrawnCard): boolean {
  return left.record === right.record && sameRect(left.rect, right.rect) && left.minSize.w === right.minSize.w
    && left.minSize.h === right.minSize.h && left.selected === right.selected && sameItemsBy(sameTab)(left.tabs, right.tabs)
}

function sameCardSummary(left: CardSummary, right: CardSummary): boolean {
  return left.id === right.id && left.status === right.status && left.selected === right.selected && left.z === right.z
    && sameRect(left.rect, right.rect)
    && sameItems(left.componentIds, right.componentIds)
}

function sameComponentSummary(left: ComponentSummary, right: ComponentSummary): boolean {
  return left.id === right.id && left.cardId === right.cardId && left.state === right.state
    && left.title === right.title && left.status === right.status && left.openedFrom === right.openedFrom
}

function reportWriteFailure(error: unknown): void {
  console.error('canvas: a card write failed', error)
}
