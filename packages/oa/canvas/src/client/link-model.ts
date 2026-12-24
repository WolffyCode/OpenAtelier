/**
 * Linkage (S9 联动, 卡片实现规格 20): where what a tab opens goes, without any rendering.
 *
 * Every tab has a rule per scene its kind opens: a new card each time, the card of a group, or a card the user picked.
 * A tab's rules are its kind's out of the box; the tab stores only those the user changed and takes them along to
 * another card. Out of the box every scene a tab pins is in one group of that tab, so all it opens goes into one card;
 * the user can take a scene out into a group of its own, or join scenes of other tabs, even on other cards, into a group
 * (as 1.x's jump rules did). A group's card is the open card of this
 * canvas that names the group in its `linkGroups`; a picked card that was closed is no longer wanted, so the scene
 * opens as if pinned alone until the user acknowledges it in the panel.
 *
 * The panel, the button's count, the lines and the close confirmation read this model; the open queue asks it where a
 * linked open goes. It also holds which panel is open and which scene is picking a card, so a card's UI coming and
 * going (only what is in sight is drawn) loses neither.
 * @module
 */
import { HarnessError } from '@deepseek-ai/dsh-error'
import { OA_CANVAS_LINK_ITEM_MISSING } from '../error-codes.ts'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { HostId } from '@openatelier/hosts/client/contract'
import type { FocusTarget, LinkedOpen, LinkPointing, SceneKind, SceneRequest } from '../contract.ts'
import type { WorldRect } from '../layout/world.ts'
import type { CanvasChange, CanvasId, CardId, CardRecord, ComponentId, ComponentRecord, LinkRule } from '../types.ts'
import { derived, sameItemsBy, ValueSource } from './observable.ts'
import type { CanvasRecords, CanvasRecordsView } from './records.ts'
import type { TypeRegistry, ShownLinkItem } from './registry.ts'

/** The group every scene a tab pins out of the box is in, per tab. */
const TAB_GROUP = 'all'
/** Between a tab id and what follows it in a group id; tab ids do not contain it, so groups of two tabs never meet. */
const GROUP_SEPARATOR = '#'

/** The canvas compiles without plugins, when the public discriminated union has no members. */
export type OpenScene = [SceneRequest] extends [never]
  ? { readonly scene: never; readonly target: never; readonly host?: HostId }
  : SceneRequest

/** A link the pointer is on, with a request the canvas made itself or one from a component. */
interface PointedOpen extends Omit<LinkPointing, 'open'> {
  readonly open?: Omit<LinkedOpen, 'request'> & { readonly request?: OpenScene }
}

/** One scene of one tab. */
export interface LinkFeatureRef {
  readonly componentId: ComponentId
  // Without plugins the canvas compiles with `SceneKind` equal to `never`, so tab references use string keys.
  readonly scene: string
}

interface LinkPick extends LinkFeatureRef {
  readonly cardId: CardId
  readonly item: ShownLinkItem
}

/**
 * What the linkage marks a card with now, drawn on the card itself so the cards over it hide it like the rest of it:
 * a target of the open panel's card, outlined in the colour of what goes into it (S9 二); while a scene picks its card,
 * the card under the pointer lit in the scene's colour, and the others that can be picked dimmed; the card an open the
 * pointer is on would go to; and the card content dragged out of a tab would go into, with what letting go does.
 */
export type CardLinkMark =
  | { readonly kind: 'panel-target' | 'pick-target' | 'pointed'; readonly item: ShownLinkItem }
  | { readonly kind: 'drop-target'; readonly item: ShownLinkItem; readonly label: string }
  | { readonly kind: 'pick-dim' }

/** What an open the pointer is on would do: the cards and tabs it could go to, or where the new card would be. */
export interface LinkPreview {
  readonly item: ShownLinkItem
  readonly fromComponent: ComponentId
  readonly fromCard: CardId
  readonly cards: readonly CardId[]
  readonly tabs: readonly ComponentId[]
  readonly landing: WorldRect | undefined
}

/** The card content dragged out of a tab would go into, and what letting go there does. */
export interface LinkDrop {
  readonly item: ShownLinkItem
  readonly cardId: CardId
  readonly label: string
}

/** Where an open goes, by ids (see `LinkDestination` in the contract). */
export type LinkEnd =
  | { readonly kind: 'choose'; readonly places: readonly FocusTarget[] }
  | { readonly kind: 'switch'; readonly place: FocusTarget }
  | { readonly kind: 'into'; readonly cardId: CardId }
  | { readonly kind: 'new-card' }

function sameMark(left: CardLinkMark | undefined, right: CardLinkMark | undefined): boolean {
  if (left === undefined || right === undefined) return left === right
  if (left.kind === 'pick-dim' || right.kind === 'pick-dim') return left.kind === right.kind
  const isSameLabel = left.kind !== 'drop-target' || right.kind !== 'drop-target' || left.label === right.label
  return left.kind === right.kind && left.item === right.item && isSameLabel
}

