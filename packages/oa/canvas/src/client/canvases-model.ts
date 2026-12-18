/**
 * The canvas list of one window (C7, S13 §11): the open canvases and the recently deleted ones as the Host stores them,
 * the canvas this window shows, and the commands. The canvas button, its menu, the keys and the search panel only
 * subscribe to it and send its commands, so a second view of it never disagrees with the first.
 * @module
 */
import { brandString } from '@deepseek-ai/dsh-brand'
import { HarnessError } from '@deepseek-ai/dsh-error'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import {
  DEFAULT_PROJECT_COLOR, PROJECT_COLOR_NAMES, projectColorOf, type ProjectColorName,
} from '@openatelier/ui-brand/client/palette'
import {
  type CanvasesService, type CanvasRemoval, type CanvasRemoveResult, type CanvasSummary,
  type CanvasArrival, type CanvasMenu, type CanvasNaming, type DeletedCanvasSummary,
} from '../canvases-contract.ts'
import { OA_CANVAS_NOT_FOUND } from '../error-codes.ts'
import { openCanvasesInOrder } from '../records.ts'
import type { CanvasId, CanvasRecord, CardRecord } from '../types.ts'
import { CanvasMarks, type CanvasMarkSource } from './canvas-marks.ts'
import { derived, ValueSource } from './observable.ts'
import type { DeviceStorage } from './device-storage.ts'
import type { CanvasRecords } from './records.ts'

/** Where this client remembers the canvas it showed last. */
const SHOWN_CANVAS_KEY = 'openatelier.canvas.shown'

/** What the list needs besides the records. */
export interface CanvasesModelOptions {
  readonly records: CanvasRecords
  /** The default canvas: shown first when this client showed none before, or that one is deleted or gone. */
  readonly defaultCanvas: CanvasId
  /** Remembers the canvas this client showed last (owner 12-17: per client, not per Host). */
  readonly storage: DeviceStorage
  readonly newId: () => string
  /** The name of the n-th default canvas ("Canvas n"). */
  readonly defaultName: (n: number) => string
}

/** A row of the canvas menu dragged to a new place (S13 九); the menu's own, so only this window sees it. */
export interface CanvasMenuDrag {
  readonly canvasId: CanvasId
  /** The gap between rows it would land in: 0 above the first row, the row count below the last. */
  readonly gap: number
}

const REFUSED_DEFAULT: CanvasRemoveResult = { status: 'refused', reason: 'default' }
const REMOVED: CanvasRemoveResult = { status: 'removed' }

/** The canvas list and the canvas shown; switching a canvas's mode is the canvas modes' (canvas-modes.ts). */
export class CanvasesModel implements Omit<CanvasesService, 'setMode' | 'modeChoices'> {
  readonly list: HostObservable<readonly CanvasSummary[]>
  readonly trash: HostObservable<readonly DeletedCanvasSummary[]>
  readonly menu = new ValueSource<CanvasMenu | undefined>(undefined)
  readonly removal = new ValueSource<CanvasRemoval | undefined>(undefined)
  readonly arrival = new ValueSource<CanvasArrival | undefined>(undefined)
  readonly naming = new ValueSource<CanvasNaming | undefined>(undefined)
  readonly menuDrag = new ValueSource<CanvasMenuDrag | undefined>(undefined)
  private readonly shown: ValueSource<CanvasId>
  /** 「别的画布有新东西」: what plugins mark, the canvas shown left out (S13 十). */
  readonly marks: CanvasMarks
  /** The open canvases as last seen, so a canvas deleted elsewhere still has neighbours to fall back to. */
  private lastOpen: readonly CanvasRecord[]

  /** @param options - the records, the first canvas and the helpers. */
  constructor(private readonly options: CanvasesModelOptions) {
    const { records } = options
    this.lastOpen = this.openCanvases()
    this.shown = new ValueSource<CanvasId>(this.firstShown())
    this.marks = new CanvasMarks(this.shown)
    this.list = derived([records], () => this.computeList(), sameSummaries)
    this.trash = derived([records], () => this.computeTrash(), sameDeletedSummaries)
    // A drag lives only while the list it reorders is open.
    this.menu.subscribe(() => {
      if (this.menu.getSnapshot()?.page !== 'list') this.menuDrag.set(undefined)
    })
    // The records and this model are made together for one connection and dropped together, so this needs no release.
    records.subscribe(() => { this.followRecords() })
    this.shown.subscribe(() => { this.rememberShown() })
  }

