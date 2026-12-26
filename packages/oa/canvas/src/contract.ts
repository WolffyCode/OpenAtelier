/**
 * Component contract of the canvas (browser side): types and constants only. Component plugins `import type` it and
 * reach the service through `inject: ['canvas']`. The canvas implementation itself works with `string` kinds and
 * `unknown` state; the declaration-merged maps appear only in the generic signatures component plugins use.
 * @module @openatelier/canvas/client/contract
 */
import type { HostObservable, SlotHookFactory } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ShortcutCommandId } from '@deepseek-ai/dsh-client-shortcuts/client'
import type {} from '@deepseek-ai/dsh-client-ui-context-menu/client'
import type { z } from 'zod'
import type { HostId } from '@openatelier/hosts/client/contract'
import type { IconName } from '@openatelier/ui-brand/client/icons'
import type { PaletteName } from '@openatelier/ui-brand/client/palette'
import type { CanvasId, CardId, ComponentId } from './types.ts'
import type { CanvasMark } from './canvases-contract.ts'

export type { CanvasId, CardId, ComponentId } from './types.ts'

/** Component kind to persisted state. Each component plugin merges in its own entry. */
export interface CanvasComponentStateMap {}
/** A merged component kind. */
export type ComponentKind = Extract<keyof CanvasComponentStateMap, string>
/** The state of kind `K`; `unknown` when `K` is not a merged kind (the canvas implementation passes `string`). */
export type ComponentStateOf<K extends string> = K extends ComponentKind ? CanvasComponentStateMap[K] : unknown

/** Opening plugins declare their scenes and targets here by module augmentation. */
export interface CanvasSceneMap {}

/**
 * A tab kind lists its items in panel order. The first item on a line gives the line its colour.
 */
export interface LinkItem {
  /** The opening plugin declares the scene in its contract. Receivers use `accepts[scene]`. */
  readonly scene: SceneKind
  /** Localized name in the panel row and close confirmation (「代码文件、网页」). */
  readonly label: () => string
  /** How its row and its line look: as the plugin whose cards show this content, or in a way of the content's own. */
  readonly look: LinkLook
  /** `new` opens a new card each time. `pin` shares one card across this tab's pinned scenes. */
  readonly rule: 'new' | 'pin'
  /**
   * Set by a kind whose tabs list this content for the user to go through, such as a directory of conversations.
   * Content an open card shows already is gone to there, before the rule is asked; a new tab goes right of its card's
   * current one; the camera moves only as far as shows the card; only a card showing this kind of content can be picked;
   * and closing a card asks nothing about these links, as the next open makes them again.
   */
  readonly listing?: LinkListing
}

/** The canvas's own package name, under which it gives its icon. */
export const CANVAS_PLUGIN = '@openatelier/canvas'

/** The package name of a plugin, whose icon it takes; or an icon, `status/warning` for an unknown name, and a color. */
export type LinkLook = { readonly plugin: string } | { readonly icon: IconName; readonly color: PaletteName }

/** The words of a scene whose tabs list content (see {@link LinkItem.listing}). */
export interface LinkListing {
  /** Localized: what clicking a card does while the user picks the one this content opens into. */
  readonly pickHint: () => string
}

/** A merged scene kind. */
export type SceneKind = Extract<keyof CanvasSceneMap, string>

/** A size in world units. */
export type Size = { readonly w: number; readonly h: number }
/** A point in world coordinates. */
export type WorldPoint = { readonly x: number; readonly y: number }

/** A component as the canvas hands it to its type's callbacks. */
export interface ComponentRef<K extends string = string> {
  readonly id: ComponentId
  readonly cardId: CardId
  readonly hostId: HostId | undefined
  readonly state: ComponentStateOf<K>
}

/** Where a new component is being made: a grid tab turning into one, or a tab whose `init` runs. */
export interface ComponentCreateContext {
  readonly canvasId: CanvasId
  readonly cardId: CardId
  readonly host: HostId | undefined
  readonly near: ComponentId | undefined
  readonly signal: AbortSignal
}

/**
 * A way out of 「打不开」 besides closing the tab, as the kind offers it (S7 三: 在对话树里找, 用文本看…); the canvas draws
 * it first, then 「关掉页签」. Without one only closing is offered.
 */
export interface AvailabilityRecovery {
  /** Localized, short. */
  readonly label: () => string
  readonly run: () => void | Promise<void>
}

/** An inherited archive can only be restored from the owner conversation. */
type Archived = { readonly kind: 'archived' } & (
  | { readonly restore: () => Promise<void> }
  | { readonly ownerTitle: string | null }
)

/** Whether a component's content can be shown, and what to show instead. */
export type Availability =
  | { readonly kind: 'ok' }
  | Archived
  | { readonly kind: 'missing'; readonly recover?: AvailabilityRecovery }
  | { readonly kind: 'not-supported-yet'; readonly label: () => string; readonly recover?: AvailabilityRecovery }
  /** The kind the state refers to has no registered implementation (its plugin was removed); not corrupt state. */
  | { readonly kind: 'needs-plugin'; readonly label: () => string; readonly recover?: AvailabilityRecovery }