function sameRect(left: WorldRect | undefined, right: WorldRect | undefined): boolean {
  return left?.x === right?.x && left?.y === right?.y && left?.w === right?.w && left?.h === right?.h
}

function sameIds(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((id, index) => id === right[index])
}

function samePreview(left: LinkPreview | undefined, right: LinkPreview | undefined): boolean {
  if (left === undefined || right === undefined) return left === right
  return left.item === right.item && left.fromComponent === right.fromComponent && left.fromCard === right.fromCard
    && sameIds(left.cards, right.cards) && sameIds(left.tabs, right.tabs) && sameRect(left.landing, right.landing)
}

function sameDrop(left: LinkDrop | undefined, right: LinkDrop | undefined): boolean {
  return left?.item === right?.item && left?.cardId === right?.cardId && left?.label === right?.label
}

/** What applies to one scene of one tab now, as the panel shows it. */
export interface LinkFeature extends LinkFeatureRef {
  readonly item: ShownLinkItem
  readonly cardId: CardId
  /** The choice in force; a picked card that was closed reads as `pin` (see {@link LinkFeature.closedPick}). */
  readonly choice: LinkRule['choice']
  /** The kind's choice out of the box. */
  readonly factory: ShownLinkItem['rule']
  /** The tab changed this scene's rule (the panel's 「恢复默认」). */
  readonly isChanged: boolean
  /** The group of a pinned scene. */
  readonly group: string | undefined
  /** The other scenes in the same group, on this canvas, in canvas order. */
  readonly mates: readonly LinkFeatureRef[]
  /** The card it opens into now: the group's open card or the picked one; undefined for 「每次新增」 or none yet. */
  readonly targetCardId: CardId | undefined
  /** The card the user picked, when it was closed since: the panel says so until it is acknowledged. */
  readonly closedPick: CardId | undefined
  /** Some kind in force shows this scene; without one the panel greys it out (S9). */
  readonly hasReceiver: boolean
}

/** A tab opening into a card: one line of L2, one item of the close confirmation. */
export interface LinkEdge {
  readonly fromComponent: ComponentId
  readonly fromCard: CardId
  readonly toCard: CardId
  /** The scenes going along it that some kind shows, in the source kind's order; the first gives the line its colour. */
  readonly scenes: readonly SceneKind[]
  readonly items: readonly [ShownLinkItem, ...ShownLinkItem[]]
}

/** One line, as the source tab and the card it goes to name it. */
export interface LinkLineRef {
  readonly fromComponent: ComponentId
  readonly toCard: CardId
}

/** Where a linked open goes. */
export type LinkRoute =
  | { readonly kind: 'into'; readonly target: CardRecord; readonly from: ComponentId }
  /** A new card beside the source; with a group, the new card is that group's card from now on. */
  | { readonly kind: 'new-card'; readonly source: CardRecord; readonly from: ComponentId; readonly group: string | undefined }

/**
 * A card a link of the user's just opened into (S9 规则表「新卡开在哪」): it lights up in the scene's colour for
 * {@link LINK_ARRIVAL_MS}. `wasOpen` when the open only showed again what the card already had (「已开着 · 切过来了」).
 */
export interface LinkArrival {
  readonly item: ShownLinkItem
  readonly cardId: CardId
  /** The tab that shows what was opened. */
  readonly componentId: ComponentId
  readonly scene: SceneKind
  readonly wasOpen: boolean
  /** When it arrived, on `performance.now()`'s clock: a card drawn again later (C11) does not light up a second time. */
  readonly at: number
  /** Counts the arrivals, so the same card arriving again lights up again. */
  readonly count: number
}

/** How long an arrival lights up (S9 规则表「新卡开在哪」: 类色亮 900ms). */
export const LINK_ARRIVAL_MS = 900

/** A panel open in this window: a whole card's from the head button, or one tab's from its menu. */
export interface OpenLinkPanel {
  readonly cardId: CardId
  readonly componentId?: ComponentId
}

export interface LinkModelOptions {
  readonly records: CanvasRecords
  readonly canvas: HostObservable<CanvasId>
  readonly maximized: HostObservable<CardId | undefined>
  readonly registry: TypeRegistry
  readonly write: (changes: readonly CanvasChange[]) => Promise<void>
  readonly newId: () => string
  /** The tabs of open cards of the canvas shown that show what a request opens, the top card's first. */
  readonly shownIn: (request: OpenScene) => readonly FocusTarget[]
  /** The open cards of the canvas shown with a tab of a kind that shows a scene. */
  readonly cardsShowing: (scene: SceneKind) => ReadonlySet<CardId>
  /** Where a new card for a scene goes beside a card. */
  readonly landingBeside: (source: CardRecord, scene: SceneKind) => WorldRect | undefined
}

/** A tab of the canvas shown that opens linked scenes, with its card and its kind's openings. */
interface LinkingTab {
  readonly component: ComponentRecord
  readonly card: CardRecord
  readonly openings: readonly ShownLinkItem[]
}

function tabGroupOf(componentId: ComponentId): string {
  return componentId + GROUP_SEPARATOR + TAB_GROUP
}

