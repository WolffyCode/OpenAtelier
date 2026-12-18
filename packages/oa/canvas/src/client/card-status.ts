/**
 * The state of every tab and card (K9, K7; S7 第八节, S16 三): what each kind reports, the tabs this window is making,
 * the ones that cannot open, archived ones, and the ones whose host the window is not connected to. It is worked out from
 * the models alone — records, registry, placeholders, host links — so a card the canvas has destroyed far out of sight
 * (C11), or one on another canvas, keeps its state; the card's chip and frame, the dots at the screen's edge and the
 * notices all read this one place.
 * @module
 */
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { HostId, HostLink, HostLinkStatus } from '@openatelier/hosts/client/contract'
import type { Availability, CannotOpen, CardStatus, TabActivity, TabStatus } from '../contract.ts'
import type { CardId, CardRecord, ComponentId, ComponentRecord } from '../types.ts'
import type { DrawnCard } from './canvas-model.ts'
import { derived, ValueSource } from './observable.ts'
import type { CanvasRecordsView } from './records.ts'
import type { ErasedComponentType, TypeRegistry } from './registry.ts'

/**
 * How urgent each state is (S7 优先级): first what wants the user's hands, then what wants their eyes, last what needs
 * nothing. A card shows its most urgent tab's; equal ones go by the tab strip's order. Content still loading has no chip
 * and lights no frame, so it never stands for a card.
 */
const URGENCY: Readonly<Record<TabStatus['kind'], number>> = {
  error: 4,
  failed: 4,
  approval: 3,
  replied: 2,
  running: 1,
  creating: 1,
  'cannot-open': 0,
  offline: 0,
  archived: -1,
  loading: -2,
  connecting: -2,
}

/** The states that show nothing on the card and never stand for it: content still loading, a host not reached yet. */
export type UnmarkedKind = 'loading' | 'connecting'

/**
 * @param kind - a tab's state's kind.
 * @returns whether the state shows on its card (a chip, a mark, a light).
 */
export function isMarkedKind(kind: TabStatus['kind']): kind is Exclude<TabStatus['kind'], UnmarkedKind> {
  return kind !== 'loading' && kind !== 'connecting'
}

/**
 * How urgent a state is.
 * @param status - a tab's state.
 * @returns its rank; a larger one is more urgent.
 */
export function urgencyOf(status: TabStatus): number {
  return URGENCY[status.kind]
}

/**
 * The most urgent of some states that can stand for a card.
 * @param statuses - the states, in tab strip order.
 * @returns the first of the most urgent; undefined when none can stand for a card.
 */
export function mostUrgent<T extends { readonly status: TabStatus }>(statuses: readonly T[]): T | undefined {
  let found: T | undefined
  for (const item of statuses) {
    if (!isMarkedKind(item.status.kind)) continue
    if (found === undefined || urgencyOf(item.status) > urgencyOf(found.status)) found = item
  }
  return found
}

/** How the window's link to a tab's host stands, for a kind that runs on a host. */
export type HostConnection = 'connected' | 'starting' | 'reconnecting' | 'failed'

/** What one committed tab's state is judged from. */
export interface TabFacts {
  /** The type in force for the stored kind; undefined once its plugin is gone. */
  readonly type: ErasedComponentType | undefined
  readonly storedKind: string
  readonly isStateValid: boolean
  /** What the kind says of the content; undefined when it says nothing. */
  readonly availability: Availability | undefined
  /** What the kind says the tab is doing. */
  readonly activity: TabActivity | undefined
  /** The link to its host; undefined for a kind that does not run on a host (a grid tab). */
  readonly connection: HostConnection | undefined
}

/**
 * A committed tab's state (S7, S16). Being offline puts away what the kind reported — nobody knows whether it still runs
 * — and wins over what the kind's availability says, which the window cannot know afresh while it is cut off.
 * @param facts - what is known of the tab.
 * @returns its state; undefined while it is idle.
 */