/**
 * What a tab's content is doing, as its kind reports it (S7 第八节): `running` since when (the 「执行中」 chip counts
 * from it), waiting for the user's `approval` (a question with choices counts too), `replied` and not yet seen, ended
 * in an `error`, or its content still `loading` (a skeleton after 0.3 s, no chip).
 */
export type TabActivity =
  | { readonly kind: 'running'; readonly since: number }
  | { readonly kind: 'approval' | 'replied' | 'error' | 'loading' }

/** Why a tab cannot open (K7): the canvas judges the first two, the kind's `availability` the rest. */
export type CannotOpen =
  /** No plugin registers the kind any more; `plugin` is the kind as stored. */
  | { readonly kind: 'no-plugin'; readonly plugin: string }
  /** The stored state does not match the kind's schema (the plugin was upgraded). */
  | { readonly kind: 'broken-state' }
  | Extract<Availability, { readonly kind: 'missing' | 'not-supported-yet' | 'needs-plugin' }>

/**
 * A tab's state as the canvas shows it (S7, S16), worked out from the models alone: what the kind reports, a tab being
 * made in this window (`creating`, or `failed` to be made), one that cannot open, an archived one, and one whose host
 * this window is not connected to (`offline`: what the kind reported is put away, nobody knows whether it still runs).
 */
export type TabStatus =
  | TabActivity
  | { readonly kind: 'creating' | 'failed' }
  | { readonly kind: 'cannot-open'; readonly why: CannotOpen }
  | Archived
  | { readonly kind: 'offline'; readonly connection: 'reconnecting' | 'failed' }
  /**
   * The window has not reached the tab's host since it opened, so it knows nothing of the tab yet: its body is not
   * mounted, a skeleton stands in, and nothing shows on the card. Once reached, a drop is `offline`.
   */
  | { readonly kind: 'connecting' }

/**
 * Whether a tab's host is out of the window's reach (S16): not reached since the window opened, or lost. Nothing that
 * needs the host goes into such a tab: files dragged in are refused, and choosers grey it (过目单 141).
 * @param status - the tab's state.
 * @returns true while its host is not connected.
 */
export function isOutOfReach(status: TabStatus | undefined): boolean {
  return status?.kind === 'offline' || status?.kind === 'connecting'
}

/** A tab that can be looked at but not used: offline (S16 三) or archived (S7). */
export type ReadOnlyStatus = Extract<TabStatus, { readonly kind: 'offline' | 'archived' }>

/**
 * Whether a tab can be looked at but not used (S16 三, S7): its content stays, scrolls and copies, nothing in it sends
 * or approves, and its input gives way to the strip at the card's foot (「后台不在线 · 正在重连」, 「已归档，只能看」).
 * @param status - the tab's state.
 * @returns true while it is offline or archived.
 */
export function isReadOnly(status: TabStatus | undefined): status is ReadOnlyStatus {
  return status?.kind === 'offline' || status?.kind === 'archived'
}

/** A card's state: its most urgent tab's (S7: 出错、没建成 > 等你批准 > 回了话 > 执行中、正在创建 > 打不开、不在线 > 已归档). */
export interface CardStatus {
  readonly status: TabStatus
  readonly componentId: ComponentId
}

/**
 * One item a kind puts at the top of its own tabs' 「页签特有」 (卡片实现规格 3.1, 3.3).
 */
export interface CanvasTabMenuItem {
  /** Unique among the kind's items for one tab. */
  readonly id: string
  /** Localized; ends with 「…」 when it asks for more input or a choice. */
  readonly label: string
  /** By its name in the icon table; without one the row keeps the icon's room, so the words still line up. */
  readonly icon?: IconName
  /** Plain words on its right, such as a key that is no command's. */
  readonly note?: string
  /** True while it can run; a localized reason greys it and is written on its right (卡片实现规格 9.1). */
  readonly enabled?: () => true | string
  readonly separatorBefore?: boolean
  /** One choice among the items around it, read out as checked or not; true marks it with a check. */
  readonly checked?: boolean
  /** The items of a submenu; an item with some opens it instead of running. */
  readonly children?: readonly CanvasTabMenuItem[]
  readonly run: () => void | Promise<void>
}