/** The group a closed pick falls back to: the scene alone, the same every time it is read. */
function aloneGroupOf(ref: LinkFeatureRef): string {
  return ref.componentId + GROUP_SEPARATOR + ref.scene
}

/**
 * The group a closed pick falls back to. A tab that opens one scene has nothing to stand apart from, so it goes back to
 * the group it had before the pick, whose card may still be there.
 */
function fallbackGroupOf(ref: LinkFeatureRef, openings: readonly ShownLinkItem[]): string {
  return openings.length === 1 ? tabGroupOf(ref.componentId) : aloneGroupOf(ref)
}

function factoryRuleOf(componentId: ComponentId, item: ShownLinkItem): LinkRule {
  if (item.rule === 'new') return { choice: 'new' }
  return { choice: 'pin', group: tabGroupOf(componentId) }
}

function sameRule(left: LinkRule, right: LinkRule): boolean {
  if (left.choice === 'pin') return right.choice === 'pin' && right.group === left.group
  if (left.choice === 'existing') return right.choice === 'existing' && right.cardId === left.cardId
  return right.choice === 'new'
}

function sameRef(left: LinkFeatureRef, right: LinkFeatureRef): boolean {
  return left.componentId === right.componentId && left.scene === right.scene
}

function sameRefs(left: readonly LinkFeatureRef[], right: readonly LinkFeatureRef[]): boolean {
  return left.length === right.length && left.every((ref, index) => sameRef(ref, right[index] as LinkFeatureRef))
}

function sameFeature(left: LinkFeature, right: LinkFeature): boolean {
  return sameRef(left, right) && left.cardId === right.cardId && left.choice === right.choice
    && left.item === right.item && left.isChanged === right.isChanged && left.group === right.group
    && sameRefs(left.mates, right.mates) && left.targetCardId === right.targetCardId
    && left.closedPick === right.closedPick && left.hasReceiver === right.hasReceiver
}

function sameLine(left: LinkLineRef | undefined, right: LinkLineRef | undefined): boolean {
  return left?.fromComponent === right?.fromComponent && left?.toCard === right?.toCard
}

function samePointing(left: LinkPointing | undefined, right: LinkPointing | undefined): boolean {
  return left?.from === right?.from && Object.is(left?.scene, right?.scene) && left?.open === right?.open
}

function sameEdge(left: LinkEdge, right: LinkEdge): boolean {
  return left.fromComponent === right.fromComponent && left.fromCard === right.fromCard && left.toCard === right.toCard
    && left.items.length === right.items.length && left.items.every((item, index) => item === right.items[index])
}


/** The linkage of one window's canvas. */
export class LinkModel {
  /** Every scene of every tab of the canvas shown, cards in stacking order and tabs in strip order. */
  readonly features: HostObservable<readonly LinkFeature[]>
  /** Every tab-to-card link of the canvas shown. */
  readonly edges: HostObservable<readonly LinkEdge[]>
  private readonly pickPointedSource = new ValueSource<CardId | undefined>(undefined)
  private readonly panelSource = new ValueSource<OpenLinkPanel | undefined>(undefined)
  private stopWatchingPick: (() => void) | undefined
  private readonly pickingSource = new ValueSource<LinkPick | undefined>(undefined)
  /** The panel open in this window. */
  readonly panel: HostObservable<OpenLinkPanel | undefined> = this.panelSource
  /** The scene waiting for the user to click the card it should open into (S9 选联动卡片). */
  readonly picking: HostObservable<LinkPick | undefined> = this.pickingSource
  /** The card a press would pick while the pointer rests on it. */
  readonly pickPointed: HostObservable<CardId | undefined> = this.pickPointedSource
  /** Counts the presses beside any card while picking: the hint shakes once for each (S9 点空白处提示条晃一下). */
  readonly pickNudges = new ValueSource(0)
  /** The line the user clicked (S9 三: 2px, glowing, flowing, with its toolbar); this window only. */
  readonly selectedLine = new ValueSource<LinkLineRef | undefined>(undefined, sameLine)
  /** Counts the times lines came into sight, for the first-time hint 「按住 ⌥ 看全部联动线」. */
  readonly linesShown = new ValueSource(0)
  /** Counts the user's opens by a rule, for the first-time hint 「⇧ 点总是新开一张」. */
  readonly linkedOpens = new ValueSource(0)
  /** The link the pointer is on, whose line is drawn while it stays there. */
  readonly pointed = new ValueSource<LinkPointing | undefined>(undefined, samePointing)
  /** The choice of a scene's rule the pointer is on in the panel. */
  private readonly pointedChoice = new ValueSource<{ readonly ref: LinkFeatureRef; readonly choice: LinkRule['choice'] } | undefined>(undefined)
  /** The card content dragged out of a tab is over. */
  readonly drop = new ValueSource<LinkDrop | undefined>(undefined, sameDrop)
  /** What the open or the choice the pointer is on would do; nothing while a card is maximized or being picked. */
  readonly preview: HostObservable<LinkPreview | undefined>
  /** The card the user's last open by a link went to; this window only. */
  readonly arrival = new ValueSource<LinkArrival | undefined>(undefined)