  get current(): HostObservable<CanvasId> {
    return this.shown
  }

  registerMarks(source: CanvasMarkSource): () => void {
    return this.marks.register(source)
  }

  switchTo(id: CanvasId): void {
    const isOpen = this.openCanvases().some(canvas => canvas.id === id)
    if (!isOpen) throw new HarnessError(`canvas: canvas ${id} is not open`, OA_CANVAS_NOT_FOUND)
    this.shown.set(id)
  }

  openSwitcher(): void {
    const menu = this.menu.getSnapshot()
    if (menu === undefined) {
      this.menu.set({ via: 'keys', page: 'list', selected: this.shown.getSnapshot() })
      return
    }
    // ⇧⌘J on a menu opened by a click goes on by keys from there.
    if (menu.via !== 'keys') this.menu.set({ ...menu, via: 'keys' })
    this.pickNext()
  }

  toggleMenu(): void {
    if (this.menu.getSnapshot() !== undefined) {
      this.menu.set(undefined)
      return
    }
    this.menu.set({ via: 'pointer', page: 'list', selected: this.shown.getSnapshot() })
  }

  pickNext(): void {
    this.pickBy(1)
  }

  pickPrevious(): void {
    this.pickBy(-1)
  }

  pick(id: CanvasId): void {
    const menu = this.menu.getSnapshot()
    const isOnPage = menu !== undefined && this.rowsOf(menu.page).includes(id)
    if (!isOnPage || menu.selected === id) return
    this.menu.set({ ...menu, selected: id })
  }

  async confirmPick(): Promise<void> {
    const menu = this.menu.getSnapshot()
    if (menu?.selected === undefined) return
    this.menu.set(undefined)
    if (menu.page === 'list') this.switchTo(menu.selected)
    else await this.restore(menu.selected)
  }

  /**
   * ⌥↑ / ⌥↓ in the open list: move the canvas picked one place up or down (S13 九).
   * @param step - -1 up, 1 down; nothing past either end.
   */
  async movePicked(step: -1 | 1): Promise<void> {
    const menu = this.menu.getSnapshot()
    if (menu?.page !== 'list' || menu.selected === undefined) return
    const order = this.openCanvases().map(canvas => canvas.id)
    const index = order.indexOf(menu.selected)
    const target = index + step
    const isInside = index !== -1 && target >= 0 && target < order.length
    if (!isInside) return
    // `move` counts the place among the other canvases, which is the target itself.
    await this.move(menu.selected, target)
  }

  /**
   * A row of the open list starts being dragged (past 4 pixels, S13 九); it lands where it is until it moves.
   * @param id - the canvas of the row.
   */
  startDragging(id: CanvasId): void {
    const isListOpen = this.menu.getSnapshot()?.page === 'list'
    const index = this.openCanvases().findIndex(canvas => canvas.id === id)
    if (!isListOpen || index === -1) return
    this.menuDrag.set({ canvasId: id, gap: index })
  }

  /** @param gap - the gap between rows the dragged row is over now: 0 above the first row, the row count below the last. */
  dragTo(gap: number): void {
    const drag = this.menuDrag.getSnapshot()
    if (drag === undefined) return
    const clamped = Math.min(Math.max(gap, 0), this.openCanvases().length)
    if (clamped !== drag.gap) this.menuDrag.set({ ...drag, gap: clamped })
  }

  /** Let go: the dragged canvas takes the gap; the gaps on either side of it are where it already is. */
  async dropDragged(): Promise<void> {
    const drag = this.menuDrag.getSnapshot()
    if (drag === undefined) return
    this.menuDrag.set(undefined)
    const from = this.openCanvases().findIndex(canvas => canvas.id === drag.canvasId)
    if (from === -1) return
    // Below its own place, the gap counts the row itself, which leaves it.
    const index = drag.gap > from ? drag.gap - 1 : drag.gap
    if (index !== from) await this.move(drag.canvasId, index)
  }

  /** Esc while dragging: the row goes back where it was. */
  cancelDragging(): void {
    this.menuDrag.set(undefined)
  }