/** One component kind's implementation, registered with {@link CanvasService.registerType}. */
export interface CanvasComponentType<K extends ComponentKind = ComponentKind> {
  /** `<package>#<name>`, unique; the keyed slots dispatch on it. */
  readonly implementation: string
  readonly kind: K
  /** Defaults to `'builtin'`. A second registration of one kind at the same priority throws. */
  readonly priority?: 'extension' | 'builtin'
  /** The kind's name: under its grid icon, a new tab's name, menu headings, the 「打不开」 line (卡片实现规格 3.1). */
  readonly label: () => string
  /** The package name of the plugin the kind belongs to; its cards look like the plugin's icon (`ctx.pluginIcons`). */
  readonly plugin: string
  /**
   * A drawing of the kind's own, for a further kind of a plugin that has to be told from its first one; its color stays the
   * plugin's. A name the icon table lacks draws as `status/warning`.
   */
  readonly glyph?: IconName
  readonly defaultSize: Size
  readonly minSize?: Size
  readonly host: 'per-host' | 'client'
  /** The content says itself, beside its input, that its host is gone; the card then draws no strip over it. */
  readonly saysOffline?: true
  readonly multiple: boolean
  readonly state: z.ZodType<CanvasComponentStateMap[K]>
  readonly identity?: (state: CanvasComponentStateMap[K]) => string
  /**
   * Pure, synchronous decision when a drag or a directed open brings matching tabs into one card.
   * The canvas asks only if kind, host and explicit identity match. Without a hook both tabs stay.
   * @param present - state of the tab that stays in the card.
   * @param incoming - state of the arriving tab. A merge closes it, discarding its alias and link rules.
   * @returns the surviving state, `present` to keep it unchanged, or undefined to keep both tabs.
   */
  readonly mergeSame?: (present: CanvasComponentStateMap[K], incoming: CanvasComponentStateMap[K]) => CanvasComponentStateMap[K] | undefined
  readonly title?: (ref: ComponentRef<K>) => HostObservable<string>
  /**
   * The file a tab shows, for a kind whose tabs are files: the icon of its type stands for the tab in place of the
   * kind's drawing, so that tabs of one kind are told apart as the file tree tells their files apart.
   */
  readonly iconFile?: (state: CanvasComponentStateMap[K]) => string
  /** Where the kind sits in a grid, smallest first (default 1000; equal ones by name). */
  readonly order?: number
  /** The registered shortcut that opens a card of this kind, if any. */
  readonly newCardCommand?: ShortcutCommandId
  /** Whether a grid offers the kind (default true): a kind only other tabs open, as an image preview, says false. */
  readonly inGrid?: boolean
  /**
   * How a grid tab turns into a new one of this kind (its icon picked): the state, or a promise of it; undefined leaves
   * the grid. A kind without it is not offered in a grid. While it is pending the tab shows the kind's starting view.
   */
  readonly start?: (context: ComponentCreateContext) => CanvasComponentStateMap[K] | Promise<CanvasComponentStateMap[K] | undefined>
  readonly accepts?: {
    readonly [S in SceneKind]?: (target: CanvasSceneMap[S], host: HostId | undefined) => CanvasComponentStateMap[K] | undefined
  }
  /**
   * The scenes this kind's tabs open through their links, each with how a tab opens it until the user changes it in the
   * linkage panel (S9): opening one with `from` set to such a tab goes where the tab's rule for it says, not wherever
   * it is already shown. Their order is the panel's.
   */
  readonly opens?: readonly LinkItem[]
  readonly availability?: (ref: ComponentRef<K>) => HostObservable<Availability>
  /**
   * What a tab is doing (S7): its card's chip and frame light from it, and notices read it through `statusOf`. Undefined
   * while it is idle. A kind that runs on a host need not say it is offline: the canvas does.
   */
  readonly status?: (ref: ComponentRef<K>) => HostObservable<TabActivity | undefined>
  /**
   * What a tab has not finished (a file edited and not written, a process still running): deleting a canvas lists it
   * before it asks (C7), and so does closing a card (K8). Undefined while there is nothing. A kind whose content outlives
   * the card leaves it out (a chat's draft is kept with its session, a running session goes on).
   */
  readonly unfinished?: (ref: ComponentRef<K>) => HostObservable<UnfinishedWork | undefined>
  /**
   * The kind's own items on its tab's right-click menu, first in 「页签特有」 (卡片实现规格 3.3, 9.2). Only its own tabs
   * show them: a grid tab, and a tab whose kind is gone (「打不开」), show only the canvas's own items. Asked each time
   * the menu opens; a kind whose items come from elsewhere (a chat's session actions) answers with a promise, and the
   * menu opens once it settles.
   */
  readonly tabMenu?: (ref: ComponentRef<K>) => readonly CanvasTabMenuItem[] | Promise<readonly CanvasTabMenuItem[]>
  /**
   * What letting files from the system go on a card showing this tab does, as the line at the card's foot says it while
   * they are over it (S9 拖文件进卡, L6), such as 「放进『X』的输入框」. The tab's content takes the drop (one on the card's
   * head is handed to the middle of it); a kind without it does not take dropped files, and its cards do not light.
   */
  readonly filesDropLabel?: (ref: ComponentRef<K>) => string
}

/** A request to open a scene; omitting `host` means the local host. */
export type SceneRequest = {
  [S in SceneKind]: { readonly scene: S; readonly target: CanvasSceneMap[S]; readonly host?: HostId }
}[SceneKind]