  /** @param options - the records, the canvas shown, the kinds, and how to write. */
  constructor(private readonly options: LinkModelOptions) {
    const sources = [options.records, options.canvas, options.registry.revision]
    this.features = derived(sources, () => this.computeFeatures(), sameItemsBy(sameFeature))
    this.edges = derived([this.features], () => this.computeEdges(), sameItemsBy(sameEdge))
    const asked = [options.maximized, this.pointed, this.pointedChoice, this.picking, this.panel]
    this.preview = derived([...sources, ...asked], () => this.computePreview(), samePreview)
  }

  /**
   * One tab's scenes, in its kind's order.
   * @param componentId - the tab.
   * @returns its features; empty for a tab that opens nothing through links.
   */
  featuresOf(componentId: ComponentId): HostObservable<readonly LinkFeature[]> {
    return derived([this.features], () => this.features.getSnapshot()
      .filter(feature => feature.componentId === componentId), sameItemsBy(sameFeature))
  }

  /**
   * What the linkage marks a card with now: while picking, the card under the pointer is the pick (the source too, when
   * the pointer is on it) and the other cards that can be picked, but the source, are dimmed; else a card content is
   * dragged over; else the cards an open the pointer is on could go to; else, with a card's panel open, each card its
   * tabs open into is outlined in the colour of the first line into it.
   * @param cardId - the card.
   * @returns the mark; undefined for none.
   */
  cardMark(cardId: CardId): HostObservable<CardLinkMark | undefined> {
    const { maximized, records } = this.options
    const sources = [maximized, this.picking, this.pickPointed, this.drop, this.preview, this.panel, this.edges, records]
    return derived(sources, (): CardLinkMark | undefined => {
      if (maximized.getSnapshot() !== undefined) return undefined
      const picking = this.picking.getSnapshot()
      if (picking !== undefined) {
        if (this.pickPointed.getSnapshot() === cardId) return { kind: 'pick-target', item: picking.item }
        const sourceCard = records.getSnapshot().components.get(picking.componentId)?.cardId
        const isLeftAlone = sourceCard === cardId || !this.isPickable(picking.item, cardId)
        return isLeftAlone ? undefined : { kind: 'pick-dim' }
      }
      const drop = this.drop.getSnapshot()
      if (drop !== undefined) return drop.cardId === cardId ? { kind: 'drop-target', item: drop.item, label: drop.label } : undefined
      const preview = this.preview.getSnapshot()
      if (preview !== undefined) return preview.cards.includes(cardId) ? { kind: 'pointed', item: preview.item } : undefined
      const panelCard = this.panel.getSnapshot()?.cardId
      if (panelCard === undefined) return undefined
      const into = this.edges.getSnapshot().find(edge => edge.fromCard === panelCard && edge.toCard === cardId)
      return into === undefined ? undefined : { kind: 'panel-target', item: into.items[0] }
    }, sameMark)
  }

  /**
   * How many cards a card is linked with: the cards its tabs open into and the cards whose tabs open into it, each once
   * (S9: the button's number and the close confirmation's 「它连着 N 张卡」).
   * @param cardId - the card.
   * @returns the count; 0 when it is linked with none.
   */
  linkedCardCount(cardId: CardId): HostObservable<number> {
    return derived([this.edges], () => {
      const linked = new Set<CardId>()
      for (const edge of this.edges.getSnapshot()) {
        if (edge.fromCard === cardId) linked.add(edge.toCard)
        if (edge.toCard === cardId) linked.add(edge.fromCard)
      }
      linked.delete(cardId)
      return linked.size
    })
  }

  /**
   * Whether some kind in force shows a scene; the panel greys out one no kind shows (S9).
   * @param scene - the scene.
   * @returns true when a kind accepts it.
   */
  isShown(scene: SceneKind): boolean {
    return this.options.registry.inForce().some(type => type.acceptsScene(scene))
  }

  /**
   * What a tab opens a scene as.
   * @param from - the tab.
   * @param scene - the scene.
   * @returns its item; undefined when the tab does not open this scene through links on the canvas shown.
   */
  openingOf(from: ComponentId, scene: SceneKind): ShownLinkItem | undefined {
    return this.linkingTab(this.options.records.getSnapshot(), from)?.openings.find(item => item.scene === scene)
  }

  /**
   * Whether the user can pick a card for a scene: any card, or for listed content one that shows this kind of content.
   * @param item - the scene.
   * @param cardId - the card.
   * @returns true when a press picks it.
   */
  isPickable(item: ShownLinkItem, cardId: CardId): boolean {
    return item.listing === undefined || this.options.cardsShowing(item.scene).has(cardId)
  }

  /**
   * Whether there is any card to pick for a scene.
   * @param item - the scene.
   * @returns false for listed content no open card shows.
   */
  hasPickable(item: ShownLinkItem): boolean {
    return item.listing === undefined || this.options.cardsShowing(item.scene).size > 0
  }