  showTrash(): void {
    const menu = this.menu.getSnapshot()
    if (menu === undefined || menu.page === 'trash') return
    this.menu.set({ ...menu, page: 'trash', selected: this.rowsOf('trash')[0] })
  }

  showList(): void {
    const menu = this.menu.getSnapshot()
    if (menu === undefined || menu.page === 'list') return
    this.menu.set({ ...menu, page: 'list', selected: this.shown.getSnapshot() })
  }

  closeMenu(): void {
    this.menu.set(undefined)
  }

  openCreating(): void {
    // One overlay at a time: the card takes the menu's place (S11 1.5).
    this.menu.set(undefined)
    this.naming.set({ mode: 'create', canvasId: undefined, name: this.nextDefaultName(), color: this.nextColor(), preview: undefined })
  }

  openRenaming(id: CanvasId): void {
    const canvas = this.records().canvases.get(id)
    if (canvas?.status !== 'open') return
    this.menu.set(undefined)
    this.naming.set({ mode: 'rename', canvasId: id, name: canvas.name, color: projectColorOf(canvas.color), preview: undefined })
  }

  setNamingName(name: string): void {
    const naming = this.naming.getSnapshot()
    if (naming === undefined || naming.name === name) return
    this.naming.set({ ...naming, name })
  }

  chooseNamingColor(color: ProjectColorName): void {
    const naming = this.naming.getSnapshot()
    if (naming === undefined || (naming.color === color && naming.preview === undefined)) return
    this.naming.set({ ...naming, color, preview: undefined })
  }

  previewNamingColor(color: ProjectColorName | undefined): void {
    const naming = this.naming.getSnapshot()
    if (naming === undefined || naming.preview === color) return
    this.naming.set({ ...naming, preview: color })
  }

  async confirmNaming(): Promise<void> {
    const naming = this.naming.getSnapshot()
    const name = naming?.name.trim() ?? ''
    if (naming === undefined || name === '') return
    this.naming.set(undefined)
    if (naming.mode === 'create') await this.create({ name, color: naming.color })
    else if (naming.canvasId !== undefined) await this.rename(naming.canvasId, name, naming.color)
  }

  cancelNaming(): void {
    this.naming.set(undefined)
  }

  askRemove(id: CanvasId): void {
    const canvas = this.records().canvases.get(id)
    if (canvas?.status !== 'open') return
    this.removal.set(canvas.isDefault === true ? { canvasId: id, refused: 'default' } : { canvasId: id })
  }

  async confirmRemoval(): Promise<void> {
    const removal = this.removal.getSnapshot()
    if (removal === undefined || removal.refused !== undefined) return
    this.removal.set(undefined)
    await this.remove(removal.canvasId)
  }

  dismissRemoval(): void {
    this.removal.set(undefined)
  }

  async createDefault(): Promise<CanvasId> {
    // Made without a dialog, so the canvas button flashes to say where the user is now (S13 四.1).
    return this.make({ name: this.nextDefaultName(), color: this.nextColor() }, { isAnnounced: true })
  }

  async create(fields: { readonly name: string; readonly color: ProjectColorName }): Promise<CanvasId> {
    return this.make(fields, { isAnnounced: false })
  }

  async rename(id: CanvasId, name: string, color: ProjectColorName): Promise<void> {
    const canvas = this.records().canvases.get(id)
    if (canvas === undefined) throw new HarnessError(`canvas: canvas ${id} is gone`, OA_CANVAS_NOT_FOUND)
    const fields = {
      ...(canvas.name === name ? {} : { name }),
      ...(canvas.color === color ? {} : { color }),
    }
    if (Object.keys(fields).length === 0) return
    await this.options.records.write([{ type: 'canvas-patch', id, fields }])
  }

  async remove(id: CanvasId): Promise<CanvasRemoveResult> {
    const canvas = this.records().canvases.get(id)
    if (canvas?.isDefault === true) return REFUSED_DEFAULT
    // Showing the delete at once moves a window that showed it to a neighbour (followRecords).
    await this.options.records.write([{ type: 'delete-canvas', id }])
    return REMOVED
  }

  async restore(id: CanvasId): Promise<void> {
    const written = this.options.records.write([{ type: 'restore-canvas', id }])
    await this.showWhile(id, written, { isAnnounced: true })
  }