/** Options of {@link CanvasService.open}. */
export interface OpenOptions {
  readonly from?: ComponentId
  readonly card?: CardId
  /** A new card goes beside this card (K10), like `createCard`'s `near`; it wins over the card of `from`. */
  readonly near?: CardId
  /**
   * Open in a new card even when this canvas already shows the same content (S12 5.1 「新建卡片打开」): it then shows in
   * both cards, kept in step by its kind (K12). The card goes beside `near` (or the card of `from`), or in the middle
   * of the view, over any card there, when neither is given (S12 一). `card` and links do not apply.
   */
  readonly inNewCard?: boolean
  /**
   * Open it in a new card this once (S9: ⇧ 点、中键点), whatever the tab's rule and however many cards show it already,
   * without changing the rule. A `card` named still takes it.
   */
  readonly alwaysNew?: boolean
  readonly userInitiated: boolean
}

/** One open tab showing a content, its card and its canvas (K12: one Session can be open in several cards). */
export interface ContentPlace {
  readonly canvasId: CanvasId
  readonly cardId: CardId
  readonly componentId: ComponentId
}

/** A tab and the card it is in: the focused component, or a card an open could go to. */
export interface FocusTarget {
  readonly cardId: CardId
  readonly componentId: ComponentId
}

/**
 * What a tab has not finished, as its kind reports it (S13 §6). `unsaved`: changes not written, kept with the tab and
 * still there when its canvas is restored; `running`: a process that stops with the card. `detail` says which, in the
 * user's words ("3 changes", "pnpm dev").
 */
export interface UnfinishedWork {
  readonly kind: 'unsaved' | 'running'
  readonly detail: string
}

/** A tab that has not finished something, and what. */
export interface UnfinishedTab extends FocusTarget {
  readonly work: UnfinishedWork
}

/**
 * The outcome of opening or adding a component. `choosing`: the user opened something that several open cards of the
 * current canvas show, so nothing moved; the canvas waits for the user to pick one (L5), and `picked` tells the opener
 * which, once it is in front of the user, or undefined when nothing was picked.
 */
export type OpenResult =
  | { readonly status: 'opened' | 'revealed'; readonly cardId: CardId; readonly componentId: ComponentId }
  | {
    readonly status: 'choosing'
    readonly candidates: readonly FocusTarget[]
    readonly picked: Promise<FocusTarget | undefined>
  }
  | { readonly status: 'cancelled' }
  | { readonly status: 'rejected'; readonly reason: 'no-acceptor' | 'unsupported' | 'invalid-target' }

/** A component to add. `mode` picks one of two: a given state, or a placeholder first, then `init`. */
export type NewComponent = {
  [K in ComponentKind]: { readonly kind: K; readonly host?: HostId } & (
    | { readonly mode: 'state'; readonly state: CanvasComponentStateMap[K] }
    | { readonly mode: 'init'; readonly init: (signal: AbortSignal) => Promise<CanvasComponentStateMap[K] | undefined> }
  )
}[ComponentKind]

/** Options of {@link CanvasService.createCard}; without `first` the card opens with a grid tab (卡片实现规格 10.1). */
export interface CreateCardOptions {
  /**
   * Where the user asked for the card (新增卡片 on the empty canvas, the key with the pointer on the canvas): the
   * card's header centre lands on this world point, over whatever is there (卡片实现规格 D1, S10 §4).
   */
  readonly pointer?: WorldPoint
  /** The card's top-left; when another card is there, the nearest free spot. */
  readonly at?: WorldPoint
  readonly near?: CardId
  readonly first?: NewComponent
  readonly userInitiated: boolean
}

/** Options of {@link CanvasService.reveal}. */
export interface RevealOptions {
  readonly userInitiated: boolean
  /** Whether the revealed component receives one focus request once it settles. */
  readonly focus: boolean
}

/** A card as the canvas publishes it. */
export interface CardSummary {
  readonly id: CardId
  readonly canvasId: CanvasId
  readonly status: 'open' | 'closed'
  readonly rect: { readonly x: number; readonly y: number; readonly w: number; readonly h: number }
  readonly componentIds: readonly ComponentId[]
  readonly selected: ComponentId | undefined
  readonly placed: boolean
  /** Its place in the stack: a card with a larger `z` is drawn over one with a smaller (the last one raised is on top). */
  readonly z: number
}

/** A component as the canvas publishes it. */
export interface ComponentSummary {
  readonly id: ComponentId
  readonly cardId: CardId
  readonly kind: string
  readonly hostId: HostId | undefined
  /** A read-only copy of the opaque state. */
  readonly state: unknown
  readonly title: string
  readonly status: 'open' | 'closed'
  /** The tab that opened this one through a link, to go back to (spec 6-04). */
  readonly openedFrom: ComponentId | undefined
}

/** Where a card is from the view: which ninth of the screen its middle is toward, past the edges too, and whether any of it shows. */
export interface CardSight {
  readonly side: 'center' | 'left' | 'right' | 'top' | 'bottom' | 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right'
  readonly isOnScreen: boolean
}

/**
 * How a tab shows where it is now (S11 2.10, S12 5.1): in sight, off screen, drawn as a summary face or block of color,
 * filling the canvas maximized, or on a canvas this window is not showing. It says where and how the card is drawn;
 * whether the tab has unsaved changes is its state, from `tabStatusOf` and `unfinishedOf`.
 */