  /**
   * Where an open would go, as `CanvasModel.open` decides it.
   * @param pointing - the tab, the scene and what it would open.
   * @returns the destination; undefined when the tab does not open this scene through links on the canvas shown.
   */
  destinationOf({ from, scene, open }: PointedOpen): LinkEnd | undefined {
    const item = this.openingOf(from, scene)
    if (item === undefined) return undefined
    const into = open?.into
    if (into === 'new-card') return { kind: 'new-card' }
    const places = open?.request === undefined ? [] : this.options.shownIn(open.request)
    const endIn = (cardId: CardId): LinkEnd => {
      const place = places.find(candidate => candidate.cardId === cardId)
      return place === undefined ? { kind: 'into', cardId } : { kind: 'switch', place }
    }
    if (into !== undefined) return endIn(into)
    if (places.length > 1) return { kind: 'choose', places }
    const [only] = places
    if (item.listing !== undefined && only !== undefined) return { kind: 'switch', place: only }
    const route = this.routeOf(from, scene, false)
    return route?.kind === 'into' ? endIn(route.target.id) : { kind: 'new-card' }
  }

  /**
   * The pointer came onto a choice of a scene's rule in the panel, or left it.
   * @param ref - the scene of a tab.
   * @param choice - the choice; undefined once the pointer has left it.
   */
  pointChoice(ref: LinkFeatureRef, choice: LinkRule['choice'] | undefined): void {
    this.pointedChoice.set(choice === undefined ? undefined : { ref, choice })
  }

  /**
   * Where an open from a tab goes (step 5 of opening).
   * @param from - the tab it comes from.
   * @param scene - what it opens.
   * @param alwaysNew - the user asked for a new card this once (⇧ 点、中键点).
   * @returns the route; undefined when the tab does not open this scene through links, or is not on an open card of
   * the canvas shown.
   */
  routeOf(from: ComponentId, scene: SceneKind, alwaysNew: boolean): LinkRoute | undefined {
    const view = this.options.records.getSnapshot()
    const tab = this.linkingTab(view, from)
    const item = tab?.openings.find(candidate => candidate.scene === scene)
    if (tab === undefined || item === undefined) return undefined
    const source = tab.card
    if (alwaysNew) return { kind: 'new-card', source, from, group: undefined }
    const feature = this.resolve(view, tab, item, this.groupCards(view))
    const target = feature.targetCardId === undefined ? undefined : view.cards.get(feature.targetCardId)
    // A group's card that is the source's own card (the tab was dragged into it) is no place to open beside the source:
    // a new card takes the group. A card the user picked is where they said, even their own.
    const isOwnGroupCard = feature.choice === 'pin' && target?.id === source.id
    if (target !== undefined && !isOwnGroupCard) return { kind: 'into', target, from }
    return { kind: 'new-card', source, from, group: feature.group }
  }

  /**
   * Choose 「每次新增」 or 「新增后固定」 for a scene; pinning puts it back with the tab's other pinned scenes.
   * @param ref - the scene of a tab.
   * @param choice - the choice.
   * @returns settles when the write is made.
   */
  choose(ref: LinkFeatureRef, choice: 'new' | 'pin'): Promise<void> {
    const rule: LinkRule = choice === 'new' ? { choice: 'new' } : { choice: 'pin', group: tabGroupOf(ref.componentId) }
    return this.setRules(ref.componentId, [[ref.scene, rule]])
  }

  /**
   * Choose 「选择已有」: open the scene into a card the user clicked.
   * @param ref - the scene of a tab.
   * @param cardId - a card of the same canvas.
   * @returns settles when the write is made.
   */
  pickCard(ref: LinkFeatureRef, cardId: CardId): Promise<void> {
    return this.setRules(ref.componentId, [[ref.scene, { choice: 'existing', cardId }]])
  }

  /**
   * Put another scene into a pinned scene's group (「跟谁一起」 ticked), or take it out into a group of its own.
   * @param feature - a pinned scene.
   * @param mate - the other scene, of this tab or another.
   * @param isTogether - true to join it, false to take it out.
   * @returns settles when the write is made; nothing is written when `feature` is not pinned.
   */
  setTogether(feature: LinkFeatureRef, mate: LinkFeatureRef, isTogether: boolean): Promise<void> {
    const group = this.features.getSnapshot().find(candidate => sameRef(candidate, feature))?.group
    if (group === undefined) return Promise.resolve()
    // A group of its own gets a new name: the scene's old one may be named by others that joined it.
    const ownGroup = mate.componentId + GROUP_SEPARATOR + this.options.newId()
    const rule: LinkRule = { choice: 'pin', group: isTogether ? group : ownGroup }
    return this.setRules(mate.componentId, [[mate.scene, rule]])
  }

  /**
   * Take every scene of a tab back to its kind's rule (「恢复默认」); other tabs are left alone.
   * @param componentId - the tab.
   * @returns settles when the write is made.
   */
  resetTab(componentId: ComponentId): Promise<void> {
    const rules = this.options.records.getSnapshot().components.get(componentId)?.linkRules
    if (rules === undefined) return Promise.resolve()
    const cleared = Object.fromEntries(Object.keys(rules).map(scene => [scene, null]))
    return this.options.write([{ type: 'component-links', id: componentId, rules: cleared }])
  }

