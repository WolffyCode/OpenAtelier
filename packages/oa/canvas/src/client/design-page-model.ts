/**
 * The canvas design page of the settings: which canvas is picked there, or the default, and changing its mode and bars.
 * What is picked is the page's own; the window goes on showing its canvas. The page draws {@link DesignPageView} and
 * sends back what the user does.
 * @module
 */
import { deepEqualJson } from '@deepseek-ai/dsh-util-values'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { BarEditorSource, BarEditorView, BarLayout, ConfirmRequest, ConfirmService } from '@openatelier/shell/client/contract'
import { projectColorOf, type ProjectColorName } from '@openatelier/ui-brand/client/palette'
import type { CanvasMode } from '../extent.ts'
import { openCanvasesInOrder } from '../records.ts'
import type { CanvasChange, CanvasId, CanvasRecord } from '../types.ts'
import { DEFAULT_DESIGN, type CanvasDesigns, type DesignEdit, type DesignTarget } from './canvas-design.ts'
import { derived, ValueSource } from './observable.ts'
import type { CanvasRecords } from './records.ts'

/** With more canvases than this, the list can be searched. */
const FEW_CANVASES = 8
/** How long what was just done can be taken back. */
export const DESIGN_UNDO_MS = 6000

/** One line of the list at the left. */
export interface DesignRow {
  readonly target: DesignTarget
  /** The canvas's name; empty for the default, which the page names. */
  readonly name: string
  readonly color: ProjectColorName | undefined
  readonly mode: CanvasMode
  readonly hasOwnBars: boolean
  readonly isPicked: boolean
  /** It is the canvas the window shows. */
  readonly isShown: boolean
}

/** What was not saved: a canvas mode, or anything about the bars. */
export type DesignFailure = 'mode' | 'bars'

/** What was just done and can be taken back. */
export type DesignDone =
  | { readonly kind: 'made-default'; /** How many other canvases' bars changed with it. */ readonly followers: number }
  | { readonly kind: 'followed-default' }
  | { readonly kind: 'restored-default' }

/** Everything the page draws, the bars apart. */
export interface DesignPageView {
  /** The Host is there to save anything. */
  readonly isConnected: boolean
  readonly defaultRow: DesignRow
  /** The open canvases found, in the order of the canvas menu. */
  readonly rows: readonly DesignRow[]
  readonly canSearch: boolean
  readonly query: string
  readonly picked: DesignRow
  /** Whether the bars of the canvas picked are hidden. */
  readonly isHidden: boolean
  /** How many canvases have the default's bars. */
  readonly followers: number
  /** The canvas picked differs from the default. */
  readonly canMakeDefault: boolean
  /** The default picked differs from what the software comes with. */
  readonly canRestoreDefault: boolean
}

/** What the model is made from. */
export interface DesignPageOptions {
  readonly records: CanvasRecords
  readonly designs: CanvasDesigns
  /** The canvas this window shows. */
  readonly shown: HostObservable<CanvasId>
  readonly isConnected: HostObservable<boolean>
  /** Switch a canvas's mode, asking first when cards would move (canvas-modes.ts). */
  readonly setMode: (
    id: CanvasId, mode: CanvasMode, ask: ConfirmService['ask'],
  ) => Promise<boolean>
  /** What the default is called where a canvas's name stands on the picture of the window. */
  readonly newCanvasName: () => string
  readonly openMarket: () => void
}

/** A question on the page, with what takes its answer. */
export interface DesignQuestion {
  readonly request: ConfirmRequest
  readonly confirm: () => void
  readonly cancel: () => void
}

/** What is picked and typed on the page. */
interface PageState {
  /** Undefined for the canvas the window shows, which the page opens on. */
  readonly picked: DesignTarget | undefined
  readonly query: string
}

const AT_OPENING: PageState = { picked: undefined, query: '' }