export type PlaceState = 'seen' | 'offScreen' | 'summarized' | 'maximized' | 'otherCanvas'

/** The words around a 「去哪一张」 chooser (S11 2.10). */
export interface WhereChooserWords {
  /** 「去哪一张？」 */
  readonly head: string
  /** 「『名字』开在 n 张卡里」 */
  readonly sub: string
  /** Beside the canvas shown: 「当前画布」. */
  readonly current: string
  /** Beside another canvas: 「会先切过去」. */
  readonly elsewhere: string
  /** At the foot, after 「1～n」, 「↩」 and 「Esc」: 「选」「去」「不去」. */
  readonly pick: string
  readonly go: string
  readonly back: string
}

/** A place in words: where the card is and which tab (「左边 · 第 2 个页签」), and how it is drawn (「正在看」). */
export interface PlaceWords {
  readonly where: string
  readonly state: string
}

/**
 * A place said as structure, without words (S11 2.10「去哪一张」, S12 5.1「已经开着」); {@link CanvasService.placeWords}
 * says it.
 */
export interface PlaceDescription {
  /** The tab's kind's glyph. */
  readonly glyph: IconName
  /**
   * The tab's name; `card` only in a card of several tabs whose name comes from another tab, so the place reads
   * 「卡名 卡 · 页签名」.
   */
  readonly name: { readonly tab: string; readonly card?: string }
  /** Where the card is from the view; only on the canvas shown. */
  readonly side: CardSight['side'] | undefined
  /** Which tab it is in its card, counted from 1, and how many tabs the card has. */
  readonly sideOfTabs: { readonly index: number; readonly count: number }
  readonly state: PlaceState
}

/**
 * Which cards this window sees (C11, 画布交互规格 7), from the models alone: a card the canvas has destroyed because it
 * is far out of sight is in neither set and loses nothing. Notifications and the dots at the screen's edge read these.
 */
export interface CanvasView {
  /**
   * Open cards of the canvas shown with any of them in the viewport. A pinned card always is (it stays on the screen);
   * while a card is maximized only it is. The window being behind others does not change it.
   */
  readonly visible: HostObservable<ReadonlySet<CardId>>
  /**
   * 「正在看」: more than half of the card in sight for a second without a break (the focused card at once: the user
   * works in it), the window in front, and zoomed in to where its words can be read (50% and up, S7; a pinned or
   * maximized card is drawn as usual, so it counts). Empty while the window is behind others; while a card is maximized
   * only it can be.
   */
  readonly seen: HostObservable<ReadonlySet<CardId>>
}

/** How a component kind shows outside its cards, as the search panel's card tab lists it (S12 三). */
export interface ComponentKindLook {
  readonly label: () => string
  readonly glyph: IconName
  readonly color: PaletteName
}

/** A card's name and the tab it comes from: its first tab that is not a grid, none for a card of grids only. */
export interface CardName {
  readonly name: string
  /** The tab the name comes from; undefined when the user named the card or it holds only grids. */
  readonly namedBy: ComponentId | undefined
}

