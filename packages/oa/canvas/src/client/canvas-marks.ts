/**
 * 「别的画布有新东西」(S13 十): plugins say which canvases have something new and what, the canvas button and the canvas
 * menu draw a dot by its level. The canvas keeps the marks only; it does not know what they come from.
 * @module
 */
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { CanvasMark, CanvasMarkLevel } from '../canvases-contract.ts'
import type { CanvasId } from '../types.ts'
import { derived, ValueSource } from './observable.ts'

/** The marks one plugin gives, per canvas. */
export type CanvasMarkSource = HostObservable<ReadonlyMap<CanvasId, CanvasMark>>

/** Higher first: something waiting for the user is above something to read (S13 十: 琥珀 over 紫). */
const LEVEL_RANK: Readonly<Record<CanvasMarkLevel, number>> = { action: 2, info: 1 }

const NO_MARKS: ReadonlyMap<CanvasId, CanvasMark> = new Map()

/** The marks of every source, one per canvas, and what the window draws of them. */
export class CanvasMarks {
  /** The sources in the order they were registered; the same source registered twice counts twice. */
  private readonly sources = new ValueSource<readonly { readonly source: CanvasMarkSource }[]>([])
  /** Bumps when a registered source changes. */
  private readonly revision = new ValueSource(0)
  /** One mark per canvas but the one shown, which draws no dot (S13 十). */
  readonly elsewhere: HostObservable<ReadonlyMap<CanvasId, CanvasMark>>
  /** The highest level among {@link elsewhere}: the dot after the canvas button's name. */
  readonly highestElsewhere: HostObservable<CanvasMarkLevel | undefined>

  /** @param shown - the canvas this window shows. */
  constructor(shown: HostObservable<CanvasId>) {
    this.elsewhere = derived([this.sources, this.revision, shown], () => this.merged(shown.getSnapshot()), sameMarks)
    this.highestElsewhere = derived([this.elsewhere], () => highestOf(this.elsewhere.getSnapshot()))
  }

  /**
   * Add a source of marks.
   * @param source - the marks it gives now and later.
   * @returns take them away again; the canvases it marked go back to what the other sources say.
   */
  register(source: CanvasMarkSource): () => void {
    const entry = { source }
    const stop = source.subscribe(() => { this.revision.set(this.revision.getSnapshot() + 1) })
    this.sources.set([...this.sources.getSnapshot(), entry])
    return () => {
      stop()
      this.sources.set(this.sources.getSnapshot().filter(registered => registered !== entry))
    }
  }

  /** Per canvas, the mark of the highest level; at the same level the source registered first. */
  private merged(shown: CanvasId): ReadonlyMap<CanvasId, CanvasMark> {
    const marks = new Map<CanvasId, CanvasMark>()
    for (const { source } of this.sources.getSnapshot()) {
      for (const [canvasId, mark] of source.getSnapshot()) {
        const kept = marks.get(canvasId)
        const isHigher = kept === undefined || LEVEL_RANK[mark.level] > LEVEL_RANK[kept.level]
        if (canvasId !== shown && isHigher) marks.set(canvasId, mark)
      }
    }
    return marks.size === 0 ? NO_MARKS : marks
  }
}

function highestOf(marks: ReadonlyMap<CanvasId, CanvasMark>): CanvasMarkLevel | undefined {
  let highest: CanvasMarkLevel | undefined
  for (const { level } of marks.values()) {
    if (highest === undefined || LEVEL_RANK[level] > LEVEL_RANK[highest]) highest = level
  }
  return highest
}

function sameMarks(left: ReadonlyMap<CanvasId, CanvasMark>, right: ReadonlyMap<CanvasId, CanvasMark>): boolean {
  if (left.size !== right.size) return false
  for (const [canvasId, mark] of left) {
    const other = right.get(canvasId)
    if (other?.level !== mark.level || other.word !== mark.word) return false
  }
  return true
}