  async move(id: CanvasId, index: number): Promise<void> {
    const others = this.openCanvases().filter(canvas => canvas.id !== id)
    const before = others[index]?.id ?? null
    await this.options.records.write([{ type: 'move-canvas', id, before }])
  }

  private async make(
    fields: { readonly name: string; readonly color: ProjectColorName }, arrival: { readonly isAnnounced: boolean },
  ): Promise<CanvasId> {
    const id = brandString<CanvasId>(this.options.newId())
    // A new canvas starts with the bars of the one shown, as the user has them there (S11 1.4 第 6 条).
    const shown = this.records().canvases.get(this.shown.getSnapshot())
    const bars = {
      ...shown?.barLayout === undefined ? {} : { barLayout: shown.barLayout },
      ...shown?.barsHidden === undefined ? {} : { barsHidden: shown.barsHidden },
    }
    const written = this.options.records.write([{ type: 'create-canvas', id, name: fields.name, color: fields.color, ...bars }])
    // The write shows at once, so the new canvas is in the list before the Host answers.
    await this.showWhile(id, written, arrival)
    return id
  }

  /**
   * Show a canvas a write made or brought back; when the Host refuses the write, show again the canvas shown before.
   * @param id - the canvas.
   * @param written - the write, already shown.
   * @param arrival - whether the canvas button flashes for it.
   */
  private async showWhile(id: CanvasId, written: Promise<void>, arrival: { readonly isAnnounced: boolean }): Promise<void> {
    const previous = this.shown.getSnapshot()
    this.shown.set(id)
    if (arrival.isAnnounced) this.arrival.set({ canvasId: id, count: (this.arrival.getSnapshot()?.count ?? 0) + 1 })
    try {
      await written
    } catch (error) {
      const isPreviousOpen = this.openCanvases().some(canvas => canvas.id === previous)
      if (isPreviousOpen) this.shown.set(previous)
      throw error
    }
  }

  /** Pick the canvas some steps away in the open menu, going round at either end. */
  private pickBy(step: number): void {
    const menu = this.menu.getSnapshot()
    if (menu === undefined) return
    const rows = this.rowsOf(menu.page)
    if (rows.length === 0) return
    const index = menu.selected === undefined ? -1 : rows.indexOf(menu.selected)
    // Nothing picked yet: ↓ starts at the first row, ↑ at the last.
    const start = index === -1 && step < 0 ? 0 : index
    const next = rows[(start + step + rows.length) % rows.length]
    if (next !== undefined) this.menu.set({ ...menu, selected: next })
  }

  /** The rows of a page of the menu, in their order there. */
  private rowsOf(page: CanvasMenu['page']): CanvasId[] {
    if (page === 'list') return this.openCanvases().map(canvas => canvas.id)
    return this.computeTrash().map(canvas => canvas.id)
  }

  private firstShown(): CanvasId {
    let remembered: string | null = null
    try {
      remembered = this.options.storage.getItem(SHOWN_CANVAS_KEY)
    } catch (error) {
      // A blocked storage only loses which canvas to start on; the default canvas is shown.
      console.warn('canvas: the canvas shown last could not be read', error)
    }
    const rememberedCanvas = this.lastOpen.find(canvas => canvas.id === remembered)
    return rememberedCanvas?.id ?? this.options.defaultCanvas
  }

  private rememberShown(): void {
    try {
      this.options.storage.setItem(SHOWN_CANVAS_KEY, this.shown.getSnapshot())
    } catch (error) {
      // A full or blocked storage only loses which canvas the next start shows.
      console.warn('canvas: the canvas shown could not be remembered', error)
    }
  }

  private records() {
    return this.options.records.getSnapshot()
  }

  private openCanvases(): CanvasRecord[] {
    return openCanvasesInOrder(this.records().canvases.values())
  }