  /**
   * Accept that a picked card was closed (「知道了」): the scene stays pinned alone.
   * @param ref - the scene of a tab.
   * @returns settles when the write is made; nothing is written when its pick is not closed.
   */
  acknowledgeClosedPick(ref: LinkFeatureRef): Promise<void> {
    const feature = this.features.getSnapshot().find(candidate => sameRef(candidate, ref))
    if (feature?.closedPick === undefined) return Promise.resolve()
    const openings = this.linkingTab(this.options.records.getSnapshot(), ref.componentId)?.openings ?? []
    return this.setRules(ref.componentId, [[ref.scene, { choice: 'pin', group: fallbackGroupOf(ref, openings) }]])
  }

  /**
   * Open a panel, closing any other, or close it.
   * @param panel - the panel; undefined closes it.
   */
  showPanel(panel: OpenLinkPanel | undefined): void {
    this.pointedChoice.set(undefined)
    this.panelSource.set(panel)
  }

  /**
   * Wait for the user to click the card a scene opens into; the panel closes meanwhile (S9).
   * @param ref - the scene of a tab.
   */
  startPicking(ref: LinkFeatureRef): void {
    this.cancelPicking()
    this.showPanel(undefined)
    const { records, canvas, registry } = this.options
    const tab = this.linkingTab(records.getSnapshot(), ref.componentId)
    const item = tab?.openings.find(candidate => candidate.scene === ref.scene)
    if (!tab || !item) return
    const pick = { componentId: ref.componentId, scene: ref.scene, cardId: tab.card.id, item }
    const checkSource = (): void => {
      if (!this.isCurrentPick(pick)) this.cancelPicking()
    }
    const releases = [records, canvas, registry.revision].map(source => source.subscribe(checkSource))
    this.stopWatchingPick = () => {
      for (const release of releases) release()
    }
    this.pickingSource.set(pick)
  }

  private isCurrentPick(pick: LinkPick): boolean {
    const tab = this.linkingTab(this.options.records.getSnapshot(), pick.componentId)
    return tab?.card.id === pick.cardId && tab.openings.includes(pick.item)
  }

  /**
   * The pointer came onto a card while picking, or off every card.
   * @param cardId - the card under it; undefined off every card.
   */
  pointPick(cardId: CardId | undefined): void {
    const picking = this.picking.getSnapshot()
    if (picking === undefined) return
    const isTarget = cardId !== undefined && this.isPickable(picking.item, cardId)
    this.pickPointedSource.set(isTarget ? cardId : undefined)
  }

  /**
   * Select a line, or none.
   * @param line - the line; undefined selects none.
   */
  selectLine(line: LinkLineRef | undefined): void {
    this.selectedLine.set(line)
  }

  /** The user opened something by a rule. */
  noteLinkedOpen(): void {
    this.linkedOpens.set(this.linkedOpens.getSnapshot() + 1)
  }

  /**
   * The user's open by a link reached a card.
   * @param to - the card it went to and the tab showing it there.
   * @param source - the tab and scene that triggered the open.
   * @param wasOpen - whether the card already showed it, and it was only shown again.
   */
  noteArrival({ cardId, componentId }: FocusTarget, source: LinkFeatureRef, wasOpen: boolean): void {
    const item = this.itemOf(source)
    const count = (this.arrival.getSnapshot()?.count ?? 0) + 1
    this.arrival.set({ cardId, componentId, item, scene: item.scene, wasOpen, at: performance.now(), count })
  }

  /**
   * The pointer came onto a link or left it.
   * @param pointing - the tab the link is in and the scene it opens; undefined once it has left.
   */
  point(pointing: LinkPointing | undefined): void {
    this.pointed.set(pointing)
  }

  /** Lines came into sight that were not there before. */
  noteLinesShown(): void {
    this.linesShown.set(this.linesShown.getSnapshot() + 1)
  }

  /**
   * 断开 a line (S9 三): what the tab sends along it goes into a group of its own with no card yet, so the next open makes
   * a new card beside the tab; both cards stay, and other tabs that share the old group keep their card.
   * @param line - the line.
   * @returns settles when the write is made; nothing is written when no such line is drawn.
   */
  disconnectLine(line: LinkLineRef): Promise<void> {
    const edge = this.edges.getSnapshot().find(candidate => sameLine(candidate, line))
    if (edge === undefined) return Promise.resolve()
    this.selectedLine.set(undefined)
    const group = line.fromComponent + GROUP_SEPARATOR + this.options.newId()
    const rule: LinkRule = { choice: 'pin', group }
    return this.setRules(line.fromComponent, edge.scenes.map(scene => [scene, rule] as const))
  }

  /** A press beside any card while picking: picking goes on, the hint shakes. */
  nudgePicking(): void {
    if (this.picking.getSnapshot() === undefined) return
    this.pickNudges.set(this.pickNudges.getSnapshot() + 1)
  }