/** The page's state, one per window. */
export class DesignPageModel {
  readonly view: HostObservable<DesignPageView>
  /** The bars of the canvas picked, for the shell's bar editor. */
  readonly bars: BarEditorSource
  readonly question = new ValueSource<DesignQuestion | undefined>(undefined)
  readonly failure = new ValueSource<DesignFailure | undefined>(undefined)
  readonly done = new ValueSource<DesignDone | undefined>(undefined)
  private readonly state = new ValueSource<PageState>(AT_OPENING)
  private lastTry: (() => void) | undefined
  private undoLast: readonly CanvasChange[] = []
  private doneTimer: ReturnType<typeof setTimeout> | undefined

  /** @param options - the records, their rules and the window's canvas. */
  constructor(private readonly options: DesignPageOptions) {
    const { records, shown, isConnected } = options
    this.view = derived([records, shown, isConnected, this.state], () => this.draw(), deepEqualJson)
    const editor = derived([records, shown, this.state], () => this.drawBars(), deepEqualJson)
    this.bars = {
      getSnapshot: () => editor.getSnapshot(),
      subscribe: listener => editor.subscribe(listener),
      setLayout: (layout) => { this.setLayout(layout) },
      openMarket: options.openMarket,
    }
  }

  /** The page is left: next time it opens on the canvas the window shows, with nothing pending. */
  leave = (): void => {
    this.question.getSnapshot()?.cancel()
    this.forget()
    this.state.set(AT_OPENING)
  }

  /** @param target - the canvas, or the default, to see and change. */
  pick = (target: DesignTarget): void => {
    this.forget()
    this.state.set({ ...this.state.getSnapshot(), picked: target })
  }

  /** @param query - what the names of the canvases listed hold; blank lists all. */
  search = (query: string): void => {
    this.state.set({ ...this.state.getSnapshot(), query })
  }

  /** @param mode - the mode of what is picked; a canvas asks first when its cards would move, the default never. */
  setMode = (mode: CanvasMode): void => {
    const target = this.picked()
    if (target === DEFAULT_DESIGN) {
      this.write('mode', this.options.designs.defaultModeChanges(mode))
      return
    }
    this.attempt('mode', () => this.options.setMode(target, mode, request => this.ask(request)))
  }

  /** Hide the bars of the canvas picked, or show them again. */
  toggleHidden = (): void => {
    const target = this.picked()
    if (target === DEFAULT_DESIGN) return
    this.write('bars', this.options.designs.hiddenChanges(target, !this.view.getSnapshot().isHidden))
  }

  /** Make the mode and bars of the canvas picked the default. */
  makeDefault = (): void => {
    const target = this.picked()
    if (target === DEFAULT_DESIGN) return
    const { designs } = this.options
    const followers = designs.hasOwnBars(target) ? designs.followerCount() : 0
    this.edit(designs.makeDefault(target), { kind: 'made-default', followers })
  }

  /** Have the canvas picked follow the default's bars again. */
  followDefault = (): void => {
    const target = this.picked()
    if (target !== DEFAULT_DESIGN) this.edit(this.options.designs.restoreCanvas(target), { kind: 'followed-default' })
  }

  /** Put the default back as the software comes. */
  restoreDefault = (): void => {
    this.edit(this.options.designs.restoreDefault(), { kind: 'restored-default' })
  }

  /** Take back what was just done. */
  undo = (): void => {
    const changes = this.undoLast
    this.forget()
    if (changes.length > 0) this.write('bars', changes)
  }

  /** Try again what was not saved. */
  retry = (): void => { this.lastTry?.() }

  private setLayout(layout: BarLayout): void {
    this.write('bars', this.options.designs.layoutChanges(this.picked(), layout))
  }

  private ask(request: ConfirmRequest): Promise<boolean> {
    return new Promise((resolve) => {
      const answer = (isConfirmed: boolean): void => {
        this.question.set(undefined)
        resolve(isConfirmed)
      }
      this.question.set({ request, confirm: () => { answer(true) }, cancel: () => { answer(false) } })
    })
  }