  /**
   * Keep the canvas shown open: when it is deleted (here, or in another window) the window shows the canvas above it,
   * or the one below when it was first (S13 §6.4).
   */
  private followRecords(): void {
    const open = this.openCanvases()
    const shownId = this.shown.getSnapshot()
    const isShownOpen = open.some(canvas => canvas.id === shownId)
    if (!isShownOpen) {
      const fallback = neighbourOf(shownId, this.lastOpen, open)
      if (fallback !== undefined) this.shown.set(fallback)
    }
    this.lastOpen = open
    // A canvas deleted or brought back meanwhile, here or in another window, is not picked on its old page any more.
    const menu = this.menu.getSnapshot()
    const isPickedGone = menu?.selected !== undefined && !this.rowsOf(menu.page).includes(menu.selected)
    if (menu !== undefined && isPickedGone) {
      this.menu.set({ ...menu, selected: menu.page === 'list' ? this.shown.getSnapshot() : this.rowsOf('trash')[0] })
    }
    const asked = this.removal.getSnapshot()?.canvasId
    const isAskedOpen = open.some(canvas => canvas.id === asked)
    if (asked !== undefined && !isAskedOpen) this.removal.set(undefined)
  }

  private computeList(): CanvasSummary[] {
    const cardCounts = openCardCounts(this.records().cards.values())
    return this.openCanvases().map(canvas => ({
      id: canvas.id,
      name: canvas.name,
      color: projectColorOf(canvas.color),
      isDefault: canvas.isDefault === true,
      cardCount: cardCounts.get(canvas.id) ?? 0,
      mode: canvas.extent?.mode ?? 'free',
    }))
  }

  private computeTrash(): DeletedCanvasSummary[] {
    const cardCounts = openCardCounts(this.records().cards.values())
    const deleted = [...this.records().canvases.values()].filter(canvas => canvas.status === 'deleted')
    return deleted
      .map(canvas => ({
        id: canvas.id,
        name: canvas.name,
        color: projectColorOf(canvas.color),
        cardCount: cardCounts.get(canvas.id) ?? 0,
        deletedAt: canvas.deletedAt ?? 0,
      }))
      .toSorted((left, right) => right.deletedAt - left.deletedAt)
  }

  // Deleted canvases count too: one restored later must not bring back a name a newer canvas took meanwhile.
  private nextDefaultName(): string {
    const usedNames = new Set([...this.records().canvases.values()].map(canvas => canvas.name))
    let n = 1
    while (usedNames.has(this.options.defaultName(n))) n += 1
    return this.options.defaultName(n)
  }

  // Deleted canvases count too, for the same reason; once all nine are used, purple again (S13 §4).
  private nextColor(): ProjectColorName {
    const usedColors = new Set([...this.records().canvases.values()].map(canvas => projectColorOf(canvas.color)))
    return PROJECT_COLOR_NAMES.find(color => !usedColors.has(color)) ?? DEFAULT_PROJECT_COLOR
  }
}

/**
 * The canvas to show once one leaves the open list: the one above it in the list it left, else the one below.
 * @param leftId - the canvas that left.
 * @param before - the open canvases while it was still open.
 * @param now - the open canvases now.
 * @returns the canvas to show; undefined when none is open.
 */
function neighbourOf(leftId: CanvasId, before: readonly CanvasRecord[], now: readonly CanvasRecord[]): CanvasId | undefined {
  const stillOpen = new Set<string>(now.map(canvas => canvas.id))
  const index = before.findIndex(canvas => canvas.id === leftId)
  const above = before.slice(0, Math.max(0, index)).toReversed().find(canvas => stillOpen.has(canvas.id))
  const below = before.slice(index + 1).find(canvas => stillOpen.has(canvas.id))
  return above?.id ?? below?.id ?? now[0]?.id
}

function openCardCounts(cards: Iterable<CardRecord>): Map<string, number> {
  const counts = new Map<string, number>()
  for (const card of cards) {
    if (card.status !== 'open') continue
    counts.set(card.canvasId, (counts.get(card.canvasId) ?? 0) + 1)
  }
  return counts
}

function sameSummaries(left: readonly CanvasSummary[], right: readonly CanvasSummary[]): boolean {
  return left.length === right.length && left.every((summary, index) => {
    const other = right[index]
    return other !== undefined && summary.id === other.id && summary.name === other.name && summary.color === other.color
      && summary.isDefault === other.isDefault && summary.cardCount === other.cardCount && summary.mode === other.mode
  })
}

function sameDeletedSummaries(left: readonly DeletedCanvasSummary[], right: readonly DeletedCanvasSummary[]): boolean {
  return left.length === right.length && left.every((summary, index) => {
    const other = right[index]
    return other !== undefined && summary.id === other.id && summary.name === other.name && summary.color === other.color
      && summary.cardCount === other.cardCount && summary.deletedAt === other.deletedAt
  })
}
