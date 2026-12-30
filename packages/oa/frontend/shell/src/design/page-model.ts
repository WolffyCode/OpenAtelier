import { projectColorOf, type ProjectColorName } from '@openatelier/frontend-ui-base'
import type { CanvasMode, CanvasRecord, ModeChange } from '@openatelier/frontend-canvas'
import { isUserButton, type BarEdge, type BarLabel, type BarLayout } from '../bar-layout.ts'
import { appearance, arrange, changeMode, type DesignChoice, type DesignHost } from '../design.ts'
import { equal } from '../equal.ts'
import { active, defaultsOf, factory, updateBoard, type Board, type Layout } from '../layout.ts'

/** With more canvases than this, the list can be searched. */
const FEW_CANVASES = 8
/** How long what was just done can be taken back. */
const UNDO_MS = 6000

/** What the bars of this window say of their buttons and of their room. */
export interface BarsForEditor {
  readonly labels: ReadonlyMap<string, BarLabel>
  /** The bars of a canvas as they are shown now. */
  layoutOf(item: Board): BarLayout
  foldedIn(layout: BarLayout): Record<BarEdge, ReadonlySet<string>>
}

/** One of the things to design. Without an id it is the default of new canvases. */
export interface DesignRow {
  readonly id: string | undefined
  readonly name: string
  readonly color: ProjectColorName | undefined
  readonly mode: CanvasMode
  readonly hasOwnBars: boolean
  readonly isPicked: boolean
  /** It is the canvas this window shows. */
  readonly isShown: boolean
}

/** The bars in the picture. */
export interface EditedBars {
  /** Changes when the bars or the buttons there are become others, which ends what the user was doing with them. */
  readonly key: string
  readonly layout: BarLayout
  readonly folded: Record<BarEdge, ReadonlySet<string>>
  readonly labels: ReadonlyMap<string, BarLabel>
  readonly name: string
  readonly color: ProjectColorName | undefined
  readonly isHidden: boolean
  readonly isZoomLocked: boolean
  /** What a new card offers. */
  readonly kinds: readonly string[]
}

export interface ModeQuestion {
  readonly change: ModeChange
  readonly before: CanvasRecord
  answer(isAgreed: boolean): void
}

export interface DesignView {
  readonly defaultRow: DesignRow
  readonly rows: readonly DesignRow[]
  readonly canSearch: boolean
  readonly query: string
  readonly picked: DesignRow
  /** How many canvases have the bars of the default. */
  readonly followers: number
  readonly canMakeDefault: boolean
  readonly canRestoreDefault: boolean
  readonly bars: EditedBars
  readonly question: ModeQuestion | undefined
  /** What was just done, while it can be taken back. */
  readonly done: string | undefined
}

export interface DesignPageHost extends DesignHost {
  readonly bars: BarsForEditor
  /** The drawings of what a new card offers. */
  kinds(): readonly string[]
  openMarket(): void
}

/** The settings page of the canvases: which one is worked on, its mode and its bars. */
export class DesignPageModel {
  private readonly host: DesignPageHost
  /** Kept by the window while the settings stay open and the user looks at another page. */
  private readonly choice: DesignChoice
  private readonly listeners = new Set<() => void>()
  private query = ''
  private question: ModeQuestion | undefined
  private done: { readonly text: string; readonly undo: (now: Layout) => Layout; readonly timer: ReturnType<typeof setTimeout> } | undefined
  private view: DesignView

  constructor(host: DesignPageHost, choice: DesignChoice) {
    this.host = host
    this.choice = choice
    this.view = this.draw()
  }