export function judgeTab(facts: TabFacts): TabStatus | undefined {
  if (facts.type === undefined) return cannotOpen({ kind: 'no-plugin', plugin: facts.storedKind })
  if (!facts.isStateValid) return cannotOpen({ kind: 'broken-state' })
  // Not reached yet since the window opened: nothing is known of the tab, so its body must not mount on a guess.
  if (facts.connection === 'starting') return { kind: 'connecting' }
  const isOffline = facts.connection !== undefined && facts.connection !== 'connected'
  if (isOffline) return { kind: 'offline', connection: facts.connection === 'failed' ? 'failed' : 'reconnecting' }
  const availability = facts.availability
  if (availability !== undefined && availability.kind === 'archived') return { kind: 'archived', restore: availability.restore }
  if (availability !== undefined && availability.kind !== 'ok') return cannotOpen(availability)
  return facts.activity
}

function cannotOpen(why: CannotOpen): TabStatus {
  return { kind: 'cannot-open', why }
}

/**
 * How a link's status reads for the tabs on its host: never reached since the window opened (still starting, or given
 * up on at the start) is `starting`, a drop after that is `reconnecting` or `failed`; a host the window has no link to
 * cannot be reached.
 * @param status - the link's status; undefined without a link.
 * @returns the connection.
 */
export function connectionOf(status: HostLinkStatus | undefined): HostConnection {
  if (status === undefined) return 'failed'
  if (status.state === 'connected') return 'connected'
  const isNeverReached = status.state === 'starting' || (status.state === 'failed' && status.atStart)
  if (isNeverReached) return 'starting'
  return status.state === 'failed' ? 'failed' : 'reconnecting'
}

/**
 * Whether two states look the same: a kept snapshot keeps its identity, so a card redraws only on a real change.
 * @param left - one state.
 * @param right - the other.
 * @returns true when they show the same.
 */
export function sameTabStatus(left: TabStatus | undefined, right: TabStatus | undefined): boolean {
  if (left === undefined || right === undefined) return left === right
  if (left.kind !== right.kind) return false
  if (left.kind === 'running' && right.kind === 'running') return left.since === right.since
  if (left.kind === 'offline' && right.kind === 'offline') return left.connection === right.connection
  if (left.kind === 'cannot-open' && right.kind === 'cannot-open') return sameCannotOpen(left.why, right.why)
  return true
}

function sameCannotOpen(left: CannotOpen, right: CannotOpen): boolean {
  if (left.kind !== right.kind) return false
  if (left.kind === 'no-plugin' && right.kind === 'no-plugin') return left.plugin === right.plugin
  return true
}

/** What the model reads. */
export interface CardStatusSources {
  /** Every stored canvas, card and tab. */
  readonly records: HostObservable<CanvasRecordsView>
  readonly registry: TypeRegistry
  /** The cards of the canvas shown, with the tabs this window is making. */
  readonly drawn: HostObservable<readonly DrawnCard[]>
  /** The window's link to a host; undefined for a host it has none to. */
  readonly linkOf: (hostId: HostId | undefined) => HostLink | undefined
}

/** One committed tab the model listens to: what its kind says, and its host's link. */
interface WatchedTab {
  readonly record: ComponentRecord
  readonly type: ErasedComponentType | undefined
  readonly isStateValid: boolean
  readonly availability: HostObservable<Availability> | undefined
  readonly activity: HostObservable<TabActivity | undefined> | undefined
  /** Undefined for a kind that does not run on a host. */
  readonly link: HostLink | null | undefined
  readonly release: () => void
}

/** A tab of a card in strip order, and its state. */
interface TabOfCard {
  readonly componentId: ComponentId
  readonly status: TabStatus
}

function sameMap<K, V>(left: ReadonlyMap<K, V>, right: ReadonlyMap<K, V>): boolean {
  return left.size === right.size && [...left].every(([key, value]) => right.get(key) === value)
}

