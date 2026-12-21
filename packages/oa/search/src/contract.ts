/**
 * The search extension point (E4, S12 四): the host draws one panel with one tab per provider and does the matching,
 * the order, pinyin first letters, the keyboard and where things open; a provider only says what its tab holds on
 * the canvas shown, how a row looks and how a row opens.
 * @module
 */
import type { ShortcutCommandId } from '@deepseek-ai/dsh-client-shortcuts/client'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { FocusTarget } from '@openatelier/canvas/client/contract'
import type { CanvasId } from '@openatelier/canvas/types'
import type { IconName } from '@openatelier/ui-brand/client/icons'

/** What a tab searches over: only the canvas shown (S12 四). */
export interface SearchScope {
  readonly canvasId: CanvasId
}

/** The texts the host matches typed text against. */
export interface SearchKeys {
  /** The name a row shows; matched fuzzily and by pinyin first letters. */
  readonly title: string
  /** The second line, such as a workspace or a folder; matched as a substring and by pinyin first letters. */
  readonly subtitle?: string
  /** Anything else a user may know the item by. */
  readonly extra?: readonly string[]
}

/** One thing a tab can find. */
export interface SearchItem {
  /** Unique within its provider; the host keeps a row selected across updates by it. */
  readonly id: string
  readonly keys: SearchKeys
}

/** A small mark at the right of a row: a state, a count, a key. */
export interface RowBadge {
  readonly label: string
  readonly tone: 'accent' | 'attention' | 'secondary' | 'muted'
  readonly icon?: IconName
  /**
   * How it is drawn: its words in its tone by default; `dot`, faint words after a dot in its tone, for a state (S12:
   * 「回了话」, 「等你批准」); `tag`, a small tag, for what is current (「当前」).
   */
  readonly look?: 'dot' | 'tag'
}

/** How a row looks: the provider fills the parts, the host draws the frame, the selection and the matches. */
export interface SearchRow<Item extends SearchItem = SearchItem> {
  readonly icon: IconName
  /** Draw the icon in the accent color, as a conversation's spinner while it runs. */
  readonly isIconAccent?: boolean
  /** A CSS color for the 3 × 18 stripe before the icon, as a card's kind color. */
  readonly stripe?: string
  /** Key caps at the right, as a command's shortcut. */
  readonly keys?: readonly string[]
  readonly right?: readonly RowBadge[]
  /**
   * Rows indented under this one, as a card's tabs under the card. Each is matched and selectable like a row of its
   * own, and its id must not repeat another row's.
   */
  readonly children?: readonly Item[]
}

/** What ↩ does for a row, at the right of the footer: the action's icon, then its words (S12: a plus before 「↩ 没开着，新建卡片打开」). */
export interface SearchOpenHint {
  readonly icon: IconName
  readonly text: string
}

/** Where an item opens: into a tab it is already open in, or into a new card (S12 五). */
export type SearchOpenHow = { readonly into: 'existing'; readonly target: FocusTarget } | { readonly into: 'newCard' }

/** A second choice an item asks for in the panel, as「切换画布」lists the canvases (S12 三, 命令). */
export interface SearchStep {
  /** The crumb shown before the input. */
  readonly title: string
  readonly provider: SearchProvider
  /** A faint line over the rows saying where the choice starts from (S12 图 07: 「现在是无限画布 · …」). */
  readonly heading?: string
  /** The item selected when the step opens, as the mode after the current one (S12 图 07); the first row otherwise. */
  readonly startsAt?: string
}

/** What a second step shows besides its rows. */
export interface SearchStepOptions {
  readonly heading?: string
  readonly startsAt?: string
}

/**
 * A second step over a provider of its own items.
 * @param title - the crumb.
 * @param provider - what the step lists and how its rows open.
 * @param options - the faint line over the rows and the item selected first, if any.
 * @returns the step.
 */
export function searchStep<Item extends SearchItem>(
  title: string,
  provider: SearchProvider<Item>,
  options: SearchStepOptions = {},
): SearchStep {
  return { title, provider, ...options }
}

/**
 * One tab of the panel, or the list of a second step.
 *
 * The members that take an item are methods, so a provider of its own item type stands in a list of providers of any
 * item; they take no `this`, so the panel calls them detached. What keeps that safe is the panel's rule: it hands an
 * item only back to the provider whose own candidates, recent rows or row children it came from, never to another tab
 * or step.
 */