  /** Stop waiting for a click (Esc). */
  cancelPicking(): void {
    this.stopWatchingPick?.()
    this.stopWatchingPick = undefined
    this.pickingSource.set(undefined)
    this.pickPointedSource.set(undefined)
  }

  /**
   * The card the user clicked while picking; picking stops. The panel the pick came from opens again. A card that cannot
   * be picked counts as a press beside every card.
   * @param cardId - the clicked card.
   * @returns settles when the write is made; nothing happens while not picking.
   */
  async finishPicking(cardId: CardId): Promise<void> {
    const pick = this.picking.getSnapshot()
    if (!pick) return
    if (!this.isPickable(pick.item, cardId)) {
      this.nudgePicking()
      return
    }
    this.cancelPicking()
    if (!this.isCurrentPick(pick)) return
    const written = this.pickCard(pick, cardId)
    if (this.isCurrentPick(pick) && !this.picking.getSnapshot() && !this.panel.getSnapshot()) {
      this.panelSource.set({ cardId: pick.cardId })
    }
    await written
  }

  private itemOf(ref: LinkFeatureRef): ShownLinkItem {
    const tab = this.linkingTab(this.options.records.getSnapshot(), ref.componentId)
    const item = tab?.openings.find(candidate => candidate.scene === ref.scene)
    if (item === undefined) {
      throw new HarnessError(`No link item for ${ref.componentId} opening ${ref.scene}`, OA_CANVAS_LINK_ITEM_MISSING)
    }
    return item
  }

  /**
   * Rule keys stay strings because `SceneKind` is `never` when the canvas compiles without plugins.
   * Reset a rule to `null` when it matches the kind's default so only changes are stored.
   */
  private setRules(componentId: ComponentId, rules: readonly (readonly [string, LinkRule])[]): Promise<void> {
    const view = this.options.records.getSnapshot()
    const tab = this.linkingTab(view, componentId)
    if (tab === undefined) return Promise.resolve()
    const changes: Record<string, LinkRule | null> = {}
    for (const [scene, rule] of rules) {
      const item = tab.openings.find(candidate => candidate.scene === scene)
      if (item === undefined) continue
      const isFactory = sameRule(rule, factoryRuleOf(componentId, item))
      changes[scene] = isFactory ? null : rule
    }
    if (Object.keys(changes).length === 0) return Promise.resolve()
    return this.options.write([{ type: 'component-links', id: componentId, rules: changes }])
  }

  /** A tab of an open card of the canvas shown whose kind opens linked scenes. */
  private linkingTab(view: CanvasRecordsView, componentId: ComponentId): LinkingTab | undefined {
    const component = view.components.get(componentId)
    const card = component === undefined ? undefined : view.cards.get(component.cardId)
    const isShownOpenCard = card?.status === 'open' && card.canvasId === this.options.canvas.getSnapshot()
    if (component === undefined || card === undefined || !isShownOpenCard) return undefined
    const openings = this.options.registry.effective(component.kind)?.opens ?? []
    return openings.length === 0 ? undefined : { component, card, openings }
  }

  /** Each group's card on the canvas shown: an open card naming it, the one on top when two windows both made one. */
  private groupCards(view: CanvasRecordsView): ReadonlyMap<string, CardRecord> {
    const canvasId = this.options.canvas.getSnapshot()
    const cards = [...view.cards.values()]
      .filter(card => card.canvasId === canvasId && card.status === 'open' && card.linkGroups !== undefined)
      .toSorted((left, right) => left.z - right.z)
    const byGroup = new Map<string, CardRecord>()
    for (const card of cards) {
      for (const group of card.linkGroups ?? []) byGroup.set(group, card)
    }
    return byGroup
  }

  /** One scene of a tab as it applies now; `mates` are filled in by the caller, which sees every scene. */
  private resolve(
    view: CanvasRecordsView, tab: LinkingTab, item: ShownLinkItem, groupCards: ReadonlyMap<string, CardRecord>,
  ): LinkFeature {
    const { component, card } = tab
    const ref: LinkFeatureRef = { componentId: component.id, scene: item.scene }
    const own = component.linkRules?.[item.scene]
    const rule = own ?? factoryRuleOf(component.id, item)
    const hasReceiver = this.isShown(item.scene)
    const base = { ...ref, item, cardId: card.id, factory: item.rule, isChanged: own !== undefined, mates: [], hasReceiver }
    if (rule.choice === 'new') {
      return { ...base, choice: 'new', group: undefined, targetCardId: undefined, closedPick: undefined }
    }
    if (rule.choice === 'pin') {
      return { ...base, choice: 'pin', group: rule.group, targetCardId: groupCards.get(rule.group)?.id, closedPick: undefined }
    }
    const picked = view.cards.get(rule.cardId)
    const isPickedOpen = picked?.status === 'open' && picked.canvasId === card.canvasId
    if (isPickedOpen) return { ...base, choice: 'existing', group: undefined, targetCardId: picked.id, closedPick: undefined }
    const group = fallbackGroupOf(ref, tab.openings)
    return { ...base, choice: 'pin', group, targetCardId: groupCards.get(group)?.id, closedPick: rule.cardId }
  }