/** The state of every tab and card of every canvas that is not deleted. */
export class CardStatusModel {
  /** Tabs with a state; an idle tab is not in it. */
  readonly tabs = new ValueSource<ReadonlyMap<ComponentId, TabStatus>>(new Map(), sameMap)
  /** Cards with a state. */
  private readonly cards = new ValueSource<ReadonlyMap<CardId, CardStatus>>(new Map(), sameMap)
  private readonly watched = new Map<ComponentId, WatchedTab>()
  private readonly tabSources = new Map<ComponentId, HostObservable<TabStatus | undefined>>()
  private readonly cardSources = new Map<CardId, HostObservable<CardStatus | undefined>>()

  /** @param sources - the records, registry, placeholders and host links. */
  constructor(private readonly sources: CardStatusSources) {}

  /**
   * A tab's state.
   * @param componentId - a tab of an open card, or one being made in this window.
   * @returns its state, the same observable for the same tab.
   */
  tabStatusOf(componentId: ComponentId): HostObservable<TabStatus | undefined> {
    const known = this.tabSources.get(componentId)
    if (known !== undefined) return known
    const source = derived([this.tabs], () => this.tabs.getSnapshot().get(componentId))
    this.tabSources.set(componentId, source)
    return source
  }

  /**
   * A card's state: its most urgent tab's.
   * @param cardId - an open card of a canvas that is not deleted.
   * @returns its state, the same observable for the same card.
   */
  statusOf(cardId: CardId): HostObservable<CardStatus | undefined> {
    const known = this.cardSources.get(cardId)
    if (known !== undefined) return known
    const source = derived([this.cards], () => this.cards.getSnapshot().get(cardId))
    this.cardSources.set(cardId, source)
    return source
  }

  /**
   * Try to reach a tab's host again now, instead of waiting for the next retry (S16 四 「重试」).
   * @param componentId - a tab whose host is offline.
   */
  reconnect(componentId: ComponentId): void {
    const link = this.watched.get(componentId)?.link
    if (link === undefined || link === null) return
    link.reconnect()
  }

  /**
   * Keep the states following the records, the plugins, the placeholders and every tab's kind and host.
   * @returns the disposer.
   */
  follow(): () => void {
    const { records, registry, drawn } = this.sources
    const update = (): void => { this.reconcile() }
    const releases = [records.subscribe(update), registry.revision.subscribe(update), drawn.subscribe(update)]
    this.reconcile()
    return () => {
      for (const release of releases) release()
      for (const tab of this.watched.values()) tab.release()
      this.watched.clear()
      this.tabs.set(new Map())
      this.cards.set(new Map())
    }
  }

  /** The open cards of canvases that are not deleted, with their stored tabs in strip order. */
  private openCards(): { readonly card: CardRecord; readonly tabs: ComponentRecord[] }[] {
    const view = this.sources.records.getSnapshot()
    const tabsByCard = new Map<CardId, ComponentRecord[]>()
    for (const component of view.components.values()) {
      const tabs = tabsByCard.get(component.cardId) ?? []
      tabs.push(component)
      tabsByCard.set(component.cardId, tabs)
    }
    return [...view.cards.values()]
      .filter(card => card.status === 'open' && view.canvases.get(card.canvasId)?.status !== 'deleted')
      .map(card => ({ card, tabs: (tabsByCard.get(card.id) ?? []).toSorted((left, right) => left.order - right.order) }))
  }

  private reconcile(): void {
    const cards = this.openCards()
    const present = new Set(cards.flatMap(({ tabs }) => tabs.map(tab => tab.id)))
    for (const [componentId, tab] of this.watched) {
      if (present.has(componentId)) continue
      tab.release()
      this.watched.delete(componentId)
      this.tabSources.delete(componentId)
    }
    // A card closed, gone or on a deleted canvas lets its source go, as its tabs do (审查 5.5); reopened, it gets a new one.
    const view = this.sources.records.getSnapshot()
    for (const cardId of this.cardSources.keys()) {
      const card = view.cards.get(cardId)
      const isGone = card === undefined || card.status === 'closed' || view.canvases.get(card.canvasId)?.status === 'deleted'
      if (isGone) this.cardSources.delete(cardId)
    }
    for (const { tabs } of cards) for (const record of tabs) this.watch(record)
    this.recompute(cards)
  }