  private write(about: DesignFailure, changes: readonly CanvasChange[]): void {
    this.attempt(about, () => this.options.records.write(changes))
  }

  private edit({ changes, undo }: DesignEdit, done: DesignDone): void {
    this.attempt('bars', () => this.options.records.write(changes), () => {
      this.undoLast = undo
      this.done.set(done)
      this.doneTimer = setTimeout(() => { this.forget() }, DESIGN_UNDO_MS)
    })
  }

  /** Do something that shows at once; what the Host refuses the records take back, and the page says so. */
  private attempt(about: DesignFailure, run: () => Promise<unknown>, onShown?: () => void): void {
    this.forget()
    this.lastTry = () => { this.attempt(about, run, onShown) }
    const attempted = this.lastTry
    const written = run()
    onShown?.()
    written.catch((error: unknown) => {
      console.error('canvas: the canvas design was not saved', error)
      // Something done since has its own outcome.
      if (this.lastTry !== attempted) return
      this.clearDone()
      this.failure.set(about)
    })
  }

  private forget(): void {
    this.lastTry = undefined
    this.failure.set(undefined)
    this.clearDone()
  }

  private clearDone(): void {
    clearTimeout(this.doneTimer)
    this.undoLast = []
    this.done.set(undefined)
  }

  private openCanvases(): readonly CanvasRecord[] {
    return openCanvasesInOrder(this.options.records.getSnapshot().canvases.values())
  }

  /** What is picked; the canvas shown when nothing is, or when what was picked is deleted meanwhile. */
  private picked(): DesignTarget {
    const { picked } = this.state.getSnapshot()
    const isThere = picked === DEFAULT_DESIGN || this.openCanvases().some(canvas => canvas.id === picked)
    return picked !== undefined && isThere ? picked : this.options.shown.getSnapshot()
  }

  private rowOf(target: DesignTarget, canvas: CanvasRecord | undefined): DesignRow {
    const { designs, shown } = this.options
    return {
      target,
      name: canvas?.name ?? '',
      color: canvas === undefined ? undefined : projectColorOf(canvas.color),
      mode: designs.modeOf(target),
      hasOwnBars: designs.hasOwnBars(target),
      isPicked: target === this.picked(),
      isShown: target === shown.getSnapshot(),
    }
  }

  private draw(): DesignPageView {
    const { designs, isConnected } = this.options
    const { query } = this.state.getSnapshot()
    const canvases = this.openCanvases()
    const all = canvases.map(canvas => this.rowOf(canvas.id, canvas))
    const defaultRow = this.rowOf(DEFAULT_DESIGN, undefined)
    const picked = all.find(row => row.isPicked) ?? defaultRow
    const isDefaultPicked = picked.target === DEFAULT_DESIGN
    const wanted = query.trim().toLowerCase()
    return {
      isConnected: isConnected.getSnapshot(),
      defaultRow,
      rows: all.filter(row => row.name.toLowerCase().includes(wanted)),
      canSearch: all.length > FEW_CANVASES,
      query,
      picked,
      isHidden: designs.arrangementOf(picked.target).isHidden,
      followers: designs.followerCount(),
      canMakeDefault: !isDefaultPicked && (picked.hasOwnBars || picked.mode !== defaultRow.mode),
      canRestoreDefault: isDefaultPicked && (picked.hasOwnBars || picked.mode !== 'free'),
    }
  }

  private drawBars(): BarEditorView {
    const { designs, newCanvasName } = this.options
    const target = this.picked()
    const canvas = this.openCanvases().find(open => open.id === target)
    return {
      subject: target,
      layout: designs.layoutOf(target),
      isHidden: designs.arrangementOf(target).isHidden,
      name: canvas?.name ?? newCanvasName(),
      color: canvas === undefined ? undefined : projectColorOf(canvas.color),
      isZoomLocked: designs.modeOf(target) !== 'free',
    }
  }
}