  private computePreview(): LinkPreview | undefined {
    const isHidden = this.options.maximized.getSnapshot() !== undefined || this.picking.getSnapshot() !== undefined
    if (isHidden) return undefined
    const choice = this.pointedChoice.getSnapshot()
    if (choice !== undefined) return this.previewOfChoice(choice.ref, choice.choice)
    const pointed = this.pointed.getSnapshot()
    // An open panel says itself where its tabs open.
    const isOfOpen = pointed?.open !== undefined && this.panel.getSnapshot() === undefined
    return isOfOpen ? this.previewOfOpen(pointed) : undefined
  }

  private previewOfOpen(pointing: LinkPointing): LinkPreview | undefined {
    const end = this.destinationOf(pointing)
    if (end === undefined) return undefined
    const shared = { from: pointing.from, scene: pointing.scene }
    switch (end.kind) {
      case 'choose':
        return this.previewTo(shared, end.places.map(place => place.cardId), end.places.map(place => place.componentId))
      case 'switch': return this.previewTo(shared, [end.place.cardId], [end.place.componentId])
      case 'into': return this.previewTo(shared, [end.cardId], [])
      case 'new-card': return this.previewTo(shared, undefined, [])
    }
  }

  /** What a choice of the panel would make of the scene's opens: the card it already has, or a new one. */
  private previewOfChoice(ref: LinkFeatureRef, choice: LinkRule['choice']): LinkPreview | undefined {
    const feature = this.features.getSnapshot().find(candidate => sameRef(candidate, ref))
    if (feature === undefined) return undefined
    const shared = { from: ref.componentId, scene: feature.item.scene }
    if (choice === 'new') return this.previewTo(shared, undefined, [])
    if (choice === 'existing') {
      const picked = feature.choice === 'existing' ? feature.targetCardId : undefined
      return this.previewTo(shared, picked === undefined ? [] : [picked], [])
    }
    const group = feature.choice === 'pin' && feature.group !== undefined ? feature.group : tabGroupOf(ref.componentId)
    const pinned = this.groupCards(this.options.records.getSnapshot()).get(group)
    return this.previewTo(shared, pinned === undefined ? undefined : [pinned.id], [])
  }

  /** The preview of an open into cards; `undefined` cards make a new one beside the source. */
  private previewTo(
    { from, scene }: Pick<LinkPointing, 'from' | 'scene'>, cards: readonly CardId[] | undefined, tabs: readonly ComponentId[],
  ): LinkPreview | undefined {
    const tab = this.linkingTab(this.options.records.getSnapshot(), from)
    const item = this.openingOf(from, scene)
    if (tab === undefined || item === undefined) return undefined
    const landing = cards === undefined ? this.options.landingBeside(tab.card, scene) : undefined
    return { item, fromComponent: from, fromCard: tab.card.id, cards: cards ?? [], tabs, landing }
  }

  private computeFeatures(): LinkFeature[] {
    const view = this.options.records.getSnapshot()
    const canvasId = this.options.canvas.getSnapshot()
    const groupCards = this.groupCards(view)
    const cards = [...view.cards.values()]
      .filter(card => card.canvasId === canvasId && card.status === 'open')
      .toSorted((left, right) => left.z - right.z)
    const resolved: LinkFeature[] = []
    for (const card of cards) {
      const tabs = [...view.components.values()]
        .filter(component => component.cardId === card.id)
        .toSorted((left, right) => left.order - right.order)
      for (const component of tabs) {
        const tab = this.linkingTab(view, component.id)
        if (tab === undefined) continue
        for (const item of tab.openings) resolved.push(this.resolve(view, tab, item, groupCards))
      }
    }
    return resolved.map((feature) => {
      if (feature.group === undefined) return feature
      const mates = resolved
        .filter(other => other.group === feature.group && !sameRef(other, feature))
        .map(other => ({ componentId: other.componentId, scene: other.scene }))
      return { ...feature, mates }
    })
  }

  private computeEdges(): LinkEdge[] {
    const byPair = new Map<string, {
      fromComponent: ComponentId
      fromCard: CardId
      toCard: CardId
      items: [ShownLinkItem, ...ShownLinkItem[]]
    }>()
    for (const feature of this.features.getSnapshot()) {
      const toCard = feature.targetCardId
      // Content no kind shows goes nowhere: it draws no line and links no card, though its group has a card.
      const goesNowhere = toCard === undefined || toCard === feature.cardId || !feature.hasReceiver
      if (goesNowhere) continue
      const key = feature.componentId + GROUP_SEPARATOR + toCard
      const edge = byPair.get(key)
      if (edge === undefined) {
        byPair.set(key, { fromComponent: feature.componentId, fromCard: feature.cardId, toCard, items: [feature.item] })
      } else {
        edge.items.push(feature.item)
      }
    }
    return [...byPair.values()].map(edge => ({ ...edge, scenes: edge.items.map(item => item.scene) }))
  }
}
