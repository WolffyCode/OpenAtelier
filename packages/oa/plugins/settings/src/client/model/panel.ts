import type { SettingsRowWords, SettingsSubPage } from '@openatelier/contracts-plugin'
import type { Dispose, SettingsMark, SettingsPanel, SettingsRow } from '@openatelier/frontend-plugin-kernel'
import { matchItems } from '@openatelier/frontend-ui-base'
import { settingsGroups } from './rows.ts'

/** One row of the tree at the left. */
export interface TreeRow {
  /** A group, a page or a page under one. */
  readonly id: string
  readonly level: 1 | 2 | 3
  readonly label: string
  readonly glyph?: string
  readonly color?: string | undefined
  /** Whether what is under it shows. Absent with nothing under it. */
  readonly isExpanded?: boolean
  /** It is the page shown, or the closest row to it while that one is not listed. */
  readonly isCurrent: boolean
  /** The page shown is under it. */
  readonly holdsCurrent: boolean
  /** It matches what is searched for. */
  readonly isFound: boolean
  readonly mark?: SettingsMark | undefined
}

/** One step of the way to a page. Without an id it leads nowhere. */
export interface PathStep { readonly label: string; readonly id?: string }

/** Everything the panel draws. */
export interface PanelView {
  readonly query: string
  readonly tree: readonly TreeRow[]
  /** The page right under a group, which stays drawn while the user moves among the pages under it. */
  readonly rowId: string | undefined
  readonly pageId: string | undefined
  /** The name of the page, or the way to one under another page. */
  readonly heading: string | readonly PathStep[]
  /** The row of the page that it was opened for. A new object each time. */
  readonly askedRow?: { readonly anchor: string }
}

type Host = Pick<SettingsPanel, 'start' | 'home' | 'rows' | 'folded'>
interface Shown { row: SettingsRow; below: SettingsSubPage | undefined }

function found<T>(items: readonly T[], query: string, textOf: (item: T) => { title: string; extra?: string[] }) {
  return matchItems(items.map(item => ({ item, keys: textOf(item) })), query).map(match => match.item.item)
}

/** Which page of the settings shows, what is folded and what is searched for. */
export class PanelModel {
  private readonly host: Host
  private readonly listeners = new Set<() => void>()
  private readonly moves = new Set<(id: string | undefined) => void>()
  private readonly folded: Set<string>
  private readonly marks = new Map<string, SettingsMark>()
  private rows: readonly SettingsRow[]
  private shown: Shown | undefined
  private query = ''
  private askedRow: PanelView['askedRow']
  private view: PanelView

  constructor(host: Host) {
    this.host = host
    this.rows = host.rows()
    this.folded = new Set(host.folded.read())
    this.show(host.start ?? '')
    this.view = this.draw()
  }

  readonly getView = () => this.view
  readonly subscribe = (listener: () => void): Dispose => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  /** The page under the row that shows, for the page of that row. */
  current() { return this.shown?.below?.id }
  /** Hears of moves among the pages under the row that shows. */
  onMove(listener: (id: string | undefined) => void): Dispose {
    this.moves.add(listener)
    return () => { this.moves.delete(listener) }
  }

  private show(id: string) {
    const row = this.rows.find(item => item.id === id || item.pages.some(page => page.id === id)) ?? this.rows[0]
    if (!row) return
    const below = row.pages.find(page => page.id === id) ?? (row.opensFirstChild ? row.pages[0] : undefined)
    const isUnfolding = this.folded.delete(row.id)
    if (this.folded.delete(row.group) || isUnfolding) this.keepFolded()
    this.shown = { row, below }
  }

  /** @param id - A page, or one under a page. Any other leads to the first page. */
  open(id: string, anchor?: string) {
    const previous = this.shown
    this.query = ''
    this.askedRow = anchor === undefined ? undefined : { anchor }
    this.show(id)
    this.changed()
    const isMove = previous && previous.row.id === this.shown?.row.id && previous.below?.id !== this.shown.below?.id
    if (isMove) for (const listener of this.moves) listener(this.current())
  }

  /** Open the page of a row, at what was searched for unless the page was found by its name. Fold a row that has no page. */
  press({ id, level }: TreeRow) {
    if (level === 1) return this.toggle(id)
    const page = this.rows.flatMap(row => [row, ...row.pages]).find(item => item.id === id)
    this.open(id, page && this.foundAnchor(page))
  }

