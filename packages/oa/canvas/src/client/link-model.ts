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
import type { LinkItem, LinkPointing, SceneKind } from '../contract.ts'
import type { CanvasChange, CanvasId, CardId, CardRecord, ComponentId, ComponentRecord, LinkRule } from '../types.ts'
import { derived, sameItemsBy, ValueSource } from './observable.ts'
import type { CanvasRecords, CanvasRecordsView } from './records.ts'
import type { TypeRegistry } from './registry.ts'

/** The group every scene a tab pins out of the box is in, per tab. */
const TAB_GROUP = 'all'
/** Between a tab id and what follows it in a group id; tab ids do not contain it, so groups of two tabs never meet. */
const GROUP_SEPARATOR = '#'

/** One scene of one tab. */
export interface LinkFeatureRef {
  readonly componentId: ComponentId
  // Without plugins the canvas compiles with `SceneKind` equal to `never`, so tab references use string keys.
  readonly scene: string
}

interface LinkPick extends LinkFeatureRef {
  readonly cardId: CardId
  readonly item: LinkItem
}

/**
 * What the linkage marks a card with now, drawn on the card itself so the cards over it hide it like the rest of it:
 * a target of the open panel's card, outlined in the colour of what goes into it (S9 二); while a scene picks its card,
 * the card under the pointer lit in the scene's colour, and the others but the source dimmed.
 */
export type CardLinkMark =
  | { readonly kind: 'panel-target' | 'pick-target'; readonly item: LinkItem }
  | { readonly kind: 'pick-dim' }

function sameMark(left: CardLinkMark | undefined, right: CardLinkMark | undefined): boolean {
  if (left === undefined || right === undefined) return left === right
  if (left.kind === 'pick-dim' || right.kind === 'pick-dim') return left.kind === right.kind
  return left.kind === right.kind && left.item === right.item
}

/** What applies to one scene of one tab now, as the panel shows it. */
export interface LinkFeature extends LinkFeatureRef {
  readonly item: LinkItem
  readonly cardId: CardId
  /** The choice in force; a picked card that was closed reads as `pin` (see {@link LinkFeature.closedPick}). */
  readonly choice: LinkRule['choice']
  /** The kind's choice out of the box. */
  readonly factory: LinkItem['rule']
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
  readonly items: readonly [LinkItem, ...LinkItem[]]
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
  readonly item: LinkItem
  readonly cardId: CardId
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
}

/** A tab of the canvas shown that opens linked scenes, with its card and its kind's openings. */
interface LinkingTab {
  readonly component: ComponentRecord
  readonly card: CardRecord
  readonly openings: readonly LinkItem[]
}

function tabGroupOf(componentId: ComponentId): string {
  return componentId + GROUP_SEPARATOR + TAB_GROUP
}

/** The group a closed pick falls back to: the scene alone, the same every time it is read. */
function aloneGroupOf(ref: LinkFeatureRef): string {
  return ref.componentId + GROUP_SEPARATOR + ref.scene
}

function factoryRuleOf(componentId: ComponentId, item: LinkItem): LinkRule {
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
  return left?.from === right?.from && Object.is(left?.scene, right?.scene)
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
  /** The card the user's last open by a link went to; this window only. */
  readonly arrival = new ValueSource<LinkArrival | undefined>(undefined)

  /** @param options - the records, the canvas shown, the kinds, and how to write. */
  constructor(private readonly options: LinkModelOptions) {
    const sources = [options.records, options.canvas, options.registry.revision]
    this.features = derived(sources, () => this.computeFeatures(), sameItemsBy(sameFeature))
    this.edges = derived([this.features], () => this.computeEdges(), sameItemsBy(sameEdge))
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
   * the pointer is on it) and the other cards but the source are dimmed; else, with a card's panel open, each card its
   * tabs open into is outlined in the colour of the first line into it.
   * @param cardId - the card.
   * @returns the mark; undefined for none.
   */
  cardMark(cardId: CardId): HostObservable<CardLinkMark | undefined> {
    const { maximized, records } = this.options
    return derived([maximized, this.picking, this.pickPointed, this.panel, this.edges, records], (): CardLinkMark | undefined => {
      if (maximized.getSnapshot() !== undefined) return undefined
      const picking = this.picking.getSnapshot()
      if (picking !== undefined) {
        if (this.pickPointed.getSnapshot() === cardId) return { kind: 'pick-target', item: picking.item }
        const sourceCard = records.getSnapshot().components.get(picking.componentId)?.cardId
        return sourceCard === cardId ? undefined : { kind: 'pick-dim' }
      }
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
    return this.setRules(ref.componentId, [[ref.scene, { choice: 'pin', group: aloneGroupOf(ref) }]])
  }

  /**
   * Open a panel, closing any other, or close it.
   * @param panel - the panel; undefined closes it.
   */
  showPanel(panel: OpenLinkPanel | undefined): void {
    this.panelSource.set(panel)
  }

  /**
   * Wait for the user to click the card a scene opens into; the panel closes meanwhile (S9).
   * @param ref - the scene of a tab.
   */
  startPicking(ref: LinkFeatureRef): void {
    this.cancelPicking()
    this.panelSource.set(undefined)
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
    if (this.picking.getSnapshot() === undefined) return
    this.pickPointedSource.set(cardId)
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
   * @param cardId - the card it went to.
   * @param source - the tab and scene that triggered the open.
   * @param wasOpen - whether the card already showed it, and it was only shown again.
   */
  noteArrival(cardId: CardId, source: LinkFeatureRef, wasOpen: boolean): void {
    const item = this.itemOf(source)
    const count = (this.arrival.getSnapshot()?.count ?? 0) + 1
    this.arrival.set({ cardId, item, scene: item.scene, wasOpen, at: performance.now(), count })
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
   * The card the user clicked while picking; picking stops. The panel the pick came from opens again.
   * @param cardId - the clicked card.
   * @returns settles when the write is made; nothing happens while not picking.
   */
  async finishPicking(cardId: CardId): Promise<void> {
    const pick = this.picking.getSnapshot()
    if (!pick) return
    this.cancelPicking()
    if (!this.isCurrentPick(pick)) return
    const written = this.pickCard(pick, cardId)
    if (this.isCurrentPick(pick) && !this.picking.getSnapshot() && !this.panel.getSnapshot()) {
      this.panelSource.set({ cardId: pick.cardId })
    }
    await written
  }

  private itemOf(ref: LinkFeatureRef): LinkItem {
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
    view: CanvasRecordsView, tab: LinkingTab, item: LinkItem, groupCards: ReadonlyMap<string, CardRecord>,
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
    const group = aloneGroupOf(ref)
    return { ...base, choice: 'pin', group, targetCardId: groupCards.get(group)?.id, closedPick: rule.cardId }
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
      items: [LinkItem, ...LinkItem[]]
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