/** `ctx.canvas`. */
export interface CanvasService {
  registerType<K extends ComponentKind>(type: CanvasComponentType<K>): () => void
  open(request: SceneRequest, options: OpenOptions): Promise<OpenResult>
  /**
   * Finish an open that came back `choosing` (several cards show it): go to the tab picked. The canvas asks with its own
   * 「去哪一张」 chooser; a component that asks in its own way answers here.
   * @param componentId - one of the candidates the open gave.
   * @returns the reveal's result; rejected when it is not a candidate of the waiting open.
   */
  pickOpenChoice(componentId: ComponentId): Promise<OpenResult>
  /** Give up an open that came back `choosing`: nothing moves, the chooser goes. */
  dismissOpenChoice(): void
  canOpen(request: SceneRequest): HostObservable<boolean>
  createCard(options: CreateCardOptions): Promise<OpenResult>
  addComponent(cardId: CardId, component: NewComponent, options: { readonly userInitiated: boolean }): Promise<OpenResult>
  /**
   * Go to a card or tab that is there, reopening its card when closed. Asked for by the user it takes the focus; the
   * camera stays when the card is in the window, moves only as far as shows it when little of it is, and puts it in the
   * middle when none is.
   * @param target - the card or the tab.
   * @param options - whether the user asked for it, and whether it takes the keyboard.
   * @returns where it is; rejected when it is not there.
   */
  reveal(target: CardId | ComponentId, options: RevealOptions): Promise<OpenResult>
  /**
   * Replace the state of a tab of the caller's own kind. A tab's body has the same as `actions.setState`; a service
   * that changes its tabs has no body to go through. It reaches every recorded tab, those of other canvases and of
   * closed cards included: a caller that means only the canvas shown looks the tab up in `components` first.
   * @param componentId - a recorded tab.
   * @param next - the replacement state.
   * @returns `written` once the Host accepted it, or why the change did not land.
   * @throws for a state the tab's kind does not take.
   */
  setState(componentId: ComponentId, next: unknown): Promise<ComponentWriteResult>
  /** 1a: closing a card marks it closed and keeps its record; closing a tab deletes the component. */
  close(target: CardId | ComponentId): Promise<boolean>
  readonly cards: HostObservable<readonly CardSummary[]>
  /** Tabs on the canvas shown, including those in closed cards. */
  readonly components: HostObservable<readonly ComponentSummary[]>
  /**
   * Component plugins can check which content their tabs still hold before allocating new content, and which is open.
   * @param kind - the component kind to look up.
   * @returns a read-only snapshot of the host, opaque state and status of each recorded tab of this kind on every
   * canvas, including closed cards and recoverable canvases. The caller tracks its own creations until recorded.
   */
  storedComponentsOf(kind: ComponentKind): readonly Pick<ComponentSummary, 'hostId' | 'state' | 'status'>[]
  readonly focused: HostObservable<FocusTarget | undefined>
  readonly currentCanvas: HostObservable<CanvasId>
  /**
   * Every open tab showing what this request opens, on every canvas but deleted ones, in no particular order (S12 6.1:
   * one notice for a Session open in several cards, the 「画布 › 卡」 pick, the sync badge). Empty when no kind takes it.
   */
  placesOf(request: SceneRequest): HostObservable<readonly ContentPlace[]>
  /**
   * The name, glyph and kind color a kind is registered with now, extensions before built-ins.
   * @param kind - a component's kind.
   * @returns how it looks; undefined while no plugin registers it.
   */
  kindOf(kind: string): ComponentKindLook | undefined
  /**
   * How many open cards, on any canvas, hold a tab of a plugin's kinds.
   * @param pluginId - its package name.
   * @returns the count.
   */
  countCardsOf(pluginId: string): number
  /**
   * The name a tab shows, as its kind says it now, such as a conversation's title.
   * @param componentId - the tab.
   * @returns the title; undefined while the tab is gone or its kind gives none, when the tab shows its kind's name.
   */
  titleOf(componentId: ComponentId): HostObservable<string> | undefined
  /**
   * A card's name (卡片实现规格 8.1): its first tab that is not a grid,「名字 等 N 个」with more tabs,「空白卡 N」with
   * only grids.
   * @param cardId - a card on the canvas shown.
   * @returns the name and the tab it comes from; undefined while it is not a card here.
   */
  cardNameOf(cardId: CardId): CardName | undefined
  /**
   * Where a card is from the view now, as the search panel's「已经开着」chooser says it (S12 5.1).
   * @param cardId - an open card on the canvas shown.
   * @returns its side and whether it shows; undefined while it is not an open card here.
   */
  sightOf(cardId: CardId): CardSight | undefined
  /**
   * Say a place an open tab is in, as the「去哪一张」and「已经开着」choosers list it (S11 2.10, S12 5.1). Once, now.
   * @param place - a tab of an open card, on any canvas but deleted ones.
   * @returns the place as structure; undefined while there is no such open tab in that card on that canvas.
   */
  describePlace(place: ContentPlace): PlaceDescription | undefined
  /**
   * Say a place in the canvas's words, the one way every chooser writes it (「左边 · 第 2 个页签」「正在看」).
   * @param place - a place as {@link describePlace} gives it.
   * @returns where the card is and which tab, and how it is drawn; the state is empty on another canvas, whose group
   *   already says the canvas is switched to first.
   */
  placeWords(place: PlaceDescription): PlaceWords
  /**
   * Say a side of the view in the canvas's words (「右上」).
   * @param side - the side, as {@link sightOf} gives it.
   * @returns the words.
   */
  sideWords(side: CardSight['side']): string
  /**
   * The words around a 「去哪一张」 chooser (S11 2.10): every one that lists the cards something is open in says them
   * the same way, in the canvas's language.
   * @param name - what is open (a Session's title, a file's name).
   * @param count - in how many cards.
   * @returns the head, the line beside it, the canvases' notes and the keys' words.
   */
  whereChooserWords(name: string, count: number): WhereChooserWords
  /** Which cards this window sees and looks at (C11). */
  readonly view: CanvasView
  /**
   * A card's state: its most urgent tab's. It holds while the card is not drawn (C11), and for cards on other canvases.
   * @param cardId - an open card of a canvas that is not deleted.
   * @returns its state; undefined while it has none.
   */
  statusOf(cardId: CardId): HostObservable<CardStatus | undefined>
  /**
   * A tab's state.
   * @param componentId - a tab of an open card.
   * @returns its state; undefined while it has none.
   */
  tabStatusOf(componentId: ComponentId): HostObservable<TabStatus | undefined>
  /**
   * What a tab has not finished now, as its kind reports it: not saved, or running.
   * @param componentId - the tab.
   * @returns the work; undefined when it has none or is gone.
   */
  unfinishedOf(componentId: ComponentId): UnfinishedWork | undefined
  /**
   * Draw where a link the pointer is on would open (S9 三: a source link pointed at draws its line), until it leaves.
   * With `open` given, the canvas lights the card and tab it goes to, or outlines where the new card would be.
   * @param pointing - the tab the link is in and the scene it opens; undefined once the pointer has left it.
   */
  pointLink(pointing: LinkPointing | undefined): void
  /**
   * Where an open from a tab would go now, decided as {@link open} decides it.
   * @param pointing - the tab, the scene and what it would open.
   * @returns the destination; undefined when the tab does not open this scene through links on the canvas shown.
   */
  linkDestination(pointing: LinkPointing): LinkDestination | undefined
  /**
   * The open cards of the canvas shown that show a kind of content, the last one used first.
   * @param scene - the content's scene.
   * @returns each card and how a list of them names it.
   */
  cardChoices(scene: SceneKind): readonly CardChoice[]
  /**
   * Let files go into a tab as if dropped in the middle of its content, after bringing it to the user (a drop on the
   * empty canvas, once the user said where, S9 L6).
   * @param componentId - the tab; its kind must take dropped files.
   * @param files - the files.
   * @returns whether the tab took them.
   */
  dropFiles(componentId: ComponentId, files: readonly File[]): Promise<boolean>
  /**
   * Light a card while something of another plugin's is dragged over it, as for files of the system: with what letting go
   * does at its foot. Whoever lights it takes the light away, and takes the drop.
   * @param target - the card and the words; undefined to light none.
   */
  lightDrop(target: { readonly cardId: CardId; readonly label: string } | undefined): void
  /**
   * Say which cards of the canvas shown have something, for the dots at the canvas's edges (S11 2.6): a card with less
   * than half of it in sight gets a dot on the edge toward it, colored by the level, and pointing at the dot shows the
   * card's name and the mark's words. The canvas does not know what the marks are about.
   * @param source - per card, its mark now and later; of several sources the highest level counts, at the same level
   * the source registered first.
   * @returns take the marks away again.
   */
  registerEdgeMarks(source: HostObservable<ReadonlyMap<CardId, CanvasMark>>): () => void
}