  private foundAnchor({ label, rows = [] }: { label: string; rows?: readonly Readonly<SettingsRowWords>[] }) {
    if (!this.isSearching || found([label], this.query, title => ({ title })).length) return
    return found(rows, this.query, ({ words }) => ({ title: '', extra: [...words] }))[0]?.anchor
  }

  private get isSearching() { return !!this.query.trim() }

  /** A search shows every match, so nothing folds during one. */
  toggle(id: string) {
    if (this.isSearching) return
    if (!this.folded.delete(id)) this.folded.add(id)
    this.keepFolded()
    this.changed()
  }

  private keepFolded() { this.host.folded.write([...this.folded]) }

  search(query: string) {
    this.query = query
    this.changed()
  }

  mark(id: string, mark: SettingsMark | undefined) {
    if (mark) this.marks.set(id, mark)
    else this.marks.delete(id)
    this.changed()
  }

  /** Pages came or left. */
  refresh() {
    this.rows = this.host.rows()
    const { row, below } = this.shown ?? {}
    const isListed = this.rows.some(item => item.id === row?.id)
    this.show(isListed ? below?.id ?? row!.id : this.host.home())
    this.changed()
  }

  private changed() {
    this.view = this.draw()
    for (const listener of this.listeners) listener()
  }

  private foundPages(): ReadonlySet<string> {
    if (!this.isSearching) return new Set()
    const pages = this.rows.flatMap(row => [row, ...row.pages])
    return new Set(found(pages, this.query, ({ label, rows = [] }) => ({ title: label, extra: rows.flatMap(row => row.words) }))
      .map(page => page.id))
  }

  private pageRows(row: SettingsRow, foundIds: ReadonlySet<string>): TreeRow[] {
    const { isSearching, shown } = this
    const children = row.pages.filter(page => isSearching ? foundIds.has(page.id) : !page.isUnlisted)
    if (isSearching && !foundIds.has(row.id) && !children.length) return []
    const isShown = shown?.row.id === row.id
    const isOpen = isSearching || !this.folded.has(row.id)
    const isChildListed = isOpen && children.some(page => page.id === shown?.below?.id)
    const parent: TreeRow = {
      id: row.id, level: 2, label: row.label, glyph: row.glyph, color: row.color, mark: this.marks.get(row.id),
      isCurrent: isShown && !isChildListed, holdsCurrent: isShown && !!shown.below, isFound: foundIds.has(row.id),
      ...(children.length && { isExpanded: isOpen }),
    }
    if (!isOpen) return [parent]
    return [parent, ...children.map((page): TreeRow => ({
      id: page.id, level: 3, label: page.label, isCurrent: page.id === shown?.below?.id, holdsCurrent: false, isFound: isSearching,
    }))]
  }

  private tree(): TreeRow[] {
    const foundIds = this.foundPages()
    return settingsGroups.flatMap(({ id, label }): TreeRow[] => {
      const pages = this.rows.filter(row => row.group === id).flatMap(row => this.pageRows(row, foundIds))
      if (!pages.length) return []
      const isOpen = this.isSearching || !this.folded.has(id)
      const holdsCurrent = this.shown?.row.group === id
      const head: TreeRow = { id, level: 1, label, isExpanded: isOpen, isCurrent: !isOpen && holdsCurrent, holdsCurrent, isFound: false }
      return isOpen ? [head, ...pages] : [head]
    })
  }

  private heading(): PanelView['heading'] {
    if (!this.shown) return ''
    const { row, below } = this.shown
    if (!below || (below.isTab && below.isUnlisted)) return row.label
    const group = settingsGroups.find(item => item.id === row.group)!
    const leadsNowhere = below.isTab || row.opensFirstChild
    const steps: PathStep[] = [{ label: group.label }, leadsNowhere ? { label: row.label } : { label: row.label, id: row.id }]
    return below.isTab ? steps : [...steps, { label: below.label }]
  }

  private draw(): PanelView {
    const { query, shown, askedRow } = this
    return {
      query, tree: this.tree(), rowId: shown?.row.id, pageId: shown?.below?.id ?? shown?.row.id, heading: this.heading(),
      ...(askedRow && { askedRow }),
    }
  }
}
