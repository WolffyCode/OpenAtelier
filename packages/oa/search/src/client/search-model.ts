/**
 * The search panel's model (E4, S12): which tab shows, what each tab was last searched for, the rows of the tab
 * shown and which one is selected, and the second step a row may ask for. The panel draws it and sends it the user's
 * keys; providers only hand over candidates. The tab used last and each tab's last text stay on this device.
 * @module
 */
import { HarnessError } from '@deepseek-ai/dsh-error'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { IconName } from '@openatelier/ui-brand/client/icons'
import { createSnapshotStore, type SnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { FocusTarget } from '@openatelier/canvas/client/contract'
import type { CanvasId } from '@openatelier/canvas/types'
import type { SearchItem, SearchOpenHint, SearchOpenHow, SearchProvider, SearchRow, SearchScope, SearchStep } from '../contract.ts'
import { matchItems, type MatchedItem } from './matching.ts'
import { OA_SEARCH_TAB_ALREADY_EXISTS } from './error-codes.ts'

/** Where the panel keeps what it remembers on this device. */
export interface SearchStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

const TAB_STORAGE_KEY = 'openatelier.search.tab'
/** Each tab keeps what was typed in it under this prefix and its id. */
const QUERY_STORAGE_PREFIX = 'openatelier.search.text.'
/** Tabs without an order of their own come before the commands tab (S12 三). */
export const PLUGIN_TAB_ORDER = 500

/** A tab as the panel lists it. */
export interface SearchTab {
  readonly id: string
  readonly label: string
  readonly fromPlugin: boolean
}

/** One row of the list: a top-level item, or one indented under the row before it (S12 三, 卡片). */
export interface SearchViewRow extends MatchedItem<SearchItem> {
  readonly depth: 0 | 1
}

/** One place the「已经开着」chooser lists, as the window says it (S12 5.1). */
export interface SearchPlace {
  readonly glyph: IconName
  /** 「卡名 · 页签名」, or the tab's name in a card of one tab. */
  readonly name: string
  /** Where the card is from the view, and which tab it is in a card of several. */
  readonly where: string
  /** 「正在看」「在屏幕外」「没保存」. */
  readonly state: string
}

/** The「已经开着」chooser (S12 5.1): where the selected row is open already, then a new card. */
export interface SearchChoiceView {
  readonly head: string
  readonly sub: string
  readonly places: readonly SearchPlace[]
  /** The row selected; `places.length` is「新建卡片打开」. */
  readonly selected: number
}

/** What the panel shows now. */
export interface SearchView {
  readonly isOpen: boolean
  readonly tabs: readonly SearchTab[]
  readonly tabId: string | undefined
  readonly text: string
  readonly placeholder: string
  /** The crumbs of second steps, first to last (S12 三, 命令). */
  readonly steps: readonly string[]
  /** The faint line over the rows: the last step's (S12 图 07), or the tab's over what it lists before typing (图 05). */
  readonly heading: string | undefined
  readonly rows: readonly SearchViewRow[]
  readonly selected: number
  /** The line in the middle while the tab holds nothing on this canvas (S12 三). */
  readonly emptyHint: string | undefined
  /** The「已经开着」chooser while it asks. */
  readonly choice: SearchChoiceView | undefined
}

/** What the model needs from the window. */
export interface SearchModelOptions {
  /** The canvas shown: tabs only search it. */
  readonly canvas: HostObservable<CanvasId>
  readonly storage: SearchStorage
  /** How the chooser lists a place an item is open in. */
  readonly describePlace: (target: FocusTarget) => SearchPlace
  /** The chooser's head when the tab gives none. */
  readonly chooserCopy: (item: SearchItem, count: number) => { readonly head: string; readonly sub: string }
}

/** The chooser asking: for which row, its places, and which one is selected. */
interface Choice {
  readonly item: SearchItem
  readonly targets: readonly FocusTarget[]
  readonly selected: number
}

const CLOSED: SearchView = {
  isOpen: false, tabs: [], tabId: undefined, text: '', placeholder: '', steps: [], heading: undefined, rows: [], selected: 0, emptyHint: undefined,
  choice: undefined,
}

const UNMATCHED = { title: [], subtitle: [] } as const

/**
 * The rows of a tab: its items with the rows indented under them. Blank text lists every item with all its
 * children. Typed text keeps an item when it or one of its children matches, ordered by its best match; under an item
 * that matched itself come all its children, under one kept for a child only the children that matched.
 * @param provider - the tab, which says each item's children.
 * @param items - what to list.
 * @param text - what was typed.
 * @returns the rows in order.
 */
function rowsOf(provider: SearchProvider, items: readonly SearchItem[], text: string): readonly SearchViewRow[] {
  const childrenOf = new Map(items.map(item => [item, childrenUnder(provider, item)]))
  const rows: SearchViewRow[] = []
  if (text.trim() === '') {
    for (const [item, children] of childrenOf) {
      rows.push({ item, ...UNMATCHED, depth: 0 })
      for (const child of children) rows.push({ item: child, ...UNMATCHED, depth: 1 })
    }
    return rows
  }
  const parentOf = new Map<SearchItem, SearchItem>()
  for (const [item, children] of childrenOf) for (const child of children) parentOf.set(child, item)
  const matches = matchItems([...childrenOf.keys(), ...parentOf.keys()], text)
  const matchOf = new Map(matches.map(match => [match.item, match]))
  const listed = new Set<SearchItem>()
  for (const match of matches) {
    const item = parentOf.get(match.item) ?? match.item
    if (listed.has(item)) continue
    listed.add(item)
    rows.push({ ...matchOf.get(item) ?? { item, ...UNMATCHED }, depth: 0 })
    const children = childrenOf.get(item) ?? []
    const shown = matchOf.has(item) ? children : children.filter(child => matchOf.has(child))
    for (const child of shown) rows.push({ ...matchOf.get(child) ?? { item: child, ...UNMATCHED }, depth: 1 })
  }
  return rows
}

/** The rows under an item; a row the plugin cannot give keeps none, and only that row breaks (drawn as a warning). */
function childrenUnder(provider: SearchProvider, item: SearchItem): readonly SearchItem[] {
  try {
    return provider.row(item).children ?? []
  } catch (error) {
    console.error('search: a tab could not give a row', provider.id, error)
    return []
  }
}

/** The search panel of one window. */
export class SearchModel {
  readonly view: SnapshotStore<SearchView> = createSnapshotStore(CLOSED)
  private readonly providers = new Map<string, SearchProvider>()
  /** Second steps, first to last; their providers stand in for the tab's while they are open. */
  private steps: SearchStep[] = []
  private releaseCandidates: (() => void) | undefined
  private releaseCanvas: (() => void) | undefined
  private candidates: readonly SearchItem[] = []
  private isOpen = false
  private text = ''
  private selected = 0
  private tabId: string | undefined
  private choice: Choice | undefined
  /** The place each item was last gone to through the chooser, by tab and item, in this window only (S12 5.1). */
  private readonly lastPlaces = new Map<string, FocusTarget['componentId']>()

  /** @param options - the canvas shown and where to remember. */
  constructor(private readonly options: SearchModelOptions) {
    this.tabId = this.read(TAB_STORAGE_KEY) ?? undefined
  }

  /**
   * Add a tab.
   * @param provider - the tab.
   * @returns take it away again.
   */
  register<Item extends SearchItem>(provider: SearchProvider<Item>): () => void {
    if (this.providers.has(provider.id)) {
      throw new HarnessError(`search: a tab ${provider.id} is already registered`, OA_SEARCH_TAB_ALREADY_EXISTS)
    }
    const tab: SearchProvider = provider
    this.providers.set(tab.id, tab)
    this.refresh()
    return () => {
      if (this.providers.get(tab.id) !== tab) return
      this.providers.delete(tab.id)
      if (this.tabId === tab.id) this.steps = []
      this.refresh()
    }
  }

  /** Open on the tab used last, with the text it was last searched for. */
  open(): void {
    if (this.isOpen) return
    this.isOpen = true
    this.steps = []
    this.text = this.textOf(this.currentTab()?.id)
    this.selected = 0
    this.releaseCanvas = this.options.canvas.subscribe(() => { this.refresh() })
    this.refresh()
  }

  close(): void {
    if (!this.isOpen) return
    this.isOpen = false
    this.steps = []
    this.choice = undefined
    this.releaseCanvas?.()
    this.releaseCanvas = undefined
    this.refresh()
  }

  /** ⇧⌘F and the search button. */
  toggle(): void {
    if (this.isOpen) this.close()
    else this.open()
  }

  /**
   * What the user typed: kept for the tab, searched again.
   * @param text - the input's text.
   */
  setText(text: string): void {
    this.text = text
    this.selected = 0
    this.choice = undefined
    const tab = this.currentTab()
    if (tab !== undefined && this.steps.length === 0) this.write(QUERY_STORAGE_PREFIX + tab.id, text)
    this.publish()
  }

  /**
   * Tab and ⇧Tab: the next or the previous tab, around the ends; the text stays and is searched there (S12 三).
   * @param direction - 1 right, -1 left.
   */
  turnTab(direction: 1 | -1): void {
    const tabs = this.orderedTabs()
    if (tabs.length === 0 || this.steps.length > 0) return
    const at = Math.max(0, tabs.findIndex(tab => tab.id === this.currentTab()?.id))
    this.showTab((tabs[(at + direction + tabs.length) % tabs.length] as SearchProvider).id)
  }

  /**
   * Show a tab, keeping the text typed.
   * @param tabId - the tab.
   */
  showTab(tabId: string): void {
    if (!this.providers.has(tabId)) return
    this.tabId = tabId
    this.steps = []
    this.selected = 0
    this.choice = undefined
    this.write(TAB_STORAGE_KEY, tabId)
    this.write(QUERY_STORAGE_PREFIX + tabId, this.text)
    this.refresh()
  }

  /**
   * ↑ and ↓.
   * @param delta - rows to move by.
   */
  moveSelection(delta: number): void {
    if (this.choice !== undefined) {
      this.moveChoice(delta)
      return
    }
    const count = this.view.getSnapshot().rows.length
    if (count === 0) return
    this.selected = Math.min(count - 1, Math.max(0, this.selected + delta))
    this.publish()
  }

  /**
   * Select a row, as the pointer does.
   * @param index - the row.
   */
  select(index: number): void {
    this.selected = index
    this.choice = undefined
    this.publish()
  }

  /**
   * How a row looks, as the provider of what shows draws it.
   * @param item - a row's item.
   * @returns its parts; undefined while nothing shows.
   */
  rowOf(item: SearchItem): SearchRow | undefined {
    return this.activeProvider()?.row(item)
  }

  /** @returns the row selected and where it is open already, for ↩ and the footer. */
  selection(): {
    readonly item: SearchItem
    readonly targets: readonly FocusTarget[]
    readonly describe: SearchOpenHint | undefined
  } | undefined {
    const provider = this.activeProvider()
    const item = this.view.getSnapshot().rows[this.selected]?.item
    if (provider === undefined || item === undefined) return undefined
    try {
      const targets = provider.openTargets(item)
      return { item, targets, describe: provider.describeOpen(item, targets) }
    } catch (error) {
      // The footer stays empty and ↩ opens a new card; the rest of the panel does not depend on this row.
      console.error('search: a tab could not say where a row is open', provider.id, error)
      return { item, targets: [], describe: undefined }
    }
  }

  /**
   * ↩ (S12 五): on a row open nowhere, open it in a new card; on a row open already, ask where first with the
   * 「已经开着」chooser, the place gone to last selected; in the chooser, go to the place selected.
   */
  activate(): void {
    if (this.choice !== undefined) {
      this.confirmChoice()
      return
    }
    const selection = this.selection()
    if (selection === undefined) return
    if (selection.targets.length === 0) {
      this.openSelected({ into: 'newCard' })
      return
    }
    const last = this.lastPlaces.get(this.placeKey(selection.item))
    this.choice = {
      item: selection.item,
      targets: selection.targets,
      selected: Math.max(0, selection.targets.findIndex(target => target.componentId === last)),
    }
    this.publish()
  }

  /**
   * A number key in the chooser: go to that row at once (S12 5.1).
   * @param position - 1 for the first row; one past the places is「新建卡片打开」.
   */
  pickChoice(position: number): void {
    if (this.choice === undefined || position < 1 || position > this.choice.targets.length + 1) return
    this.choice = { ...this.choice, selected: position - 1 }
    this.confirmChoice()
  }

  /**
   * Point at a row of the chooser.
   * @param index - the row; `places.length` is「新建卡片打开」.
   */
  selectChoice(index: number): void {
    if (this.choice === undefined) return
    this.choice = { ...this.choice, selected: index }
    this.publish()
  }

  private moveChoice(delta: number): void {
    if (this.choice === undefined) return
    const last = this.choice.targets.length
    this.choice = { ...this.choice, selected: Math.min(last, Math.max(0, this.choice.selected + delta)) }
    this.publish()
  }

  private confirmChoice(): void {
    const choice = this.choice
    if (choice === undefined) return
    this.choice = undefined
    const target = choice.targets[choice.selected]
    if (target === undefined) {
      this.openSelected({ into: 'newCard' })
      return
    }
    this.lastPlaces.set(this.placeKey(choice.item), target.componentId)
    this.openSelected({ into: 'existing', target })
  }

  private placeKey(item: SearchItem): string {
    return `${this.activeProvider()?.id ?? ''}:${item.id}`
  }

  /**
   * Open the selected row as asked, or go on to the second step it asks for.
   * @param how - into a tab it is open in, or a new card.
   */
  openSelected(how: SearchOpenHow): void {
    const provider = this.activeProvider()
    const item = this.view.getSnapshot().rows[this.selected]?.item
    if (provider === undefined || item === undefined) return
    const step = provider.open(item, how)
    if (step === 'stay') return
    if (step === undefined) {
      this.close()
      return
    }
    this.steps.push(step)
    this.text = ''
    this.selected = 0
    this.refresh()
    this.selectStart(step)
  }

  /** Put the selection where a step asks to start, once its rows are drawn. */
  private selectStart(step: SearchStep): void {
    if (step.startsAt === undefined) return
    const index = this.view.getSnapshot().rows.findIndex(row => row.item.id === step.startsAt)
    if (index < 0) return
    this.selected = index
    this.publish()
  }

  /**
   * Esc: back from a second step, or close (S12 八).
   */
  escape(): void {
    if (this.choice !== undefined) {
      this.choice = undefined
      this.publish()
      return
    }
    if (this.steps.length === 0) {
      this.close()
      return
    }
    this.back()
  }

  /** ⌫ in an empty input during a second step, and Esc there: one step back. */
  back(): void {
    if (this.steps.length === 0) return
    this.steps.pop()
    this.text = this.steps.length === 0 ? this.textOf(this.currentTab()?.id) : ''
    this.selected = 0
    this.refresh()
  }

  /** Stop following the canvas and the candidates: the plugin goes. */
  dispose(): void {
    this.close()
    this.releaseCandidates?.()
    this.releaseCandidates = undefined
  }

  private orderedTabs(): readonly SearchProvider[] {
    return [...this.providers.values()].toSorted((left, right) => (left.order ?? PLUGIN_TAB_ORDER) - (right.order ?? PLUGIN_TAB_ORDER))
  }

  /** The tab remembered, or the first when it is gone. */
  private currentTab(): SearchProvider | undefined {
    const remembered = this.tabId === undefined ? undefined : this.providers.get(this.tabId)
    return remembered ?? this.orderedTabs()[0]
  }

  /** The provider of what the panel shows: the last second step's, or the tab's. */
  private activeProvider(): SearchProvider | undefined {
    return this.steps.at(-1)?.provider ?? this.currentTab()
  }

  private scope(): SearchScope {
    return { canvasId: this.options.canvas.getSnapshot() }
  }

  /** Follow the candidates of what shows (the tab, a second step, the canvas changed) and draw the view again. */
  private refresh(): void {
    this.releaseCandidates?.()
    this.releaseCandidates = undefined
    this.candidates = []
    if (!this.isOpen) {
      this.view.set(CLOSED)
      return
    }
    const provider = this.activeProvider()
    if (provider !== undefined) {
      const candidates = provider.candidates(this.scope())
      this.releaseCandidates = candidates.subscribe(() => {
        this.candidates = candidates.getSnapshot()
        this.publish()
      })
      this.candidates = candidates.getSnapshot()
    }
    this.publish()
  }

  /** The faint line over the rows: a step's own, else the tab's over what it lists before anything is typed. */
  private headingOf(provider: SearchProvider | undefined, isBlank: boolean): string | undefined {
    const step = this.steps.at(-1)
    if (step !== undefined) return step.heading
    return isBlank ? provider?.recentHeading?.() : undefined
  }

  /** Draw the view from what is followed now. */
  private publish(): void {
    if (!this.isOpen) return
    const provider = this.activeProvider()
    const candidates = this.candidates
    const tabs = this.orderedTabs().map(tab => ({ id: tab.id, label: tab.tab(), fromPlugin: tab.fromPlugin === true }))
    const scope = this.scope()
    const isBlank = this.text.trim() === ''
    let rows: readonly SearchViewRow[] = []
    if (provider !== undefined) {
      const items = isBlank ? provider.recent(scope) : candidates
      rows = rowsOf(provider, items, this.text)
    }
    this.selected = Math.min(this.selected, Math.max(0, rows.length - 1))
    this.view.set({
      choice: this.choiceView(provider),
      isOpen: true,
      tabs,
      tabId: this.currentTab()?.id,
      text: this.text,
      placeholder: provider?.placeholder() ?? '',
      steps: this.steps.map(step => step.title),
      heading: this.headingOf(provider, isBlank),
      rows,
      selected: this.selected,
      emptyHint: provider?.emptyHint(scope),
    })
  }

  private choiceView(provider: SearchProvider | undefined): SearchChoiceView | undefined {
    const choice = this.choice
    if (choice === undefined || provider === undefined) return undefined
    const count = choice.targets.length
    const copy = provider.chooserCopy?.(choice.item, count) ?? this.options.chooserCopy(choice.item, count)
    return { ...copy, places: choice.targets.map(target => this.options.describePlace(target)), selected: choice.selected }
  }

  private textOf(tabId: string | undefined): string {
    return tabId === undefined ? '' : this.read(QUERY_STORAGE_PREFIX + tabId) ?? ''
  }

  private read(key: string): string | null {
    return this.options.storage.getItem(key)
  }

  private write(key: string, value: string): void {
    try {
      this.options.storage.setItem(key, value)
    } catch (error) {
      // A full or blocked storage only means the panel forgets this next time.
      console.warn('search: could not remember', key, error)
    }
  }
}