/** A link the pointer is on: the tab it is in, and the scene it opens. */
export interface LinkPointing {
  readonly from: ComponentId
  readonly scene: SceneKind
  /** What it would open and into what; without it only the line of the tab's rule is drawn. */
  readonly open?: LinkedOpen
}

/** An open the user has not made yet. */
export interface LinkedOpen {
  /** The content; undefined for content that does not exist yet, which no card can show already. */
  readonly request?: SceneRequest
  /** The card asked for, or a new one, this once; undefined leaves it to the tab's rule. */
  readonly into?: CardId | 'new-card'
}

/** Where an open goes: the user picks among several cards showing it, a tab showing it, another card, or a new card. */
export type LinkDestination =
  | { readonly kind: 'choose'; readonly places: readonly FocusTarget[] }
  | { readonly kind: 'switch'; readonly place: FocusTarget; readonly cardName: string }
  | { readonly kind: 'into'; readonly cardId: CardId; readonly cardName: string }
  | { readonly kind: 'new-card' }

/** A card as a list of places to open into names it. */
export interface CardChoice {
  readonly cardId: CardId
  /** The name the user gave it, or that of the tab it shows now. */
  readonly name: string
  readonly tabCount: number
  /** Localized: where the card is, while another card in the list has the same name. */
  readonly where: string | undefined
}

/** A request for the body to take keyboard focus: `seq` only grows; `taken` is the largest `seq` the body took. */
export interface FocusRequest { readonly seq: number; readonly taken: number }

/** Outcome of writing a component state. The Host can refuse a write, including one for a tab already gone. */
export type ComponentWriteResult =
  | { readonly status: 'written' }
  | { readonly status: 'rejected'; readonly reason: 'missing' | 'refused' | 'outbox-full' }

/** What a component body receives. `K` defaults to `string` for the canvas; component plugins name their kind. */
export interface CanvasComponentInfo<K extends string = string> {
  readonly component: {
    readonly id: ComponentId
    readonly cardId: CardId
    readonly kind: K
    readonly hostId: HostId | undefined
    readonly state: ComponentStateOf<K>
    /** It is its card's current tab. */
    readonly selected: HostObservable<boolean>
    /** Really in the viewport, the window in front, and not covered by a maximized card. */
    readonly visible: HostObservable<boolean>
    /** Selected, and its card is in `CanvasView.seen` (「正在看」). For reading state only. */
    readonly viewed: HostObservable<boolean>
    /** It is the canvas's focused component (commands follow it). */
    readonly focused: HostObservable<boolean>
    readonly focusRequest: HostObservable<FocusRequest>
    /** Aborted when the body unmounts. */
    readonly signal: AbortSignal
  }
  readonly actions: {
    /**
     * Publish locally, then write to the Host. Await the result before handing off state or resources.
     * @param next - the replacement state for this kind.
     * @returns `written` after acceptance, or `rejected` with the reason when the change did not land.
     * @throws for invalid state or unexpected failures.
     */
    setState(next: ComponentStateOf<K>): Promise<ComponentWriteResult>
    close(): Promise<boolean>
    /** The body focused itself programmatically: make it the focused component. Raises no focus request. */
    claimFocus(): void
    /** The body took keyboard focus for the `focusRequest.seq` it saw. */
    focusTaken(seq: number): void
  }
}
/** The `useComponentInfo` hook a component body receives. */
export type UseCanvasComponentInfo = <K extends string = string>() => CanvasComponentInfo<K>

