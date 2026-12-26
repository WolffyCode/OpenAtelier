/**
 * What the settings panel shows: which pages are listed, which one is open, what is folded and what is searched for.
 * The panel draws {@link SettingsView} and sends back what the user does; no rule about pages lives in the drawing.
 * @module
 */
import { HarnessError } from '@deepseek-ai/dsh-error'
import { createSnapshotStore, type SnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import { TextSearchIndex } from '@deepseek-ai/dsh-util-text-search'
import type { HostEntry, HostId } from '@openatelier/hosts/client/contract'
import type { IconName } from '@openatelier/ui-brand/client/icons'
import type { PaletteName } from '@openatelier/ui-brand/client/palette'
import type { PluginIcons } from '@openatelier/ui-brand/client/plugin-icons'
import {
  SETTINGS_GROUPS, SETTINGS_PAGES, type SettingsGroup, type SettingsMarkCount, type SettingsPage, type SettingsRowWords,
  type SettingsSubPage, type SettingsTopPage,
} from '../contract.ts'
import { OA_SETTINGS_PAGE_EXISTS } from './error-codes.ts'

/** One row of the tree at the left. */
export interface SettingsRow {
  /** Unique among the rows, a group's included. */
  readonly key: string
  /** The group this row heads. */
  readonly group?: SettingsGroup
  /** The page this row opens. */
  readonly pageId?: string
  /** 1 for a group, 2 for a page, 3 for a page under a page. */
  readonly level: 1 | 2 | 3
  readonly label: string
  readonly icon?: IconName
  /** The icon's color, of a plugin's page. */
  readonly iconColor?: PaletteName
  /** Whether what is under it shows; undefined with nothing under it. */
  readonly isExpanded?: boolean
  /** It is the page shown, or the closest row to it while that one is folded away. */
  readonly isCurrent: boolean
  /** The page shown is under it. */
  readonly holdsCurrent: boolean
  /** It is a page whose name or rows match what is searched for. */
  readonly isFound: boolean
  /** What waits on the page; undefined for nothing. */
  readonly mark?: string
  /** How much of it, when that is counted. */
  readonly markCount?: SettingsMarkCount
}

/** One step of the path over a page. */
export interface SettingsPathStep {
  readonly label: string
  /** The group, for the first step. */
  readonly group?: SettingsGroup
  /** The page the step goes to; undefined for a group, and for a page with nothing of its own. */
  readonly pageId?: string
}

/** Everything the panel draws. */
export interface SettingsView {
  readonly isOpen: boolean
  readonly query: string
  readonly rows: readonly SettingsRow[]
  /** From the group down to the page shown. */
  readonly path: readonly SettingsPathStep[]
  /** The page shown is not right under its group: the way to it stands over it, else its name. */
  readonly isUnderPage: boolean
  readonly pageId: string
  readonly hostId: HostId
  /** The row the page was opened for; a new object each time. */
  readonly askedRow?: { readonly anchor: string }
  /** What waits on any page, for the gear; undefined for nothing. */
  readonly mark?: string
}

/** What the model is made from. */
export interface SettingsModelOptions {
  /** The hosts there are, the window's own among them. */
  readonly hosts: HostObservable<readonly HostEntry[]>
  /** The window's own host, shown at first and again when the one shown is gone. */
  readonly ownHostId: HostId
  readonly groupLabel: (group: SettingsGroup) => string
  /** The keys of the folded rows, as this computer keeps them; anything but a list of strings folds nothing. */
  readonly folded: SnapshotStore<unknown>
  /** The icons of the plugins that have pages. */
  readonly icons: PluginIcons
}

const groupKey = (group: SettingsGroup): string => `group/${group}`
const pageKey = (pageId: string): string => `page/${pageId}`

function foldedKeys(stored: unknown): ReadonlySet<string> {
  if (!Array.isArray(stored)) return new Set()
  return new Set(stored.filter(key => typeof key === 'string'))
}

function byOrder(left: SettingsPage, right: SettingsPage): number {
  return (left.order ?? 0) - (right.order ?? 0)
}

/** The state of one window's settings panel. */
export class SettingsModel {
  readonly view: HostObservable<SettingsView>
  private readonly shown: SnapshotStore<SettingsView>
  private readonly pages = new Map<string, SettingsPage>()
  private readonly marks = new Map<string, { readonly label: () => string; readonly count?: SettingsMarkCount }>()
  private readonly rowWords = new Map<string, readonly (() => readonly SettingsRowWords[])[]>()
  private askedRow: { readonly anchor: string } | undefined
  private isOpen = false
  private pageId: string = SETTINGS_PAGES.general
  private query = ''
  private hostId: HostId
  private holding: ((leave: () => void) => void) | undefined

  /** @param options - the hosts, the groups' names and where the folded rows are kept. */
  constructor(private readonly options: SettingsModelOptions) {
    this.hostId = options.ownHostId
    this.shown = createSnapshotStore(this.draw())
    this.view = this.shown
  }

  /**
   * List a page.
   * @param page - what is listed.
   * @returns take it away again.
   */
  register(page: SettingsPage): () => void {
    if (this.pages.has(page.id)) throw new HarnessError(`Settings page ${page.id} is registered already`, OA_SETTINGS_PAGE_EXISTS)
    this.pages.set(page.id, page)
    this.refresh()
    return () => {
      if (this.pages.get(page.id) !== page) return
      this.pages.delete(page.id)
      this.refresh()
    }
  }

  /**
   * Whether a page is listed.
   * @param pageId - the page.
   * @returns whether it is.
   */
  has(pageId: string): boolean {
    return this.pages.has(pageId)
  }

  /**
   * Put a dot on a page and on the gear.
   * @param pageId - the page; a later mark takes the place of an earlier one.
   * @param label - what waits there.
   * @param count - how many of it there are.
   * @returns take it away again.
   */
  mark(pageId: string, label: () => string, count?: SettingsMarkCount): () => void {
    const mark = { label, ...count === undefined ? {} : { count } }
    this.marks.set(pageId, mark)
    this.refresh()
    return () => {
      if (this.marks.get(pageId) !== mark) return
      this.marks.delete(pageId)
      this.refresh()
    }
  }

  /**
   * Say which rows a page has, for the search.
   * @param pageId - the page; later rows take the place of earlier ones.
   * @param rows - its rows.
   * @returns take them away again.
   */
  describeRows(pageId: string, rows: () => readonly SettingsRowWords[]): () => void {
    this.rowWords.set(pageId, [...this.rowWords.get(pageId) ?? [], rows])
    this.refresh()
    return () => {
      this.rowWords.set(pageId, (this.rowWords.get(pageId) ?? []).filter(told => told !== rows))
      this.refresh()
    }
  }

  /**
   * Open the panel on a page and unfold the way to it, or as it was left.
   * @param pageId - the page; the one shown last when left out.
   * @param row - the anchor of the row to light up; left out, the one the search found the page by.
   */
  open(pageId?: string, row = this.foundRow(pageId)): void {
    const isLeaving = this.isOpen && pageId !== undefined && pageId !== this.pageId
    if (isLeaving && this.isHeld(() => { this.open(pageId, row) })) return
    this.isOpen = true
    this.query = ''
    this.askedRow = row === undefined ? undefined : { anchor: row }
    if (pageId !== undefined) {
      this.pageId = pageId
      this.unfoldTo(pageId)
    }
    this.refresh()
  }

  /**
   * Have the page shown asked before the user leaves it or closes the panel.
   * @param ask - asks the user, and leaves by what it is given once they agree.
   * @returns lets go again.
   */
  hold(ask: (leave: () => void) => void): () => void {
    this.holding = ask
    return () => { if (this.holding === ask) this.holding = undefined }
  }

  private isHeld(leave: () => void): boolean {
    const { holding } = this
    if (holding === undefined) return false
    holding(() => {
      if (this.holding === holding) this.holding = undefined
      leave()
    })
    return true
  }

  /** Close the panel; the page and the folded rows stay for the next time. */
  close(): void {
    if (this.isOpen && this.isHeld(() => { this.close() })) return
    this.isOpen = false
    this.query = ''
    this.askedRow = undefined
    this.refresh()
  }

  /**
   * Fold a row that shows what is under it, or unfold it. A search shows every match, so nothing folds during one.
   * @param key - the row.
   */
  toggle(key: string): void {
    if (this.query.trim() !== '') return
    const folded = new Set(this.folded())
    if (!folded.delete(key)) folded.add(key)
    this.options.folded.set([...folded])
    this.refresh()
  }

  /**
   * List only the pages whose names or rows match, with what they are under.
   * @param query - what is typed; blank lists everything again.
   */
  search(query: string): void {
    this.query = query
    this.refresh()
  }

  /**
   * Show the settings of a host; from a page that is not a host's, its overview.
   * @param hostId - the host.
   */
  showHost(hostId: HostId): void {
    this.hostId = hostId
    const current = this.currentPage()
    const isHostPage = current !== undefined && this.topOf(current)?.group === 'host'
    if (isHostPage) this.refresh()
    else this.open(SETTINGS_PAGES.hostOverview)
  }

  /** Read every name again, after the language or the hosts changed. */
  refresh(): void {
    this.shown.set(this.draw())
  }

  private folded(): ReadonlySet<string> {
    return foldedKeys(this.options.folded.getSnapshot())
  }

  private unfoldTo(pageId: string): void {
    const page = this.pages.get(pageId)
    if (page === undefined) return
    const top = this.topOf(page)
    const folded = new Set(this.folded())
    const wereFolded = folded.size
    folded.delete(pageKey(page.id))
    if (top !== undefined) {
      folded.delete(pageKey(top.id))
      folded.delete(groupKey(top.group))
    }
    if (folded.size !== wereFolded) this.options.folded.set([...folded])
  }

  private topOf(page: SettingsPage): SettingsTopPage | undefined {
    if (page.parent === undefined) return page
    const parent = this.pages.get(page.parent)
    return parent === undefined ? undefined : this.topOf(parent)
  }

  private topPages(group: SettingsGroup): readonly SettingsTopPage[] {
    return [...this.pages.values()].filter(page => page.parent === undefined).filter(page => page.group === group).sort(byOrder)
  }

  private childrenOf(pageId: string): readonly SettingsSubPage[] {
    return [...this.pages.values()].filter(page => page.parent !== undefined).filter(page => page.parent === pageId).sort(byOrder)
  }

  /** The page asked for, or the first one while that is not listed; the first page under it when it has nothing of its own. */
  private currentPage(): SettingsPage | undefined {
    const asked = this.pages.get(this.pageId)
    const isListed = asked !== undefined && this.topOf(asked) !== undefined
    const page = isListed ? asked : SETTINGS_GROUPS.flatMap(group => this.topPages(group))[0]
    if (page?.parent !== undefined || page?.opensFirstChild !== true) return page
    return this.childrenOf(page.id)[0] ?? page
  }

  private markOf(pageId: string): Pick<SettingsRow, 'mark' | 'markCount'> {
    const mark = this.marks.get(pageId)
    if (mark === undefined) return {}
    return { mark: mark.label(), ...mark.count === undefined ? {} : { markCount: mark.count } }
  }

  private lookOf({ look }: SettingsTopPage): Pick<SettingsRow, 'icon' | 'iconColor'> {
    if ('icon' in look) return look
    const { glyph, color } = this.options.icons.of(look.plugin)
    return { icon: glyph, iconColor: color }
  }

  private shownHostId(): HostId {
    const isListed = this.options.hosts.getSnapshot().some(host => host.id === this.hostId)
    return isListed ? this.hostId : this.options.ownHostId
  }

  private draw(): SettingsView {
    const current = this.currentPage()
    const top = current === undefined ? undefined : this.topOf(current)
    const [waiting] = this.marks.values()
    return {
      isOpen: this.isOpen,
      query: this.query,
      rows: this.rows(current, top),
      path: current === undefined || top === undefined ? [] : this.path(current, top),
      pageId: current?.id ?? this.pageId,
      hostId: this.shownHostId(),
      isUnderPage: current?.parent !== undefined && !(current.isTab === true && current.isUnlisted === true),
      ...waiting === undefined ? {} : { mark: waiting.label() },
      ...this.askedRow === undefined ? {} : { askedRow: this.askedRow },
    }
  }

  private path(current: SettingsPage, top: SettingsTopPage): readonly SettingsPathStep[] {
    const group: SettingsPathStep = { label: this.options.groupLabel(top.group), group: top.group }
    const topStep: SettingsPathStep = { label: top.label(), ...top.opensFirstChild === true ? {} : { pageId: top.id } }
    if (current === top || current.parent !== undefined && current.isTab === true) return [group, topStep]
    const steps: SettingsPathStep[] = []
    let page: SettingsPage | undefined = current
    while (page !== undefined && page !== top) {
      steps.unshift({ label: page.label(), pageId: page.id })
      page = page.parent === undefined ? undefined : this.pages.get(page.parent)
    }
    return [group, topStep, ...steps]
  }

  private rows(current: SettingsPage | undefined, top: SettingsTopPage | undefined): readonly SettingsRow[] {
    const isSearching = this.query.trim() !== ''
    const found = this.foundPages()
    const folded = this.folded()
    const isShut = (key: string): boolean => !isSearching && folded.has(key)
    return SETTINGS_GROUPS.flatMap((group) => {
      const tops = this.topPages(group).map(page => ({
        page, children: this.childrenOf(page.id).filter(child => isSearching ? found.has(child.id) : child.isUnlisted !== true),
      })).filter(({ page, children }) => !isSearching || found.has(page.id) || children.length > 0)
      if (tops.length === 0) return []
      const isGroupShut = isShut(groupKey(group))
      const holdsCurrent = top?.group === group
      const head: SettingsRow = {
        key: groupKey(group), group, level: 1, label: this.options.groupLabel(group),
        isExpanded: !isGroupShut, isCurrent: isGroupShut && holdsCurrent, holdsCurrent, isFound: false,
      }
      if (isGroupShut) return [head]
      return [head, ...tops.flatMap(({ page, children }) => {
        const isPageShut = isShut(pageKey(page.id))
        const holdsShown = top === page && current !== page
        const isShownListed = children.some(child => child === current)
        const row: SettingsRow = {
          key: pageKey(page.id), pageId: page.id, level: 2, label: page.label(), ...this.lookOf(page),
          ...children.length === 0 ? {} : { isExpanded: !isPageShut },
          isCurrent: current === page || (holdsShown && (isPageShut || !isShownListed)), holdsCurrent: holdsShown,
          isFound: found.has(page.id), ...this.markOf(page.id),
        }
        if (isPageShut) return [row]
        return [row, ...children.map((child): SettingsRow => ({
          key: pageKey(child.id), pageId: child.id, level: 3, label: child.label(),
          isCurrent: current === child, holdsCurrent: false, isFound: found.has(child.id), ...this.markOf(child.id),
        }))]
      })]
    })
  }

  private foundPages(): ReadonlySet<string> {
    if (this.query.trim() === '') return new Set()
    const index = new TextSearchIndex([...this.pages.values()], page => ({
      fuzzy: [page.label()], substring: this.rowsOf(page.id).flatMap(row => row.words),
    }))
    return new Set(index.search(this.query).map(page => page.id))
  }

  /** The first row of a page that matches what is searched for, unless the page is found by its name. */
  private foundRow(pageId: string | undefined): string | undefined {
    const page = pageId === undefined ? undefined : this.pages.get(pageId)
    if (page === undefined || this.query.trim() === '') return undefined
    if (new TextSearchIndex([page], ({ label }) => ({ fuzzy: [label()] })).search(this.query).length > 0) return undefined
    return new TextSearchIndex(this.rowsOf(page.id), ({ words }) => ({ substring: words })).search(this.query)[0]?.anchor
  }

  private rowsOf(pageId: string): readonly SettingsRowWords[] {
    return (this.rowWords.get(pageId) ?? []).flatMap(rows => rows())
  }
}