  readonly getView = () => this.view
  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }
  /** The canvases, or the buttons there are, may have changed. */
  readonly refresh = () => {
    this.view = this.draw()
    for (const listener of this.listeners) listener()
  }

  leave() {
    this.question?.answer(false)
    this.forget()
    this.listeners.clear()
  }

  pick(id: string | undefined) {
    this.forget()
    this.choice.canvas = id
    this.refresh()
  }
  search(query: string) {
    this.query = query
    this.refresh()
  }
  openMarket() { this.host.openMarket() }

  async setMode(mode: CanvasMode) {
    this.forget()
    await changeMode(this.host, this.view.picked.id, mode, (change, { canvas }) => new Promise((resolve) => {
      this.question = { change, before: canvas, answer: (isAgreed) => {
        this.question = undefined
        this.refresh()
        resolve(isAgreed)
      } }
      this.refresh()
    }))
    this.refresh()
  }

  toggleHidden() {
    const { id } = this.view.picked
    if (id) this.write(updateBoard(this.host.get(), id, board => ({ ...board, hidden: !board.hidden })))
  }

  /** The edit applies to the bars of this moment, which another window may have changed. */
  editBars(change: (bars: BarLayout) => BarLayout) {
    const now = this.host.get()
    const { id } = this.view.picked
    const board = now.boards.find(entry => entry.canvas.id === id)
    if (!id || board) this.write(arrange(now, id, change(this.layoutOf(board, now))))
  }

  makeDefault() {
    const now = this.host.get()
    const board = this.pickedBoard(now)
    if (!board) return
    const followers = board.bars ? this.followers(now) : 0
    const text = followers ? '设成默认了，另外 ' + followers + ' 张的边栏跟着变' : '设成默认了'
    this.setDefault({ defaultMode: board.canvas.mode, defaultBars: appearance(board, now) }, text, board.canvas.id)
  }
  restoreDefault() { this.setDefault({ defaultMode: undefined, defaultBars: undefined }, '默认恢复成软件自带的了') }

  followDefault() {
    const now = this.host.get()
    const board = this.pickedBoard(now)
    if (!board) return
    const { id } = board.canvas
    const own = board.bars
    this.write(updateBoard(now, id, entry => ({ ...entry, bars: undefined })))
    this.offerUndo('边栏恢复成默认了', later => updateBoard(later, id, entry => ({ ...entry, bars: entry.bars ?? own })))
  }

  undo() {
    const { done } = this
    if (done) this.write(done.undo(this.host.get()))
  }

  /**
   * Taken back only while nobody has changed the default since.
   * @param id - The canvas it was made from, which follows it from now on.
   */
  private setDefault(next: Pick<Layout, 'defaultMode' | 'defaultBars'>, text: string, id?: string) {
    const prior = this.host.get()
    const own = prior.boards.find(board => board.canvas.id === id)?.bars
    const changed = { ...prior, ...next }
    this.write(id === undefined ? changed : updateBoard(changed, id, board => ({ ...board, bars: undefined })))
    const { defaultMode, defaultBars } = this.host.get()
    this.offerUndo(text, (now) => {
      const isUntouched = equal([now.defaultMode, now.defaultBars], [defaultMode, defaultBars])
      if (!isUntouched) return now
      const restored = { ...now, defaultMode: prior.defaultMode, defaultBars: prior.defaultBars }
      return id === undefined ? restored : updateBoard(restored, id, board => ({ ...board, bars: board.bars ?? own }))
    })
  }

  private write(next: Layout) {
    this.forget()
    this.host.set(next)
    this.refresh()
  }
  private offerUndo(text: string, undo: (now: Layout) => Layout) {
    const timer = setTimeout(() => {
      this.forget()
      this.refresh()
    }, UNDO_MS)
    this.done = { text, undo, timer }
    this.refresh()
  }
  private forget() {
    clearTimeout(this.done?.timer)
    this.done = undefined
  }

  private pickedBoard(doc: Layout) { return doc.boards.find(board => board.canvas.id === this.choice.canvas) }
  private followers(doc: Layout) { return doc.boards.filter(board => !board.bars).length }
  private layoutOf(board: Board | undefined, doc: Layout) {
    return board ? this.host.bars.layoutOf(board) : defaultsOf(doc).bars
  }

  private draw(): DesignView {
    const doc = this.host.get()
    const board = this.pickedBoard(doc)
    const rows = doc.boards.map((entry): DesignRow => ({
      id: entry.canvas.id, name: entry.canvas.name, color: projectColorOf(entry.canvas.color), mode: entry.canvas.mode,
      hasOwnBars: !!entry.bars, isPicked: entry === board, isShown: entry === active(doc),
    }))
    const defaults = defaultsOf(doc)
    const defaultRow: DesignRow = {
      id: undefined, name: '默认', color: undefined, mode: defaults.mode, hasOwnBars: false, isPicked: !board, isShown: false,
    }
    const picked = rows.find(row => row.isPicked) ?? defaultRow
    const canSearch = rows.length > FEW_CANVASES
    const wanted = canSearch ? this.query.trim().toLowerCase() : ''
    return {
      defaultRow, rows: rows.filter(row => row.name.toLowerCase().includes(wanted)), canSearch, query: this.query, picked,
      followers: this.followers(doc),
      canMakeDefault: !!board && (picked.hasOwnBars || picked.mode !== defaults.mode),
      canRestoreDefault: !board && !equal(defaults, factory),
      bars: this.drawBars(board, doc, picked), question: this.question, done: this.done?.text,
    }
  }

  private drawBars(board: Board | undefined, doc: Layout, { name, color, mode }: DesignRow): EditedBars {
    const { foldedIn, labels } = this.host.bars
    const layout = this.layoutOf(board, doc)
    return {
      key: JSON.stringify([board?.canvas.id, layout, [...labels.keys()]]), layout, folded: foldedIn(layout), labels: new Map(labels),
      name: board ? name : '新画布', color, isHidden: !!board?.hidden, isZoomLocked: mode !== 'free', kinds: this.host.kinds(),
    }
  }
}

/** The buttons of the software in their own order, and those of the user's plugins by name. */
export function listedButtons(labels: ReadonlyMap<string, BarLabel>) {
  const system = [...labels.keys()].filter(id => !isUserButton(id))
  const user = [...labels.keys()].filter(isUserButton)
    .toSorted((left, right) => labels.get(left)![0].localeCompare(labels.get(right)![0]))
  return { system, user }
}
