/**
 * The bars of the canvas the window shows (S11 1.4 第 6、8 条): where its buttons are and whether they are hidden. The
 * canvas keeps them with the canvas and provides them here (`ctx.barArrangement`); the shell keeps no copy of its own,
 * draws what the source says and sends it what the user changes. Before the canvas is there, the window draws what it
 * booted with: the shown canvas's bars as the boot snapshot kept them.
 * @module
 */
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { ShortcutCommandId } from '@deepseek-ai/dsh-client-shortcuts/client'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { IconName } from '@openatelier/ui-brand/client/icons'
import type {
  BarArrangement, BarArrangementService, BarArrangementSource, BarInsets, BarLayout, BarVisibility,
} from '../contract.ts'
import { DEFAULT_BAR_LAYOUT, withButtonAt, withoutButton, type BarSpot } from './bar-layout.ts'

/** The shell's command that hides and shows the bars (⇧⌘\). */
export const TOGGLE_BARS_COMMAND = 'openatelier.shell.bars.toggle-hidden' as ShortcutCommandId
/** The command's icon (S8), in the search panel's commands. */
export const TOGGLE_BARS_ICON: IconName = 'general/hide'

const SHOWN: BarVisibility = { isHidden: false }
const HIDDEN: BarVisibility = { isHidden: true }

const NO_DESIGN: HostObservable<undefined> = { getSnapshot: () => undefined, subscribe: () => () => {} }

/** The shell's view of the shown canvas's bars; it provides `ctx.barArrangement` and is the frame's and menus' one entry. */
export class BarArrangementStore implements BarArrangementService {
  readonly systemLayout = DEFAULT_BAR_LAYOUT
  /** The buttons as placed. */
  readonly layout: HostObservable<BarLayout>
  readonly visibility: HostObservable<BarVisibility>
  private readonly identity = createSnapshotStore<string | undefined>(undefined)
  readonly currentCanvas: HostObservable<string | undefined> = this.identity
  private source: BarArrangementSource | undefined
  private releaseSource: (() => void) | undefined
  private arrangement: BarArrangement
  private readonly listeners = new Set<() => void>()

  /**
   * @param booted - the bars the window booted with, drawn until the canvas provides its own.
   * @param insetsOf - what bars take of the window with the buttons registered now.
   */
  constructor(booted: BarArrangement, readonly insetsOf: (arrangement: BarArrangement) => BarInsets) {
    this.arrangement = booted
    const subscribe = (listener: () => void) => {
      this.listeners.add(listener)
      return () => { this.listeners.delete(listener) }
    }
    this.layout = { getSnapshot: () => this.arrangement.layout ?? DEFAULT_BAR_LAYOUT, subscribe }
    this.visibility = { getSnapshot: () => this.arrangement.isHidden ? HIDDEN : SHOWN, subscribe }
  }

  provide(source: BarArrangementSource): () => void {
    this.releaseSource?.()
    this.source = source
    const followCanvas = () => { this.identity.set(source.currentCanvas.getSnapshot()) }
    const stopCanvas = source.currentCanvas.subscribe(followCanvas)
    followCanvas()
    const follow = () => { this.publish(source.getSnapshot()) }
    const stopFollowing = source.subscribe(follow)
    this.releaseSource = () => {
      stopFollowing()
      stopCanvas()
      this.identity.set(undefined)
      this.source = undefined
      this.releaseSource = undefined
    }
    follow()
    const release = this.releaseSource
    return () => {
      // A newer source replaced it already: that one stays.
      if (this.releaseSource === release) release()
    }
  }

  /**
   * Put a button somewhere, or take it off the bars.
   * @param id - the button.
   * @param spot - where it goes; undefined takes it off.
   */
  place(id: string, spot: BarSpot | undefined): void {
    const layout = this.layout.getSnapshot()
    this.keepLayout(spot === undefined ? withoutButton(layout, id) : withButtonAt(layout, id, spot))
  }

  /** @returns what opens where the user designs the canvases; undefined while there is no such place. */
  openDesign(): (() => void) | undefined {
    return (this.source?.openDesign ?? NO_DESIGN).getSnapshot()
  }

  /** The shown canvas back on the default; the other canvases keep theirs (S11 1.4 第 2 条). */
  reset(): void {
    this.source?.setLayout(undefined)
  }

  /** Hide the shown canvas's bars, or show them again. */
  toggleHidden(): void {
    this.source?.setHidden(!this.arrangement.isHidden)
  }

  /**
   * Until the canvas is there, a change has nowhere to be kept: the menus that make one reach nothing, and the bars stay
   * as the window booted with them.
   */
  private keepLayout(layout: BarLayout): void {
    if (layout === this.layout.getSnapshot()) return
    this.source?.setLayout(layout)
  }

  private publish(arrangement: BarArrangement): void {
    const isSame = arrangement.layout === this.arrangement.layout && arrangement.isHidden === this.arrangement.isHidden
    if (isSame) return
    this.arrangement = arrangement
    for (const listener of this.listeners) listener()
  }
}