export interface SearchProvider<Item extends SearchItem = SearchItem> {
  readonly id: string
  /** The tab's name, as「对话」. */
  readonly tab: () => string
  /** What the input says while empty, as「搜会话」. */
  readonly placeholder: () => string
  /** Tabs of plugins sort by this among themselves, before the commands tab. */
  readonly order?: number
  /** Whether the tab comes from a plugin rather than the host: its name carries a small「插件」. */
  readonly fromPlugin?: boolean
  /** Everything the tab holds on the canvas, most recently used first; the host matches typed text against it. */
  readonly candidates: (scope: SearchScope) => HostObservable<readonly Item[]>
  /** What the tab lists before anything is typed (S12 三). */
  readonly recent: (scope: SearchScope) => readonly Item[]
  /** A faint line over that list, saying what it is (S12 图 05: 「这张画布上 · 最近用过的在前」). */
  readonly recentHeading?: () => string
  row(this: void, item: Item): SearchRow<Item>
  /** The tabs on the canvas shown this item is open in already; with any, the host asks where to go first. */
  openTargets(this: void, item: Item): readonly FocusTarget[]
  /**
   * Open the item, or ask a second choice in the panel.
   * @returns the next step; `'stay'` when the item could not open and the panel stays as it is, as a command refused;
   * undefined when the item is done and the panel closes.
   */
  open(this: void, item: Item, how: SearchOpenHow): SearchStep | 'stay' | undefined
  /** What ↩ does for the item, written at the right of the footer after the action's icon, as「↩ 没开着，新建卡片打开」. */
  describeOpen(this: void, item: Item, targets: readonly FocusTarget[]): SearchOpenHint
  /**
   * The head of the「已经开着」chooser for the item, as a conversation's「去哪一张？」; the host's own when left out.
   * @param item - what opens.
   * @param count - how many tabs show it on the canvas shown.
   * @returns the head and the line at its right.
   */
  chooserCopy?(this: void, item: Item, count: number): { readonly head: string; readonly sub: string }
  /** The line in the middle while the tab holds nothing on this canvas; undefined while it does (S12 三). */
  readonly emptyHint: (scope: SearchScope) => string | undefined
}

/** How a tab searches inside itself for ⌘F, which the host hands to the focused tab (S12 一.3). */
export type FindInTab = () => void

/** `ctx.search`. */
export interface SearchService {
  /**
   * Add a tab.
   * @returns take it away again.
   */
  register<Item extends SearchItem>(provider: SearchProvider<Item>): () => void
  /** Open the panel, on the tab used last. */
  open(): void
  close(): void
  /** ⇧⌘F and the search button: open, or close while open. */
  toggle(): void
  readonly isOpen: HostObservable<boolean>
  /**
   * Take ⌘F while a component is the focused tab; with none registered, ⌘F does nothing.
   * @returns stop taking it.
   */
  registerFind(componentId: FocusTarget['componentId'], find: FindInTab): () => void
  /**
   * Make a command ask one more thing in the panel before it does anything (S12 三, 图 07: 「切换画布」 asks which
   * canvas, 「换画布模式…」 which mode): picked from the commands tab it opens this step instead of running.
   * @param command - the command.
   * @param step - the step, made each time the command is picked, from the command's name for the crumb.
   * @returns take the step away again.
   */
  registerCommandStep(command: ShortcutCommandId, step: CommandStep): () => void
}

/** The second step of a command, made from the command's name. */
export type CommandStep = (title: string) => SearchStep

/** The command id of ⇧⌘F, for whoever shows its key, as the search button does. */
export const SEARCH_TOGGLE_COMMAND = 'search.toggle' as ShortcutCommandId
/** The icon of ⇧⌘F, on its bar button and in the panel's commands. */
export const SEARCH_TOGGLE_ICON: IconName = 'general/search'

/** Marks what opens the panel, so a press on it toggles the panel rather than closing it first. */
export const SEARCH_OPENER_ATTRIBUTE = 'data-oa-search-opener'

/** ⌘F, for menus that show its key: the focused tab's own search (S12 一.3). */
export const FIND_IN_TAB_COMMAND = 'search.findInTab' as ShortcutCommandId

/** The service name of {@link SearchService}. */
export const SEARCH_SERVICE = 'search'

declare module '@deepseek-ai/cordis' {
  interface Context {
    search: SearchService
  }
}