  /** Listen to a tab again when its kind, host or state changed, or its kind's plugin came or went. */
  private watch(record: ComponentRecord): void {
    const type = this.sources.registry.effective(record.kind)
    const known = this.watched.get(record.id)
    const isUnchanged = known !== undefined && known.type === type && known.record.state === record.state
      && known.record.kind === record.kind && known.record.hostId === record.hostId
    if (isUnchanged) return
    known?.release()
    const place = { id: record.id, cardId: record.cardId, hostId: record.hostId }
    const availability = type?.availability(place, record.state)
    const activity = type?.status(place, record.state)
    const link = type?.host === 'per-host' ? this.sources.linkOf(record.hostId) ?? null : undefined
    const update = (): void => { this.recompute(this.openCards()) }
    const releases = [availability?.subscribe(update), activity?.subscribe(update), link?.status.subscribe(update)]
    this.watched.set(record.id, {
      record, type, availability, activity, link,
      isStateValid: type?.parse(record.state).ok === true,
      release: () => { for (const release of releases) release?.() },
    })
  }

  private statusOfWatched(tab: WatchedTab): TabStatus | undefined {
    const linkStatus = tab.link === null ? undefined : tab.link?.status.getSnapshot()
    return judgeTab({
      type: tab.type,
      storedKind: tab.record.kind,
      isStateValid: tab.isStateValid,
      availability: tab.availability?.getSnapshot(),
      activity: tab.activity?.getSnapshot(),
      connection: tab.link === undefined ? undefined : connectionOf(linkStatus),
    })
  }

  /** The tabs this window is making, by card: drawn after the stored ones. */
  private placeholderTabs(): Map<CardId, TabOfCard[]> {
    const byCard = new Map<CardId, TabOfCard[]>()
    for (const card of this.sources.drawn.getSnapshot()) {
      const making: TabOfCard[] = []
      for (const tab of card.tabs) {
        if (tab.kind !== 'placeholder') continue
        const status: TabStatus = { kind: tab.failed ? 'failed' : 'creating' }
        making.push({ componentId: tab.placeholder.id, status })
      }
      if (making.length > 0) byCard.set(card.record.id, making)
    }
    return byCard
  }

  private recompute(cards: readonly { readonly card: CardRecord; readonly tabs: readonly ComponentRecord[] }[]): void {
    const previousTabs = this.tabs.getSnapshot()
    const previousCards = this.cards.getSnapshot()
    const keep = (componentId: ComponentId, next: TabStatus): TabStatus => {
      const previous = previousTabs.get(componentId)
      return previous !== undefined && sameTabStatus(previous, next) ? previous : next
    }
    const placeholders = this.placeholderTabs()
    const tabs = new Map<ComponentId, TabStatus>()
    const cardStatuses = new Map<CardId, CardStatus>()
    const cardIds = new Set([...cards.map(({ card }) => card.id), ...placeholders.keys()])
    const storedOf = new Map(cards.map(({ card, tabs: stored }) => [card.id, stored]))
    for (const cardId of cardIds) {
      const stored: TabOfCard[] = (storedOf.get(cardId) ?? []).flatMap((record) => {
        const watched = this.watched.get(record.id)
        const status = watched === undefined ? undefined : this.statusOfWatched(watched)
        return status === undefined ? [] : [{ componentId: record.id, status: keep(record.id, status) }]
      })
      const making = (placeholders.get(cardId) ?? []).map(tab => ({ ...tab, status: keep(tab.componentId, tab.status) }))
      const ofCard = [...stored, ...making]
      for (const tab of ofCard) tabs.set(tab.componentId, tab.status)
      const urgent = mostUrgent(ofCard)
      if (urgent === undefined) continue
      const previous = previousCards.get(cardId)
      const isSame = previous !== undefined && previous.componentId === urgent.componentId && previous.status === urgent.status
      cardStatuses.set(cardId, isSame ? previous : { componentId: urgent.componentId, status: urgent.status })
    }
    this.tabs.set(tabs)
    this.cards.set(cardStatuses)
  }
}