/**
 * What a starting view gets while its kind's `init` runs: the tab's create context (its `signal` is the one `init`
 * receives, so the two can find each other) and the tab's keyboard requests (K12: ⇧⌘N shows the new Session's input
 * at once, before the Host has made it).
 */
export interface ComponentStartingInfo {
  readonly context: ComponentCreateContext
  readonly focusRequest: HostObservable<FocusRequest>
  /** Report that the view took the keyboard for this request. */
  readonly focusTaken: (seq: number) => void
}
/** The `useComponentStarting` hook a starting view receives. */
export type UseComponentStarting = () => ComponentStartingInfo

/** Context menu target value of the canvas background. */
export interface CanvasMenuTarget { readonly canvasId: CanvasId; readonly at: WorldPoint }
/** Context menu target value of a card. */
export interface CanvasCardMenuTarget { readonly canvasId: CanvasId; readonly cardId: CardId }
/** Context menu target value of a tab: the card and the tab right-clicked, which need not be the one shown. */
export interface CanvasTabMenuTarget extends CanvasCardMenuTarget { readonly tabId: ComponentId }
/** Context menu target value of files let go on the empty canvas: where they go is asked (S9 L6). */
export interface CanvasFilesMenuTarget { readonly canvasId: CanvasId; readonly files: readonly File[] }

/** Service name of {@link CanvasService}. */
export const CANVAS_SERVICE = 'canvas'
/** Keyed slot of component bodies; keys are implementations. */
export const COMPONENT_BODY_SLOT = 'canvas.component.body'
/** Keyed slot of starting views, shown while a kind's `init` runs; keys are implementations. */
export const COMPONENT_STARTING_SLOT = 'canvas.component.starting'
/** Context menu target of the canvas background. */
export const CANVAS_MENU_TARGET = 'canvas'
/** Context menu target of a card. */
export const CANVAS_CARD_MENU_TARGET = 'canvas-card'
/** Context menu target of a tab. */
export const CANVAS_TAB_MENU_TARGET = 'canvas-tab'
/** Context menu target of a card's 「⌄ n」: the list of its tabs, which the canvas fills (卡片实现规格 4.3). */
export const CANVAS_CARD_TABS_MENU_TARGET = 'canvas-card-tabs'
/**
 * Menu icon key of a component kind's glyph in its kind's color, drawn by the canvas; the icon's `value` names the kind
 * (a tab, or a conversation in 「添加到对话…」).
 */
export const KIND_MENU_ICON = 'openatelier.canvas.kind'
/** Context menu target of files let go on the empty canvas. */
export const CANVAS_FILES_MENU_TARGET = 'canvas-files'
/** Context menu target of part of a file selected in a card. */
export const CANVAS_EXCERPT_MENU_TARGET = 'canvas-excerpt'

/** Part of a file selected in a card. */
export interface CanvasExcerptMenuTarget {
  /** Absolute path on the card's Host. */
  readonly path: string
  /** The lines: `12`, or `12-20`, counted from 1. */
  readonly lines: string
  readonly text: string
  /** The file's name with the lines, as `main.ts:12-20`. */
  readonly label: string
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** The canvas service, provided by `@openatelier/canvas`. */
    canvas: CanvasService
  }
}

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface SlotMap {
    /**
     * The body of one component kind. Register under the kind's `implementation`; the component receives
     * `useComponentInfo` for the component the canvas mounts. Without a registration the tab shows no body.
     */
    'canvas.component.body': {
      kind: 'keyed'
      scope: 'root'
      hookContext: HostObservable<CanvasComponentInfo>
      inject: { hooks: { componentInfo: SlotHookFactory<'canvas.component.body', UseCanvasComponentInfo> } }
    }
    /**
     * What one component kind shows in its tab while its `init` runs. Register under the kind's `implementation`; the
     * component receives `useComponentStarting`. Without a registration the tab says it is being made.
     */
    'canvas.component.starting': {
      kind: 'keyed'
      scope: 'root'
      hookContext: HostObservable<ComponentStartingInfo>
      inject: { hooks: { componentStarting: SlotHookFactory<'canvas.component.starting', UseComponentStarting> } }
    }
  }
}

declare module '@deepseek-ai/dsh-client-ui-context-menu/client' {
  interface ContextMenuTargetMap {
    canvas: CanvasMenuTarget
    'canvas-card': CanvasCardMenuTarget
    'canvas-tab': CanvasTabMenuTarget
    'canvas-card-tabs': CanvasCardMenuTarget
    'canvas-files': CanvasFilesMenuTarget
    'canvas-excerpt': CanvasExcerptMenuTarget
  }
}
